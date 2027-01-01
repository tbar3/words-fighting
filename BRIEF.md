# Loose Letters: build brief

A one-minute letter-dice crossword game that runs in the browser. Solo play works offline. The app is built and working. This file explains what was asked for, what exists, and what is left to do.

## Your first task

Deploy the `app/` folder to Vercel production as a new static project called `words-fighting`. It needs no framework and no build step. Then give me the production URL and check that:

- The production URL opens without a Vercel login (Deployment Protection must not block it).
- `manifest.webmanifest`, `sw.js` and both icons return 200.
- `sw.js` is not served with a long cache lifetime, or updates will not reach phones.

## Requirements

What I asked for:

1. A one-minute letter-dice crossword game as a web app, for my own play.
2. Playable offline.
3. A one-minute timer.
4. A "Roll" button.
5. Tap letters to create the first word.
6. After that, drag letters to add words.
7. Optimized for iPhone.
8. An original vintage-dice look: ivory dice on a red board. The app was first called Minute Words, then Words Fighting, and is now Loose Letters. Saved-data names, the `wf_` tables, the repo and the Vercel project still use the old name. Do not change the saved-data names or tables: that would wipe scores and sessions.

## Rules of the game

- 15 letter dice, one minute, words connect crossword-style.
- +2 points per letter in each valid word, so a letter shared by an across and a down word counts in both. -1 point per unused die. (Corrected by the owner; the first version scored +2 per word.)
- A wild can be any letter, but stays that letter in every word it touches.

Decisions made while building:

- The letters on each die are an original mix. One die has a wild on one of its six faces.
- Two-letter words count.
- Only the largest connected group of dice scores. Loose dice count as unused.
- A die counts as used only if it is part of at least one valid word.
- An invalid word scores 0. The player can tap "Allow" to accept a word the dictionary lacks.
- The same word made twice scores twice.
- The round pauses if the app goes to the background. This can be turned off in Settings.

## How it plays

1. **Roll** throws the dice and starts the 60 seconds after a half-second animation. The button becomes **Finish**.
2. While only the first word exists, tapping a die in the tray adds it to a centered row. Tapping a placed die sends it back and closes the gap.
3. The first drag onto the board switches to free placement. From then on, tapping a tray die selects it and tapping a square places it, as an alternative to dragging.
4. Dropping near another die lands on the closest empty square. Holding over the middle of a die for 0.35 seconds puts a ring around the dragged die, and dropping then swaps the two dice, or sends the old one back to the tray. Dropping off the board returns a die to the tray.
5. Placing a wild opens an A to Z picker. Tapping a placed wild reopens it.
6. If the layout reaches an edge and there is room on the other side, everything shifts by one square.
7. **Finish** asks "Finish this round?" first and hides the letters. Solo rounds pause while it asks. Online rounds keep running, because everyone shares the clock. At zero, or once confirmed, the board locks and shows the words, unused dice and score. Running total and best round are saved on the device.

## Added after the first version

- **Pause** stops the clock and hides the letters. The paused round is saved, so it survives the app closing.
- **Shuffle** reorders the letters still in the tray.
- **Live score** replaces the title during a round. It can be turned off in Settings.
- **History** lists finished rounds by highest score or newest, each with its words and board, and can be filtered by timer. It keeps up to 1,000 rounds, dropping the lowest first. Rounds with an empty board are not saved.
- **Looks:** six color schemes and five letter styles, chosen in Settings. The added fonts are in `app/fonts/` under open licenses.
- **Head to head** (online only): players join a session by link or 6-character code with just a nickname. Anyone can start a round. Everyone gets the same letters after a shared countdown, with no pausing and no "Allow". The server deals the letters, checks every score, and hides results until the round closes. Boards are saved every 8 seconds, so a dropped phone still scores. Most wins leads, then most points. Sessions are deleted 30 days after last use. Solo data never leaves the phone. To limit abuse, the server keeps a scrambled form of a visitor's IP address for an hour.
- **Daily Brawl** (online only): everyone gets the same 15 letters and one 60 second try each day, ranked by score. Equal scores share a place. The day changes at midnight US Eastern time. The server picks the letters at random on the day, keeps the time and checks every score. Letters are sent only when a player starts. Winning boards are shown only the next day, and only after that day's try. Leaving the app or pressing a computer's screenshot keys covers the letters until a tap, with the clock running. Phone screenshots can't be blocked by a web page. One try is per phone or browser, because there are no accounts: clearing the site's data gives another. Nicknames are public and not moderated. Rows are deleted after 30 days.
- **Usage tracking** (online play only): the server notes when someone creates, joins, starts or finishes a head to head round, or starts or finishes the Daily Brawl. Each row in `wf_events` holds the event, the time, the hashed player id and a hash of the session code. It never holds nicknames, IP addresses, letters or boards, and solo play is not tracked. Rows older than 180 days are deleted whenever a new one is added. It is written after the reply is sent, so it cannot slow or break a round. The app says so next to what it stores online. Results come only from `node stats.js`; there is no public page.
- **New address:** the game moved from `words-fighting.vercel.app` to `loose-letters.vercel.app`. Both are domains of the same Vercel project, with no redirect. Keep the old one: old invite links and installed copies use it, and it serves their updates. Links sent to friends use the new one. Players with scores at the old address see "Move my scores", which opens the new address and passes scores, settings, history and the player key straight between the two pages (`postMessage`, limited to those two addresses). Home Screen apps have separate storage, so they copy and paste instead, without the key. Moving twice counts nothing twice.
- **Settings:** timer (30 seconds to 3 minutes, or no limit), letter order (mixed or vowels first), sound, two-letter words, pause on leaving, how to play, and reset scores. Best round is kept separately for each timer.

## Files

| Path | What it is |
| --- | --- |
| `app/` | The finished site. Deploy this folder as is. |
| `app/index.html` | Generated. Do not edit by hand. |
| `app/sw.js` | Service worker, cache-first. This is what makes it work offline. |
| `app/manifest.webmanifest`, `app/icon-*.png` | Home Screen install details. |
| `app/share.png` | The picture shown when a link is sent in a message, 1200 x 630. Not in the offline cache. Its tags are in `build.py`, which also holds the site address. |
| `src/index.src.html` | The source: all HTML, CSS and JavaScript. Edit this. |
| `src/words.txt` | ENABLE word list (public domain), made for word games. Not an official tournament list: those are copyrighted. |
| `src/extra-words.txt` | Newer words added by hand. Add your own here. |
| `api/match.js` | The server for head to head and the Daily Brawl. |
| `api/_dict.js` | Generated. Do not edit by hand. |
| `stats.js` | Prints the usage numbers. Run it yourself; it is not served. |
| `build.py` | Puts the word lists into the source and writes `app/index.html`. |

To change the app: edit `src/index.src.html`, change the version string `V` in `app/sw.js`, run `python3 build.py`, then redeploy. If `V` is not changed, installed phones keep the old version.

## Technical notes

- Plain HTML, CSS and JavaScript. No framework or packages. Only head to head and the Daily Brawl use the network, through `api/match.js`, which has its own copy of the dice and scoring: change both together.
- The game settings are at the top of the script: `N` (board size, 11), `PER_LETTER`, `PER_UNUSED` and `DICE`.
- The dictionary holds about 141,000 words of 2 to 11 letters, compressed by front coding and unpacked into a `Set` on load.
- Color schemes are sets of CSS variables at the top of the stylesheet: `--bg` background, `--deep` board, `--line` grid, `--ivory` dice, `--ink` letters, `--sun` accent. The icon and launch screen always use the classic red.
- Dragging uses pointer events, not HTML drag and drop, which is unreliable on iOS.
- Scores are in `localStorage` under `words-fighting-v1`, settings under `words-fighting-settings`, a paused round under `words-fighting-paused`, the history under `words-fighting-history`, and the count of rounds moved from the old address under `words-fighting-moved`. They are per device.

## iPhone behavior to keep

- Installs from Safari with Share, then Add to Home Screen, and opens full screen.
- Respects the notch and home indicator through `safe-area-inset` values.
- The board scales to screen width and height so a round fits without scrolling. In landscape, the board sits on the left and the tray on the right.
- On touch, the dragged die floats 34px above the finger so it stays visible, and the target square lights up.
- Dragging does not scroll the page, and double-tap zoom, text selection and long-press menus are off.

## Test status

Tested in Chrome with touch emulation at iPhone screen sizes: rolling, tapping, dragging, the wild picker, scoring, the timer running out, and reloading offline.

**Not tested on a real iPhone or in Safari.** After deploying, check on the phone:

- [ ] Add to Home Screen, open once online, then open in airplane mode.
- [ ] Drag dice quickly, including to the board edges.
- [ ] The wild picker opens and closes.
- [ ] Nothing sits under the notch or home indicator.
- [ ] Total and best round survive closing the app.

## Possible next steps (not requested yet)

- Pass-and-play for two or more people.
