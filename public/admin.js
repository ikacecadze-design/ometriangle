const $ = (id) => document.getElementById(id);
let key = sessionStorage.getItem('cn_admin') || '';
async function api(path, body) {
  const r = await fetch('/admin/api/' + path, { method: body ? 'POST' : 'GET', headers: { 'x-admin-key': key, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  const d = await r.json();
  if (!r.ok) throw new Error(d.error);
  return d;
}
// Cells are filled as plain text, so nothing a user typed can run on this page.
function table(el, heads, rows) {
  const row = (tag, cells) => { const tr = document.createElement('tr'); for (const c of cells) { const td = document.createElement(tag); td.append(c); tr.append(td); } return tr; };
  el.replaceChildren(row('th', heads), ...rows.map((r) => row('td', r)));
}
function button(text, path, account) {
  const b = document.createElement('button'); b.className = 'btn'; b.textContent = text;
  b.onclick = async () => { b.disabled = true; try { await api(path, { account }); await load(); } catch (e) { $('msg').textContent = e.message; b.disabled = false; } };
  return b;
}
async function load() {
  $('msg').textContent = '';
  try {
    const d = await api('overview');
    sessionStorage.setItem('cn_admin', key);
    $('login').hidden = true; $('data').hidden = false;
    $('meta').textContent = `People online: ${d.online}. Calls running: ${d.rooms}.` + (d.storage === 'sqlite' ? ' Reports and bans are saved in a local file. On free hosting that file is wiped on every restart.' : '');
    const banned = new Set(d.bans.map((b) => b.account)), when = (t) => new Date(t).toLocaleString();
    table($('reports'), ['When', 'Who', 'University', 'Reason', 'Account', ''], d.reports.map((r) => [when(r.ts), r.nick, r.domain, r.reason, r.reported.slice(0, 8), banned.has(r.reported) ? 'Banned' : button('Ban', 'ban', r.reported)]));
    table($('bans'), ['When', 'Account', 'Reason', ''], d.bans.map((b) => [when(b.ts), b.account.slice(0, 8), b.reason, button('Unban', 'unban', b.account)]));
  } catch (e) { $('msg').textContent = e.message; $('login').hidden = false; $('data').hidden = true; }
}
$('login').onsubmit = (e) => { e.preventDefault(); key = $('key').value; load(); };
$('refresh').onclick = load;
if (key) load();
