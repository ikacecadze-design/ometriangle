// Every public page of the site. Text is plain HTML so search engines can read it.
import fs from 'fs';
import { NAME } from './brand.js';

const css = fs.statSync(new URL('../public/site.css', import.meta.url)).mtimeMs.toString(36);
const js = fs.statSync(new URL('../public/app.js', import.meta.url)).mtimeMs.toString(36);
const UPDATED = '22 December 2026';

export const mark = `<svg class="mark" viewBox="0 0 40 40" aria-hidden="true"><path d="M20 8 34 32H6Z" fill="var(--you)" stroke="var(--you)" stroke-width="7" stroke-linejoin="round"/><g fill="var(--ink)"><circle cx="13" cy="26" r="2.4"/><circle cx="20" cy="26" r="2.4"/><circle cx="27" cy="26" r="2.4"/></g></svg>`;

const pin = (cls, x, y) => `<g class="pin ${cls}" transform="translate(${x} ${y}) rotate(12)"><path d="M0 0C-5-9-19-17-19-32a19 19 0 0 1 38 0C19-17 5-9 0 0Z"/><circle cx="0" cy="-36" r="5.5" class="face"/><path class="face" d="M-9-22.500a9 8 0 0 1 18 0Z"/></g>`;

const map = `<svg class="map" id="map" data-size="3" viewBox="0 0 640 560" preserveAspectRatio="xMidYMid slice" role="img" aria-label="A street map where routes from separate people meet at one chat">
<g transform="translate(-8 24) translate(330 270) scale(.84) translate(-330 -270) rotate(-12 330 270)">
  <path class="river" d="M-420 600L-120 520C60 440 120 610 300 540S520 420 800 560L1100 640"/>
  <g class="street"><path d="M-400 70H1060M-400 160H1060M-400 270H1060M-400 380H1060M-400 480H1060M90-400V940M200-400V940M330-400V940M450-400V940M560-400V940M-20-400V940M670-400V940M-400-30H1060M-400 590H1060"/></g>
  <path class="avenue" d="M-400 270H1060M330-400V940"/>
  <g class="park"><rect x="462" y="172" width="86" height="86" rx="14"/><rect x="102" y="282" width="86" height="86" rx="14"/></g>
  <g class="routes">
    <path class="r you" pathLength="1" d="M90 380H330V270"/>
    <path class="r p1" pathLength="1" d="M560 380H450V270H330"/>
    <path class="r p2" pathLength="1" d="M450 112V160H330V270"/>
    <path class="r p3" pathLength="1" d="M90 160V270H330"/>
  </g>
  ${pin('you', 90, 380)}${pin('p1', 560, 380)}${pin('p2', 450, 112)}${pin('p3', 90, 160)}
  <g class="meet" transform="translate(330 270) rotate(12)"><circle r="33"/><g transform="translate(-20 -23)"><path d="M20 8 34 32H6Z" fill="var(--ink)" stroke="var(--ink)" stroke-width="7" stroke-linejoin="round"/><g fill="#fff"><circle cx="13" cy="26" r="2.4"/><circle cx="20" cy="26" r="2.4"/><circle cx="27" cy="26" r="2.4"/></g></g></g>
</g></svg>`;

const FAQ = [
  ['Who can join?', 'Anyone aged 18 or older with an email address from a university on our list. You prove it with a 6-digit code we send to that address.'],
  ['Why groups of three or four?', 'One-on-one calls with a stranger can be tense. In a small group there’s always someone to pick up the conversation, and there are witnesses if someone behaves badly.'],
  ['What is the 5-minute vote?', 'In groups of three, everyone has five minutes to vote out one person, or skip. If the votes are equal, everyone stays and a new vote starts. If one person has the most votes, they go back to matching and someone new takes their seat.'],
  ['Is my call recorded?', '%NAME% doesn’t record calls. As with any video call, another person could record their own screen, so don’t show or say anything you’d want kept private.'],
  ['Can other people see my email or university?', 'No. They see only the nickname you type, or “Guest” if you leave it empty.'],
  ['My university isn’t accepted. What can I do?', 'Check that you typed your university address and not a personal one. Our list covers more than 10,000 university email domains, but some are missing.'],
  ['My camera doesn’t work. What should I check?', 'Close other apps that use the camera, such as Zoom or Teams. Then allow the camera and microphone from the icon in your browser’s address bar. If you opened %NAME% inside Instagram or TikTok, open it in Safari or Chrome instead.'],
  ['Does it cost anything?', 'No. Video calls use a lot of data, so use Wi-Fi if you can.'],
];
const faqHtml = (items) => items.map(([q, a]) => `<details><summary>${q}</summary><p>${a}</p></details>`).join('');

const home = () => `
<main id="home">
  <section class="hero">
    <div class="pitch">
      <h1><span>Less awkward. </span><span>More people. </span><span>Better conversations.</span></h1>
      <p class="lede">%NAME% puts you in a live video chat with two or three other university students.</p>
      <div class="sizes" role="radiogroup" aria-label="Group size">
        <button type="button" role="radio" aria-checked="true" data-size="3"><b>3 people</b><span>Meet two strangers</span></button>
        <button type="button" role="radio" aria-checked="false" data-size="4" tabindex="-1"><b>4 people</b><span>Meet three strangers</span></button>
      </div>
      <button type="button" class="btn primary big" id="start">Start chatting</button>
      <p class="fine">You need a university email, and you must be 18 or older.</p>
    </div>
    <div class="mapwrap">${map}</div>
  </section>
  <section class="band">
    <h2>From your room to theirs in a minute</h2>
    <ol class="steps">
      <li class="you"><h3>Prove you’re a student</h3><p>Type your university email and enter the code we send. No password, no profile.</p></li>
      <li class="p1"><h3>Check your camera</h3><p>See yourself first, pick the right microphone, and add a nickname if you like.</p></li>
      <li class="p2"><h3>Meet your group</h3><p>We match you with people who chose the same group size. Press Next whenever you want new people.</p></li>
    </ol>
  </section>
  <section class="band split">
    <div><h2>You decide who stays</h2><p>In a group of three, everyone can vote out one person every five minutes. Equal votes means everyone stays.</p><p><a href="/how-it-works">How the vote works</a></p></div>
    <div><h2>Rude people don’t last</h2><p>Report anyone in two taps, even after they’ve left. Accounts are tied to a real university email, so a ban is hard to dodge.</p><p><a href="/safety">How we keep it safe</a></p></div>
  </section>
  <section class="band"><h2>Good to know</h2>${faqHtml(FAQ.slice(0, 4))}<p><a href="/faq">All questions</a></p></section>
</main>
<div id="app" hidden></div>
<noscript><p class="fine" style="text-align:center">%NAME% needs JavaScript for video calls.</p></noscript>`;

const article = (title, body, updated) => `<main class="article"><h1>${title}</h1>${updated ? `<p class="fine">Last updated ${UPDATED}</p>` : ''}${body}</main>`;
const contactLine = (c, what) => (c ? `<p>${what} <a href="mailto:${c}">${c}</a>.</p>` : '');
const mailNote = {
  gmail: 'We send the code from a Gmail account, so Google processes your address and a copy of the email stays in that account’s sent folder.',
  brevo: 'Brevo, the company that delivers our emails, processes your address and keeps its own delivery records.',
  both: 'We send the code with Gmail or Brevo. They process your address and keep a record of the email.',
};
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export const pages = [
  { path: '/', title: '%NAME%: group video chat for university students', desc: 'Meet two or three other students in a live group video chat. University email only, 18+, free.', body: home, app: true },
  {
    path: '/how-it-works', title: 'How it works', desc: 'How %NAME% matches students into groups of three or four, and how the 5-minute vote works.',
    body: () => article('How it works', `
<h2>Matching</h2><p>Choose three or four people. You’re matched only with students who chose the same size. If you add interests, we look for people who share them first, but we won’t keep you waiting for a perfect match.</p>
<p>You’re never matched with someone you’ve blocked or reported.</p>
<h2>The 5-minute vote</h2><p>Groups of three have a vote that runs for five minutes at a time.</p>
<ul><li>Tap <b>Vote out</b> on one person, or do nothing to skip. Tap again to take your vote back.</li><li>Votes are secret. The group sees only how many people have voted, and the totals at the end.</li><li>If everyone has the same number of votes, everyone stays and a new vote starts.</li><li>If one person has the most votes, they leave the group and are matched with other people. Someone who is waiting takes their seat.</li></ul>
<h2>If your connection drops</h2><p>Your seat is kept for about 25 seconds, and the call tries to reconnect by itself. If you’re away longer, you’ll be matched with a new group when you’re back.</p>
<h2>Next and Leave</h2><p><b>Next</b> finds you a new group. <b>Leave</b> ends the call and turns off your camera. You never have to explain why you left.</p>`),
  },
  {
    path: '/safety', title: 'Safety', desc: 'How %NAME% limits who can join, how reports and bans work, and what to do if something goes wrong.',
    body: ({ relayOnly, contact }) => article('Safety', `
<p>No site that connects strangers can promise that nothing bad will happen. This is what we do to make it less likely, and what you can do if it does.</p>
<h2>What we do</h2>
<ul><li><b>University emails only.</b> Everyone confirms a university email address before they can join.</li><li><b>Bans follow the email.</b> Clearing the browser or using a private window doesn’t get around a ban.</li><li><b>Reports count.</b> If three different people report the same account, it’s removed automatically.</li><li><b>No one-on-one matching.</b> We always start groups of three or four, although a group can get smaller if people leave.</li></ul>
<h2>What we can’t do</h2>
<ul><li>A university email doesn’t prove someone’s age or that they’ll behave well.</li><li>Nobody watches calls live, and we don’t scan video. Reports are how we find out.</li>${relayOnly ? '' : '<li>Video usually travels directly between people’s devices. Someone with technical skill could see your IP address, which can show your approximate area. A VPN hides it.</li>'}</ul>
<h2>Protect yourself</h2>
<ul><li>Don’t share your full name, address, phone number or social accounts with people you’ve just met.</li><li>Check what’s visible behind you before you join.</li><li>Never send money, and never send intimate pictures.</li><li>If something feels wrong, leave. Then report the person.</li></ul>
<h2>If something serious happens</h2>
<p>If you or someone else is in danger, call your local emergency number. If you see a child being harmed or sexual content involving a child, report it to the police. Don’t save it or share it.</p>
<p>If someone threatens to share pictures of you, don’t pay. Keep the messages and tell the police or someone you trust.</p>${contactLine(contact, 'You can also write to us at')}`),
  },
  { path: '/faq', title: 'Questions and answers', desc: 'Answers about joining %NAME%, camera problems, privacy and the 5-minute vote.', body: () => article('Questions and answers', faqHtml(FAQ)) },
  {
    path: '/guidelines', title: 'Community guidelines', desc: 'The rules everyone on %NAME% agrees to.',
    body: () => article('Community guidelines', `
<p>Be the kind of person you’d want to be matched with.</p>
<h2>Always</h2><ul><li>Treat people with respect, including when you disagree.</li><li>Keep your camera on yourself.</li><li>Use Next if you’re not enjoying the group.</li></ul>
<h2>Never</h2><ul><li>Nudity or anything sexual.</li><li>Bullying, threats, hate, or pressuring someone to do something.</li><li>Recording or sharing other people without their permission.</li><li>Sharing someone else’s personal details.</li><li>Joining if you’re under 18, or letting someone under 18 use your account.</li><li>Voting out or reporting people for their race, religion, gender, disability or who they are.</li><li>Selling, advertising or scams.</li></ul>
<h2>What happens if you break the rules</h2><p>You can lose access to %NAME%, and the ban applies to your university email. We may tell the police about serious or illegal behaviour.</p>`),
  },
  {
    path: '/terms', title: 'Terms of service', desc: 'The terms for using %NAME%.',
    body: ({ contact }) => article('Terms of service', `
<h2>Who can use %NAME%</h2><p>You must be at least 18 and use your own university email address. Don’t share your sign-in code or let anyone else use your account.</p>
<h2>Your behaviour</h2><p>You’re responsible for what you say and show. You agree to follow the <a href="/guidelines">community guidelines</a> and the law where you live.</p>
<h2>Other people</h2><p>You’ll talk to people we don’t know. We don’t check their identity beyond their university email, and we don’t control what they say or do.</p>
<h2>Removing access</h2><p>We can remove an account that breaks these terms or that several people report. We can also change or stop %NAME% at any time.</p>
<h2>No guarantees</h2><p>%NAME% is free and is provided as it is. We don’t promise that it will always work, or that every person you meet will follow the rules. Nothing here limits rights that the law gives you.</p>${contactLine(contact, 'Questions about these terms? Write to')}`, true),
  },
  {
    path: '/privacy', title: 'Privacy policy', desc: 'What %NAME% stores, what it doesn’t, and who can see it.',
    body: ({ relayOnly, contact, mailer }) => article('Privacy policy', `
<h2>Your email address</h2><p>We use it to send your sign-in code. We don’t save it in our database. We keep a scrambled ID made from it, which lets us recognise a banned account, and the university part, such as uni.edu. ${mailNote[mailer] || mailNote.gmail}</p>
<h2>Your calls</h2><p>We don’t record or store video, audio or text chat. ${relayOnly
    ? 'Video and audio pass through a relay server, so other people in the call can’t see your IP address.'
    : 'Video and audio travel directly between the people in the call when they can, so another person’s device can see your IP address. When a direct route isn’t possible, a relay server passes the encrypted call along.'} Text chat passes through our server and isn’t saved.</p>
<p>To find a route for the call, your browser contacts connection servers run by Google and by our relay provider. They can see your IP address.</p>
<h2>What we store</h2><ul><li>Reports: the scrambled IDs of both people, the reported person’s nickname and university, the reason and the time.</li><li>Blocks and bans.</li></ul><p>We keep these for as long as they’re needed to keep people safe.</p>
<h2>On your device</h2><p>One cookie keeps you signed in for 30 days. Your browser also remembers your nickname, interests and group size. We don’t use advertising or tracking cookies.</p>
<h2>Technical logs</h2><p>Our hosting company keeps short-term logs, which can include IP addresses, to run the site and stop attacks.</p>
<h2>Your choices</h2><p>You can sign out at any time, which removes the cookie.${contact ? ' You can ask us what we hold about you, or ask us to delete it.' : ''}</p>${contactLine(contact, 'Write to us at')}`, true),
  },
];

export const notFoundPage = { path: '', title: 'Page not found', desc: '', body: () => article('This road doesn’t go anywhere', '<p>The page you’re looking for doesn’t exist or has moved.</p><p><a class="btn primary" href="/">Go to the home page</a></p>') };

export function renderPage(page, ctx) {
  ctx = { ...ctx, siteUrl: esc(ctx.siteUrl), contact: ctx.contact ? esc(ctx.contact) : '' };
  const title = page.app ? page.title : `${page.title} | %NAME%`;
  const nav = [['/how-it-works', 'How it works'], ['/safety', 'Safety'], ['/faq', 'FAQ']];
  const out = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${title}</title>
${page.path ? `<meta name="description" content="${page.desc}">
<link rel="canonical" href="${ctx.siteUrl}${page.path}">
<meta property="og:type" content="website"><meta property="og:site_name" content="%NAME%">
<meta property="og:title" content="${title}"><meta property="og:description" content="${page.desc}">
<meta property="og:url" content="${ctx.siteUrl}${page.path}"><meta property="og:image" content="${ctx.siteUrl}/share.png">
<meta name="twitter:card" content="summary_large_image">` : '<meta name="robots" content="noindex">'}
<meta name="theme-color" content="#101219">
<link rel="icon" href="/icon.svg" type="image/svg+xml"><link rel="apple-touch-icon" href="/icon-180.png"><link rel="manifest" href="/site.webmanifest">
<link rel="preload" href="/vendor/font/overpass-latin-wght-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/site.css?v=${css}">
${page.app ? `<script defer src="/vendor/react/react.production.min.js"></script>
<script defer src="/vendor/react-dom/react-dom.production.min.js"></script>
<script defer src="/vendor/htm/htm.umd.js"></script>
<script defer src="/socket.io/socket.io.min.js"></script>
<script defer src="/app.js?v=${js}"></script>` : ''}
</head>
<body data-name="%NAME%">
<header class="top"><a class="brand" href="/">${mark}<span>%NAME%</span></a>
<nav aria-label="Main">${nav.map(([h, t]) => `<a href="${h}"${h === page.path ? ' aria-current="page"' : ''}>${t}</a>`).join('')}</nav></header>
${page.body(ctx)}
<footer class="foot"><nav aria-label="Rules and policies"><a href="/guidelines">Community guidelines</a><a href="/terms">Terms of service</a><a href="/privacy">Privacy policy</a></nav></footer>
</body>
</html>`;
  return out.replaceAll('%NAME%', NAME);
}
