# Loose Letters

Live at https://loose-letters.vercel.app. The old address, words-fighting.vercel.app, must stay connected: old links and installed copies use it.

A one-minute letter-dice crossword game for iPhone. Roll 15 letter dice, spell a first word, then drag the rest into crossing words. Works offline once installed.

- `app/` is the finished site that Vercel serves.
- `src/index.src.html` is the source. Edit this, not `app/index.html`.
- After an edit, change the version `V` in `app/sw.js`, then run `python3 build.py`. Without a new version, installed phones keep the old one. Settings shows the version, and open apps switch to a new one between rounds.

## Head to head and Daily Brawl

`api/match.js` runs on Vercel and needs a Neon Postgres database. In the Vercel project, open Storage, add Neon, connect it to this project, then redeploy. That sets `DATABASE_URL`, and the tables are created on first use. Solo play works without it.

## Usage numbers

Run `npm install` once, then `DATABASE_URL='…' node stats.js` with the connection string from Neon (Connect, on the project page). It only reads. What is recorded is listed in BRIEF.md under Usage tracking.

Rules and design notes are in [BRIEF.md](BRIEF.md). The word list is ENABLE, a public-domain list made for word games, plus the newer words in `src/extra-words.txt`. It is not an official tournament list.

The game used to be called Words Fighting. The repo, the Vercel project, the saved-data names (`words-fighting-…`) and the `wf_` tables keep the old name on purpose: changing the saved-data names or tables would wipe scores and sessions.
