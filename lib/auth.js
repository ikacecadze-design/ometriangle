// University email sign-in: a 6-digit code by email, then a signed cookie.
// The email address itself is never saved, only a scrambled ID made from it.
import crypto from 'crypto';
import fs from 'fs';
import { NAME } from './brand.js';

const list = (v) => (v || '').toLowerCase().split(/[\s,]+/).filter(Boolean);
const CODE_MS = 10 * 60 * 1000;
const RESEND_MS = 45 * 1000;
const SESSION_MS = 30 * 24 * 3600 * 1000;

const onlyDomains = list(process.env.UNI_DOMAINS);
const extraEmails = new Set(list(process.env.EXTRA_EMAILS));
const domains = new Set(onlyDomains.length ? onlyDomains
  : fs.readFileSync(new URL('../data/university-domains.txt', import.meta.url), 'utf8').split('\n').filter(Boolean));

export function parseEmail(raw) {
  const email = String(raw || '').trim().toLowerCase();
  if (email.length > 254 || !/^[a-z0-9._%+'-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(email)) return null;
  const [local, domain] = email.split('@');
  // name+anything@uni.edu is the same mailbox as name@uni.edu, so it is the same account.
  return { email, domain, key: local.split('+')[0] + '@' + domain };
}

export function isUniversity({ key, domain }) {
  if (extraEmails.has(key)) return true;
  const parts = domain.split('.');
  // students.uni.edu counts when uni.edu is on the list
  for (let i = 0; i < parts.length - 1; i++) if (domains.has(parts.slice(i).join('.'))) return true;
  return false;
}

// Sends through your own Gmail, using the small script in gmail-sender.gs. The address of
// that script is a secret: anyone who has it can make it send codes.
async function sendWithGmail(to, code) {
  const res = await fetch(process.env.GMAIL_SCRIPT_URL.trim(), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    signal: AbortSignal.timeout(20000), // the first call after a quiet spell can be slow
    body: JSON.stringify({ to, code, site: NAME }),
  });
  const text = await res.text();
  let answer;
  try { answer = JSON.parse(text); } catch { throw new Error(`Gmail script answered ${res.status} with a web page instead of a result. Check that it is deployed with access for "Anyone" and that the address ends in /exec.`); }
  if (!answer.ok) throw new Error(`Gmail script: ${answer.error}`);
}

async function sendWithBrevo(to, code) {
  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': process.env.BREVO_API_KEY, 'content-type': 'application/json', accept: 'application/json' },
    signal: AbortSignal.timeout(10000),
    body: JSON.stringify({
      sender: { name: NAME, email: process.env.EMAIL_FROM },
      to: [{ email: to }],
      subject: `${code} is your ${NAME} code`,
      textContent: `Your ${NAME} sign-in code is ${code}\n\nIt works for 10 minutes. If you didn't ask for it, ignore this email and don't share the code.`,
      htmlContent: `<div style="font-family:Arial,sans-serif;font-size:16px;color:#14161f"><p>Your ${NAME} sign-in code is</p><p style="font-size:32px;font-weight:700;letter-spacing:6px;margin:16px 0">${code}</p><p>It works for 10 minutes. If you didn't ask for it, ignore this email and don't share the code.</p></div>`,
    }),
  });
  if (!res.ok) throw new Error(`Brevo answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
}

export function createAuth(store) {
  const live = !!(process.env.RENDER || process.env.NODE_ENV === 'production');
  // Whichever is set up gets used. With both, Brevo takes over if Gmail fails.
  const senders = [];
  if (process.env.GMAIL_SCRIPT_URL?.trim()) senders.push({ name: 'gmail', send: sendWithGmail, perDay: 95 }); // Gmail allows 100
  if (process.env.BREVO_API_KEY && process.env.EMAIL_FROM) senders.push({ name: 'brevo', send: sendWithBrevo, perDay: 280 }); // Brevo allows 300
  const canEmail = senders.length > 0;
  const dailyMax = Number(process.env.EMAIL_DAILY_MAX) || senders.reduce((n, s) => n + s.perDay, 0) || 1000;
  async function sendEmail(to, code) {
    let problem;
    for (const s of senders) {
      try { return await s.send(to, code); } catch (e) { problem = e; console.error(`Sign-in email failed (${s.name}): ${e.message}`); }
    }
    throw problem;
  }
  const pending = new Map(); // account -> { code, exp, tries, sentAt }
  const perIp = new Map();
  let day = { d: '', n: 0 };
  setInterval(() => {
    const now = Date.now();
    for (const [k, p] of pending) if (p.exp < now) pending.delete(k);
    for (const [k, p] of perIp) if (p.t < now - 3600e3) perIp.delete(k);
  }, 60000).unref();

  const hmac = (s) => crypto.createHmac('sha256', store.secret).update(s).digest('hex');
  const accountId = (key) => hmac('account:' + key).slice(0, 32);
  const sign = (body) => body + '.' + hmac('session:' + body);

  function read(cookieHeader) {
    const m = /(?:^|;\s*)cn_session=([^;]+)/.exec(cookieHeader || '');
    if (!m) return null;
    const value = m[1];
    const body = value.slice(0, value.lastIndexOf('.'));
    const good = Buffer.from(sign(body)), got = Buffer.from(value);
    if (good.length !== got.length || !crypto.timingSafeEqual(good, got)) return null;
    const [account, exp, domain] = body.split('~');
    return Number(exp) > Date.now() ? { account, domain } : null;
  }

  // Many students share one campus address, so this limit is generous.
  function ipAllowed(ip) {
    const e = perIp.get(ip) || { n: 0, t: Date.now() };
    if (Date.now() - e.t > 3600e3) { e.n = 0; e.t = Date.now(); }
    perIp.set(ip, e);
    return ++e.n <= 60;
  }

  async function start(raw, ip) {
    const p = parseEmail(raw);
    if (!p) return { status: 400, error: 'That doesn’t look like an email address. Check it and try again.' };
    if (!isUniversity(p)) return { status: 403, error: `${p.domain} isn’t on our list of universities. Use the email address your university gave you.` };
    if (live && !canEmail) return { status: 503, error: 'Sign-in isn’t switched on yet. Please come back soon.' };
    const id = accountId(p.key);
    const old = pending.get(id);
    if (old && Date.now() - old.sentAt < RESEND_MS) return { status: 429, error: 'We just sent a code. Check your inbox and spam folder, or wait a moment to send another.' };
    if (!ipAllowed(ip)) return { status: 429, error: 'Too many codes were requested from this network. Try again in an hour.' };
    const today = new Date().toISOString().slice(0, 10);
    if (day.d !== today) day = { d: today, n: 0 };
    if (day.n >= dailyMax) return { status: 503, error: 'We’ve sent all the sign-in emails we can today. Please try again tomorrow.' };
    day.n++;
    const code = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
    const entry = { code, exp: Date.now() + CODE_MS, tries: 0, sentAt: Date.now() };
    pending.set(id, entry);
    if (!canEmail) { console.log(`[sign-in code for ${p.email}: ${code}]`); return { status: 200, ok: true }; }
    try { await sendEmail(p.email, code); } catch {
      if (pending.get(id) === entry) pending.delete(id);
      return { status: 502, error: 'We couldn’t send the email just now. Try again in a minute.' };
    }
    return { status: 200, ok: true };
  }

  function verify(raw, code) {
    const p = parseEmail(raw);
    const id = p && accountId(p.key);
    const e = id && pending.get(id);
    if (!e || e.exp < Date.now()) return { status: 400, error: 'That code has expired. Send a new one.' };
    if (++e.tries > 5) { pending.delete(id); return { status: 429, error: 'Too many wrong codes. Send a new one.' }; }
    const got = Buffer.from(String(code || '').replace(/\D/g, '')), want = Buffer.from(e.code);
    if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return { status: 400, error: 'That code isn’t right. Check the newest email from us.' };
    pending.delete(id);
    if (store.isBanned(id)) return { status: 403, error: 'This account has been removed from ' + NAME + '.' };
    const cookie = `cn_session=${sign([id, Date.now() + SESSION_MS, p.domain].join('~'))}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_MS / 1000}${live ? '; Secure' : ''}`;
    return { status: 200, ok: true, domain: p.domain, cookie };
  }

  return { start, verify, read, signOutCookie: 'cn_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0', ready: canEmail || !live, mailer: senders.length > 1 ? 'both' : senders[0]?.name };
}
