# Changelog

All notable changes to Survey Showdown. Versions are git tags. Run `git log`
for every commit.

## [3.6.1] — 2027-01-02

- **Rounds are always even:** 2, 4, 6, 8, 10, 12, 16 or 20, so in Take turns both teams
  start the same number of rounds. The Quick preset is now 2 rounds (was 3), and an odd
  number saved earlier goes up to the next even one.
- The host menu adds two rounds at a time during a game, instead of one.

## [3.6.0] — 2027-01-02

More questions, a new Islam topic, and longer games.

### Questions
- **1,164 main questions** (was 763). The Lightning Round keeps its 165.
- **Balanced topics:** Food & Drink, Family & Home, Kids & School, Phones & Modern
  Life, Travel, Animals & Nature, and Sports, Games & Fun now have 128–131 each
  (they ranged from 67 to 112). Everyday Life keeps its 162.
- **New topic, Islam:** 82 questions, 519 answers. Every answer comes from the
  Qur'an or an authentic hadith and was checked against that text. The list is in
  [docs/islamic-sources.md](docs/islamic-sources.md). It is switched on once for
  existing players, and can be switched off like any topic.

### Game
- **Up to 20 rounds:** 3, 4, 5, 6, 8, 10, 12, 15 or 20.
- In games longer than 10 rounds the TV shows "Round 3 of 20" without the dots.
- Arabic answers no longer lose the mark above an alef (آدم, أبو).

### Tools
- `tools/verify-islamic.js` checks every Islamic answer against its source.
- Fixed a test that sometimes failed when two games finished in the same millisecond.

## [3.5.0] — 2027-01-01

The game now has a web link: **https://mrpcc123.github.io/Family-Fued-Mine/**

- **Play from the link:** open it on the laptop connected to the TV, scan the QR
  code with the host's phone, and play. Same game, same screens. Nothing to
  install or start, and the phone can be on any Wi-Fi or mobile data. Both need
  internet.
- **How the phone connects:** GitHub only serves files, so there is no game server.
  Messages go through free public relays, end-to-end encrypted with the secret in
  the QR code (`app/js/online.js`). If a relay is down, another one is used.
- START GAME works as before on the home Wi-Fi, with no internet needed.
- On the link, played questions and family-made questions are remembered by that
  browser. They are separate from the ones START GAME keeps in the game folder.
- `tools/publish.js` uploads the latest game to the link (the `app/` files only).
  `tools/test-online.js` plays the online game from the QR code, including a Take
  turns round and reloads of the phone and the TV.

## [3.4.0] — 2026-12-04

A much bigger question bank. Nothing else in the game changed.

### Questions
- **763 main questions** (was 517): 246 new ones across all nine topics
  (Everyday Life +47, Food & Drink +32, Family & Home +32, Kids & School +32,
  Phones & Modern Life +25, Travel +24, Animals & Nature +27, Sports, Games &
  Fun +27). The Lightning Round keeps its 165.
- Every new question passes a written checklist
  ([docs/writing-questions.md](docs/writing-questions.md)):
  - everyday and universal
  - answerable in five seconds
  - an obvious top answer, with 5–8 answers and believable points
  - short wording, and nothing that only works in English
  - not a repeat of an existing question

  Family game-night lists online were inspiration only; the answers and points
  are our own.
- A taste: "something people do when they forget someone's name", "a dinner
  for when nobody feels like cooking", "something grandparents do when you
  visit", "an illness kids fake to skip school", "something that fills up your
  phone's storage", "the best seat on a plane", "a board game that starts
  family arguments".
- **Arabic** subtitles for every new question and for all 6,039 answers.
  - Fixed answers whose Arabic meant something else in context: what birds do
    ("Fly" showed as "a fly"), cooking "Oil" (it showed crude oil), the Mars
    chocolate bar (it showed the planet), playing "Cards", and "Fat" left on a
    plate.
  - 12 new subtitles reworded into the same standard Arabic as the rest.
- Questions that would bring up the same answers share an overlap group, so
  they never meet in one game. A few older pairs were grouped too.

### Tools
- `tools/add-questions.js` checks a batch of new questions: ids, wording,
  points, ties, look-alikes, and Arabic for every answer. It then writes the
  batch into `questions.js`, `questions-ar.js` and `answers-ar.js`.
- `tools/review-questions.js` now flags a look-alike only on two shared key
  words or shared answers, so template pairs ("an animal that lives in trees"
  / "… underground") no longer show up.

## [3.3.0] — 2026-11-21

From the second game night: an easier start, a calmer host screen, much better
questions, and new ✕ sounds.

### Questions
- **517 main questions** (was 304) and **165 Lightning Round questions** (was
  122). Every question was audited for "can anyone answer this in a few
  seconds?":
  - cut 61 that were too specific or stereotyped (Ramadan, iftar, mosque,
    Umrah, majlis, "an Arab mum", Emirati dishes, Jordanian cities…)
  - made 10 good ones general ("mums always say", "a wedding", "a famous
    footballer"…)
  - added 263 new everyday questions, inspired by family game-night lists
- **General, not regional:** Home & Heritage is now a small sprinkle of 13 easy
  ones (the emirates, Petra and the Dead Sea, Palestinian cities, Eidiya, UAE
  rain…). It comes up only now and then; it used to be a quarter of the bank
  and favoured.
- **Two new topics:** Animals & Nature, and Sports, Games & Fun. "Around the
  World" is now "Everyday Life".
- **No repeats across browsers:** played questions are kept in the game folder
  (`.runtime/history.json`), not just in the browser's storage.
- No ties, no near-duplicates in the same game, and Arabic subtitles for every
  question and all 4,411 answers.

### New
- **Take turns:** a setup choice for who answers first each round, Face-off or
  Take turns. With Take turns, the teams simply alternate rounds: no face-off,
  no play-or-pass. The other team can start instead with one tap, until the
  first answer or ✕.
- **New ✕ sounds**, five to choose from in the host menu, each playing on the
  TV when tapped:
  - **Game show** (the default): a warm, softened game-show "uh-uhh"
  - **Soft horn:** "wah-waah"
  - **Marimba:** two gentle notes
  - **Bubble:** "bloop-bloop"
  - **Beep-beep**

  They are designed to inform, not punish: in-tune layers with no rasp, mid
  register (not gloomy, not shrill), soft edges and a touch of room. They were
  measured against the two rejected drafts (see Testing).

### Improved
- **Calmer host screen during rounds:** one card (round · topic with slim
  progress dots, the question, one short instruction) instead of three. One
  countdown pill fits the moment (both lengths are in the menu), and the score
  bar is now one line. On an iPhone, four answers are visible under the card
  (was two). Nothing was removed.

### Testing
- Host controller suite: a take-turns scenario, and random play now spends
  half its time in take-turns mode.
- Engine: take turns, history merge, sound-setting migration (34 tests).
  Server: history file (8 tests). The E2E test checks the history file and
  always exits.
- `tools/render-sound.js` renders any sound to WAV and a spectrogram, and
  measures pitch, brightness, roughness and loudness. Both rejected ✕ drafts
  centred on 75–95 Hz with roughness 0.20–0.25. The new ones sit at 260–670 Hz
  with roughness about 0.09.

## [3.2.0] — 2026-11-15

A rock-solid host controller: the phone always shows what the TV shows.

### Fixed
- **Taps stopped reaching the TV after a long game.** Every tap and heartbeat was
  sent as a browser "keepalive" request. Browsers cap those and silently fail the
  rest ("Failed to fetch"): after a few hundred, taps were lost. Found with
  1,000-tap random games, which failed at tap ~400–490 every time. The same game
  now passes, and the tests fail if a single send fails. Keepalive is now used
  only for a board's goodbye when its window closes.
- **The phone could freeze on an old screen** while its taps still reached the TV:
  answers revealed on the TV weren't ticked on the phone, and it said "strike 1 of
  3" during the steal. The likely cause: phones (iPhones especially) can drop a live
  connection without any error, and the phone only reconnected if the connection
  reported itself closed. Now:
  - **Heartbeat:** the TV answers the phone every 3 seconds. Silence means a dead
    connection, which is rebuilt automatically, and the connection light only says
    "TV connected" while the TV is really answering.
  - **Every tap is confirmed.** Each tap has an id; the phone waits for the TV to
    confirm it and resends it if needed. The TV applies each tap only once, so a
    resend can never count twice.
  - **Updates in order:** the phone ignores updates that arrive late or out of order.
  - **One tap at a time:** taps are sent in order, each after the previous one is
    confirmed.
  - **No taps on an outdated screen:** each tap carries the step it was made on.
    If the game already moved on (for example, a 4th ✕ arriving after the 3rd
    started the steal), the TV refuses it and the phone says so.
  - Coming back to the phone (lock screen, another app) always reconnects.
- **Two boards open** (for example, an old window left open) both obeyed the phone,
  and the phone showed whichever answered last. Now the phone follows only the
  newest board. The other board shows "This board is paused", with a "Use this
  board" button, and ignores the phone and its own keyboard. A board that closes
  is forgotten at once.

### New
- **New, friendlier ✕ sounds, with a choice of three:** **Beep-beep** (default, a
  short beep then a longer one), **Uh-oh** (two notes stepping down) and
  **Bonk-bonk** (two soft knocks). All are bright and clean: no harsh buzzer rasp
  and no deep, gloomy tones. Choose one in the host menu or the TV settings
  (✕ sound); tapping a choice plays it on the TV.

### Testing
- **Host controller test suite** (`tools/test-host.js`, `npm run test:host:all`). It
  runs a real server, the TV page and an iPhone-sized phone. After every tap, it
  checks that the phone shows exactly what the TV shows (ticked answers, step,
  strikes, buttons, scores) and that the game's bookkeeping adds up. It covers:
  the game-night tap sequence, pass and steal with undo, both players missing,
  double taps and quick taps, slow Wi-Fi, a connection that silently dies, the TV
  changing while the phone hears nothing, real touch taps, two boards, and 260
  random taps through whole games including the Lightning Round. It passes on the
  Node, Python and PowerShell servers (and 1,000-tap random games on demand:
  `SS_MONKEY=1000`).
- `tools/render-sound.js` renders any game sound to a WAV (e.g. `strike:uhoh`) and
  prints its timing, loudness and brightness.
- 31 engine tests (new: the step key).

## [3.1.0] — 2026-11-15

From the first real game night: the host phone now runs every round in order.

### Fixed
- **The round could get out of order.** During the face-off, answers could be
  revealed before anyone had picked which team tapped first. Those reveals counted
  for no team, so ✕ stopped counting as strikes and the question never ended. The
  game now refuses anything out of order: no answers or ✕ until a team is
  answering, none while the face-off winner decides play or pass, and reveal-all
  only after the round.
- The laptop's ← / → keys no longer change the playing team mid-round. They only
  pick who tapped first. A key pressed out of order now shows what to press
  instead.
- The PowerShell server printed the phone address as `http://1:…` when the laptop
  had a single network address. The QR code was unaffected.
- The Python server could refuse a connection when a page loaded many files at
  once, leaving the board without a script until refreshed.

### New
- **Step-by-step host:** a tracker at the top (Face-off → Play / pass → Playing →
  Steal → Points). Each step shows one clear instruction, answers you can tap only
  when a tap counts, and only that step's buttons. For example, step 1 is just
  "who tapped first?" with one button per team.
- **Opens in your normal browser:** START GAME opens the board as a regular browser
  tab instead of a separate app window. Click the board once for sound and
  fullscreen.
- **Made for iPhone:** a compact layout for Safari's short screen (the step and
  the first answers fit without scrolling, even on an iPhone SE). Fast taps no
  longer zoom the page, buttons give press feedback, and the layout clears the
  notch when the phone is held sideways. The screen stays on while hosting
  (switch in the host menu).
- When the round moves to a new step, the phone scrolls the new instructions back
  into view.

### Testing
- Engine tests replay the game-night bug (30 tests).
- The end-to-end test checks the round order on the phone and the TV, plus iPhone
  14 and iPhone SE screen sizes. All 19 steps pass on the Node, Python and
  PowerShell servers.

## [3.0.0] — 2026-11-14

Round 3: bilingual board, tablet host, and a full end-to-end test.

### New features
- **Bilingual board:** with *Arabic subtitles · عربي* on, every answer (all
  2,707 answer slots across the 426 questions) shows its Arabic under the
  English. That works on the TV tiles, the Lightning Round rows, and the host's
  answer list and Lightning chips. Where a word means different things in
  different questions, the right one is used (Salt the city in Jordan vs table
  salt, Orange the colour vs the fruit, Lamb the baby animal, Turkey the meat).
  Answers that are only numbers need none, and family questions simply show no
  subtitle.
- The Arabic switch is now also on the phone's setup screen (Language).
- **Tablet / sideways-phone host layout:** question and controls on the left,
  answers on the right (Lightning: timer | the five questions). Portrait phones
  are unchanged; sideways phones get slimmer bars to save height.
- Arabic team names and all-Arabic family questions render in the bundled
  Tajawal font and read right-to-left.

### Fixed
- A board tile left empty by a short question kept its old text cached, so a
  later question that reused it skipped the refit (and its subtitle).
- Double-tap guard tuned to 350 ms, so two quick deliberate taps (✕ then ✕)
  are no longer merged.
- The score count-up no longer sticks when the board window is in the
  background.
- The Python server honours `SS_DATA_DIR` like the Node server.

### Testing
- **End-to-end test** (`tools/test-e2e.js`): starts a real server with a
  temporary data folder and drives a whole game in headless Chrome, using only
  the phone's buttons. It covers setup, preset, face-off, double-tap guard,
  strikes/steal, undo, Arabic on TV and phone, countdown, picker, Lightning
  Round with duplicate buzz, winner screen + history, phone buzzer, and no page
  errors. It passes all 17 steps on the **Node, Python and PowerShell**
  servers (`npm run test:e2e:all`).
- The question validator reports Arabic answer coverage (2707/2707) and unused
  translations.

## [2.1.0] — 2026-11-14

### Added
- **Team emblems:** pick an emoji badge per team (🦅 🫒 🐪 🌴 🦁 …). It shows
  on the lobby, the score cards, the phone and the winner screen.
- `tools/review-questions.js`: flags near-duplicate questions, give-away
  answers and long answers for review.

### Improved
- A running countdown now resets when the stage changes (face-off → play →
  steal), so the host can start a fresh steal timer.
- More overlap groups from the automated review (Jordan sights vs "Jordan is
  famous for", hospital vs home visits, sky vs space, boy vs girl names…).
- 28 engine tests.

## [2.0.0] — 2026-11-14

Round 2: fixing, expanding and upgrading.

### Questions
- **100 new main questions** (304 total) and **40 new Lightning Round
  questions** (122 total). That includes 25 more easy regional ones (majlis,
  mansaf, knafeh, Eid greetings, Umrah, olive harvest, snow in Amman, UAE cars,
  the Arab cartoons we grew up with, the shared flag colours…) and regional
  favourites in the Lightning Round (Tarneeb, Baloot, tawla, palm and olive
  trees, jasmine). Every one has an Arabic subtitle.
- New overlap groups keep similar themes out of the same game; gap fixes
  (Jameed / yogurt, Saj bread, Nabulsi cheese, Rupee…).

### New features
- **Family rivalry:** finished games are remembered. The lobby shows the last
  result and wins per team, and the winner screen shows a round-by-round summary
  (steals marked 💥) and the family record.
- **Board countdown:** the host can start a 10s or 20s timer on the TV during
  the face-off, play or a steal.
- **Presets:** one-tap Quick, Classic, Long and Kids setups.
- **Question picker:** the host can search the bank (by question or answer)
  and choose the next question.
- "Board cleared!" celebration; a distinct phone vibration for ✕.
- **Bundled fonts:** the game looks identical without internet.

### Fixed
- An accidental **double tap** on the phone no longer counts twice (e.g. two
  strikes).
- **Taps no longer get lost** during the Lightning Round timer. The phone only
  redraws when something besides the clock changes.
- The laptop's **M** key showed the opposite message; the screen wake lock is
  re-acquired after the window is hidden; a new game no longer counts scores
  down from the previous game; the face-off hint after a miss is clearer.
- **Player buzzers never receive the answers** (the server sends them a slim
  state).

### Developer
- New engine tests (round log, history, clock, presets) and server test (slim
  buzzer state): 27 engine tests and 7 server tests.

## [1.3.0] — 2026-11-14

### Added
- Optional **lobby music**: a soft, original synth loop on the welcome and
  winner screens, with its own on/off toggle (TV settings and host menu).
- Server integration tests (relay, presence, auth, polling, questions file)
  in `npm test`.

### Improved
- "Name a capital city" includes Jerusalem / Al-Quds.
- Server console messages are plain ASCII, so they read cleanly in any
  Windows console.

## [1.2.0] — 2026-11-14

### Added
- START GAME opens the board as a clean **app window** (Chrome/Edge, no tabs
  or address bar) with **sound on from the start**. No click needed.
- Family questions are saved to a file in the game folder
  (`.runtime/custom-questions.json`), so they survive browser resets and
  copying the folder.
- 16 new Lightning Round questions (82 total) plus gap fixes (Tuesday,
  White, Pineapple, Soft drinks, Tabbouleh/Kebab).
- Lobby shows the game settings, round intros show the score, and a chime
  plays when the host connects.

### Fixed
- Delayed banners (face-off won, round won, steal) can no longer pop up on
  the wrong screen when the host taps quickly.
- Launching START GAME twice reopens the running game instead of starting a
  second server with a separate game.
- The board resyncs phones when its window is shown again after being
  minimised.

## [1.1.0] — 2026-11-14

### Added
- 8 more easy regional questions (UAE and Jordan famous for, rain in the UAE,
  Gulf drinks, after iftar, Abu Dhabi sights, village life, Global Village),
  each with an Arabic subtitle. Now 204 main questions.
- "How to play" overlay on the TV for players (key **I** or host menu).
- Connection tips under the QR code if no phone connects within 45 seconds.
- Warning on the TV and the phone when two game boards are open at once.

### Improved
- Added obvious answers that players would expect (Bread on the Palestinian
  breakfast table, Eat breakfast, Haifa, Mansaf, Onion in tabbouleh, Mount
  Nebo, presents on Eid, onions and lettuce in shawarma…).
- Host layout on very small phones (320 px).
- Confetti canvas capped for smooth animation on 4K TVs.

## [1.0.0] — 2026-11-14

First complete release.

### Game
- Full survey-showdown format: face-off (first buzz, higher answer wins),
  play or pass, strikes, steal, round multipliers (Classic ×1 ×1 ×2 ×3, Rising,
  Simple), sudden-death tiebreaker, and a Lightning Round finale with timers,
  duplicate-answer buzzer and a 150/200/250 goal.
- Undo for every action, automatic save and resume after a refresh, and
  manual fixes from the host menu (control, strikes, award points, adjust
  scores, swap question, end game).

### TV board
- Modern blue-and-gold design on a fixed 1920×1080 stage that scales to any
  screen (laptop to 4K) with no reflow. Only the answer tile flips on reveal.
- Lobby with the host QR code, round intros, team score cards, bank, strike
  boxes, phase bar, round progress, a big strike overlay, banners, toasts,
  confetti and the winner screen.
- Keyboard shortcuts for laptop-only play. Laptop Shift keys work as face-off
  buzzers.
- Settings panel: sound/volume, teams, rounds, scoring, topics, Lightning
  options, QR, Arabic subtitles, buzzers and calmer animations.
- Synthesized sound effects (no audio files) and screen wake lock.

### Phone host
- Scan the QR to host from a phone on the same Wi-Fi.
- Contextual guidance for every step, a big right/wrong footer, all answers
  with points, Lightning Round entry with answer chips, pass and no-match.
- Menu with fixes, scores, TV and sound settings, and game controls.
- "Our Family" editor for adding your own questions.

### Players
- Optional phone buzzers (`/buzz`): pick a team, buzz in, see who was first.

### Questions
- 196 main questions in 7 topics plus 66 Lightning Round questions.
  International and family friendly, with easy ones about the UAE, Palestine
  and Jordan.
- Arabic subtitle for every question.
- No repeats until the bank is used up, one topic per round where possible, and
  overlap groups that keep near-duplicate questions out of the same game.

### Infrastructure
- `START GAME.bat` launcher that uses Node.js, Python or built-in PowerShell.
- Zero-dependency servers with the same protocol. SSE where available,
  automatic polling fallback, and a same-browser channel when there is no server.
- Offline QR generator (verified with jsQR across versions 1–18).
- Dev tools: question validator, engine game-flow tests and QR round-trip test.
