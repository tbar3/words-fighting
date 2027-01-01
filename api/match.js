// Head to head sessions. One endpoint, POST /api/match, body { op, key, code, ... }.
//
// Each session is one Redis hash, "wf:<CODE>", with fields:
//   meta        { created }
//   p:<id>      { name, joined, left? }          a player
//   r:<n>       { dice, startAt, secs }          a round, letters included
//   d:<n>:<id>  a draft board, saved during the round in case the phone drops out
//   s:<n>:<id>  a finished board
// Separate fields mean two players writing at the same moment never overwrite each other.
// A player's id is a hash of a secret key that stays on their phone, so there are no accounts.
const { createHash, randomInt } = require('crypto');

const N = 11, PER_LETTER = 2, PER_UNUSED = -1; // same as src/index.src.html
const DICE = ['AAEEOI','AEIOUE','AEEIOY','AAIOUE','EENRST','AINRST','LNRSTO','DLNRTS',
              'DGHLTE','BCMPDG','BFHPWY','CKMVLR','HTNSCP','JQXZKV','*ENRST'];
const TIMERS = [30, 60, 90, 120, 180], LEAD = 6000, GRACE = 8000;
const MAX_PLAYERS = 12, MAX_ROUNDS = 100, SHOW_ROUNDS = 10, DAYS = 30;
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

let words;
function dict() {
  if (!words) { words = new Set(); let p = ''; for (const m of require('./_dict.js').matchAll(/([A-Z])([a-z]*)/g)) words.add(p = p.slice(0, m[1].charCodeAt(0) - 65) + m[2]); }
  return words;
}
const fail = (status, error) => Object.assign(new Error(error), { status });
const hash = s => createHash('sha256').update(s).digest('hex');

async function redis(...cmds) {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) throw fail(503, 'setup');
  const res = await fetch(url.replace(/\/$/, '') + '/pipeline', { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(cmds) });
  if (!res.ok) throw new Error('Redis answered ' + res.status);
  return (await res.json()).map(r => { if (r.error) throw new Error('Redis: ' + r.error); return r.result; });
}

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

function parse(flat) {
  const s = { meta: null, players: {}, rounds: [], drafts: {}, subs: {} };
  const list = Array.isArray(flat) ? flat : Object.entries(flat || {}).flat();
  for (let i = 0; i < list.length; i += 2) {
    const [kind, a, b] = list[i].split(':'), v = typeof list[i + 1] === 'string' ? JSON.parse(list[i + 1]) : list[i + 1];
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
  const k = `wf-limit:${what}:${hash(ip).slice(0, 16)}`;
  const [n] = await redis(['INCR', k], ['EXPIRE', k, 3600]);
  if (n > max) throw fail(429, 'Too many tries. Wait a while and try again.');
}

async function run(req) {
  const b = req.body && typeof req.body === 'object' ? req.body : {};
  if (typeof b.key !== 'string' || b.key.length < 20 || b.key.length > 100) throw fail(400, 'bad key');
  const me = hash(b.key).slice(0, 12), ttl = DAYS * 86400;
  const clean = () => {
    const name = String(b.name ?? '').normalize('NFC').replace(/[\p{C}\p{Z}]+/gu, ' ').trim();
    if (!name || [...name].length > 16) throw fail(400, 'Pick a nickname of 1 to 16 characters.');
    return name;
  };

  if (b.op === 'create') {
    const name = clean(); await limit(req, 'create', 30);
    for (let i = 0; i < 5; i++) {
      const code = Array.from({ length: 6 }, () => ALPHABET[randomInt(ALPHABET.length)]).join(''), k = 'wf:' + code;
      const [fresh] = await redis(['HSETNX', k, 'meta', JSON.stringify({ created: Date.now() })]);
      if (!fresh) continue;
      const [, , flat] = await redis(['HSET', k, 'p:' + me, JSON.stringify({ name, joined: Date.now() })], ['EXPIRE', k, ttl], ['HGETALL', k]);
      return view(code, parse(flat), me);
    }
    throw new Error('No free code');
  }

  const code = String(b.code ?? '').toUpperCase(), k = 'wf:' + code;
  if (!/^[A-Z0-9]{6}$/.test(code)) throw fail(404, 'No session has that code. Check it and try again.');
  if (b.op === 'join') await limit(req, 'join', 120);
  const s = parse((await redis(['HGETALL', k]))[0]);
  if (!s.meta) throw fail(404, 'That session has ended or the code is wrong.');
  const write = async (...cmds) => view(code, parse((await redis(...cmds, ['EXPIRE', k, ttl], ['HGETALL', k])).at(-1)), me);
  const mine = s.players[me];

  if (b.op === 'join') {
    const name = clean();
    if (Object.entries(s.players).some(([id, p]) => id !== me && !p.left && p.name.toLowerCase() === name.toLowerCase())) throw fail(409, 'Someone here already has that nickname. Try another.');
    if (!mine && Object.keys(s.players).length >= MAX_PLAYERS) throw fail(409, `This session is full (${MAX_PLAYERS} players).`);
    return write(['HSET', k, 'p:' + me, JSON.stringify({ name, joined: mine && !mine.left ? mine.joined : Date.now() })]);
  }
  if (!mine || mine.left) throw fail(403, 'join');
  if (b.op === 'state') return view(code, s, me);
  if (b.op === 'leave') return write(['HSET', k, 'p:' + me, JSON.stringify({ ...mine, left: Date.now() })]);

  const last = s.rounds.at(-1);
  if (b.op === 'start') {
    if ((last?.n || 0) !== b.after || last && !last.closed) return view(code, s, me); // someone else started it first
    if (Object.values(s.players).filter(p => !p.left).length < 2) throw fail(409, 'You need at least two players.');
    if (!TIMERS.includes(b.secs)) throw fail(400, 'bad timer');
    if (b.after >= MAX_ROUNDS) throw fail(409, `This session has played ${MAX_ROUNDS} rounds. Start a new one.`);
    const dice = DICE.map(f => f[randomInt(6)]);
    for (let i = dice.length - 1; i; i--) { const j = randomInt(i + 1); [dice[i], dice[j]] = [dice[j], dice[i]]; }
    return write(['HSETNX', k, 'r:' + (b.after + 1), JSON.stringify({ dice, secs: b.secs, startAt: Date.now() + LEAD })]);
  }
  if (b.op === 'submit') {
    const r = s.rounds.find(r => r.n === b.n), now = Date.now();
    if (!r || !r.ids.includes(me)) throw fail(409, 'You are not in this round.');
    if (s.subs[r.n + ':' + me]) return view(code, s, me);
    if (now < r.startAt) throw fail(409, 'The round has not started.');
    if (r.closed) return view(code, s, me);
    const x = scoreBoard(r.dice, b.board);
    if (!b.final) { await redis(['HSET', k, `d:${r.n}:${me}`, JSON.stringify({ ...x, raw: b.board.map(([i, r, c, as]) => [i, r, c, typeof as === 'string' ? as.slice(0, 1) : '']) })]); return { now: Date.now(), ok: true }; }
    return write(['HSETNX', k, `s:${r.n}:${me}`, JSON.stringify(x)]);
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
