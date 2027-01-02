# Survey Showdown 🎤

*"We asked 100 people…"* A family survey game for the big screen. Two teams, a
host with a phone, and a board on the TV. It's built for game nights in the UAE,
Palestine and Jordan, and works anywhere.

- **TV board** that scales to any screen (laptop, 1080p or 4K) and never
  reflows: only the answer tile flips when it's revealed
- **Phone host:** scan a QR code and run the whole game from your phone (made for
  iPhone, works on any phone). You see every answer and the points, and the phone
  **walks you through each round in order**: who tapped first → their answer →
  play or pass → answers and ✕ strikes → steal → points. Each step only shows its
  own buttons, so the game can't get out of order. Every tap is confirmed by the
  TV, and a dropped Wi-Fi connection heals itself. The screen stays on while you
  host. On a tablet (or a phone held sideways) the question and answers sit side
  by side
- **1,329 questions:** 1,164 main and 165 Lightning Round questions. General,
  everyday questions anyone can answer in a few seconds (not tied to any one
  country), across ten topics. They include an Islam topic where every answer has its source
  ([docs/islamic-sources.md](docs/islamic-sources.md)) and a small sprinkle of easy ones about the UAE,
  Palestine and Jordan
- **Face-off or take turns:** play the classic face-off (first to tap answers),
  or let the teams simply take turns, one round each
- **Bilingual board (optional):** switch on *Arabic subtitles · عربي* and every
  question **and every answer** shows its Arabic under the English, on the TV
  and on the host's phone
- **Our Family questions:** add your own questions from the phone. They're saved
  in the game folder (`.runtime/custom-questions.json`), so they survive browser
  resets and come along if you copy the folder to another laptop
- **Phone buzzers** (optional): players buzz in at the face-off from their phones
- **Lightning Round** bonus finale with a timer
- **Family rivalry:** team emblems, the lobby shows the last result and wins
  per team, and the winner screen shows a round-by-round summary
- **Host tools:** one-tap presets (Quick, Classic, Long, Kids), choose a specific
  question (search by question or answer), and an optional 10s or 20s countdown
  on the TV for steals and face-offs
- **Undo everything**, resume after a refresh, and turn the sound on or off
- Works **offline on your own Wi-Fi**, fonts included. Nothing is uploaded anywhere

---

## Play from the web link

**https://mrpcc123.github.io/Family-Fued-Mine/** — open it on the laptop connected to
the TV, click once, and scan the QR code with the host's phone. It works on any Wi-Fi or
mobile data; both need internet. No internet? Use START GAME on the home Wi-Fi instead.

To put a newer version on the link: `node tools/publish.js "what changed"` (uploads only
the `app/` files, to the `gh-pages` branch of github.com/MrPCC123/Family-Fued-Mine; the whole
project is on `main`).
Test it with `node tools/test-online.js`.

## Quick start

1. **Double-click `START GAME.bat`.** A black window opens (that's the game
   server, so keep it open) and the board opens as a normal tab in your web
   browser.
   - If Windows asks about the firewall, click **Allow** (private networks).
2. **Connect the laptop to the TV** with HDMI. On the laptop, press
   **Windows + P** and choose:
   - **Duplicate**: simplest, the TV shows the same as the laptop.
   - **Extend**: move the board window onto the TV (drag it, or press
     **Windows + Shift + →**). The laptop screen stays free, which is useful if
     someone hosts from the laptop.
3. **Click the board once.** That turns on the sound and goes fullscreen
   (browsers need one click before a page can play sound). **F** toggles
   fullscreen any time.
4. **The host scans the QR code** with their phone camera. The phone must be on
   the **same Wi-Fi** as the laptop.
5. On the phone: set the team names, rounds and topics, then **Start the game**.

> No phone? Press **H** on the laptop to open the host panel in a window, or run
> the whole game with the keyboard (press **?** to see the shortcuts).
>
> Opening `app/index.html` directly also works for laptop-only play. You just
> won't get the phone QR code.

---

## How a round works

| Step | What happens | Host taps |
|---|---|---|
| **Face-off** | One player from each team. The host reads the question and the first to tap (buzzer, table, hand: your rules) answers. | The team that tapped first, then their answer (or ✕) |
| **Beat it?** | If it wasn't the #1 answer, the other player tries. The higher answer wins. | Answer or ✕ |
| **Play or pass** | The face-off winner chooses to play the question or pass it. | ▶ Play / Pass |
| **Playing** | That team keeps answering until the board is clear or they get 3 strikes. | Each correct answer, ✕ for wrong |
| **Steal** | After 3 strikes the other team confers and gets **one** guess to steal all the points. | Their answer, or ✕ Steal failed |
| **Round over** | The points go to the winner (×2 / ×3 in the last rounds). The host can reveal the leftover answers. | Reveal all, then Next round |

**Prefer no face-off?** Choose **Take turns** in setup: Team 1 plays round 1,
Team 2 round 2, and so on (no face-off, no play-or-pass). The other team can start
instead with one tap, until the first answer or ✕.

**Tie at the end?** A sudden-death tiebreaker round (×3) is added automatically.

**Lightning Round:** two players from the winning team answer 5 quick questions
(20 s and 25 s). Player 2 can't repeat Player 1's answers (a buzzer sounds).
Reach the goal (200 by default) to win.

**Countdown (optional):** during a face-off, the playing stage or a steal, the
host can start a 10s or 20s countdown on the TV. A buzzer sounds at zero, and the
host still decides what counts.

**The phone keeps the order.** Answers can only be tapped once you've picked who
tapped first, play or pass comes before any strikes, three ✕ always lead to the
steal, and "Next round" only appears when the round is over. The step tracker at
the top shows where you are.

**The host is the judge.** If a player's answer means the same thing as one on
the board, count it. **Mistake? Tap ↶ Undo.** Every action can be undone.

---

## Settings

From the phone (☰ menu) or the laptop (press **S** or the ⚙ gear). The phone's
setup screen also has **one-tap presets**: Quick (2 rounds), Classic (4), Long (6)
and Kids (easy topics, simple scoring, longer Lightning timers).

- Who answers first each round: **Face-off** or **Take turns**
- Sound on/off, lobby music on/off, volume, and the ✕ sound: Game show (a soft
  "uh-uhh", the default), Soft horn, Marimba, Bubble or Beep-beep. Tapping one in
  the host menu plays it on the TV
- Team names, number of rounds (2–20, always even so both teams start equally often), scoring (Classic ×1 ×1 ×2 ×3, Rising, Simple)
- Question topics: Everyday Life, Food & Drink, Family & Home, Kids & School,
  Phones & Modern Life, Travel & Places, Animals & Nature, Sports, Games & Fun,
  Islam (Qur'an and authentic Sunnah), Home & Heritage (a small sprinkle of UAE · Palestine · Jordan) and
  **Our Family** (your own)
- Lightning Round on/off, goal (150/200/250) and timers
- Arabic subtitles for questions and answers (also on the setup screen),
  laptop buzzers (Left Shift / Right Shift), phone buzzers,
  calmer animations, and the small host QR in the corner of the board
- **Show the rules on the TV** for first-time players (host menu, or press **I**)

Questions you've played are remembered in the game folder (`.runtime/history.json`),
so you won't see repeats until you've gone through all of them, even in another
browser. *Mark every question as unplayed* resets that.

## Laptop keyboard shortcuts

| Key | Action | Key | Action |
|---|---|---|---|
| `1`–`8` | Reveal answer | `X` | Wrong / strike |
| `Left Shift` / `Right Shift` | Team buzzers | `←` `→` | Who tapped first (face-off) |
| `P` / `O` | Play / Pass | `Space` / `Enter` | Continue |
| `R` | Reveal remaining | `Z` | Undo |
| `W` | Swap question | `B` | Player-buzzer QR |
| `F` | Fullscreen | `H` | Host panel on laptop |
| `S` | Settings | `M` | Mute |
| `Q` | Show/hide host QR | `I` | How to play (for players) |
| `A` | Switch QR network address | `?` | Help |

Keys only work in order too: pressing an answer number before anyone tapped first
does nothing, and the TV shows what to press instead.

Lightning Round: `Space` start/pause timer · `Enter` reveal next · `N` next player · `D` duplicate buzzer.

---

## Troubleshooting

| Problem | Fix |
|---|---|
| The phone can't connect | Make sure the phone and laptop are on the **same Wi-Fi** (not mobile data, not a guest network). Allow the firewall prompt. If the laptop has several networks, press **A** on the board to switch the QR address. |
| "This host link is out of date" | Scan the QR on the TV again. |
| No sound | Click the board once (browsers need a click first), check **M** (mute) and the TV volume. |
| The phone says "⚠ 2 boards open" / the TV says "This board is paused" | Another game window is open. Close the extra one (or press **Use this board** on the one you want). |
| The host phone's screen keeps locking | In the host menu (☰), check **Keep the screen on** is switched on, and tap any button once after opening the page. |
| Board looks small or has bars | It keeps a 16:9 shape on purpose. Press **F** for fullscreen. |
| Nothing happens when I double-click START GAME | Install [Node.js](https://nodejs.org) (best), or Python. Without either, it falls back to built-in Windows PowerShell automatically. |
| I closed the black window | The game pauses. Double-click START GAME again; your game resumes where it was. |

---

## For developers

```
START GAME.bat      launcher: tries Node → Python → PowerShell
server.js           local server, zero dependencies (Node 14+): static files + message relay (SSE)
server.py           same API in Python 3 (standard library)
server.ps1          same API in Windows PowerShell 5.1 (polling only)
app/
  index.html        TV board            js/display.js   rendering, effects, keyboard, settings
  host.html         phone host          js/host.js      host controller UI
  buzz.html         player buzzer
  js/engine.js      game rules, undo history, save/resume (runs on the board = source of truth)
  js/net.js         messaging: SSE + POST, polling fallback, same-browser BroadcastChannel
  js/online.js      internet connection for the web link (encrypted, no game server)
  js/questions.js   question bank           js/questions-ar.js  Arabic question subtitles
  js/answers-ar.js  Arabic for every answer (by English text, plus per-question overrides)
  js/qr.js          offline QR generator    js/sound.js         synthesized sound effects & lobby music
  media/keepawake.mp4  tiny silent clip that keeps the host phone's screen on (tools/make-keepawake.js)
  css/              common.css (tokens), display.css, host.css, fonts.css
  fonts/            bundled Outfit + Tajawal (SIL Open Font License)
tools/              tests & validators (dev only)
```

- **Protocol:** `GET /api/info`, `GET /api/stream?role=&k=` (SSE),
  `GET /api/poll?role=&k=&since=`, `POST /api/send?role=&k=`. Roles are
  `display`, `host` and `buzzer`. The host key is in `.runtime/host-key.txt` and
  is part of the QR code.
- **Launcher:** `--open` opens the board as a normal tab in the default browser.
- **Host ↔ board sync:** every board has an id and the phone follows the newest one.
  Each tap carries an id (applied once, resent until confirmed) and the step it was
  made on (refused if the game moved on). Every state update carries a sequence
  number and the taps it confirms; a ping/pong heartbeat every 3 s rebuilds a dead
  connection.
  Messages are plain POSTs: `keepalive` is used only for a closing board's goodbye,
  because browsers silently fail keepalive requests past a cap (after a few hundred
  taps the phone's taps stopped arriving).
- **Round order** is enforced twice: the engine refuses out-of-order commands
  (no reveal or ✕ before a team is answering, none while deciding play or pass),
  and the host page only renders the current step's buttons.
- **Phones:** built for iPhone Safari (safe areas, no double-tap zoom, compact
  layout for short screens). The Screen Wake Lock API needs https, so on the home
  Wi-Fi the host page loops `media/keepawake.mp4` (hidden, from memory) to keep the
  screen on.
- **Board layout:** a fixed 1920×1080 stage scaled with `transform`. Answer and
  question text auto-shrink to fit their boxes.
- **Questions:** what makes a good question is in
  [docs/writing-questions.md](docs/writing-questions.md). Add new ones with
  `node tools/add-questions.js batch.js --write` (see the top of that file for the
  batch format): it checks wording, points and look-alikes, insists on Arabic for
  every answer, and writes `questions.js`, `questions-ar.js` and `answers-ar.js`.
  Small edits can also go straight into `app/js/questions.js` (plus the Arabic
  files; the validator lists anything missing). The `g` field groups
  near-duplicates so they never appear in the same game.
- **Tests:**
  ```
  cd tools && npm install   # once: installs jsQR + puppeteer-core (uses your installed Chrome/Edge)
  npm test                  # QR round-trip, question validator, engine, server and end-to-end tests
  npm run test:quick        # everything except the browser test
  npm run test:e2e:all      # end-to-end game against the Node, Python and PowerShell servers
  npm run test:host:all     # host controller suite (phone always matches the TV) on all three servers
  npm run sound -- strike:gameshow strike:horn   # render sounds to WAV + spectrogram and measure them
  node review-questions.js  # flags near-duplicate questions / give-away answers to review
  node add-questions.js batch.js           # check a batch of new questions (add --write to add them)
  ```
  The end-to-end test starts a real server on a spare port with a temporary data
  folder, opens the board and a phone-sized host page in headless Chrome, and
  plays a whole game (round order, iPhone screen sizes, face-off, strikes, steal,
  undo, Arabic, countdown, picker, Lightning Round, winner screen, phone buzzer). The host controller suite checks, after every
  single tap, that the iPhone-sized phone shows exactly what the TV shows,
  including slow Wi-Fi, dead connections, two boards and 260 random taps.
  Screenshots land in
  `tools/e2e-shots/`.

History: see [CHANGELOG.md](CHANGELOG.md). Every change is a local git commit
(`git log`), and releases are tagged (`git tag`).
