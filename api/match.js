// Head to head sessions and the Daily Brawl. One endpoint, POST /api/match, body { op, key, code, ... }.
//
// Storage is Postgres (Neon). Each session has a row in wf_sessions and its data in wf_fields, by field name:
//   meta        { created }
//   p:<id>      { name, joined, left? }          a player
//   r:<n>       { dice, startAt, secs }          a round, letters included
//   d:<n>:<id>  a draft board, saved during the round in case the phone drops out
//   s:<n>:<id>  a finished board
// The Daily Brawl has a row per day in wf_days (its letters) and a row per player per day in wf_plays.
// Separate rows mean two players writing at the same moment never overwrite each other.
// A player's id is a hash of a secret key that stays on their phone, so there are no accounts.
const { createHash, randomInt } = require('crypto');

const N = 11, PER_LETTER = 2, PER_UNUSED = -1; // same as src/index.src.html
const DICE = ['AAEEOI','AEIOUE','AEEIOY','AAIOUE','EENRST','AINRST','LNRSTO','DLNRTS',
              'DGHLTE','BCMPDG','BFHPWY','CKMVLR','HTNSCP','JQXZKV','*ENRST'];
const TIMERS = [30, 60, 90, 120, 180], LEAD = 6000, GRACE = 8000;
const DAY_SECS = 60, DAY_LEAD = 4000, DAY_ZONE = 'America/New_York', DAY_TOP = 50; // the day changes at midnight in this zone
const MAX_PLAYERS = 12, MAX_ROUNDS = 100, SHOW_ROUNDS = 10, DAYS = 30;
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

let words;
function dict() {
  if (!words) { words = new Set(); let p = ''; for (const m of require('./_dict.js').matchAll(/([A-Z])([a-z]*)/g)) words.add(p = p.slice(0, m[1].charCodeAt(0) - 65) + m[2]); }
  return words;
}
const fail = (status, error) => Object.assign(new Error(error), { status });
const hash = s => createHash('sha256').update(s).digest('hex');

// The tables are made on first use, so there is nothing to set up by hand.
const TABLES = [
  'CREATE TABLE IF NOT EXISTS wf_sessions (code text PRIMARY KEY, used timestamptz NOT NULL DEFAULT now())',
  'CREATE TABLE IF NOT EXISTS wf_fields (code text NOT NULL REFERENCES wf_sessions ON DELETE CASCADE, field text NOT NULL, value text NOT NULL, PRIMARY KEY (code, field))',
  'CREATE TABLE IF NOT EXISTS wf_limits (who text PRIMARY KEY, n int NOT NULL, until timestamptz NOT NULL)',
  'CREATE TABLE IF NOT EXISTS wf_days (day text PRIMARY KEY, dice text NOT NULL)',
  'CREATE TABLE IF NOT EXISTS wf_plays (day text NOT NULL, who text NOT NULL, name text NOT NULL, started bigint NOT NULL, done boolean NOT NULL DEFAULT false, score int, result text, PRIMARY KEY (day, who))',
  'CREATE TABLE IF NOT EXISTS wf_events (at timestamptz NOT NULL, event text NOT NULL, who text NOT NULL, session text)',
  'CREATE INDEX IF NOT EXISTS wf_events_at ON wf_events (at)',
];
let sql;
// Runs [text, params] queries in one transaction and returns the rows of each.
async function db(...queries) {
  if (!sql) {
    // Vercel may add a prefix to the name, so accept any variable that ends this way.
    const names = Object.keys(process.env).filter(k => /(^|_)(DATABASE_URL|POSTGRES_URL)$/.test(k) && /^postgres(ql)?:/.test(process.env[k])).sort((a, b) => a.length - b.length);
    if (!names.length) throw fail(503, 'setup');
    sql = require('@neondatabase/serverless').neon(process.env[names.includes('DATABASE_URL') ? 'DATABASE_URL' : names[0]]);
  }
  const go = list => sql.transaction(list.map(([text, params = []]) => sql.query(text, params)));
  try { return await go(queries); }
  catch (e) {
    if (e.code !== '42P01') throw e; // anything but "table does not exist"
    await go(TABLES.map(t => [t])).catch(e => { if (!['23505', '42P07'].includes(e.code)) throw e; }); // another request made them first
    return go(queries);
  }
}
// ---- usage tracking, read by stats.js ----
// Keeps only the event, the time, the hashed player id and a hash of the session code. Never nicknames, IP addresses, letters or boards.
// Events: create, join, start, finish (head to head), day-start, day-invited (a first try opened from a shared link), day-finish.
// It runs after the reply has been sent, and nothing it does can fail a request.
const TRACK_DAYS = 180;
function track(event, who, s, code) {
  try {
    const at = new Date().toISOString(), session = s ? hash(code + ':' + s.meta.created).slice(0, 16) : null; // created: codes can be reused later
    const job = db([`DELETE FROM wf_events WHERE at < now() - interval '${TRACK_DAYS} days'`],
      ['INSERT INTO wf_events (at, event, who, session) VALUES ($1, $2, $3, $4)', [at, event, who, session]]).catch(e => console.error('tracking', e.message));
    require('@vercel/functions').waitUntil(job); // lets it finish after the reply
  } catch (e) { console.error('tracking', e.message); }
}
const LIVE = `used > now() - interval '${DAYS} days'`;
const put = (code, field, value) => ['INSERT INTO wf_fields VALUES ($1, $2, $3) ON CONFLICT (code, field) DO UPDATE SET value = EXCLUDED.value', [code, field, JSON.stringify(value)]];
const putOnce = (code, field, value) => ['INSERT INTO wf_fields VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [code, field, JSON.stringify(value)]];
const touch = code => ['UPDATE wf_sessions SET used = now() WHERE code = $1', [code]];
const all = code => [`SELECT field, value FROM wf_fields JOIN wf_sessions USING (code) WHERE code = $1 AND ${LIVE}`, [code]];

// board: [[dieId, row, col, wildLetter]]. Same steps as score() in the page.
function scoreBoard(dice, board) {
  if (!Array.isArray(board) || board.length > dice.length) throw fail(400, 'bad board');
  const ids = new Set(), grid = new Map(), on = [];
  for (const x of board) {
    if (!Array.isArray(x)) throw fail(400, 'bad board');
    const [id, r, c, as] = x;
    if (![id, r, c].every(Number.isInteger) || id < 0 || id >= dice.length || r < 0 || c < 0 || r >= N || c >= N || ids.has(id) || grid.has(r * N + c)) throw fail(400, 'bad board');
    const wild = dice[id] === '*';
    if (wild && !/^[A-Z]$/.test(as)) throw fail(400, 'bad board');
    const d = { id, r, c, l: wild ? as : dice[id], wild };
    ids.add(id); grid.set(r * N + c, d); on.push(d);
  }
  on.sort((a, b) => a.id - b.id);
  const at = (r, c) => r >= 0 && c >= 0 && r < N && c < N ? grid.get(r * N + c) : undefined;
  const left = new Set(on); let group = [];
  while (left.size) {
    const q = [left.values().next().value]; left.delete(q[0]);
    for (const d of q) for (const [a, b] of [[0, 1], [1, 0], [0, -1], [-1, 0]]) { const n = at(d.r + a, d.c + b); if (left.delete(n)) q.push(n); }
    if (q.length > group.length) group = q;
  }
  const good = [], bad = [], used = new Set();
  for (const d of group) for (const [a, b] of [[0, 1], [1, 0]]) {
    if (at(d.r - a, d.c - b)) continue;
    const run = [d]; let n; while (n = at(d.r + a * run.length, d.c + b * run.length)) run.push(n);
    if (run.length < 2) continue;
    const w = run.map(x => x.l).join('');
    if (dict().has(w.toLowerCase())) { good.push([w, run.length * PER_LETTER]); run.forEach(x => used.add(x)); } else bad.push(w);
  }
  const un = dice.length - used.size;
  return { s: good.reduce((t, w) => t + w[1], 0) + un * PER_UNUSED, un, words: good, bad,
    board: on.map(d => [d.r, d.c, d.l, !used.has(d) ? 'x' : d.wild ? 'w' : '']) };
}

function parse(rows) {
  const s = { meta: null, players: {}, rounds: [], drafts: {}, subs: {} };
  for (const { field, value } of rows) {
    const [kind, a, b] = field.split(':'), v = JSON.parse(value);
    if (kind === 'meta') s.meta = v;
    else if (kind === 'p') s.players[a] = v;
    else if (kind === 'r') s.rounds.push({ n: +a, ...v });
    else if (kind === 'd') s.drafts[a + ':' + b] = v;
    else if (kind === 's') s.subs[a + ':' + b] = v;
  }
  s.rounds.sort((a, b) => a.n - b.n);
  const now = Date.now();
  for (const r of s.rounds) {
    r.end = r.startAt + r.secs * 1000;
    r.ids = Object.keys(s.players).filter(id => { const p = s.players[id]; return p.joined < r.startAt && (!p.left || p.left > r.startAt) || s.subs[r.n + ':' + id]; });
    const waiting = r.ids.filter(id => !s.players[id].left && !s.subs[r.n + ':' + id]);
    r.closed = now > r.end + GRACE || now > r.startAt && !waiting.length;
  }
  return s;
}

// What one player is allowed to see: nobody's result but their own until the round closes.
function view(code, s, me) {
  const table = Object.fromEntries(Object.entries(s.players).map(([id, p]) => [id, { id, name: p.name, left: !!p.left, wins: 0, points: 0, played: 0 }]));
  const rounds = s.rounds.map(r => {
    const results = r.ids.map(id => {
      const k = r.n + ':' + id, done = !!s.subs[k], x = s.subs[k] || (r.closed ? s.drafts[k] : null);
      return { id, done, ...(x && (r.closed || id === me) ? { s: x.s, un: x.un, words: x.words, bad: x.bad, board: x.board } : {}) };
    });
    if (r.closed) {
      const got = results.filter(x => x.s != null), top = Math.max(...got.map(x => x.s));
      for (const x of got) { const t = table[x.id]; t.played++; t.points += x.s; if (got.length > 1 && x.s === top) { x.won = true; t.wins++; } }
      results.sort((a, b) => (b.s ?? -1e9) - (a.s ?? -1e9));
    }
    const live = !r.closed && r.ids.includes(me) && !s.subs[r.n + ':' + me];
    return { n: r.n, secs: r.secs, startAt: r.startAt, end: r.end, closed: r.closed, results, ...(live ? { dice: r.dice, draft: s.drafts[r.n + ':' + me]?.raw || [] } : {}) };
  });
  return { now: Date.now(), code, me, last: rounds.length, rounds: rounds.slice(-SHOW_ROUNDS).reverse(),
    players: Object.values(table).sort((a, b) => b.wins - a.wins || b.points - a.points) };
}

async function limit(req, what, max) {
  const ip = String(req.headers['x-real-ip'] || req.headers['x-forwarded-for'] || '').split(',')[0];
  const [, [{ n }]] = await db(['DELETE FROM wf_limits WHERE until < now()'],
    ["INSERT INTO wf_limits VALUES ($1, 1, now() + interval '1 hour') ON CONFLICT (who) DO UPDATE SET n = wf_limits.n + 1 RETURNING n", [`${what}:${hash(ip).slice(0, 16)}`]]);
  if (n > max) throw fail(429, 'Too many tries. Wait a while and try again.');
}

// ---- Daily Brawl ----
// Everyone gets the same letters and one try a day. The letters are random and picked on the day, so nobody can work them out early.
const dayOf = t => new Intl.DateTimeFormat('sv-SE', { timeZone: DAY_ZONE }).format(t); // YYYY-MM-DD
const dayBefore = (day, n = 1) => new Date(Date.parse(day) - n * 864e5).toISOString().slice(0, 10);
function dayEnds(now) { // the moment the date changes, found by halving so clock changes don't matter
  const day = dayOf(now); let lo = now, hi = now + 26 * 36e5;
  while (hi - lo > 500) { const mid = (lo + hi) / 2; if (dayOf(mid) === day) lo = mid; else hi = mid; }
  return Math.round(hi);
}
// A try counts once it is handed in, or once its time is up (then the last saved board counts).
const DAY_OPEN = DAY_LEAD + DAY_SECS * 1000 + GRACE;
const RANKED = 'SELECT who, name, score, result, (RANK() OVER (ORDER BY score DESC))::int AS place, (COUNT(*) OVER ())::int AS total FROM wf_plays WHERE day = $1 AND score IS NOT NULL AND (done OR started < $2::bigint)';

async function dayView(day, me) {
  const now = Date.now(), over = now - DAY_OPEN;
  const [[play], [letters], top, champs] = await db(
    ['SELECT * FROM wf_plays WHERE day = $1 AND who = $2', [day, me]],
    ['SELECT dice FROM wf_days WHERE day = $1', [day]],
    [`SELECT who, name, score, place, total FROM (${RANKED}) q WHERE place <= ${DAY_TOP} OR who = $3 ORDER BY (who = $3) DESC, place, name LIMIT ${DAY_TOP + 1}`, [day, over, me]],
    [`SELECT name, score, result, total FROM (${RANKED}) q WHERE place = 1 ORDER BY name LIMIT 3`, [dayBefore(day), over]]);
  let mine = null;
  if (play) {
    const startAt = Number(play.started) + DAY_LEAD, end = startAt + DAY_SECS * 1000, x = play.result && JSON.parse(play.result);
    if (play.done || now > end + GRACE) mine = x ? { s: x.s, un: x.un, words: x.words, bad: x.bad, board: x.board } : { missed: true };
    else mine = { live: true, secs: DAY_SECS, startAt, end, dice: JSON.parse(letters.dice), draft: x?.raw || [] };
  }
  return { now, day, today: day === dayOf(now), ends: dayEnds(now), mine, total: top[0]?.total || 0,
    top: top.sort((a, b) => a.place - b.place || (a.name < b.name ? -1 : 1)).map(p => ({ name: p.name, s: p.score, place: p.place, ...(p.who === me ? { you: true } : {}) })),
    // Nobody's board is sent on the day itself, so it can't be copied. Yesterday's winning board is sent only to players who have had today's try.
    champs: champs.map(p => { const x = JSON.parse(p.result); return { name: p.name, s: x.s, of: p.total, ...(mine && !mine.live ? { un: x.un, words: x.words, board: x.board } : {}) }; }) };
}

const throwDice = () => {
  const dice = DICE.map(f => f[randomInt(6)]);
  for (let i = dice.length - 1; i; i--) { const j = randomInt(i + 1); [dice[i], dice[j]] = [dice[j], dice[i]]; }
  return dice;
};

async function runDay(req, b, me, clean) {
  if (b.op === 'day') return dayView(dayOf(Date.now()), me);
  if (b.op === 'day-start') {
    const name = clean(); await limit(req, 'day', 60);
    const now = Date.now(), day = dayOf(now), old = dayBefore(day, DAYS);
    const [, , , fresh] = await db(['DELETE FROM wf_plays WHERE day < $1', [old]], ['DELETE FROM wf_days WHERE day < $1', [old]],
      ['INSERT INTO wf_days VALUES ($1, $2) ON CONFLICT DO NOTHING', [day, JSON.stringify(throwDice())]],
      ['INSERT INTO wf_plays (day, who, name, started) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING RETURNING who', [day, me, name, now]]);
    const v = await dayView(day, me);
    if (fresh.length) track(b.invited === true ? 'day-invited' : 'day-start', me);
    return v;
  }
  // day-save: a board saved during the round, or the finished one. The day is sent because a round can run past midnight.
  const day = String(b.day ?? '');
  const [[play]] = await db(['SELECT started, done, dice FROM wf_plays JOIN wf_days USING (day) WHERE day = $1 AND who = $2', [day, me]]);
  if (!play) throw fail(409, "You haven't started this one.");
  const now = Date.now(), started = Number(play.started);
  if (now < started + DAY_LEAD) throw fail(409, 'The round has not started.');
  if (!play.done && now <= started + DAY_OPEN) {
    const x = scoreBoard(JSON.parse(play.dice), b.board);
    if (!b.final) x.raw = b.board.map(([i, r, c, as]) => [i, r, c, typeof as === 'string' ? as.slice(0, 1) : '']);
    const [saved] = await db(['UPDATE wf_plays SET score = $3, result = $4, done = $5 WHERE day = $1 AND who = $2 AND NOT done RETURNING who', [day, me, x.s, JSON.stringify(x), !!b.final]]);
    if (b.final && saved.length) track('day-finish', me);
  }
  return b.final ? dayView(day, me) : { now: Date.now(), ok: true };
}

async function run(req) {
  const b = req.body && typeof req.body === 'object' ? req.body : {};
  if (typeof b.key !== 'string' || b.key.length < 20 || b.key.length > 100) throw fail(400, 'bad key');
  const me = hash(b.key).slice(0, 12);
  const clean = () => {
    const name = String(b.name ?? '').normalize('NFC').replace(/[\p{C}\p{Z}]+/gu, ' ').trim();
    if (!name || [...name].length > 16) throw fail(400, 'Pick a nickname of 1 to 16 characters.');
    return name;
  };

  if (['day', 'day-start', 'day-save'].includes(b.op)) return runDay(req, b, me, clean);

  if (b.op === 'create') {
    const name = clean(); await limit(req, 'create', 30);
    for (let i = 0; i < 5; i++) {
      const code = Array.from({ length: 6 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
      const [, made] = await db([`DELETE FROM wf_sessions WHERE NOT (${LIVE})`], ['INSERT INTO wf_sessions (code) VALUES ($1) ON CONFLICT DO NOTHING RETURNING code', [code]]);
      if (!made.length) continue;
      const rows = (await db(put(code, 'meta', { created: Date.now() }), put(code, 'p:' + me, { name, joined: Date.now() }), all(code))).at(-1);
      const s = parse(rows), v = view(code, s, me);
      track('create', me, s, code);
      return v;
    }
    throw new Error('No free code');
  }

  const code = String(b.code ?? '').toUpperCase();
  if (!/^[A-Z0-9]{6}$/.test(code)) throw fail(404, 'No session has that code. Check it and try again.');
  if (b.op === 'join') await limit(req, 'join', 120);
  const s = parse((await db(all(code)))[0]);
  if (!s.meta) throw fail(404, 'That session has ended or the code is wrong.');
  const write = async query => view(code, parse((await db(query, touch(code), all(code))).at(-1)), me);
  const mine = s.players[me];

  if (b.op === 'join') {
    const name = clean();
    if (Object.entries(s.players).some(([id, p]) => id !== me && !p.left && p.name.toLowerCase() === name.toLowerCase())) throw fail(409, 'Someone here already has that nickname. Try another.');
    if (!mine && Object.keys(s.players).length >= MAX_PLAYERS) throw fail(409, `This session is full (${MAX_PLAYERS} players).`);
    const v = await write(put(code, 'p:' + me, { name, joined: mine && !mine.left ? mine.joined : Date.now() }));
    if (!mine) track('join', me, s, code);
    return v;
  }
  if (!mine || mine.left) throw fail(403, 'join');
  if (b.op === 'state') return view(code, s, me);
  if (b.op === 'leave') return write(put(code, 'p:' + me, { ...mine, left: Date.now() }));

  const last = s.rounds.at(-1);
  if (b.op === 'start') {
    if ((last?.n || 0) !== b.after || last && !last.closed) return view(code, s, me); // someone else started it first
    if (Object.values(s.players).filter(p => !p.left).length < 2) throw fail(409, 'You need at least two players.');
    if (!TIMERS.includes(b.secs)) throw fail(400, 'bad timer');
    if (b.after >= MAX_ROUNDS) throw fail(409, `This session has played ${MAX_ROUNDS} rounds. Start a new one.`);
    const startAt = Date.now() + LEAD, v = await write(putOnce(code, 'r:' + (b.after + 1), { dice: throwDice(), secs: b.secs, startAt }));
    if (v.rounds[0].startAt === startAt) track('start', me, s, code); // not when someone else's start got in first
    return v;
  }
  if (b.op === 'submit') {
    const r = s.rounds.find(r => r.n === b.n), now = Date.now();
    if (!r || !r.ids.includes(me)) throw fail(409, 'You are not in this round.');
    if (s.subs[r.n + ':' + me]) return view(code, s, me);
    if (now < r.startAt) throw fail(409, 'The round has not started.');
    if (r.closed) return view(code, s, me);
    const x = scoreBoard(r.dice, b.board);
    if (!b.final) { await db(put(code, `d:${r.n}:${me}`, { ...x, raw: b.board.map(([i, r, c, as]) => [i, r, c, typeof as === 'string' ? as.slice(0, 1) : '']) })); return { now: Date.now(), ok: true }; }
    const v = await write(putOnce(code, `s:${r.n}:${me}`, x));
    track('finish', me, s, code);
    return v;
  }
  throw fail(400, 'bad op');
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  try { res.status(200).json(await run(req)); }
  catch (e) {
    if (!e.status) console.error(e);
    res.status(e.status || 500).json({ error: e.status ? e.message : 'Something went wrong. Try again.', now: Date.now() });
  }
};
module.exports.scoreBoard = scoreBoard;
