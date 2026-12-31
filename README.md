# Words Fighting

A one-minute word dice game for iPhone. Roll 15 letter dice, spell a first word, then drag the rest into crossing words. Works offline once installed.

- `app/` is the finished site that Vercel serves.
- `src/index.src.html` is the source. Edit this, not `app/index.html`.
- After an edit, run `python3 build.py` and change the version `V` in `app/sw.js`, or installed phones keep the old version.

Rules and design notes are in [BRIEF.md](BRIEF.md). The word list is from the npm package `word-list` (MIT, see `src/words-LICENSE.txt`).
