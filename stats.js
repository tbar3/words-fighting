// Prints the usage numbers from wf_events. Run: DATABASE_URL='postgres://…' node stats.js
// It only reads. api/match.js writes the rows; see track() there for what is recorded.
const FEW = 20, DAY = 864e5, ZONE = 'America/New_York'; // the Daily Brawl day changes at midnight in this zone

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const few = (n, w) => n < FEW ? `   [only ${plural(n, w)}: too few to mean much]` : '';
const pct = (a, b) => b ? `${a} of ${b} (${Math.round(a / b * 100)}%)` : 'none yet';
const mean = v => (v.reduce((a, b) => a + b, 0) / v.length).toFixed(1);
const median = v => { const s = [...v].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const dayOf = t => new Intl.DateTimeFormat('sv-SE', { timeZone: ZONE }).format(t);

// rows: [{ at: ms, event, who, session }]
function report(rows, now = Date.now()) {
  rows = [...rows].sort((a, b) => a.at - b.at);
  const out = [], say = (...x) => out.push(...x);

  // Sessions. Rounds never overlap, so every finish belongs to the latest start before it.
  const sessions = new Map();
  for (const e of rows) {
    if (!e.session) continue;
    if (!sessions.has(e.session)) sessions.set(e.session, { players: new Set(), rounds: [], created: false });
    const s = sessions.get(e.session);
    s.players.add(e.who);
    if (e.event === 'create') s.created = true;
    if (e.event === 'start') s.rounds.push({ at: e.at, done: new Set() });
    if (e.event === 'finish') s.rounds.at(-1)?.done.add(e.who);
  }
  const all = [...sessions.values()], created = all.filter(s => s.created);
  for (const s of all) s.real = s.rounds.filter(r => r.done.size >= 2); // rounds at least two players finished
  const played = all.filter(s => s.real.length), worked = created.filter(s => s.real.length);

  say('1. SESSIONS', `   Created: ${created.length}`,
    `   At least two players finished the same round: ${pct(worked.length, created.length)}${few(created.length, 'session')}`, '');

  say('2. A TYPICAL SESSION (sessions where two players finished a round)');
  if (played.length) {
    const p = played.map(s => s.players.size), r = played.map(s => s.rounds.length);
    say(`   Players: median ${median(p)}, average ${mean(p)}${few(played.length, 'session')}`, `   Rounds started: median ${median(r)}, average ${mean(r)}${few(played.length, 'session')}`);
  } else say('   None yet.');
  say('');

  // Groups: sessions are joined together when at least two of the same players are in both.
  const up = played.map((_, i) => i), top = i => up[i] === i ? i : (up[i] = top(up[i])), by = new Map();
  played.forEach((s, i) => {
    const shared = new Map();
    for (const w of s.players) { for (const j of by.get(w) || []) shared.set(j, (shared.get(j) || 0) + 1); by.set(w, [...(by.get(w) || []), i]); }
    for (const [j, n] of shared) if (n >= 2) up[top(i)] = top(j);
  });
  const groups = new Map();
  played.forEach((s, i) => { const g = top(i); groups.set(g, [...(groups.get(g) || []), ...s.real.map(r => r.at)]); });
  const times = [...groups.values()].map(t => t.sort((a, b) => a - b)), ready = times.filter(t => now - t[0] >= 7 * DAY);
  say('3. GROUPS THAT COME BACK', `   Groups that have played: ${times.length}`,
    `   Played again 7 or more days after their first round: ${pct(ready.filter(t => t.at(-1) - t[0] >= 7 * DAY).length, ready.length)}${few(ready.length, 'group')}`,
    `   Left out because they first played less than 7 days ago: ${times.length - ready.length}`, '');

  // New players: what a player's first online event was.
  const first = new Map();
  for (const e of rows) if (!first.has(e.who)) first.set(e.who, e);
  const viaSession = [...first.values()].filter(e => e.event === 'join'), viaDaily = [...first.values()].filter(e => e.event === 'day-invited');
  const invited = new Map([...viaSession, ...viaDaily].map(e => [e.who, e.at]));
  const hosts = new Set(rows.filter(e => e.event === 'create' && invited.has(e.who)).map(e => e.who));
  say('4. SPREAD', `   New online players: ${first.size}`,
    `   First arrived through an invite: ${pct(invited.size, first.size)}${few(first.size, 'player')}`,
    `      ${viaSession.length} by joining a session, ${viaDaily.length} from a Daily Brawl link`,
    `   Invited players who later started their own session: ${pct(hosts.size, invited.size)}${few(invited.size, 'invited player')}`, '');

  const recent = new Set(rows.filter(e => e.at > now - 30 * DAY).map(e => e.who));
  say('5. ACTIVE PLAYERS', `   Different people active online in the last 30 days: ${recent.size}${few(recent.size, 'player')}`,
    '   Daily Brawl players each day, last 30 days (days change at midnight US Eastern):');
  const days = new Map();
  for (const e of rows) if (['day-start', 'day-invited'].includes(e.event) && e.at > now - 30 * DAY) { const d = dayOf(e.at); days.set(d, (days.get(d) || new Set()).add(e.who)); }
  if (!days.size) say('      None yet.');
  else for (let i = 29, on = false; i >= 0; i--) { const d = new Date(Date.parse(dayOf(now)) - i * DAY).toISOString().slice(0, 10), n = days.get(d)?.size || 0; on ||= n > 0; if (on) say(`      ${d}  ${n}${n < FEW ? ' *' : ''}`); }
  if ([...days.values()].some(d => d.size < FEW)) say(`      * under ${FEW} players: too few to mean much`);

  say('', 'HOW TO READ THIS',
    '   - One person on two devices counts as two players, and clearing site data makes a new player.',
    '   - Solo play is never tracked. Opening a page without playing is not counted either.',
    '   - "New" means first seen since tracking began. Rows are deleted after 180 days, so someone away longer looks new again.',
    "   - A player whose phone dropped out mid-round may have scored, but isn't counted as finishing.");
  return out.join('\n');
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("Set DATABASE_URL first. Copy the connection string from Neon, then run: DATABASE_URL='…' node stats.js");
  const sql = require('@neondatabase/serverless').neon(process.env.DATABASE_URL);
  let rows;
  try { rows = await sql.query("SELECT at, event, who, session FROM wf_events WHERE at > now() - interval '180 days'"); }
  catch (e) { if (e.code !== '42P01') throw e; return console.log('Nothing has been recorded yet.'); }
  rows = rows.map(r => ({ ...r, at: +new Date(r.at) }));
  console.log(`Loose Letters usage, ${new Date().toISOString().slice(0, 10)}. ${plural(rows.length, 'event')}${rows.length ? ` since ${new Date(rows.reduce((a, r) => Math.min(a, r.at), Infinity)).toISOString().slice(0, 10)}` : ''}.\n\n${report(rows)}`);
}
module.exports = { report };
if (require.main === module) main().catch(e => { console.error(e.message); process.exitCode = 1; });
