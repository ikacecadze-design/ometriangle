import express from 'express';
import http from 'http';
import crypto from 'crypto';
import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';
import { Server } from 'socket.io';
import { openStore } from './lib/store.js';
import { createAuth } from './lib/auth.js';
import { NAME } from './lib/brand.js';
import { pages, renderPage, notFoundPage } from './lib/pages.js';

const PORT = process.env.PORT || 3000;
const ADMIN_KEY = process.env.ADMIN_KEY || '';
const SIZES = [3, 4];
// Vote-to-kick rule: which room sizes use it, and how long each vote lasts.
const VOTE_SIZES = [3];                                       // change to [3, 4] to also use it in 4-person rooms
const VOTE_MS = Number(process.env.VOTE_MS) || 5 * 60 * 1000; // 5 minutes
const REPORTS_TO_BAN = 3;                                     // this many different people
const HOLD_MS = Number(process.env.HOLD_MS) || 25 * 1000;     // how long a dropped person's seat is kept
const RELAY_ONLY = process.env.RELAY_ONLY === '1' && !!process.env.TURN_URL;

const root = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const pkgDir = (name) => path.dirname(require.resolve(name + '/package.json'));

const store = await openStore();
const auth = createAuth(store);

// ---------- Call servers (STUN finds a direct route, TURN relays when there isn't one) ----------
function iceServers() {
  const out = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];
  let urls = (process.env.TURN_URL || '').split(/[\s,]+/).filter(Boolean);
  // One Metered address is enough: add its other doors, so calls also get out of
  // campus and office networks that only allow normal web traffic (TCP and 443).
  const metered = urls.length === 1 && /^turns?:([a-z0-9.-]+\.relay\.metered\.ca)\b/.exec(urls[0]);
  if (metered) urls = [`turn:${metered[1]}:80`, `turn:${metered[1]}:80?transport=tcp`, `turn:${metered[1]}:443`, `turns:${metered[1]}:443?transport=tcp`];
  if (urls.length) out.push({ urls, username: process.env.TURN_USER, credential: process.env.TURN_PASS });
  return out;
}

// ---------- HTTP ----------
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use((_req, res, next) => {
  res.set({
    'Content-Security-Policy': "default-src 'self'; connect-src 'self' ws: wss:; img-src 'self' data:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(self), microphone=(self), geolocation=()',
  });
  next();
});
app.use(express.json({ limit: '10kb' }));

const siteUrl = (req) => (process.env.SITE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
for (const page of pages) app.get(page.path, (req, res) => res.send(renderPage(page, { siteUrl: siteUrl(req), relayOnly: RELAY_ONLY, contact: process.env.CONTACT_EMAIL || '', mailer: auth.mailer })));
app.get('/robots.txt', (req, res) => res.type('text').send(`User-agent: *\nDisallow: /admin\nSitemap: ${siteUrl(req)}/sitemap.xml\n`));
app.get('/sitemap.xml', (req, res) => res.type('xml').send('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
  + pages.map((p) => `<url><loc>${siteUrl(req)}${p.path}</loc></url>`).join('\n') + '\n</urlset>\n'));
app.get('/index.html', (_req, res) => res.redirect(301, '/')); // the old site's home file may still be in the folder
app.get('/site.webmanifest', (_req, res) => res.type('application/manifest+json').send(JSON.stringify({
  name: NAME, short_name: NAME, start_url: '/', display: 'standalone', background_color: '#101219', theme_color: '#101219',
  icons: [{ src: '/icon-512.png', sizes: '512x512', type: 'image/png' }, { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml' }],
})));
app.get('/healthz', (_req, res) => res.send('ok'));

const libs = { maxAge: '7d', index: false };
app.use('/vendor/react', express.static(path.join(pkgDir('react'), 'umd'), libs));
app.use('/vendor/react-dom', express.static(path.join(pkgDir('react-dom'), 'umd'), libs));
app.use('/vendor/htm', express.static(path.join(path.dirname(require.resolve('htm'))), libs));
app.use('/vendor/font', express.static(path.join(root, 'node_modules/@fontsource-variable/overpass/files'), libs));
app.use(express.static(path.join(root, 'public'), { index: false }));

// ---------- Sign-in ----------
const session = (req) => { const s = auth.read(req.headers.cookie); return s && !store.isBanned(s.account) ? s : null; };
app.get('/api/me', (req, res) => { const s = session(req); res.set('Cache-Control', 'no-store').json({ signedIn: !!s, domain: s?.domain || null }); });
app.post('/api/signin/start', async (req, res) => {
  const { status, ...body } = await auth.start(req.body?.email, req.ip);
  res.status(status).json(body);
});
app.post('/api/signin/verify', (req, res) => {
  const { status, cookie, ...body } = auth.verify(req.body?.email, req.body?.code);
  if (cookie) res.set('Set-Cookie', cookie);
  res.status(status).json(body);
});
app.post('/api/signout', (_req, res) => res.set('Set-Cookie', auth.signOutCookie).json({ ok: true }));

// ---------- Moderation ----------
const digest = (s) => crypto.createHash('sha256').update(s).digest();
let adminFails = { n: 0, t: 0 };
const adminOnly = (req, res, next) => {
  if (Date.now() - adminFails.t > 60000) adminFails = { n: 0, t: Date.now() };
  if (adminFails.n >= 20) return res.status(429).json({ error: 'Too many wrong keys. Wait a minute.' });
  if (ADMIN_KEY && crypto.timingSafeEqual(digest(String(req.headers['x-admin-key'] || '')), digest(ADMIN_KEY))) return next();
  adminFails.n++;
  res.status(401).json({ error: 'Wrong key.' });
};
const safely = (fn) => (req, res) => fn(req, res).catch((e) => { console.error(e); res.status(500).json({ error: 'The database didn’t answer. Try again.' }); });
app.get('/admin', (_req, res) => res.set('X-Robots-Tag', 'noindex').sendFile(path.join(root, 'public/admin.html')));
app.get('/admin/api/overview', adminOnly, safely(async (_req, res) => res.json({
  reports: await store.reports(), bans: store.bans(), online: users.size, rooms: rooms.size, storage: store.kind,
})));
app.post('/admin/api/ban', adminOnly, safely(async (req, res) => {
  const account = String(req.body?.account || '');
  if (!/^[0-9a-f]{32}$/.test(account)) return res.status(400).json({ error: 'Unknown account.' });
  await banAccount(account, 'removed by admin');
  res.json({ ok: true });
}));
app.post('/admin/api/unban', adminOnly, safely(async (req, res) => { await store.unban(String(req.body?.account || '')); res.json({ ok: true }); }));

app.use((req, res) => res.status(404).send(renderPage(notFoundPage, { siteUrl: siteUrl(req) })));

// ---------- Live connections ----------
const server = http.createServer(app);
const io = new Server(server, {
  maxHttpBufferSize: 1e5,
  pingInterval: 10000, pingTimeout: 8000, // notice a dead connection within about 18 seconds
  connectionStateRecovery: { maxDisconnectionDuration: HOLD_MS },
  // Only pages from this site may connect.
  allowRequest: (req, cb) => {
    const origin = req.headers.origin;
    let ok = !origin;
    try { ok ||= new URL(origin).host === req.headers.host; } catch { /* not a valid origin */ }
    cb(null, ok);
  },
});

const users = new Map();          // user id -> user
const queues = { 3: [], 4: [] };  // user ids, longest wait first
const rooms = new Map();          // room id -> room
const tell = (id, event, data) => io.to(id).emit(event, data); // also reaches someone who drops and comes back

// Simple rate limiter: at most `max` events per window
function allow(u, key, max, windowMs) {
  const now = Date.now();
  const b = (u.rl[key] ||= { n: 0, t: now });
  if (now - b.t > windowMs) { b.n = 0; b.t = now; }
  return ++b.n <= max;
}
const clean = (s, n) => String(s ?? '').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e]/g, '').trim().slice(0, n);
const isObj = (p) => p && typeof p === 'object';
const card = (u, extra) => ({ id: u.id, nick: u.nick, media: u.media, ...extra });

function removeFromQueue(u) {
  if (u.queued) queues[u.queued] = queues[u.queued].filter((id) => id !== u.id);
  u.queued = null;
}

function leaveRoom(u) {
  if (!u.roomId) return;
  const roomId = u.roomId;
  const room = rooms.get(roomId);
  io.in(u.id).socketsLeave(roomId);
  u.roomId = null;
  if (!room) return;
  room.avoid.add(u.account); // never seat someone back into a room they just left
  room.members = room.members.filter((id) => id !== u.id);
  for (const id of room.members) tell(id, 'peer-left', { id: u.id, nick: u.nick, remaining: room.members.length - 1 });
  if (room.members.length === 0) { clearTimeout(room.timer); rooms.delete(roomId); return; }
  if (VOTE_SIZES.includes(room.size)) {
    clearTimeout(room.timer); room.endsAt = null; room.votes = {};
    io.to(roomId).emit('vote-pause');
    fillSeats(room.size); // look for a replacement
  }
}

function dropUser(u) {
  clearTimeout(u.hold);
  removeFromQueue(u); leaveRoom(u); users.delete(u.id);
}

async function banAccount(account, reason) {
  const saved = store.ban(account, reason);
  for (const u of [...users.values()]) if (u.account === account) {
    tell(u.id, 'banned');
    dropUser(u);
    io.in(u.id).disconnectSockets(true);
  }
  await saved;
}

// ----- Vote to kick -----
function startRound(roomId) {
  const room = rooms.get(roomId);
  if (!room || !VOTE_SIZES.includes(room.size)) return;
  clearTimeout(room.timer);
  room.votes = {};
  if (room.members.length < room.size) { room.endsAt = null; return; } // wait until the room is full
  room.endsAt = Date.now() + VOTE_MS;
  room.timer = setTimeout(() => endRound(roomId), VOTE_MS);
  io.to(roomId).emit('vote-start', { ms: VOTE_MS });
}

function endRound(roomId) {
  const room = rooms.get(roomId);
  if (!room) return;
  const counts = {};
  room.members.forEach((id) => (counts[id] = 0));
  for (const target of Object.values(room.votes)) if (target in counts) counts[target]++;
  const nums = Object.values(counts);
  const max = Math.max(...nums);
  const allEqual = nums.every((n) => n === max);                  // e.g. 1-1-1 or nobody voted: everyone stays
  const top = room.members.filter((id) => counts[id] === max);
  const kickedId = !allEqual && top.length === 1 ? top[0] : null; // a tie for most votes: nobody is kicked
  const nick = (id) => users.get(id)?.nick || 'Guest';
  io.to(roomId).emit('vote-result', {
    tally: room.members.map((id) => ({ nick: nick(id), votes: counts[id] })),
    kickedNick: kickedId ? nick(kickedId) : null,
  });
  const ku = kickedId && users.get(kickedId);
  if (ku) { tell(ku.id, 'kicked'); leaveRoom(ku); } // leaveRoom looks for a replacement
  else startRound(roomId);
}

// ----- Matching -----
const canMeet = (a, b) => a.account !== b.account && !store.isBlocked(a.account, b.account);
const shared = (a, b) => a.tags.filter((t) => b.tags.includes(t)).length;
const waiting = (size) => queues[size].map((id) => users.get(id)).filter((u) => u && !u.away);

function enter(u, roomId, room) {
  removeFromQueue(u);
  u.roomId = roomId;
  room.members.push(u.id);
  io.in(u.id).socketsJoin(roomId);
}
// People who have shared a room can still be reported after one of them leaves.
function remember(members) {
  for (const a of members) for (const b of members) if (a !== b) {
    a.met.delete(b.id);
    a.met.set(b.id, { account: b.account, nick: b.nick, domain: b.domain, room: a.roomId });
    if (a.met.size > 40) a.met.delete(a.met.keys().next().value);
  }
}

// Put waiting people into rooms that have an empty seat.
function fillSeats(size) {
  if (!VOTE_SIZES.includes(size)) return;
  for (const [roomId, room] of rooms) {
    if (room.size !== size) continue;
    while (room.members.length < size) {
      const members = room.members.map((id) => users.get(id)).filter(Boolean);
      if (!members.length || members.every((m) => m.away)) break;
      const next = waiting(size).find((c) => !room.avoid.has(c.account) && members.every((m) => canMeet(m, c)));
      if (!next) break;
      enter(next, roomId, room);
      remember([...members, next]);
      tell(next.id, 'matched', { roomId, size, peers: members.map((m) => card(m, { initiate: true })) });
      members.forEach((m) => tell(m.id, 'peer-joined', card(next)));
      if (room.members.length === size) startRound(roomId);
    }
  }
}

function tryMatch(size) {
  for (let again = true; again;) {
    again = false;
    const line = waiting(size);
    for (const first of line) {
      // Start with whoever has waited longest, then prefer people who share their interests.
      const others = line.filter((o) => o !== first && canMeet(first, o)).sort((a, b) => shared(first, b) - shared(first, a));
      const group = [first];
      for (const o of others) if (group.length < size && group.every((g) => canMeet(g, o))) group.push(o);
      if (group.length < size) continue;
      const roomId = crypto.randomUUID();
      const room = { size, members: [], votes: {}, endsAt: null, timer: null, avoid: new Set() };
      rooms.set(roomId, room);
      group.forEach((u) => enter(u, roomId, room));
      remember(group);
      group.forEach((u, i) => tell(u.id, 'matched', {
        roomId, size, peers: group.filter((g) => g !== u).map((g) => card(g, { initiate: i < group.indexOf(g) })),
      }));
      startRound(roomId);
      again = true;
      break;
    }
  }
}

setInterval(() => io.volatile.emit('online', users.size), 10000).unref();

// ---------- Sockets ----------
io.use((socket, next) => {
  const s = auth.read(socket.request.headers.cookie);
  if (!s) return next(new Error('signin'));
  if (store.isBanned(s.account)) return next(new Error('banned'));
  socket.data.account = s.account;
  socket.data.domain = s.domain;
  next();
});

io.on('connection', (socket) => {
  let u = users.get(socket.id);
  if (socket.recovered) {
    if (!u || store.isBanned(u.account)) return socket.disconnect(true);
    clearTimeout(u.hold);
    u.away = false; // their seat, room and missed messages are all still here
    if (u.queued) { fillSeats(u.queued); tryMatch(u.queued); }
  } else {
    u = {
      id: socket.id, account: socket.data.account, domain: socket.data.domain, nick: 'Guest', tags: [], media: { mic: true, cam: true },
      roomId: null, queued: null, away: false, hold: null, met: new Map(), rl: {},
    };
    users.set(u.id, u);
  }
  tell(u.id, 'ready', { iceServers: iceServers(), relayOnly: RELAY_ONLY, online: users.size });

  const on = (event, fn) => socket.on(event, (p) => { if (users.get(u.id) === u) fn(p); });
  const notice = (text) => tell(u.id, 'notice', text);
  const setMedia = (m) => { if (isObj(m)) u.media = { mic: !!m.mic, cam: !!m.cam }; };

  on('join-queue', (p) => {
    if (!isObj(p)) return;
    if (!allow(u, 'queue', 8, 10000)) return tell(u.id, 'queue-refused', 'You’re pressing Next very quickly. Wait a few seconds, then start again.');
    if (!p.adult) return tell(u.id, 'queue-refused', 'Confirm that you’re 18 or older to start.');
    const size = Number(p.size);
    if (!SIZES.includes(size)) return;
    removeFromQueue(u); leaveRoom(u);
    u.nick = clean(p.nick, 20) || 'Guest';
    u.tags = [...new Set((Array.isArray(p.tags) ? p.tags : []).slice(0, 5).map((t) => clean(t, 20).toLowerCase()).filter(Boolean))];
    setMedia(p.media);
    u.queued = size;
    queues[size].push(u.id);
    const twice = [...users.values()].some((o) => o !== u && o.account === u.account && !o.away);
    tell(u.id, 'queued', { size, twice });
    fillSeats(size); // empty seats in running rooms come first
    tryMatch(size);
  });

  on('leave-queue', () => removeFromQueue(u));
  on('leave-room', () => leaveRoom(u));

  // Call setup messages, only between members of the same room.
  on('signal', (p) => {
    if (!isObj(p) || !allow(u, 'signal', 300, 10000)) return;
    const room = u.roomId && rooms.get(u.roomId);
    if (!room || p.roomId !== u.roomId || p.to === u.id || !room.members.includes(p.to)) return;
    tell(p.to, 'signal', { from: u.id, roomId: u.roomId, data: p.data });
  });

  on('media', (m) => {
    if (!allow(u, 'media', 30, 10000)) return;
    setMedia(m);
    const room = u.roomId && rooms.get(u.roomId);
    for (const id of room?.members || []) if (id !== u.id) tell(id, 'media', { id: u.id, media: u.media });
  });

  on('chat', (text) => {
    const room = u.roomId && rooms.get(u.roomId);
    if (!room) return;
    if (!allow(u, 'chat', 8, 10000)) return notice('You’re sending messages too quickly. That one wasn’t sent.');
    const msg = clean(text, 300);
    if (msg) io.to(u.roomId).emit('chat', { from: u.id, nick: u.nick, text: msg });
  });

  // targetId = the person you vote out, or null to take your vote back. Votes are secret.
  on('vote', (p) => {
    if (!isObj(p) || !allow(u, 'vote', 20, 10000)) return;
    const room = u.roomId && rooms.get(u.roomId);
    if (!room || !room.endsAt) return;
    if (p.targetId === null) delete room.votes[u.id];
    else if (room.members.includes(p.targetId) && p.targetId !== u.id) room.votes[u.id] = p.targetId;
    else return;
    io.to(u.roomId).emit('vote-progress', { voted: Object.keys(room.votes).length });
  });

  on('report', async (p) => {
    if (!isObj(p)) return;
    if (!allow(u, 'report', 6, 60000)) return notice('That’s a lot of reports at once. Wait a minute, then try again.');
    const peer = u.met.get(p.peerId);
    if (!peer) return;
    try {
      const people = await store.report({
        reporter: u.account, reported: peer.account, nick: peer.nick, domain: peer.domain, room: peer.room, reason: clean(p.reason, 200) || 'unspecified',
      });
      await store.block(u.account, peer.account);
      if (people >= REPORTS_TO_BAN && !store.isBanned(peer.account)) await banAccount(peer.account, `reported by ${people} people`);
      notice(`Report sent. You won’t be matched with ${peer.nick} again.`);
    } catch (e) { console.error('Could not save a report.', e); notice('The report couldn’t be saved. Please send it again.'); }
  });

  on('block', async (p) => {
    if (!isObj(p) || !allow(u, 'block', 20, 60000)) return;
    const peer = u.met.get(p.peerId);
    if (!peer) return;
    try { await store.block(u.account, peer.account); } catch (e) { console.error('Could not save a block.', e); }
    notice(`Blocked. You won’t be matched with ${peer.nick} again.`);
  });

  socket.on('disconnect', (reason) => {
    if (users.get(u.id) !== u) return;
    const leftOnPurpose = reason === 'client namespace disconnect' || reason === 'server namespace disconnect';
    if (leftOnPurpose || (!u.roomId && !u.queued)) return dropUser(u);
    u.away = true; // connection dropped: hold their place for a moment
    clearTimeout(u.hold);
    u.hold = setTimeout(() => dropUser(u), HOLD_MS);
  });
});

server.listen(PORT, () => {
  console.log(`${NAME} is running on http://localhost:${PORT} (saving to ${store.kind})`);
  if (!process.env.TURN_URL) console.log('Note: no TURN_URL set, so some people will not be able to connect to each other.');
  if (!ADMIN_KEY) console.log('Note: no ADMIN_KEY set, so the /admin page is locked.');
  if (!auth.ready) console.log('Note: sign-in is off until GMAIL_SCRIPT_URL is set (see gmail-sender.gs), or BREVO_API_KEY and EMAIL_FROM.');
  if (process.env.RENDER && store.kind === 'sqlite') console.log('Warning: bans and reports will be lost on restart. Set DATABASE_URL to keep them.');
});
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { io.close(); setTimeout(() => process.exit(0), 500); });
