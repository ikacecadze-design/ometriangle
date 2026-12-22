// Saves reports, blocks and bans.
// With DATABASE_URL set it uses Postgres (keeps data across restarts on free hosting).
// Without it, it uses a local SQLite file, which is fine on your own computer.
import crypto from 'crypto';

const SCHEMA = [
  'create table if not exists settings(name text primary key, value text)',
  'create table if not exists cn_reports(id text primary key, ts bigint, reporter text, reported text, nick text, domain text, room text, reason text)',
  'create table if not exists cn_blocks(a text, b text, primary key(a,b))',
  'create table if not exists cn_bans(account text primary key, ts bigint, reason text)',
];

async function connect() {
  if (process.env.DATABASE_URL) {
    const { default: pg } = await import('pg');
    const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 4 });
    pool.on('error', (e) => console.error('Database connection dropped, will reconnect:', e.message));
    return {
      kind: 'postgres',
      async run(sql, params = []) {
        let i = 0;
        const { rows } = await pool.query(sql.replace(/\?/g, () => '$' + ++i), params);
        return rows;
      },
    };
  }
  const { default: Database } = await import('better-sqlite3');
  const db = new Database(process.env.DB_PATH || 'triangle.db');
  return {
    kind: 'sqlite',
    async run(sql, params = []) {
      const st = db.prepare(sql);
      return st.reader ? st.all(...params) : (st.run(...params), []);
    },
  };
}

export async function openStore() {
  const db = await connect();
  for (const s of SCHEMA) await db.run(s);

  // A random secret, made once, that signs sign-in cookies and scrambles email addresses.
  await db.run('insert into settings values(?,?) on conflict do nothing', ['secret', crypto.randomBytes(32).toString('hex')]);
  const secret = (await db.run('select value from settings where name=?', ['secret']))[0].value;

  const bans = new Map((await db.run('select * from cn_bans')).map((b) => [b.account, { ...b, ts: Number(b.ts) }]));
  const blocks = new Set();
  const pair = (a, b) => [a, b].sort().join('|');
  for (const r of await db.run('select a,b from cn_blocks')) blocks.add(pair(r.a, r.b));

  return {
    kind: db.kind,
    secret,
    isBanned: (a) => bans.has(a),
    bans: () => [...bans.values()].sort((x, y) => y.ts - x.ts),
    async ban(account, reason) {
      const b = { account, ts: Date.now(), reason };
      bans.set(account, b); // takes effect at once, even if the database is slow
      await db.run('insert into cn_bans values(?,?,?) on conflict(account) do update set ts=excluded.ts, reason=excluded.reason', [account, b.ts, reason]);
    },
    async unban(account) {
      // Old reports are cleared too, otherwise the next single report would ban them again.
      await db.run('delete from cn_reports where reported=?', [account]);
      await db.run('delete from cn_bans where account=?', [account]);
      bans.delete(account);
    },
    isBlocked: (a, b) => blocks.has(pair(a, b)),
    async block(a, b) {
      blocks.add(pair(a, b));
      await db.run('insert into cn_blocks values(?,?) on conflict do nothing', [a, b]);
    },
    // Saves a report and returns how many different people have reported this account.
    async report(r) {
      await db.run('insert into cn_reports values(?,?,?,?,?,?,?,?)',
        [crypto.randomUUID(), Date.now(), r.reporter, r.reported, r.nick, r.domain, r.room, r.reason]);
      const [{ n }] = await db.run('select count(distinct reporter) as n from cn_reports where reported=?', [r.reported]);
      return Number(n);
    },
    reports: async () => (await db.run('select * from cn_reports order by ts desc limit 200')).map((r) => ({ ...r, ts: Number(r.ts) })),
  };
}
