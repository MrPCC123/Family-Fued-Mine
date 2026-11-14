# Changelog

All notable changes to Survey Showdown. Versions are git tags. Run `git log`
for every commit.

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
