/* The app: sign-in, camera check, waiting and the call. */
const { useState, useEffect, useRef } = React;
const NAME = document.body.dataset.name;
const html = htm.bind(React.createElement);
const COLORS = ['p1', 'p2', 'p3'];
const store = {
  get: (k, d = '') => { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};

// ---------- One call connection to one other person ----------
// Repairs itself: if the route breaks, for example when a phone moves from Wi-Fi to
// mobile data, it looks for a new route without ending the call.
class Link {
  constructor({ id, initiate, room, size, ice, relayOnly, stream, send, onChange }) {
    Object.assign(this, { id, initiate, room, size, send, onChange });
    this.polite = !initiate; this.waiting = []; this.repairs = 0; this.since = Date.now(); this.last = {};
    this.chain = Promise.resolve();
    const pc = (this.pc = new RTCPeerConnection({ iceServers: ice, iceTransportPolicy: relayOnly ? 'relay' : 'all', bundlePolicy: 'max-bundle' }));
    this.media = new MediaStream();
    pc.ontrack = (e) => { this.media.addTrack(e.track); onChange({ stream: this.media }); };
    pc.onicecandidate = (e) => e.candidate && this.tell({ candidate: e.candidate });
    pc.onnegotiationneeded = () => this.offer();
    pc.onconnectionstatechange = () => this.changed();
    for (const kind of ['audio', 'video']) {
      const track = stream.getTracks().find((t) => t.kind === kind);
      if (track) pc.addTrack(track, stream);
      else if (initiate) pc.addTransceiver(kind, { direction: 'recvonly' });
    }
    this.timer = setInterval(() => this.watch(), 2000);
  }
  tell(data) { if (!this.closed) this.send({ to: this.id, roomId: this.room, data }); }
  async offer() {
    // The person who joined second waits for the first offer, so the two don't collide.
    if (this.closed || (!this.initiate && !this.pc.remoteDescription)) return;
    try {
      this.offering = true;
      await this.pc.setLocalDescription();
      this.tell({ sdp: this.pc.localDescription });
    } catch (e) { if (!this.closed) console.warn('offer', e); } finally { this.offering = false; }
  }
  // Messages are handled one at a time and in order.
  receive(data) { return (this.chain = this.chain.then(() => this.handle(data)).catch((e) => { if (!this.closed) console.warn('signal', e); })); }
  async handle({ sdp, candidate }) {
    const pc = this.pc;
    if (this.closed) return;
    if (sdp) {
      const clash = sdp.type === 'offer' && (this.offering || pc.signalingState !== 'stable');
      this.ignoring = clash && !this.polite;
      if (this.ignoring) return;
      if (sdp.type === 'answer' && pc.signalingState !== 'have-local-offer') return;
      await pc.setRemoteDescription(sdp);
      for (const c of this.waiting.splice(0)) await pc.addIceCandidate(c).catch(() => {});
      if (sdp.type === 'offer') { await pc.setLocalDescription(); this.tell({ sdp: pc.localDescription }); }
    } else if (candidate) {
      if (!pc.remoteDescription) this.waiting.push(candidate);
      else await pc.addIceCandidate(candidate).catch((e) => { if (!this.ignoring) console.warn('candidate', e); });
    }
  }
  changed() {
    if (this.closed) return;
    const st = this.pc.connectionState;
    if (st === 'connected') { this.repairs = 0; this.limit(); }
    if ((st === 'connected') !== (this.was === 'connected') || !this.since) this.since = Date.now();
    this.was = st;
    if (st === 'failed') this.repair(); else this.report();
  }
  report() {
    const st = this.pc.connectionState;
    this.onChange({ status: st === 'connected' ? 'connected' : this.repairs > 3 ? 'stuck' : this.repairs || st === 'disconnected' ? 'repairing' : 'connecting' });
  }
  repair() {
    if (this.closed) return;
    this.repairs++; this.since = Date.now();
    this.report();
    if (this.pc.remoteDescription) this.pc.restartIce();
    else if (this.initiate && this.pc.localDescription) this.tell({ sdp: this.pc.localDescription }); // the first offer may have been lost
  }
  watch() {
    const st = this.pc.connectionState;
    if (st === 'connected') return this.measure();
    const patience = st === 'disconnected' ? 4000 : Math.min(10000 + this.repairs * 3000, 20000);
    if (Date.now() - this.since > patience) this.repair();
  }
  // Everyone sends their video once per person, so cap it to suit a normal home connection.
  async limit() {
    const s = this.pc.getSenders().find((x) => x.track?.kind === 'video');
    if (!s) return;
    const p = s.getParameters();
    if (!p.encodings?.length) return;
    p.encodings[0].maxBitrate = this.size === 4 ? 450000 : 700000;
    p.encodings[0].maxFramerate = 24;
    p.degradationPreference = 'maintain-framerate';
    await s.setParameters(p).catch(() => {});
  }
  async measure() {
    let rtt = 0, lost = 0, got = 0;
    try {
      (await this.pc.getStats()).forEach((r) => {
        if (r.type === 'candidate-pair' && r.nominated && r.state === 'succeeded') rtt = r.currentRoundTripTime || 0;
        if (r.type === 'inbound-rtp') { lost += r.packetsLost || 0; got += r.packetsReceived || 0; }
      });
    } catch { return; }
    const dl = Math.max(0, lost - (this.last.lost || 0)), dg = Math.max(0, got - (this.last.got || 0));
    this.last = { lost, got };
    const loss = dl + dg ? dl / (dl + dg) : 0;
    const quality = loss > 0.1 || rtt > 0.6 ? 1 : loss > 0.03 || rtt > 0.3 ? 2 : 3;
    if (!this.closed && quality !== this.quality) this.onChange({ quality: (this.quality = quality) });
  }
  loud() {
    const r = this.pc.getReceivers().find((x) => x.track?.kind === 'audio');
    return (r?.getSynchronizationSources?.()[0]?.audioLevel || 0) > 0.02;
  }
  async swap(track) {
    const tr = this.pc.getTransceivers().find((t) => t.receiver.track?.kind === track.kind);
    if (tr) { await tr.sender.replaceTrack(track).catch((e) => console.warn(e)); if (!/send/.test(tr.direction)) tr.direction = 'sendrecv'; this.limit(); }
  }
  close() { this.closed = true; clearInterval(this.timer); this.pc.close(); }
}

// ---------- Camera and microphone ----------
const VIDEO = { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 24, max: 30 } };
const AUDIO = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
async function openMedia(camId, micId) {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error(`This browser can’t use your camera. If you opened ${NAME} inside another app, such as Instagram or TikTok, open it in Safari or Chrome instead.`);
  const video = { ...VIDEO, ...(camId ? { deviceId: { ideal: camId } } : { facingMode: 'user' }) };
  const audio = { ...AUDIO, ...(micId ? { deviceId: { ideal: micId } } : {}) };
  try { return { stream: await navigator.mediaDevices.getUserMedia({ video, audio }) }; } catch (e) {
    if (e.name === 'NotAllowedError' || e.name === 'SecurityError') throw new Error(`${NAME} needs your camera and microphone. Allow both from the icon in your browser’s address bar, then try again.`);
    try {
      return { stream: await navigator.mediaDevices.getUserMedia({ audio }), warn: e.name === 'NotReadableError'
        ? 'Another app is using your camera. Close it and try again, or join with sound only.'
        : 'We couldn’t find a camera. You can join with sound only.' };
    } catch { throw new Error('We couldn’t find a working microphone. Connect one, or close other apps that use it, then try again.'); }
  }
}

// ---------- Small pieces ----------
const I = {
  mic: 'M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3ZM5 11v1a7 7 0 0 0 14 0v-1M12 19v3',
  cam: 'M4 6h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2ZM16 11l6-4v10l-6-4',
  next: 'M5 5l8 7-8 7M13 5l8 7-8 7', leave: 'M9 4H5v16h4M10 12h11M17 8l4 4-4 4', chat: 'M4 5h16v11H10l-5 4v-4H4Z',
};
const Icon = ({ n, off }) => html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d=${I[n]}/>${off && html`<path d="M3 3l18 18"/>`}</svg>`;

function Video({ stream, muted, onBlocked }) {
  const ref = useRef();
  useEffect(() => {
    const v = ref.current;
    v.muted = !!muted; // React doesn't set this reliably
    if (v.srcObject !== stream) v.srcObject = stream || null;
    if (stream) v.play().catch((e) => { if (e.name === 'NotAllowedError') onBlocked?.(); });
  }, [stream]);
  return html`<video ref=${ref} autoPlay playsInline muted=${muted}></video>`;
}

function Meter({ stream }) {
  const bar = useRef();
  useEffect(() => {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!stream?.getAudioTracks().length || !Ctx) return;
    const ctx = new Ctx(), an = ctx.createAnalyser(), buf = new Uint8Array(512);
    an.fftSize = 512;
    ctx.createMediaStreamSource(stream).connect(an);
    const t = setInterval(() => {
      an.getByteTimeDomainData(buf);
      const peak = buf.reduce((m, v) => Math.max(m, Math.abs(v - 128)), 0) / 128;
      if (bar.current) bar.current.style.transform = `scaleX(${Math.min(1, peak * 1.8)})`;
    }, 80);
    return () => { clearInterval(t); ctx.close(); };
  }, [stream]);
  return html`<div class="meter" aria-hidden="true"><i ref=${bar}></i></div>`;
}

function SignIn({ onDone, onBack, error: outside }) {
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(outside || '');
  const [wait, setWait] = useState(0);
  useEffect(() => { if (wait <= 0) return; const t = setTimeout(() => setWait(wait - 1), 1000); return () => clearTimeout(t); }, [wait]);
  async function post(path, body) {
    setBusy(true); setError('');
    try {
      const r = await fetch('/api/signin/' + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const d = await r.json();
      if (!r.ok) { setError(d.error); return null; }
      return d;
    } catch { setError(`We couldn’t reach ${NAME}. Check your internet connection and try again.`); return null; } finally { setBusy(false); }
  }
  const sendCode = async () => { if (await post('start', { email })) { setSent(true); setCode(''); setWait(45); } };
  const check = async (c) => { if (await post('verify', { email, code: c })) onDone(); };
  const typed = (v) => { const c = v.replace(/\D/g, '').slice(0, 6); setCode(c); if (c.length === 6 && !busy) check(c); };
  if (!sent) return html`<main class="panel"><h1>What’s your university email?</h1>
    <p class="fine">We’ll send a 6-digit code to check that it’s yours. Other people never see your email.</p>
    <form onSubmit=${(e) => { e.preventDefault(); sendCode(); }}>
      <label class="field"><span>University email</span><input type="email" name="email" autoComplete="email" inputMode="email" autoFocus required value=${email} onInput=${(e) => setEmail(e.target.value)} placeholder="you@university.edu"/></label>
      ${error && html`<p class="err" role="alert">${error}</p>`}
      <button class="btn primary big" disabled=${busy}>${busy ? 'Sending…' : 'Send code'}</button></form>
    <div class="row"><button class="btn quiet" onClick=${onBack}>Back</button></div></main>`;
  return html`<main class="panel"><h1>Enter your code</h1>
    <p class="fine">We sent it to <b>${email}</b>. It can take a minute. Check your spam folder too.</p>
    <form onSubmit=${(e) => { e.preventDefault(); check(code); }}>
      <label class="field code"><span>6-digit code</span><input inputMode="numeric" autoComplete="one-time-code" autoFocus value=${code} onInput=${(e) => typed(e.target.value)}/></label>
      ${error && html`<p class="err" role="alert">${error}</p>`}
      <button class="btn primary big" disabled=${busy || code.length < 6}>${busy ? 'Checking…' : 'Sign in'}</button></form>
    <div class="row"><button class="btn quiet" disabled=${busy || wait > 0} onClick=${sendCode}>${wait > 0 ? `Send again in ${wait}s` : 'Send a new code'}</button>
      <button class="btn quiet" onClick=${() => { setSent(false); setError(''); }}>Change email</button></div></main>`;
}

function ReportDialog({ who, onSend, onClose }) {
  const ref = useRef();
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  useEffect(() => { ref.current.showModal(); }, []);
  return html`<dialog ref=${ref} onClose=${onClose} aria-labelledby="rt"><h2 id="rt">Report ${who.nick}</h2>
    <form onSubmit=${(e) => { e.preventDefault(); onSend(note.trim() ? `${reason}: ${note.trim()}` : reason); }}>
      <fieldset class="reasons"><legend class="fine">What happened? They won’t be told who reported them.</legend>
        ${['Nudity or sexual behaviour', 'Bullying, threats or hate', 'Looks under 18', 'Recording people', 'Spam or a scam', 'Something else'].map((r) => html`<label key=${r}><input type="radio" name="reason" required checked=${reason === r} onChange=${() => setReason(r)}/>${r}</label>`)}</fieldset>
      <label class="field"><span>Details (optional)</span><input maxLength="150" value=${note} onInput=${(e) => setNote(e.target.value)}/></label>
      <div class="row"><button type="button" class="btn" onClick=${() => ref.current.close()}>Cancel</button><button class="btn primary">Send report</button></div></form></dialog>`;
}

// ---------- The app ----------
function App({ size, onHome }) {
  const [screen, setScreen] = useState('loading'); // loading, signin, lobby, wait, call, removed
  const [nick, setNick] = useState(store.get('cn_nick'));
  const [tags, setTags] = useState(store.get('cn_tags'));
  const [adult, setAdult] = useState(false);
  const [error, setError] = useState('');
  const [warn, setWarn] = useState('');
  const [local, setLocal] = useState(null);
  const [devices, setDevices] = useState([]);
  const [mic, setMic] = useState(true);
  const [cam, setCam] = useState(true);
  const [online, setOnline] = useState(0);
  const [offline, setOffline] = useState(false);
  const [peers, setPeers] = useState({});
  const [talking, setTalking] = useState({});
  const [msgs, setMsgs] = useState([]);
  const [draft, setDraft] = useState('');
  const [chatOpen, setChatOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const [toast, setToast] = useState('');
  const [banner, setBanner] = useState('');
  const [twice, setTwice] = useState(false);
  const [waitFrom, setWaitFrom] = useState(0);
  const [round, setRound] = useState(null); // { ends, ms }
  const [myVote, setMyVote] = useState(null);
  const [voted, setVoted] = useState(0);
  const [reporting, setReporting] = useState(null);
  const [tapSound, setTapSound] = useState(false);
  const [, tick] = useState(0);
  const S = useRef({ links: {}, blocked: new Set() }).current;
  Object.assign(S, { screen, nick, tags, adult, mic, cam, chatOpen });

  useEffect(() => { if (screen !== 'wait' && !round) return; const t = setInterval(() => tick((n) => n + 1), 500); return () => clearInterval(t); }, [screen, round]);
  const say = (t) => { setToast(t); clearTimeout(S.tt); S.tt = setTimeout(() => setToast(''), 4500); };
  const sys = (text, who) => setMsgs((m) => [...m, { sys: true, text, who }]);
  const patch = (id, v) => setPeers((p) => (p[id] ? { ...p, [id]: { ...p[id], ...v } } : p));
  const go = (s) => { S.screen = s; setScreen(s); };

  // ----- people in the call -----
  const addPeer = (p) => setPeers((all) => {
    const used = Object.values(all).map((x) => x.color);
    return { ...all, [p.id]: { nick: p.nick, media: p.media || { mic: true, cam: true }, status: 'connecting', color: COLORS.find((c) => !used.includes(c)) || 'p3' } };
  });
  function dropPeer(id) {
    S.links[id]?.close(); delete S.links[id];
    setPeers((p) => { const n = { ...p }; delete n[id]; return n; });
    setMyVote((v) => (v === id ? null : v));
  }
  function clearCall() {
    Object.values(S.links).forEach((l) => l.close());
    S.links = {}; S.blocked.clear(); S.room = null;
    setPeers({}); setMsgs([]); setRound(null); setMyVote(null); setVoted(0); setUnread(0); setReporting(null); setTalking({}); setTapSound(false);
  }
  function link(id, initiate) {
    S.links[id]?.close();
    return (S.links[id] = new Link({
      id, initiate, room: S.room, size: S.size, ice: S.ice, relayOnly: S.relayOnly, stream: S.stream,
      send: (m) => S.socket.emit('signal', m), onChange: (v) => patch(id, v),
    }));
  }

  function connect() {
    if (S.socket) { if (!S.socket.connected) S.socket.connect(); return; }
    const socket = (S.socket = io({ reconnectionDelay: 500, reconnectionDelayMax: 4000 }));
    socket.on('connect', () => {
      setOffline(false);
      if (socket.recovered) { Object.values(S.links).forEach((l) => l.pc.connectionState !== 'connected' && l.repair()); return; }
      // The server no longer has our seat, so line up again.
      if (S.screen === 'call') { setBanner('Your connection dropped for too long, so we’re finding you a new group.'); queue(); }
      else if (S.screen === 'wait') queue();
    });
    socket.on('disconnect', () => setOffline(true));
    socket.on('connect_error', (e) => {
      if (e.message === 'signin') { stopEverything(); setError('Please sign in again.'); go('signin'); }
      else if (e.message === 'banned') removed();
      else setOffline(true);
    });
    socket.on('ready', (r) => { S.ice = r.iceServers; S.relayOnly = r.relayOnly; setOnline(r.online); });
    socket.on('online', setOnline);
    socket.on('notice', say);
    socket.on('banned', removed);
    socket.on('queued', (q) => setTwice(q.twice));
    socket.on('queue-refused', (text) => { clearCall(); setError(text); go('lobby'); });
    socket.on('matched', ({ roomId, size: n, peers: list }) => {
      clearCall(); setBanner('');
      S.room = roomId; S.size = n;
      list.forEach((p) => { addPeer(p); link(p.id, p.initiate); });
      sys('You’re in. Say hi!');
      go('call');
      navigator.vibrate?.(60);
    });
    socket.on('peer-joined', (p) => { addPeer(p); link(p.id, false); sys(`${p.nick} joined.`); });
    socket.on('peer-left', ({ id, nick: n, remaining }) => {
      dropPeer(id);
      const wasBlocked = S.blocked.delete(id);
      sys(remaining > 0 ? `${n} left.` : `${n} left. Press Next to find a new group.`, wasBlocked ? null : { id, nick: n });
    });
    socket.on('signal', ({ from, roomId, data }) => {
      if (roomId !== S.room || S.blocked.has(from)) return;
      if (data?.hidden) { S.links[from]?.close(); delete S.links[from]; return patch(from, { status: 'hidden', stream: null }); }
      if (data) S.links[from]?.receive(data);
    });
    socket.on('media', ({ id, media }) => patch(id, { media }));
    socket.on('chat', (m) => {
      if (S.blocked.has(m.from)) return;
      setMsgs((x) => [...x.slice(-199), { ...m, me: m.from === socket.id }]);
      if (!S.chatOpen && m.from !== socket.id) setUnread((n) => n + 1);
    });
    socket.on('vote-start', ({ ms }) => { setRound({ ends: Date.now() + ms, ms }); setMyVote(null); setVoted(0); });
    socket.on('vote-pause', () => { setRound(null); setMyVote(null); setVoted(0); });
    socket.on('vote-progress', (v) => setVoted(v.voted));
    socket.on('vote-result', ({ tally, kickedNick }) => {
      setRound(null); setMyVote(null);
      sys(`Votes: ${tally.map((t) => `${t.nick} ${t.votes}`).join(', ')}. ${kickedNick ? `${kickedNick} was voted out.` : 'Everyone stays, and a new vote starts.'}`);
    });
    socket.on('kicked', () => { setBanner('That group voted for a change. We’re finding you a new one.'); queue(); });
  }

  // ----- camera and microphone -----
  function useStream(stream) {
    S.stream = stream;
    stream.getAudioTracks().forEach((t) => (t.enabled = S.mic));
    stream.getVideoTracks().forEach((t) => (t.enabled = S.cam));
    // If a camera or headset is unplugged, switch to whatever is left.
    stream.getTracks().forEach((t) => (t.onended = () => { if (S.stream === stream) { say('Your camera or microphone was disconnected. Switching to another one.'); camera({}); } }));
    setLocal(stream);
  }
  async function camera({ camId = store.get('cn_cam'), micId = store.get('cn_mic') } = {}) {
    const turn = (S.turn = (S.turn || 0) + 1);
    setError(''); setWarn('');
    const old = S.stream;
    try {
      old?.getTracks().forEach((t) => { t.onended = null; t.stop(); }); // some phones can't open two cameras at once
      const { stream, warn: w } = await openMedia(camId, micId);
      if (turn !== S.turn || S.gone) return stream.getTracks().forEach((t) => t.stop());
      useStream(stream);
      if (w) setWarn(w);
      Object.values(S.links).forEach((l) => stream.getTracks().forEach((t) => l.swap(t)));
      sendMedia();
      setDevices((await navigator.mediaDevices.enumerateDevices()).filter((d) => d.deviceId));
    } catch (e) { if (turn === S.turn) { S.stream = null; setLocal(null); setError(e.message); } }
  }
  const sendMedia = () => S.socket?.connected && S.socket.emit('media', mediaState());
  const mediaState = () => ({ mic: S.mic, cam: S.cam && !!S.stream?.getVideoTracks().length });
  function toggle(kind) {
    const tracks = kind === 'mic' ? S.stream?.getAudioTracks() : S.stream?.getVideoTracks();
    if (!tracks?.length) return say(kind === 'mic' ? 'No microphone found.' : 'No camera found.');
    const on = !S[kind]; S[kind] = on;
    tracks.forEach((t) => (t.enabled = on));
    (kind === 'mic' ? setMic : setCam)(on);
    sendMedia();
  }
  const pick = (kind, id) => { store.set(kind === 'cam' ? 'cn_cam' : 'cn_mic', id); camera(kind === 'cam' ? { camId: id } : { micId: id }); };

  // ----- moving between screens -----
  async function lobby() { setError(''); go('lobby'); connect(); if (!S.stream) await camera(); }
  function start(e) {
    e.preventDefault();
    if (!S.stream) return camera();
    store.set('cn_nick', nick.trim()); store.set('cn_tags', tags);
    setBanner(''); queue();
  }
  function queue() {
    clearCall(); setTwice(false); setWaitFrom(Date.now()); setChatOpen(false); go('wait');
    // If the line is down, the connect handler joins the queue once it's back.
    if (S.socket.connected) S.socket.emit('join-queue', { size, nick: S.nick, adult: S.adult, tags: S.tags.split(','), media: mediaState() });
    else S.socket.connect();
  }
  const cancel = () => { S.socket.emit('leave-queue'); setBanner(''); go('lobby'); };
  function stopEverything() {
    clearCall(); S.turn = (S.turn || 0) + 1;
    S.stream?.getTracks().forEach((t) => { t.onended = null; t.stop(); }); S.stream = null; setLocal(null);
  }
  function leave() { S.gone = true; S.socket?.disconnect(); stopEverything(); onHome(); }
  function removed() { S.socket?.disconnect(); stopEverything(); go('removed'); }
  async function signOut() { await fetch('/api/signout', { method: 'POST' }).catch(() => {}); leave(); }

  // ----- safety -----
  function hide(id) { // stop sending to and showing this person
    if (!peers[id]) return;
    S.socket.emit('signal', { to: id, roomId: S.room, data: { hidden: true } });
    S.blocked.add(id); S.links[id]?.close(); delete S.links[id];
    patch(id, { blocked: true, stream: null });
  }
  const block = (id) => { S.socket.emit('block', { peerId: id }); hide(id); };
  const sendReport = (reason) => { const { id } = reporting; S.socket.emit('report', { peerId: id, reason }); hide(id); setReporting(null); };
  const vote = (id) => { const v = myVote === id ? null : id; setMyVote(v); S.socket.emit('vote', { targetId: v }); };
  function sendChat(e) {
    e.preventDefault();
    const t = draft.trim(); if (!t) return;
    if (!S.socket.connected) return say('You’re offline. Your message wasn’t sent.');
    S.socket.emit('chat', t); setDraft('');
  }

  useEffect(() => {
    fetch('/api/me').then((r) => r.json()).then((me) => (me.signedIn ? lobby() : go('signin'))).catch(() => { setError(`We couldn’t reach ${NAME}. Check your internet connection.`); go('signin'); });
    const bye = () => S.socket?.disconnect();             // closing the tab frees the seat at once
    const back = (e) => e.persisted && location.reload();
    const moved = () => { if (S.socket && !S.socket.connected && S.screen !== 'removed') S.socket.connect(); Object.values(S.links).forEach((l) => l.repair()); }; // network changed
    addEventListener('pagehide', bye); addEventListener('pageshow', back); addEventListener('online', moved);
    return () => { removeEventListener('pagehide', bye); removeEventListener('pageshow', back); removeEventListener('online', moved); };
  }, []);

  // Keep the screen awake and show who is talking during a call.
  useEffect(() => {
    document.body.classList.toggle('in-call', screen === 'call');
    if (screen !== 'call') return;
    let lock, over = false;
    const wake = () => { if (document.visibilityState === 'visible') navigator.wakeLock?.request('screen').then((l) => { if (over) l.release(); else lock = l; }).catch(() => {}); };
    wake(); document.addEventListener('visibilitychange', wake);
    const t = setInterval(() => {
      const now = {}; for (const [id, l] of Object.entries(S.links)) if (l.loud()) now[id] = true;
      setTalking((was) => (Object.keys(was).join() === Object.keys(now).join() ? was : now));
    }, 300);
    return () => { over = true; clearInterval(t); document.removeEventListener('visibilitychange', wake); lock?.release().catch(() => {}); document.body.classList.remove('in-call'); };
  }, [screen]);

  const Toast = toast && html`<div class="toast" role="status">${toast}</div>`;

  if (screen === 'loading') return html`<main class="wait"><p role="status">One moment…</p></main>`;
  if (screen === 'signin') return html`<${SignIn} onDone=${lobby} onBack=${leave} error=${error}/>`;
  if (screen === 'removed') return html`<main class="panel"><h1>This account has been removed</h1><p>Several people reported it, or it broke the <a href="/guidelines">community guidelines</a>. You can’t join calls with this university email.</p></main>`;

  if (screen === 'lobby') {
    const list = (kind) => devices.filter((d) => d.kind === kind);
    const cur = (kind) => local?.getTracks().find((t) => t.kind === kind)?.getSettings().deviceId;
    return html`<main class="lobby"><div>
        <div class="preview">${local?.getVideoTracks().length ? html`<${Video} stream=${local} muted/>` : html`<p class="msg">${warn || (error ? 'Your camera is off.' : 'Allow your camera and microphone when your browser asks.')}</p>`}</div>
        <${Meter} stream=${local}/><p class="fine">Say something. The bar moves when your microphone works.</p>
        <div class="two">${[['cam', 'videoinput', 'video', 'Camera'], ['mic', 'audioinput', 'audio', 'Microphone']].map(([k, kind, t, label]) => list(kind).length > 1 && html`
          <label key=${k} class="field"><span>${label}</span><select value=${cur(t) || ''} onChange=${(e) => pick(k, e.target.value)}>${list(kind).map((d, i) => html`<option key=${d.deviceId} value=${d.deviceId}>${d.label || `${label} ${i + 1}`}</option>`)}</select></label>`)}</div>
      </div>
      <form onSubmit=${start}><h1>Look good?</h1>
        <p class="fine">You’re joining a group of ${size}.</p>
        <label class="field"><span>Nickname (optional)</span><input maxLength="20" value=${nick} onInput=${(e) => setNick(e.target.value)} placeholder="Guest" autoComplete="off"/></label>
        <label class="field"><span>Interests (optional)</span><input maxLength="80" value=${tags} onInput=${(e) => setTags(e.target.value)} placeholder="music, football, films" autoComplete="off"/></label>
        <label class="check"><input type="checkbox" required checked=${adult} onChange=${(e) => setAdult(e.target.checked)}/><span>I’m 18 or older, and I agree to the <a href="/terms" target="_blank">terms</a> and <a href="/guidelines" target="_blank">community guidelines</a>.</span></label>
        ${error && html`<p class="err" role="alert">${error}</p>`}
        ${local ? html`<button class="btn primary big">Find my group</button>` : html`<button type="button" class="btn primary big" onClick=${() => camera()}>Turn on camera</button>`}
        <div class="row"><button type="button" class="btn quiet" onClick=${leave}>Back</button><button type="button" class="btn quiet" onClick=${signOut}>Sign out</button></div>
      </form>${Toast}</main>`;
  }

  if (screen === 'wait') {
    const slow = Date.now() - waitFrom > 40000;
    return html`<main class="wait"><div class="dots" aria-hidden="true">${['you', ...COLORS].slice(0, size).map((c) => html`<i key=${c} class=${c}></i>`)}</div>
      <h1 role="status">${offline ? 'Reconnecting…' : `Looking for ${size - 1} more people`}</h1>
      ${banner && html`<p class="banner">${banner}</p>`}
      <p>${twice ? 'You’re also signed in somewhere else. One account can’t fill two seats, so you won’t be matched with yourself.'
        : slow ? `It’s quiet right now. Keep this page open, or send ${NAME} to a friend and start at the same time.`
        : online > 1 ? `${online} people are on ${NAME} right now.` : 'You’re the first one here.'}</p>
      <div class="row">${slow && html`<button class="btn" onClick=${() => navigator.clipboard?.writeText(location.origin).then(() => say('Link copied.'), () => say(location.origin))}>Copy link</button>`}<button class="btn" onClick=${cancel}>Cancel</button></div>${Toast}</main>`;
  }

  // ----- the call -----
  const ids = Object.keys(peers), total = ids.length + 1;
  const seen = ids.filter((i) => !peers[i].blocked && peers[i].status !== 'hidden');
  const good = seen.filter((i) => peers[i].status === 'connected').length;
  const state = offline ? ['bad', 'Reconnecting…'] : !ids.length ? ['', 'Everyone left'] : good === seen.length ? ['ok', 'Connected'] : ['', 'Connecting…'];
  const left = round ? Math.max(0, round.ends - Date.now()) : 0, secs = Math.ceil(left / 1000);
  const color = (id) => (id === S.socket?.id ? 'you' : peers[id]?.color || 'p3');
  const say2 = { connecting: 'Connecting…', repairing: 'Connection dropped. Trying again…', stuck: 'We can’t reach this person yet. Still trying.', hidden: 'This person isn’t sharing video with you.' };
  return html`<main class="call"><div class="stage">
      <div class="bar"><span class="brand"><span>${NAME}</span></span><span class=${'state ' + state[0]} role="status">${state[1]}</span></div>
      ${round && html`<div class="vote" style=${{ '--left': left / round.ms }}><span>Vote out one person, or skip. ${voted} of ${total} voted.</span><b>${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}</b></div>`}
      <div class=${'tiles n' + Math.max(total, ids.length ? 2 : 1)}>
        ${ids.map((id) => { const p = peers[id]; return p.blocked
          ? html`<section key=${id} class=${'tile ' + p.color}><div class="cover">You blocked ${p.nick}</div>${round && html`<div class="acts"><button class="chip voteout" aria-pressed=${myVote === id} onClick=${() => vote(id)}>${myVote === id ? 'Voted' : 'Vote out'}</button></div>`}</section>`
          : html`<section key=${id} class=${`tile ${p.color} ${talking[id] ? 'talking' : ''}`} aria-label=${p.nick}>
              ${p.stream && html`<${Video} stream=${p.stream} onBlocked=${() => setTapSound(true)}/>`}
              ${(p.status !== 'connected' || !p.media.cam) && html`<div class="cover"><span class="avatar">${p.nick[0].toUpperCase()}</span>${p.status !== 'connected' ? say2[p.status] : 'Camera off'}</div>`}
              <div class="acts">${round && html`<button class="chip voteout" aria-pressed=${myVote === id} onClick=${() => vote(id)}>${myVote === id ? 'Voted' : 'Vote out'}</button>`}
                <button class="chip" onClick=${() => setReporting({ id, nick: p.nick })}>Report</button><button class="chip" onClick=${() => block(id)}>Block</button></div>
              <div class="name"><span>${p.nick}</span>${!p.media.mic && html`<${Icon} n="mic" off/>`}${p.status === 'connected' && p.quality && html`<i class=${'sig q' + p.quality} title=${['', 'Weak connection', 'Okay connection', 'Good connection'][p.quality]}><i></i><i></i><i></i></i>`}</div>
            </section>`; })}
        <section class="tile self you" aria-label="You">${local && html`<${Video} stream=${local} muted/>`}
          ${(!cam || !local?.getVideoTracks().length) && html`<div class="cover"><span class="avatar">${(nick.trim() || 'Y')[0].toUpperCase()}</span>Your camera is off</div>`}
          <div class="name"><span>${nick.trim() || 'You'}${nick.trim() && ' (you)'}</span>${!mic && html`<${Icon} n="mic" off/>`}</div></section>
      </div>
      <div class="ctls">
        <button class=${'ctl' + (mic ? '' : ' off')} aria-pressed=${!mic} onClick=${() => toggle('mic')}><${Icon} n="mic" off=${!mic}/><span class="t">${mic ? 'Mute' : 'Unmute'}</span></button>
        <button class=${'ctl' + (cam ? '' : ' off')} aria-pressed=${!cam} onClick=${() => toggle('cam')}><${Icon} n="cam" off=${!cam}/><span class="t">${cam ? 'Stop video' : 'Start video'}</span></button>
        <button class="ctl next" onClick=${() => { setBanner(''); queue(); }}><span class="t">Next</span><${Icon} n="next"/></button>
        <button class="ctl chatbtn" aria-expanded=${chatOpen} onClick=${() => { setChatOpen(!chatOpen); setUnread(0); }}><${Icon} n="chat"/><span class="t">Chat</span>${unread > 0 && html`<em>${unread}</em>`}</button>
        <button class="ctl leave" onClick=${leave}><${Icon} n="leave"/><span class="t">Leave</span></button>
      </div></div>
    <aside class=${'chat' + (chatOpen ? ' open' : '')} aria-label="Text chat">
      <${Log} msgs=${msgs} color=${color} onReport=${setReporting}/>
      <form onSubmit=${sendChat}><input value=${draft} onInput=${(e) => setDraft(e.target.value)} maxLength="300" placeholder="Message the group" aria-label="Message the group" autoComplete="off"/><button class="btn primary">Send</button></form></aside>
    ${tapSound && html`<div class="toast"><button class="btn" onClick=${() => { document.querySelectorAll('.tile video').forEach((v) => v.play().catch(() => {})); setTapSound(false); }}>Tap to hear everyone</button></div>`}
    ${reporting && html`<${ReportDialog} who=${reporting} onSend=${sendReport} onClose=${() => setReporting(null)}/>`}${Toast}</main>`;
}

function Log({ msgs, color, onReport }) {
  const ref = useRef();
  useEffect(() => { ref.current.scrollTop = ref.current.scrollHeight; }, [msgs]);
  return html`<div class="log" ref=${ref} role="log">${msgs.map((m, i) => (m.sys
    ? html`<div key=${i} class="sys">${m.text}${m.who && html` <button onClick=${() => onReport(m.who)}>Report ${m.who.nick}</button>`}</div>`
    : html`<div key=${i} class=${'m ' + color(m.from)}><b>${m.me ? 'You' : m.nick}</b>${m.text}</div>`))}</div>`;
}

// ---------- Home page ----------
const home = document.getElementById('home'), mount = document.getElementById('app'), sizes = [...document.querySelectorAll('.sizes button')];
let size = store.get('cn_size') === '4' ? 4 : 3, tree;
function choose(n, focus) {
  size = n; store.set('cn_size', n);
  document.getElementById('map').dataset.size = n;
  sizes.forEach((b) => { const on = Number(b.dataset.size) === n; b.setAttribute('aria-checked', on); b.tabIndex = on ? 0 : -1; if (on && focus) b.focus(); });
}
choose(size);
sizes.forEach((b) => {
  b.onclick = () => choose(Number(b.dataset.size));
  b.onkeydown = (e) => { if (/^Arrow/.test(e.key)) { e.preventDefault(); choose(size === 3 ? 4 : 3, true); } };
});
function showHome() {
  tree?.unmount(); tree = null;
  mount.hidden = true; home.hidden = false; document.body.classList.remove('in-app', 'in-call');
  document.getElementById('start').focus();
}
document.getElementById('start').onclick = () => {
  home.hidden = true; mount.hidden = false; document.body.classList.add('in-app'); scrollTo(0, 0);
  tree = ReactDOM.createRoot(mount);
  tree.render(html`<${App} size=${size} onHome=${showHome}/>`);
};
