import express from 'express';
import http from 'http';
import crypto from 'crypto';
import { Server } from 'socket.io';
import Database from 'better-sqlite3';

const PORT = process.env.PORT || 3000;
const ADMIN_KEY = process.env.ADMIN_KEY || '';
const SIZES = [3, 4];

// ---------- Database: reports, blocks, bans ----------
const db = new Database('ometriangle.db');
db.exec(`
create table if not exists reports(id integer primary key, ts integer, reporter text, reported text, room text, reason text);
create table if not exists blocks(a text, b text, primary key(a,b));
create table if not exists bans(client text primary key, ts integer, reason text);
`);
const blocked = new Map(); // clientId -> Set(clientId), both directions
const addBlock = (a, b) => {
  for (const [x, y] of [[a, b], [b, a]]) {
    if (!blocked.has(x)) blocked.set(x, new Set());
    blocked.get(x).add(y);
  }
};
for (const r of db.prepare('select a,b from blocks').all()) addBlock(r.a, r.b);
const isBanned = (c) => !!db.prepare('select 1 from bans where client=?').get(c);
const isBlockedPair = (a, b) => blocked.get(a)?.has(b);

// ---------- HTTP ----------
const app = express();
app.use(express.json());
app.use(express.static('public'));
app.get('/config', (_req, res) => {
  const iceServers = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];
  if (process.env.TURN_URL) iceServers.push({ urls: process.env.TURN_URL, username: process.env.TURN_USER, credential: process.env.TURN_PASS });
  res.json({ iceServers });
});
const adminOnly = (req, res, next) => {
  const key = String(req.query.key || req.headers['x-admin-key'] || '');
  const ok = ADMIN_KEY && key.length === ADMIN_KEY.length && crypto.timingSafeEqual(Buffer.from(key), Buffer.from(ADMIN_KEY));
  ok ? next() : res.status(401).json({ error: 'unauthorized' });
};
app.get('/admin/api/reports', adminOnly, (_req, res) => res.json({
  reports: db.prepare('select * from reports order by id desc limit 200').all(),
  bans: db.prepare('select * from bans order by ts desc').all(),
  online: users.size,
}));
app.post('/admin/api/ban', adminOnly, (req, res) => {
  const { client, reason = '' } = req.body || {};
  if (!client) return res.status(400).json({ error: 'client required' });
  db.prepare('insert or replace into bans values(?,?,?)').run(client, Date.now(), reason);
  for (const u of users.values()) if (u.clientId === client) { u.socket.emit('banned'); u.socket.disconnect(true); }
  res.json({ ok: true });
});
app.post('/admin/api/unban', adminOnly, (req, res) => {
  db.prepare('delete from bans where client=?').run(req.body?.client);
  res.json({ ok: true });
});
app.get('/admin', (_req, res) => res.sendFile('admin.html', { root: 'public' }));

const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 1e5 });

// ---------- State ----------
const users = new Map();               // socket.id -> user
const queues = { 3: [], 4: [] };       // arrays of socket ids, FIFO
const rooms = new Map();               // roomId -> { size, members: [socketId] }

// Simple per-socket rate limiter: max events per window
function allow(u, key, max, windowMs) {
  const now = Date.now();
  const b = (u.rl[key] ||= { n: 0, t: now });
  if (now - b.t > windowMs) { b.n = 0; b.t = now; }
  return ++b.n <= max;
}
const clean = (s, n) => String(s || '').replace(/[<>]/g, '').trim().slice(0, n);

function removeFromQueue(u) {
  for (const s of SIZES) queues[s] = queues[s].filter((id) => id !== u.id);
  u.queued = null;
}

function leaveRoom(u) {
  if (!u.roomId) return;
  const room = rooms.get(u.roomId);
  u.socket.leave(u.roomId);
  if (room) {
    room.members = room.members.filter((id) => id !== u.id);
    for (const id of room.members) users.get(id)?.socket.emit('peer-left', { id: u.id, remaining: room.members.length - 1 });
    if (room.members.length === 0) rooms.delete(u.roomId);
  }
  u.roomId = null;
}

function tryMatch(size) {
  const q = queues[size];
  while (q.length >= size) {
    // Greedy: pick the first `size` users who haven't blocked each other.
    const group = [];
    for (const id of q) {
      const u = users.get(id);
      if (u && group.every((g) => !isBlockedPair(g.clientId, u.clientId))) group.push(u);
      if (group.length === size) break;
    }
    if (group.length < size) return;
    queues[size] = queues[size].filter((id) => !group.some((g) => g.id === id));
    const roomId = crypto.randomUUID();
    rooms.set(roomId, { size, members: group.map((g) => g.id) });
    group.forEach((u, i) => {
      u.roomId = roomId; u.queued = null;
      u.socket.join(roomId);
      u.socket.emit('matched', {
        roomId, size,
        peers: group.filter((g) => g !== u).map((g) => ({ id: g.id, nick: g.nick, initiate: i < group.indexOf(g) })),
      });
    });
    return tryMatch(size);
  }
}

const broadcastOnline = () => io.emit('online', users.size);
setInterval(broadcastOnline, 10000);

// ---------- Sockets ----------
io.use((socket, next) => {
  const clientId = clean(socket.handshake.auth?.clientId, 64);
  if (!clientId) return next(new Error('missing client id'));
  if (isBanned(clientId)) return next(new Error('banned'));
  socket.data.clientId = clientId;
  next();
});

io.on('connection', (socket) => {
  const u = { id: socket.id, socket, clientId: socket.data.clientId, nick: 'Guest', tags: [], roomId: null, queued: null, rl: {} };
  users.set(socket.id, u);
  broadcastOnline();

  socket.on('join-queue', (p = {}) => {
    if (!allow(u, 'queue', 6, 10000)) return socket.emit('notice', 'Slow down a little, then try again.');
    if (!p.adult) return socket.emit('notice', 'You must confirm you are 18 or older.');
    const size = Number(p.size);
    if (!SIZES.includes(size)) return;
    leaveRoom(u); removeFromQueue(u);
    u.nick = clean(p.nick, 20) || 'Guest';
    u.tags = (Array.isArray(p.tags) ? p.tags : []).slice(0, 5).map((t) => clean(t, 20).toLowerCase()).filter(Boolean);
    u.queued = size;
    queues[size].push(u.id);
    socket.emit('queued', { size });
    tryMatch(size);
  });

  socket.on('leave-queue', () => removeFromQueue(u));
  socket.on('leave-room', () => leaveRoom(u));

  // WebRTC signaling relay — only between members of the same room.
  socket.on('signal', ({ to, data } = {}) => {
    if (!allow(u, 'signal', 200, 10000)) return;
    const room = u.roomId && rooms.get(u.roomId);
    if (!room || !room.members.includes(to)) return;
    users.get(to)?.socket.emit('signal', { from: u.id, data });
  });

  socket.on('chat', (text) => {
    if (!u.roomId) return;
    if (!allow(u, 'chat', 8, 10000)) return socket.emit('notice', 'You are sending messages too quickly.');
    const msg = clean(text, 300);
    if (msg) socket.to(u.roomId).emit('chat', { from: u.id, nick: u.nick, text: msg });
  });

  const peerInRoom = (id) => {
    const room = u.roomId && rooms.get(u.roomId);
    return room && room.members.includes(id) && id !== u.id ? users.get(id) : null;
  };

  socket.on('report', ({ peerId, reason } = {}) => {
    if (!allow(u, 'report', 5, 60000)) return socket.emit('notice', 'Too many reports in a short time.');
    const peer = peerInRoom(peerId);
    if (!peer) return;
    db.prepare('insert into reports(ts,reporter,reported,room,reason) values(?,?,?,?,?)')
      .run(Date.now(), u.clientId, peer.clientId, u.roomId, clean(reason, 200) || 'unspecified');
    // Auto-ban after repeated reports from distinct people (tune for your community).
    const n = db.prepare('select count(distinct reporter) c from reports where reported=?').get(peer.clientId).c;
    if (n >= 5) { db.prepare('insert or replace into bans values(?,?,?)').run(peer.clientId, Date.now(), 'auto: 5 reporters'); peer.socket.emit('banned'); peer.socket.disconnect(true); }
    socket.emit('notice', 'Report sent. Thank you.');
  });

  socket.on('block', ({ peerId } = {}) => {
    if (!allow(u, 'block', 20, 60000)) return;
    const peer = peerInRoom(peerId);
    if (!peer) return;
    addBlock(u.clientId, peer.clientId);
    db.prepare('insert or ignore into blocks values(?,?)').run(u.clientId, peer.clientId);
    socket.emit('notice', 'Blocked. You will not be matched with them again.');
  });

  socket.on('disconnect', () => {
    removeFromQueue(u); leaveRoom(u); users.delete(socket.id); broadcastOnline();
  });
});

server.listen(PORT, () => console.log(`Ometriangle running on http://localhost:${PORT}`));
