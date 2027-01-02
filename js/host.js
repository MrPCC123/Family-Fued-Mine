/*
 * Survey Showdown — host controller (phone).
 * Shows the host everything (question, answers, points) and sends commands to
 * the TV board. The board is the source of truth; this page just renders the
 * state it receives.
 */
(function () {
  'use strict';

  const $ = (s, r) => (r || document).querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const CATS = SSEngine.CATEGORIES;
  const catName = id => (CATS.find(c => c.id === id) || {}).name || '';
  const BANK = window.SS_QUESTIONS || { main: [], lightning: [] };
  const HAS_ARABIC = BANK.main.some(q => q.qa);

  let S = null;            // latest game state from the TV
  let META = {};
  let net = { online: false, display: 0, denied: false };
  let lastStateAt = 0;
  const ui = { sheet: null, preview: false, lnText: {}, howto: false, cedit: null, cform: blankForm(), pickQ: '', pickCat: 'all' };
  function blankForm() { return { q: '', a: Array.from({ length: 8 }, () => ['', '']) }; }
  const isLocal = !/^https?:$/.test(location.protocol) || SSParams.get('local') === '1';

  /* ------------------------------------------------------------------ */
  /* sync with the TV board
   * - follow ONE board: the newest one (an old window left open can't interfere)
   * - ignore updates that arrive late or out of order (per-board sequence number)
   * - every tap has an id and waits for the board to confirm it; unconfirmed taps are
   *   resent (the board applies an id once), and the connection is rebuilt if needed
   * - a heartbeat (ping → pong) notices a silently dead connection within seconds  */
  const HOST_ID = Math.random().toString(36).slice(2, 8);
  const boards = new Map();      // board id -> { boot, seen }
  let active = null;             // the board this phone follows
  let lastSeq = 0;               // newest update applied from that board
  let lastBoardAt = 0;           // last sign of life from that board
  let cmdNo = 0;
  let pending = null;            // the tap waiting for the board's confirmation
  let lastGiveUp = null;         // (for the tests) the last tap the board never confirmed

  function noteBoard(id, boot) {
    if (!id) return;
    boards.set(id, { boot: Number(boot) || 0, seen: Date.now() });
    pickBoard();
  }
  /** Follow the newest board that is still alive (answered within the last 8 s). */
  function pickBoard() {
    const now = Date.now();
    let best = null;
    boards.forEach((b, k) => {
      if (now - b.seen > 8000) { boards.delete(k); return; }      // closed or gone: forget it
      if (!best || b.boot > boards.get(best).boot) best = k;
    });
    if (best && best !== active) {
      const had = active;
      active = best; lastSeq = 0;
      if (pending) pending.cmd.to = active;                      // a tap in flight goes to the new board
      if (had) { toast('Using the newest game board'); link.send('hello', { to: active }); }
    }
  }
  function boardCount() { pickBoard(); return boards.size; }

  const link = new SSLink('host', {
    onMessage: m => {
      if (m.type === 'bye') {                                      // a board window is closing
        boards.delete(m.board);
        pickBoard();
        return;
      }
      if (m.type === 'pong') {
        noteBoard(m.board, m.boot);
        if (m.board === active) {
          lastBoardAt = Date.now();
          if (m.seq > lastSeq) link.send('hello', { to: active });    // we missed an update: ask again
        }
        return;
      }
      if (m.type === 'state' && m.state) {
        const meta = m.meta || {};
        if (meta.board) {
          noteBoard(meta.board, meta.boot);
          if (meta.board !== active) return;                          // another (older) board
          if (!(meta.seq > lastSeq)) return;                          // late or out of order
          lastSeq = meta.seq;
        }
        lastBoardAt = Date.now();
        const first = !S;
        S = m.state; META = meta; lastStateAt = Date.now();
        settle(meta);
        // Only rebuild the screen when something besides the clock changed — rebuilding
        // every second would swallow taps that land mid-redraw (Lightning Round!).
        const sig = stateSig(S, META);
        if (sig === lastSig) { updateClock(); renderStatus(); markBusy(); return; }
        lastSig = sig;
        render();
        if (first) toast('Connected to the TV ✓');
      }
    },
    onStatus: st => { net = st; renderStatus(); },
    onConnect: () => link.send('hello', active ? { to: active } : {})
  });
  link.send('hello');
  const helloTimer = setInterval(() => { if (!S) link.send('hello'); else clearInterval(helloTimer); }, 1500);
  // heartbeat: the board answers every ping; silence means the connection died
  setInterval(() => {
    if (document.hidden) return;
    pickBoard();                                   // a board that stopped answering is dropped
    link.send('ping', { active: active });
    if (S && Date.now() - lastBoardAt > 9000) { link.reconnect(); link.send('hello', active ? { to: active } : {}); }
  }, 3000);
  setInterval(renderStatus, 3000);
  // back from the lock screen / another app: always start a fresh connection
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    link.reconnect();
    link.send('hello', active ? { to: active } : {});
  });

  let lastSig = null;
  // read-only handle for the automated tests (tools/test-host.js)
  window.SSHost = { get state() { return S; }, get busy() { return !!pending || queue.length > 0; }, get active() { return active; }, get boards() { return boardCount(); }, get pending() { return pending ? { cmd: pending.cmd, tries: pending.tries } : null; }, get queued() { return queue.length; }, get lastGiveUp() { return lastGiveUp; }, get net() { return { sent: link.sent || 0, errors: link.sendErrors || 0, lastError: link.lastSendError || '', mode: link.status.mode, es: link.es ? link.es.readyState : null }; }, get lastSeq() { return lastSeq; }, link: link };
  function stateSig(st, meta) {
    const copy = Object.assign({}, st, { rev: 0 });
    if (st.ln) copy.ln = Object.assign({}, st.ln, { timer: Object.assign({}, st.ln.timer, { left: 0, endsAt: 0 }) });
    if (st.clock) copy.clock = Object.assign({}, st.clock, { left: 0, endsAt: 0 });
    const m = Object.assign({}, meta, { seq: 0, acks: 0, stale: 0 });   // bookkeeping, not content
    return JSON.stringify(copy) + '|' + JSON.stringify(m);
  }
  function updateClock() {
    if (S && S.clock) document.querySelectorAll('.clockrow .clk').forEach(el => { el.textContent = '⏱ ' + S.clock.left + 's'; });
    if (!S || !S.ln) return;
    const t = S.ln.timer;
    document.querySelectorAll('.ln-clock').forEach(el => {
      el.textContent = t.left;
      el.className = 'ln-clock' + (t.running ? (t.left <= 5 ? ' low' : '') : ' idle');
    });
  }

  // Game taps carry the step they were made on; the board refuses them if the game has
  // already moved on (a stale screen, the laptop keyboard, the Lightning clock running out).
  const STEP_BOUND = new Set(['show', 'next', 'buzz', 'reveal', 'wrong', 'decide', 'revealAll', 'starter',
    'lnTimer', 'lnAnswer', 'lnPass', 'lnClear', 'lnReveal', 'lnNext', 'lnSwap', 'clock', 'swap']);

  // One tap at a time, in order: a tap made while the previous one is still unconfirmed
  // waits its turn (~0.1s on Wi-Fi). It keeps the step it was made on, so if the earlier
  // tap moved the game on, the board refuses it instead of applying it to the wrong step.
  // An accidental double tap on the same button is dropped.
  let lastCmd = '', lastCmdAt = 0;
  const queue = [];
  function send(c, extra) {
    const sig = c + JSON.stringify(extra || {});
    const now = Date.now();
    if (sig === lastCmd && now - lastCmdAt < 350) return;   // a real double tap lands within ~0.3s
    if (queue.length >= 4) { nudgeBusy(); return; }         // the TV isn't keeping up: don't pile up taps
    lastCmd = sig; lastCmdAt = now;
    if (navigator.vibrate) { try { navigator.vibrate(c === 'wrong' ? [35, 50, 35] : 12); } catch (e) { /* ignore */ } }
    const cmd = Object.assign({ c: c, id: HOST_ID + '.' + (++cmdNo) }, extra || {});
    if (S && STEP_BOUND.has(c)) cmd.at = SSEngine.stepKey(S);
    queue.push(cmd);
    pump();
  }
  function pump() {
    if (pending || !queue.length) return;
    const cmd = queue.shift();
    if (active) cmd.to = active;
    pending = { cmd: cmd, tries: 0, timer: 0 };
    transmit();
  }
  function transmit() {
    pending.tries++;
    link.send('cmd', { cmd: pending.cmd });
    clearTimeout(pending.timer);
    pending.timer = setTimeout(retry, pending.tries === 1 ? 1500 : 2500);
    markBusy();
  }
  function retry() {
    if (!pending) return;
    if (pending.tries >= 4) {                       // ~9 s without an answer: give the screen back
      lastGiveUp = pending.cmd;
      pending = null; queue.length = 0; markBusy();
      toast('The TV isn\'t answering. Check the game is still open on the laptop.');
      return;
    }
    if (pending.tries >= 2) link.reconnect();      // the connection may be dead: rebuild it
    link.send('hello', active ? { to: active } : {});
    transmit();                                     // same id: the board applies it only once
  }
  /** A state update arrived: is our tap confirmed (or refused as out of date)? */
  function settle(meta) {
    if (!pending) return;
    const id = pending.cmd.id;
    const acked = !meta.board || (meta.acks || []).indexOf(id) >= 0;   // an older board without acks: any update counts
    if (!acked) return;
    clearTimeout(pending.timer);
    pending = null;
    if ((meta.stale || []).indexOf(id) >= 0) {
      // the game moved on before this tap: drop the rest of the queue too (made on the same old screen)
      queue.length = 0;
      toast('The game had already moved on. Check the screen and tap again.');
    }
    markBusy();
    pump();
  }
  function markBusy() { document.body.classList.toggle('busy', !!pending || queue.length > 0); renderStatus(); }
  function nudgeBusy() {
    document.body.classList.remove('nudge'); void document.body.offsetWidth; document.body.classList.add('nudge');
  }
  /** Settings and other messages that don't need a confirmation (still sent to our board only). */
  function direct(cmd) {
    if (active) cmd.to = active;
    link.send('cmd', { cmd: cmd });
  }
  function setSettings(patch) { direct({ c: 'settings', settings: patch }); }

  /* ------------------------------------------------------------------ */
  // Trust the heartbeat, not the connection's own "open" flag: a phone can keep a dead
  // connection looking open. The board answers a ping every 3 s.
  function tvConnected() {
    if (!S) return false;
    return Date.now() - lastBoardAt < 10000;
  }

  function renderStatus() {
    const dot = $('#sdot'), txt = $('#stText');
    const cover = $('#cover');
    if (net.denied) {
      dot.className = 'sdot bad'; txt.textContent = 'Link expired';
      cover.hidden = false;
      $('#coverSpin').hidden = true;
      $('#coverTitle').textContent = 'This host link is out of date';
      $('#coverText').innerHTML = 'Scan the QR code on the TV again to reconnect.';
      return;
    }
    if (pending && pending.tries > 1) {             // a tap is being resent
      dot.className = 'sdot';
      txt.textContent = 'Syncing with the TV…';
      cover.hidden = true;
    } else if (tvConnected()) {
      dot.className = 'sdot ok';
      const n = Math.max(boardCount(), 0);
      txt.textContent = n > 1 ? '⚠ ' + n + ' boards open: using the newest' : 'TV connected';
      cover.hidden = true;
    } else {
      dot.className = 'sdot';
      txt.textContent = S ? 'Reconnecting…' : 'Connecting…';
      if (!S) {
        cover.hidden = false;
        $('#coverSpin').hidden = false;
        $('#coverTitle').textContent = 'Connecting to the TV…';
        $('#coverText').innerHTML = isLocal
          ? 'Keep the game board open in another window on this laptop.'
          : link.online ? 'Make sure this phone has <b>internet</b> and the game is open on the TV. This can take a few seconds.'
          : 'Make sure this phone is on the <b>same Wi-Fi</b> as the laptop and the game is open on the TV.';
      }
    }
  }

  /* ------------------------------------------------------------------ */
  /* rendering helpers                                                  */
  function withFocusKept(fn) {
    const a = document.activeElement;
    const id = a && a.id;
    let sel = null, val = null;
    if (id && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA')) {
      val = a.value;
      try { sel = [a.selectionStart, a.selectionEnd]; } catch (e) { sel = null; }
    }
    fn();
    if (id) {
      const el = document.getElementById(id);
      if (el && el !== a) {
        if (val !== null) el.value = val;
        el.focus({ preventScroll: true });
        if (sel) { try { el.setSelectionRange(sel[0], sel[1]); } catch (e) { /* ignore */ } }
      }
    }
  }

  const T = i => esc(S.teams[i].name);
  const Ts = i => { const n = S.teams[i].name; return esc(n) + (/s$/i.test(n) ? '’' : '’s'); };   // Falcons’ · Ali’s
  const btn = (label, attrs, cls) => '<button class="b ' + (cls || '') + '" ' + (attrs || '') + '>' + label + '</button>';
  const tgl = (key, title, sub, on) => '<div class="tgl' + (on ? ' on' : '') + '" data-tg="' + key + '"><div class="l"><b>' + title + '</b>' + (sub ? '<span>' + sub + '</span>' : '') + '</div><div class="sw"></div></div>';
  const seg = (key, opts, cur) => '<div class="seg">' + opts.map(o => '<button data-set="' + key + '" data-val="' + o[0] + '" class="' + (String(cur) === String(o[0]) ? 'on' : '') + '">' + o[1] + '</button>').join('') + '</div>';

  function render() {
    renderStatus();
    if (!S) return;
    withFocusKept(() => {
      renderScores();
      const view = VIEWS[S.screen] || VIEWS.lobby;
      $('#main').innerHTML = view();
      $('#foot').innerHTML = FOOTERS[S.screen] ? FOOTERS[S.screen]() : '';
      if (ui.sheet) renderSheet();
    });
    showNewStep();
  }

  /** When the round moves to a new step and the host had scrolled down (to tap an answer),
   *  bring the new instructions back into view. Same-step updates never move the page. */
  let lastStepKey = null;
  function showNewStep() {
    const r = S.round, ln = S.ln;
    const key = S.screen + '|' + (S.screen === 'board' && r ? [r.no, r.qid, r.phase, r.faceoff.step, r.faceoff.tries.length, r.faceoff.misses || 0].join(',') : '') +
      (S.screen === 'lightning' && ln ? [ln.player, ln.stage, ln.done].join(',') : '');
    if (key === lastStepKey) return;
    const first = lastStepKey === null;
    lastStepKey = key;
    if (first || ui.sheet) return;
    const card = document.querySelector('#main .phase');
    if (!card) { if (S.screen !== 'lobby') window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    const head = document.querySelector('.h-top').offsetHeight;
    const top = card.getBoundingClientRect().top;
    if (top < head + 4) window.scrollTo({ top: Math.max(0, window.scrollY + top - head - 10), behavior: 'smooth' });
  }

  function renderScores() {
    const el = $('#scores');
    if (S.screen === 'lobby') { el.innerHTML = ''; el.hidden = true; return; }
    el.hidden = false;
    const r = S.round;
    let bank = 0, bankLbl = 'BANK';
    let on = -1, steal = -1;
    if (S.screen === 'lightning' && S.ln) { bank = SSEngine.lnTotal(S.ln); bankLbl = 'BONUS'; }
    else if (r) {
      bank = r.phase === 'done' ? r.awarded : r.bank * r.mult;
      if (r.phase === 'play') on = r.control;
      if (r.phase === 'steal') { on = r.control; steal = 1 - r.control; }
      if (r.phase === 'faceoff' && r.faceoff.step === 'answer') on = r.faceoff.turn;
      if (r.phase === 'faceoff' && r.faceoff.step === 'decide') on = r.faceoff.winner;
    }
    const sc = i => '<div class="sc' + (i ? ' r' : '') + (on === i && steal < 0 ? ' on' : '') + (steal === i ? ' steal' : '') + '"><div class="n">' + (S.settings.emblems[i] ? esc(S.settings.emblems[i]) + ' ' : '') + T(i) + '</div><div class="v">' + S.teams[i].score + '</div></div>';
    el.innerHTML = sc(0) + '<div class="bankbox"><div class="n">' + bankLbl + '</div><div class="v">' + bank + '</div></div>' + sc(1);
  }

  function roundLabel() {
    const r = S.round;
    if (!r) return '';
    const total = S.settings.rounds + (S.extra || 0);
    let t = r.tiebreak ? 'Tiebreaker' : 'Round ' + r.no + ' of ' + total;
    if (r.mult > 1) t += ' · ' + (r.mult === 2 ? 'Double' : 'Triple') + ' ×' + r.mult;
    return t;
  }

  function nextStep() {
    const total = S.settings.rounds + (S.extra || 0);
    if (!S.endNow && S.roundNo < total) return { label: 'Next round ▶', cls: 'gold' };
    if (S.teams[0].score === S.teams[1].score) return { label: 'Tiebreaker round ▶', cls: 'gold' };
    if (S.settings.lightning) return { label: '⚡ Lightning Round', cls: 'gold' };
    return { label: '🏆 Final results', cls: 'gold' };
  }

  /* ------------------------------------------------------------------ */
  /* views                                                              */
  const VIEWS = {
    lobby() {
      const st = S.settings;
      const stats = META.stats || {};
      const byCat = stats.byCat || [];
      const catChip = c => {
        const b = byCat.find(x => x.id === c.id) || {};
        const n = b.total != null ? b.fresh + ' new of ' + b.total : c.sub;
        return '<button class="chip' + (st.cats.indexOf(c.id) >= 0 ? ' on' : '') + '" data-cat="' + c.id + '"><b>' + esc(c.name) + '</b><span>' + esc(n) + '</span></button>';
      };
      return '<div class="split"><div class="col">' +
        '<div class="card">' +
        '<div class="eyebrow">Game setup</div><h2>You\'re the host! 🎤</h2>' +
        '<p>Set things up, then press Start. The TV shows the board — you see all the answers here.</p>' +
        '<div class="field"><div class="lbl">Quick setup</div><div class="presets">' +
        Object.keys(SSEngine.PRESETS).map(k => { const p = SSEngine.PRESETS[k]; return '<button class="preset' + (presetOn(p) ? ' on' : '') + '" data-preset="' + k + '"><b>' + esc(p.label) + '</b><span>' + esc(p.sub) + '</span></button>'; }).join('') +
        '</div></div>' +
        '<div class="grid2 mt2">' +
        '<div class="field" style="margin:0"><label for="t0">Team 1</label><input class="inp" id="t0" maxlength="22" value="' + esc(st.teams[0]) + '" autocomplete="off"></div>' +
        '<div class="field" style="margin:0"><label for="t1">Team 2</label><input class="inp" id="t1" maxlength="22" value="' + esc(st.teams[1]) + '" autocomplete="off"></div>' +
        '</div>' +
        '<div class="field"><div class="lbl">Team badges</div>' + [0, 1].map(i =>
          '<div class="embrow"><span class="embname">' + esc(st.teams[i]) + '</span><div class="embs">' +
          SSEngine.EMBLEMS.map(e => '<button class="emb' + (st.emblems[i] === e ? ' on' : '') + '" data-emb="' + i + '" data-val="' + e + '">' + e + '</button>').join('') +
          '</div></div>').join('') + '</div>' +
        '<div class="field"><div class="lbl">Who answers first each round?</div>' + seg('starts', [['faceoff', '⚡ Face-off<small>one player each, first to tap</small>'], ['turns', '🔁 Take turns<small>teams alternate rounds</small>']], st.starts) + '</div>' +
        '<div class="field"><div class="lbl">Rounds</div>' + seg('rounds', [[3, '3'], [4, '4'], [5, '5'], [6, '6'], [8, '8'], [10, '10'], [12, '12'], [15, '15'], [20, '20']], st.rounds) + '</div>' +
        '<div class="field"><div class="lbl">Points</div>' + seg('scoring', [['classic', 'Classic<small>last rounds ×2, ×3</small>'], ['rising', 'Rising<small>×1, ×2, ×3…</small>'], ['flat', 'Simple<small>all ×1</small>']], st.scoring) + '</div>' +
        '<div class="field"><div class="lbl">Question topics</div><div class="chips">' + CATS.filter(c => c.id !== 'custom' || (META.custom || []).length).map(catChip).join('') + '</div>' +
        '<div class="grid2 mt">' + btn('✎ Our own questions', 'data-ui="custom"', 'sm') + btn(META.rules ? 'Hide rules on TV' : '📖 Show rules on TV', 'data-c="rules"', 'sm') + '</div>' +
        (stats.pool != null ? '<div class="note"><b>' + stats.fresh + '</b> of ' + stats.pool + ' questions in these topics haven\'t been played yet.</div>' : '') + '</div>' +
        '<div class="field"><div class="lbl">Bonus round</div>' + tgl('lightning', '⚡ Lightning Round', 'The winning team plays for a big finish', st.lightning) +
        (st.lightning ? '<div class="mt">' + seg('target', [[150, 'Goal 150'], [200, 'Goal 200'], [250, 'Goal 250']], st.target) + '</div><div class="mt">' + seg('times', [['15,20', '15s / 20s'], ['20,25', '20s / 25s'], ['25,30', '25s / 30s'], ['30,35', '30s / 35s']], st.times.join(',')) + '</div>' : '') +
        '</div>' +
        (HAS_ARABIC ? '<div class="field"><div class="lbl">Language</div>' + tgl('arabic', 'Arabic subtitles · عربي', 'Every question and answer in Arabic under the English', st.arabic) + '</div>' : '') +
        '<div class="field"><div class="lbl">Sound on the TV</div>' + tgl('sound', 'Sound effects', 'Dings, buzzers and stings', st.sound) +
        '<div class="mt" style="display:flex;gap:10px;align-items:center"><input type="range" min="0" max="100" step="5" id="vol" value="' + Math.round(st.volume * 100) + '"><button class="b sm" style="width:auto" data-c="testSound">▶ Test</button></div></div>' +
        '</div></div>' +
        '<div class="col">' + howtoCard() + '</div></div>';
    },

    intro() {
      const r = S.round;
      const turns = S.settings.starts === 'turns';
      const first = turns ? SSEngine.upcomingStarter(S) : 0;
      const step = turns
        ? { title: '▶ ' + T(first) + ' play first this round', desc: 'Show the question when everyone\'s ready.',
          tools: '<div class="tools">' + btn('⇄ ' + T(1 - first) + ' instead', 'data-c="starter"', 'xs') + '</div>' }
        : { title: 'Get one player from each team ready', desc: 'Then show the question and watch who taps first.', tools: '' };
      return '<div class="split"><div class="col">' +
        '<div class="rcard blue">' +
        '<div class="rhead"><span class="rlabel">' + esc(roundLabel()) + ' · ' + esc(catName(r.cat)) + '</span></div>' +
        '<div class="qbox">' + esc(r.q) + (S.settings.arabic && r.qa ? '<span class="qa ar">' + esc(r.qa) + '</span>' : '') + '</div>' +
        '<div class="rstep phase step-card"><div class="t">' + step.title + '</div><div class="d">' + step.desc + '</div>' + step.tools + '</div>' +
        '</div>' +
        '<div class="tools mt">' + btn('↻ Swap question', 'data-c="swap"', 'xs') + btn('📋 Choose one', 'data-ui="picker"', 'xs') + btn(ui.preview ? 'Hide answers' : '👀 Peek at answers', 'data-ui="preview"', 'xs') + '</div>' +
        '</div><div class="col">' + (ui.preview ? answerList(r, 'preview') : '') + '</div></div>';
    },

    board() {
      const r = S.round;
      // One card says where we are and what to do; answers can only be tapped when a tap
      // counts; the footer holds this step's buttons. Tablet / sideways: card left, answers right.
      return '<div class="split"><div class="col">' + roundCard(r) + '</div><div class="col">' + answerList(r, answersOpen(r) ? 'open' : 'locked') + '</div></div>';
    },

    lightning() { return lightningView(); },

    final() {
      const w = S.winner == null ? (S.teams[0].score >= S.teams[1].score ? 0 : 1) : S.winner;
      let ln = '';
      if (S.ln && S.ln.done) {
        const tot = SSEngine.lnTotal(S.ln);
        ln = '<p class="mt">' + (S.ln.won ? '⚡ Won the Lightning Round with <b>' + tot + '</b> points!' : '⚡ Lightning Round: ' + tot + ' points — so close!') + '</p>';
      }
      return '<div class="narrow"><div class="card final-card"><div class="trophy">🏆</div><div class="eyebrow mt">Winners</div><div class="w">' + T(w) + '</div>' +
        '<p class="mt">' + T(0) + ' <b>' + S.teams[0].score + '</b> &nbsp;·&nbsp; ' + T(1) + ' <b>' + S.teams[1].score + '</b></p>' + ln +
        ((S.log || []).length ? '<div class="rlog">' + S.log.map(x => '<span>' + (x.tiebreak ? 'Tiebreak' : 'R' + x.no) + ' · <b>' + T(x.winner) + '</b> +' + x.pts + (x.why === 'steal' ? ' 💥' : '') + '</span>').join('') + '</div>' : '') +
        ((META.record || []).length ? '<p class="mt">🏆 Wins on this laptop: ' + META.record.map(t => esc(t.name) + ' <b>' + t.n + '</b>').join(' · ') + '</p>' : '') +
        '</div>' +
        '<div class="mt2">' + btn('↻ Play again — same teams', 'data-c="start"', 'gold big') + '</div>' +
        '<div class="mt">' + btn('⌂ Back to setup', 'data-c="lobby"') + '</div></div>';
    }
  };

  /* ---- the round, in order: face-off → play or pass → playing → steal → points ----
   * (take turns: playing → steal → points) */
  const STEPS = ['Face-off', 'Play / pass', 'Playing', 'Steal', 'Points'];
  const stepList = r => (r.turns ? [2, 3, 4] : [0, 1, 2, 3, 4]);
  function stepIndex(r) {
    if (r.phase === 'faceoff') return r.faceoff.step === 'decide' ? 1 : 0;
    return { play: 2, steal: 3, done: 4 }[r.phase] || 0;
  }
  /** Slim progress dots; the step names stay readable to screen readers (and tests). */
  function stepper(r) {
    const cur = stepIndex(r);
    const noSteal = r.phase === 'done' && r.why !== 'steal' && r.why !== 'defend';   // board cleared (or fixed by hand)
    return '<ol class="steps" aria-label="Round steps">' + stepList(r).map(i => {
      const skipped = i === 3 && noSteal;
      const cls = i === cur ? 'now' : i < cur ? (skipped ? 'skip' : 'done') : '';
      return '<li class="' + cls + '"' + (i === cur ? ' aria-current="step"' : '') + '><i></i><span>' + STEPS[i] + '</span></li>';
    }).join('') + '</ol>';
  }
  /** Answers can be tapped only when a tap means something. */
  function answersOpen(r) {
    if (r.phase === 'faceoff') return r.faceoff.step === 'answer';
    return r.phase === 'play' || r.phase === 'steal' || r.phase === 'done';
  }

  /** The one card for the round: round · topic + progress, the question, and what to do now. */
  function roundCard(r) {
    const p = stepInfo(r);
    return '<div class="rcard ' + p.cls + '">' +
      '<div class="rhead"><span class="rlabel">' + esc(roundLabel()) + ' · ' + esc(catName(r.cat)) + '</span>' + stepper(r) + '</div>' +
      '<div class="qbox">' + esc(r.q) + (S.settings.arabic && r.qa ? '<span class="qa ar">' + esc(r.qa) + '</span>' : '') + '</div>' +
      '<div class="rstep phase step-card"><div class="t">' + p.title + '</div>' + (p.desc ? '<div class="d">' + p.desc + '</div>' : '') + (p.tools ? '<div class="tools clockrow">' + p.tools + '</div>' : '') + '</div>' +
      '</div>';
  }

  /** What to do right now: one short title, one short line, and the few extras that fit. */
  function stepInfo(r) {
    const fo = r.faceoff;
    switch (r.phase) {
      case 'faceoff':
        if (fo.step === 'buzz') {
          return { cls: '', title: fo.misses ? '🙈 Both missed. Next two players!' : '⚡ Who tapped first?',
            desc: (fo.misses ? 'Read the question again.' : 'Read the question out loud.') + (S.settings.phoneBuzzers ? ' (Or they buzz in on their phones.)' : '') };
        }
        if (fo.step === 'answer') {
          if (!fo.tries.length) {
            return { cls: '', title: '🎤 ' + T(fo.turn) + ' tapped first',
              desc: 'Tap their answer below, or ✕ if it\'s not there.',
              tools: btn('⇄ ' + T(1 - fo.turn) + ' were first', 'data-c="buzz" data-team="' + (1 - fo.turn) + '"', 'xs') + timer(r, 10) };
          }
          const t0 = fo.tries[0];
          return t0.i >= 0
            ? { cls: '', title: '🎤 ' + T(fo.turn) + ': beat #' + (t0.i + 1) + '?', desc: (t0.i === 1 ? 'Only #1 beats it.' : 'A higher answer (#1–#' + t0.i + ') wins.') + ' Tap it, or ✕.', tools: timer(r, 10) }
            : { cls: '', title: '🎤 ' + T(fo.turn) + ': any answer wins', desc: Ts(t0.team) + ' missed. Tap their answer, or ✕.', tools: timer(r, 10) };
        }
        return { cls: '', title: '🏆 ' + T(fo.winner) + ' won the face-off', desc: 'Play or pass?' };
      case 'play': {
        const pips = '<span class="pips">' + [0, 1, 2].map(i => '<i class="' + (i < r.strikes ? 'on' : '') + '">✕</i>').join('') + '</span>';
        const left = r.answers.filter(a => !a.shown).length;
        const fresh = r.turns && !r.strikes && !r.answers.some(a => a.shown);
        return { cls: 'blue', title: '▶ ' + T(r.control) + (r.turns && fresh ? ' play first' : '') + ' ' + pips,
          desc: 'Tap right answers · ✕ for wrong · ' + left + ' left',
          tools: (fresh ? btn('⇄ ' + T(1 - r.control) + ' instead', 'data-c="starter"', 'xs') : '') + timer(r, 10) };
      }
      case 'steal':
        return { cls: 'red', title: '🎯 ' + T(1 - r.control) + ' can steal ' + (r.bank * r.mult) + '!',
          desc: 'One answer. On the board → tap it. Not there → Steal failed.', tools: timer(r, 20) };
      case 'done': {
        const hidden = r.answers.filter(a => !a.shown).length;
        const title = r.why === 'steal' ? '💥 ' + T(r.winner) + ' stole ' + r.awarded + '!'
          : r.why === 'defend' ? '🛡 Steal failed · +' + r.awarded + ' ' + T(r.winner)
            : r.why === 'clear' ? '🎉 Board cleared · +' + r.awarded + ' ' + T(r.winner)
              : '🎉 +' + r.awarded + ' for ' + T(r.winner);
        return { cls: 'green', title: title, desc: hidden ? 'Show the rest, then go on.' : '' };
      }
      default: return { cls: '', title: '', desc: '' };
    }
  }

  /** One countdown pill that fits the moment (10 s to answer, 20 s to steal); both are in the menu too. */
  function timer(r, sec) {
    if (r.phase === 'done') return '';
    const c = S.clock;
    return c && c.running
      ? '<span class="clk">⏱ ' + c.left + 's</span>' + btn('Stop', 'data-c="clock" data-act="stop"', 'xs')
      : btn('⏱ ' + sec + 's', 'data-c="clock" data-act="start" data-sec="' + sec + '"', 'xs');
  }

  function presetOn(p) {
    const st = S.settings;
    return Object.keys(p.settings).every(k => JSON.stringify(st[k]) === JSON.stringify(p.settings[k]));
  }

  function pickerSheet() {
    const st = S.settings;
    const all = BANK.main.concat(META.custom || []);
    const cats = CATS.filter(c => c.id !== 'custom' || (META.custom || []).length);
    const q = ui.pickQ.trim().toLowerCase();
    let list = all.filter(x => (ui.pickCat === 'all' ? st.cats.indexOf(x.cat) >= 0 : x.cat === ui.pickCat));
    if (q) list = list.filter(x => x.q.toLowerCase().indexOf(q) >= 0 || x.a.some(a => a[0].toLowerCase().indexOf(q) >= 0));
    const inGame = new Set(S.gameQ || []);
    const cur = S.round && S.round.qid;
    let h = '<div class="sheet-head"><h2>Choose a question</h2><button class="icon-btn" data-ui="close" aria-label="Close">✕</button></div>' +
      '<input class="inp mt" id="pickSearch" placeholder="Search questions or answers…" value="' + esc(ui.pickQ) + '" autocomplete="off">' +
      '<div class="seg mt hscroll"><button data-ui="pickcat" data-cat="all" class="' + (ui.pickCat === 'all' ? 'on' : '') + '">My topics</button>' +
      cats.map(c => '<button data-ui="pickcat" data-cat="' + c.id + '" class="' + (ui.pickCat === c.id ? 'on' : '') + '">' + esc(c.name) + '</button>').join('') + '</div>' +
      '<p class="note">' + list.length + ' question' + (list.length === 1 ? '' : 's') + (list.length > 80 ? ' — showing the first 80, search to narrow down' : '') + '</p><div class="plist">';
    list.slice(0, 80).forEach(x => {
      const used = inGame.has(x.id) && x.id !== cur;
      h += '<button class="pq' + (x.id === cur ? ' cur' : '') + '" ' + (used || x.id === cur ? 'disabled' : 'data-ui="pick" data-id="' + esc(x.id) + '"') + '>' +
        '<b>' + esc(x.q) + '</b><span>' + esc(catName(x.cat)) + ' · ' + x.a.length + ' answers' + (x.id === cur ? ' · current' : used ? ' · played this game' : '') + '</span></button>';
    });
    return h + '</div>';
  }

  /** Arabic subtitle for an answer ('' when subtitles are off or there's no translation). */
  const arOf = (text, qid) => (S.settings.arabic && window.SSAnswerAr ? window.SSAnswerAr(text, qid) : '');
  const arSmall = (text, qid) => { const a = arOf(text, qid); return a ? '<small class="ar">' + esc(a) + '</small>' : ''; };

  /** mode: 'open' (taps reveal), 'locked' (read-only until the right step), 'preview' (before the round). */
  function answerList(r, mode) {
    const open = mode === 'open';
    return '<div class="answers' + (open ? '' : ' locked') + '">' + answersHead(r, mode) + r.answers.map((a, i) => {
      const cls = 'ans' + (a.shown ? ' shown' : '') + (a.late ? ' late' : '');
      const inner = '<span class="no">' + (a.shown ? '✓' : i + 1) + '</span><span class="tx" dir="auto">' + esc(a.text) + arSmall(a.text, r.qid) + '</span><span class="pt">' + a.pts + '</span>';
      // read-only rows aren't buttons at all, so a stray tap can't do anything
      return open && !a.shown ? '<button class="' + cls + '" data-c="reveal" data-i="' + i + '">' + inner + '</button>' : '<div class="' + cls + '">' + inner + '</div>';
    }).join('') + '</div>';
  }
  function answersHead(r, mode) {
    let t = '';
    if (mode === 'preview') t = '👀 Only you can see these';
    else if (mode === 'locked') t = r.phase === 'faceoff' && r.faceoff.step === 'buzz' ? '🔒 Pick who tapped first to unlock' : '🔒 Waiting for play or pass';
    else if (r.phase === 'done' && r.answers.some(a => !a.shown)) t = 'Tap a hidden answer to show it on the TV (no points)';
    return t ? '<div class="ans-head">' + t + '</div>' : '';
  }

  function howtoCard() {
    return '<div class="card howto"><div class="eyebrow">How to host</div>' +
      (ui.howto ? '<ol>' +
        '<li><b>One step at a time:</b> this phone walks you through every round in order and only shows the buttons for the step you\'re on.</li>' +
        '<li><b>Face-off:</b> one player from each team. Read the question; tap the team whose player tapped first, then their answer (or ✕). The higher answer wins.</li>' +
        '<li><b>Play or pass:</b> the winning team chooses to play or hand it over.</li>' +
        '<li><b>Prefer no face-off?</b> Pick <b>Take turns</b> in setup: the teams simply alternate rounds.</li>' +
        '<li><b>Playing:</b> the team takes turns answering. Tap each correct answer. Wrong = ✕ strike.</li>' +
        '<li><b>3 strikes:</b> the other team gets one guess to steal all the points.</li>' +
        '<li><b>You judge:</b> if an answer means the same thing as one on the board, count it!</li>' +
        '<li><b>Mistake?</b> Tap ↶ Undo — always safe.</li>' +
        '<li><b>Lightning Round:</b> two players from the winning team answer 5 quick questions against the clock. Reach the goal to win!</li>' +
        '</ol>' + btn('Got it', 'data-ui="howto"', 'sm') : '<p>Quick guide to running the game.</p><div class="mt">' + btn('Show the rules', 'data-ui="howto"', 'sm') + '</div>') +
      '</div>';
  }

  /* ---------------- lightning ---------------- */
  function lightningView() {
    const ln = S.ln;
    const p = ln.player;
    const team = T(ln.team);
    const row = ln.entries[p];
    const allShown = row.every(e => e.shown);
    const total = SSEngine.lnTotal(ln);
    let title, desc, cls = '';
    if (ln.done) {
      title = ln.won ? '🎉 Lightning Round won by ' + team + '!' : '😅 So close — ' + total + ' points';
      desc = ln.won ? total + ' points — goal was ' + S.settings.target + '.' : 'The goal was ' + S.settings.target + '. Great effort!';
      cls = ln.won ? 'green' : 'blue';
    } else if (ln.stage === 'ready') {
      title = 'Player ' + (p + 1) + ' — get ready';
      desc = p === 0
        ? 'Send the second player out of the room (or cover their ears!). Tap Start, read each question quickly, and tap what they say.'
        : 'Bring Player 2 back. Player 1\'s answers are hidden on the TV. If they repeat one, you\'ll hear a buzzer — ask again.';
    } else if (ln.stage === 'run') {
      title = '⏱ Player ' + (p + 1) + ' — go!';
      desc = 'Read the highlighted question, tap their answer. No match? Tap ✕. Stuck? Pass and come back.';
    } else if (allShown && p === 0) {
      title = 'Player 1 scored ' + row.reduce((a, e) => a + e.pts, 0);
      desc = 'Now bring in Player 2. They need ' + Math.max(0, S.settings.target - total) + ' more points.';
      cls = 'blue';
    } else {
      title = 'Reveal Player ' + (p + 1) + '\'s answers';
      desc = 'Tap Reveal to show each answer and its points on the TV, one by one.';
      cls = 'blue';
    }
    const t = ln.timer;
    const clockCls = 'ln-clock' + (t.running ? (t.left <= 5 ? ' low' : '') : ' idle');
    let html = '<div class="phase ' + cls + '"><div class="eyebrow">⚡ Lightning Round · ' + team + '</div>' +
      '<div class="ln-top mt"><div class="' + clockCls + '">' + t.left + '</div><div><div class="t">' + title + '</div><div class="d">' + desc + '</div></div></div>';
    if (!ln.done && (ln.stage === 'ready' || ln.stage === 'run')) {
      html += '<div class="row">' +
        (t.running ? btn('❚❚ Pause', 'data-c="lnTimer" data-act="pause"') : btn('▶ ' + (ln.stage === 'ready' ? 'Start' : 'Resume'), 'data-c="lnTimer" data-act="start"', 'gold')) +
        btn('+5s', 'data-c="lnTimer" data-act="add" data-sec="5"') +
        (ln.stage === 'run' ? btn('Stop & reveal', 'data-c="lnReveal"') : '') + '</div>';
      if (ln.stage === 'ready') {
        html += '<div class="field"><label for="lnName' + p + '">Player ' + (p + 1) + ' name (optional)</label><input class="inp" id="lnName' + p + '" data-lnname="' + p + '" maxlength="18" value="' + esc(ln.names[p] || '') + '" autocomplete="off"></div>';
      }
      if (p === 1) html += '<div class="row">' + btn('🔔 Duplicate buzzer', 'data-c="lnDup"', 'sm') + btn(ln.hide ? 'Show P1 on TV' : 'Hide P1 on TV', 'data-c="lnHide"', 'sm') + '</div>';
    }
    html += '</div>';
    html = '<div class="split ln-split"><div class="col">' + html + '</div><div class="col">';   // timer + controls | the five questions

    ln.qs.forEach((q, qi) => {
      const e = row[qi];
      const cur = !ln.done && qi === ln.cur && (ln.stage === 'ready' || ln.stage === 'run');
      const editable = !ln.done && !e.shown && ln.stage !== 'ready';
      const open = cur || (editable && e.i === null && ln.stage === 'reveal');
      let res = '';
      if (e.i !== null) res = '<div class="res' + (e.pts ? '' : ' zero') + '">' + esc(e.text || 'No match') + ' · ' + e.pts + (e.shown ? ' ✓' : '') + '</div>';
      else if (e.pass) res = '<div class="res pass">passed</div>';
      html += '<div class="ln-q' + (cur ? ' cur' : '') + '"><button class="head" data-c="lnGoto" data-q="' + qi + '"><span class="qn">' + (qi + 1) + '</span><span class="qt">' + esc(q.q) + (S.settings.arabic && q.qa ? '<br><small class="ar" style="color:var(--blue-200)">' + esc(q.qa) + '</small>' : '') + '</span>' + res + '</button>';
      if (open || (ln.stage === 'ready' && p === 0)) {
        html += '<div class="body">';
        if (p === 1) {
          const e0 = ln.entries[0][qi];
          html += '<p class="ln-p1">Player 1 said: <b>' + esc(e0.text || (e0.i === -1 ? 'no match' : '—')) + '</b> (' + e0.pts + ')</p>';
        }
        if (ln.stage === 'ready' && p === 0) {
          html += '<div class="ln-chips">' + q.answers.map(a => '<span class="lchip" style="cursor:default"><span>' + esc(a.text) + arSmall(a.text, q.id) + '</span><i>' + a.pts + '</i></span>').join('') + '</div>' +
            '<div class="mt">' + btn('↻ Swap this question', 'data-c="lnSwap" data-q="' + qi + '"', 'sm') + '</div>';
        } else {
          const p1i = p === 1 ? ln.entries[0][qi].i : null;
          html += '<div class="ln-chips">' + q.answers.map((a, ai) =>
            '<button class="lchip' + (e.i === ai ? ' sel' : '') + (p1i === ai ? ' taken' : '') + '" data-c="lnAnswer" data-q="' + qi + '" data-i="' + ai + '"><span>' + esc(a.text) + arSmall(a.text, q.id) + '</span><i>' + a.pts + '</i></button>').join('') +
            '<button class="lchip none" data-ln-none="' + qi + '">✕ Not on the list — 0 points</button></div>' +
            '<div class="field"><input class="inp" id="lnTxt' + p + '_' + qi + '" data-lntext="' + qi + '" maxlength="40" placeholder="What did they say? (optional, shows on TV)" value="' + esc(ui.lnText[p + '_' + qi] || '') + '" autocomplete="off"></div>' +
            '<div class="grid2 mt">' + btn('Pass ↷', 'data-c="lnPass" data-q="' + qi + '"', 'sm') + (e.i !== null ? btn('Clear', 'data-c="lnClear" data-q="' + qi + '"', 'sm') : '<span></span>') + '</div>';
        }
        html += '</div>';
      }
      html += '</div>';
    });
    return html + '</div></div>';
  }

  /* ------------------------------------------------------------------ */
  /* sticky footer                                                      */
  const undoBtn = () => '<div class="undo">' + btn('<span class="stack">↶<small>Undo</small></span>', 'data-c="undo"' + (META.canUndo ? '' : ' disabled'), 'big') + '</div>';
  const FOOTERS = {
    lobby() { return '<div class="wrap"><div class="main">' + btn('▶ Start the game', 'data-c="start"', 'gold big') + '</div></div>'; },
    intro() { return '<div class="wrap">' + undoBtn() + '<div class="main">' + btn('Show question on TV ▶', 'data-c="show"', 'gold big') + '</div></div>'; },
    board() {
      // only the buttons for the current step: no ✕ before a team is answering, no
      // "next round" before the round is over
      const r = S.round;
      const fo = r.faceoff;
      const stack = (big, small) => '<span class="stack">' + big + '<small>' + small + '</small></span>';
      const em = i => (S.settings.emblems[i] ? esc(S.settings.emblems[i]) + ' ' : '');
      let main;
      switch (r.phase) {
        case 'faceoff':
          if (fo.step === 'buzz') {
            main = '<div class="grid2">' + [0, 1].map(i => btn(stack(em(i) + T(i), 'tapped first'), 'data-c="buzz" data-team="' + i + '"', 'blue big')).join('') + '</div>';
          } else if (fo.step === 'answer') {
            main = btn(stack('✕ Not on the board', Ts(fo.turn) + ' answer'), 'data-c="wrong"', 'red big');
          } else {
            main = '<div class="grid2">' + btn(stack('▶ Play', T(fo.winner) + ' answer'), 'data-c="decide" data-play="1"', 'gold big') +
              btn(stack('Pass ↷', T(1 - fo.winner) + ' answer'), 'data-c="decide" data-play="0"', 'big') + '</div>';
          }
          break;
        case 'play': main = btn(stack('✕ Wrong', 'strike ' + Math.min(3, r.strikes + 1) + ' of 3'), 'data-c="wrong"', 'red big'); break;
        case 'steal': main = btn(stack('✕ Steal failed', 'points stay with ' + T(r.control)), 'data-c="wrong"', 'red big'); break;
        case 'done': {
          const n = nextStep();
          main = r.answers.some(a => !a.shown)
            ? '<div class="grid2">' + btn('👁 Show the rest', 'data-c="revealAll"', 'gold big') + btn(n.label, 'data-c="next"', 'big') + '</div>'
            : btn(n.label, 'data-c="next"', n.cls + ' big');
          break;
        }
        default: main = '';
      }
      return '<div class="wrap">' + undoBtn() + '<div class="main">' + main + '</div></div>';
    },
    lightning() {
      const ln = S.ln;
      let main = '';
      const row = ln.entries[ln.player];
      if (ln.done) main = btn('🏆 Show the winners', 'data-c="next"', 'gold big');
      else if (ln.stage === 'ready') main = btn('▶ Start ' + ln.timer.left + 's timer', 'data-c="lnTimer" data-act="start"', 'gold big');
      else if (ln.stage === 'run') main = ln.timer.running ? btn('❚❚ Pause timer', 'data-c="lnTimer" data-act="pause"', 'big') : btn('▶ Resume timer', 'data-c="lnTimer" data-act="start"', 'gold big');
      else if (row.every(e => e.shown) && ln.player === 0) main = btn('Player 2\'s turn ▶', 'data-c="lnNext"', 'gold big');
      else main = btn('Reveal answer ' + (row.filter(e => e.shown).length + 1) + ' of 5 ▶', 'data-c="lnReveal"', 'gold big');
      return '<div class="wrap">' + undoBtn() + '<div class="main">' + main + '</div></div>';
    },
    final() { return ''; }
  };

  /* ------------------------------------------------------------------ */
  /* menu sheet                                                         */
  function renderSheet() {
    const el = $('#sheet');
    if (!S) { el.innerHTML = ''; return; }
    if (ui.sheet === 'custom') { el.innerHTML = customSheet(); return; }
    if (ui.sheet === 'picker') { el.innerHTML = pickerSheet(); return; }
    const st = S.settings;
    const r = S.round;
    const onBoard = S.screen === 'board' && r;
    let h = '<div class="sheet-head"><h2>Host menu</h2><button class="icon-btn" data-ui="close" aria-label="Close">✕</button></div>';
    h += '<div class="grid2 mt">' + btn('↶ Undo', 'data-c="undo"' + (META.canUndo ? '' : ' disabled')) +
      btn('↻ Swap question', 'data-c="swap"' + ((S.screen === 'intro' || (onBoard && !r.answers.some(a => a.shown))) ? '' : ' disabled')) + '</div>' +
      ((S.screen === 'intro' || (onBoard && !r.answers.some(a => a.shown))) ? '<div class="mt">' + btn('📋 Choose a specific question', 'data-ui="picker"', 'sm') + '</div>' : '');
    if (onBoard && r.phase !== 'done') {
      const c = S.clock;
      h += '<div class="sec"><div class="lbl">Countdown on the TV</div><div class="grid2">' +
        (c && c.running ? btn('Stop the ' + c.left + 's timer', 'data-c="clock" data-act="stop"') + '<span></span>'
          : btn('⏱ 10 seconds', 'data-c="clock" data-act="start" data-sec="10"') + btn('⏱ 20 seconds', 'data-c="clock" data-act="start" data-sec="20"')) + '</div></div>';
      h += '<div class="sec"><div class="lbl">Fix a mistake</div>' +
        '<div class="note" style="margin:0 0 8px">Tapped the wrong thing? <b>↶ Undo</b> is the easiest fix. Use these only if the round went off track.</div>' +
        '<div class="note" style="margin:0 0 8px">Who is playing this question?</div><div class="grid2">' +
        btn(T(0) + ' playing', 'data-c="control" data-team="0"', r.phase === 'play' && r.control === 0 ? 'gold' : '') +
        btn(T(1) + ' playing', 'data-c="control" data-team="1"', r.phase === 'play' && r.control === 1 ? 'gold' : '') + '</div>';
      if (r.phase === 'play' || r.phase === 'steal') {
        h += '<div class="note" style="margin:12px 0 8px">Strikes</div><div class="grid4">' + [0, 1, 2, 3].map(n => btn(String(n), 'data-c="strikes" data-n="' + n + '"', r.strikes === n ? 'gold' : '')).join('') + '</div>';
      }
      h += '<div class="note" style="margin:12px 0 8px">End the round and give the ' + (r.bank * r.mult) + ' points to</div><div class="grid2">' +
        btn(T(0), 'data-c="award" data-team="0" data-confirm="Give ' + (r.bank * r.mult) + ' points to ' + T(0) + ' and end the round?"') +
        btn(T(1), 'data-c="award" data-team="1" data-confirm="Give ' + (r.bank * r.mult) + ' points to ' + T(1) + ' and end the round?"') + '</div></div>';
    }
    if (S.screen !== 'lobby') {
      h += '<div class="sec"><div class="lbl">Scores</div>' + [0, 1].map(i =>
        '<div class="note" style="margin:8px 0 6px"><b>' + T(i) + '</b> · ' + S.teams[i].score + '</div><div class="grid4">' +
        [-10, -5, 5, 10].map(d => btn((d > 0 ? '+' : '−') + Math.abs(d), 'data-c="score" data-team="' + i + '" data-delta="' + d + '"', 'sm')).join('') + '</div>').join('') + '</div>';
    }
    h += '<div class="sec"><div class="lbl">This phone</div>' +
      '<div class="tgl' + (awake.on ? ' on' : '') + '" data-ui="awake"><div class="l"><b>Keep the screen on</b><span>So the phone doesn\'t lock between turns' + (nativeLock ? '' : ' (plays a silent clip)') + '</span></div><div class="sw"></div></div></div>';
    h += '<div class="sec"><div class="lbl">TV &amp; sound</div>' +
      btn(META.rules ? 'Hide the rules on the TV' : '📖 Show the rules on the TV', 'data-c="rules"', 'sm') + '<div class="mt"></div>' +
      tgl('sound', 'Sound effects', 'Played through the TV', st.sound) +
      tgl('music', 'Lobby music', 'Soft music on the welcome & winner screens', st.music) +
      '<div class="mt" style="display:flex;gap:10px;align-items:center"><input type="range" min="0" max="100" step="5" id="vol2" value="' + Math.round(st.volume * 100) + '"><button class="b sm" style="width:auto" data-c="testSound">▶ Test</button></div>' +
      '<div class="note" style="margin:12px 0 6px">✕ sound (wrong answer): tap one to hear it on the TV</div>' + seg('strikeSound', [['gameshow', 'Game show<small>soft "uh-uhh"</small>'], ['horn', 'Soft horn<small>"wah-waah"</small>'], ['marimba', 'Marimba<small>two gentle notes</small>'], ['bubble', 'Bubble<small>"bloop-bloop"</small>'], ['beep', 'Beep-beep<small>electronic</small>']], st.strikeSound) +
      tgl('showQR', 'Show host QR on the board', 'Small code in the corner during play', st.showQR) +
      tgl('keyBuzzers', 'Laptop buzzers', 'Left Shift = ' + T(0) + ', Right Shift = ' + T(1), st.keyBuzzers) +
      tgl('phoneBuzzers', 'Phone buzzers for players', (META.buzzers ? META.buzzers + ' connected' : 'Players scan a QR to get a buzzer'), st.phoneBuzzers) +
      (st.phoneBuzzers ? '<div class="mt">' + btn(META.buzzQR ? 'Hide buzzer QR on TV' : '📲 Show buzzer QR on TV', 'data-c="buzzQR"', 'sm') + '</div>' : '') +
      (HAS_ARABIC ? tgl('arabic', 'Arabic subtitles · عربي', 'Questions and answers in Arabic too', st.arabic) : '') +
      tgl('reduceMotion', 'Calmer animations', 'Less movement, no confetti', st.reduceMotion) +
      '</div>';
    if (S.screen !== 'lobby') {
      h += '<div class="sec"><div class="lbl">Game</div>' +
        (S.screen === 'board' || S.screen === 'intro' ? btn('Add one more round', 'data-c="settings-rounds" data-delta="1"') + '<div class="mt"></div>' : '') +
        (S.screen === 'board' || S.screen === 'intro' ? btn('End the game now → results', 'data-c="finish" data-confirm="End the main game now and go to the results?"') + '<div class="mt"></div>' : '') +
        btn('↻ Restart game (scores to 0)', 'data-c="start" data-confirm="Restart the game? Scores go back to 0."') + '<div class="mt"></div>' +
        btn('⌂ Back to setup', 'data-c="lobby" data-confirm="Leave this game and go back to setup?"') + '</div>';
    }
    h += '<div class="sec"><div class="lbl">Questions</div>' +
      btn('✎ Our own family questions (' + (META.custom || []).length + ')', 'data-ui="custom"') + '<div class="mt"></div>' +
      btn('Mark every question as unplayed', 'data-c="resetQuestions" data-confirm="Make all questions available again (including ones you\'ve played)?"', 'sm') +
      '<div class="note">' + (META.stats ? META.stats.main + ' main questions · ' + META.stats.lightning + ' lightning questions' : '') + '</div></div>';
    el.innerHTML = h;
  }

  function customSheet() {
    const list = META.custom || [];
    const f = ui.cform;
    let h = '<div class="sheet-head"><h2>' + (ui.cedit ? 'Edit question' : 'Our own questions') + '</h2><button class="icon-btn" data-ui="close" aria-label="Close">✕</button></div>' +
      '<p class="note">Write questions only your family would know! They are saved on the laptop and play under the topic <b>Our Family</b>. Put the most popular answer first — points are optional.</p>' +
      '<div class="card">' +
      '<div class="field" style="margin-top:0"><label for="cq">Question</label><input class="inp" id="cq" data-cf="q" maxlength="100" placeholder="e.g. Name something Teta always cooks" value="' + esc(f.q) + '" autocomplete="off"></div>' +
      '<div class="field"><div class="lbl">Answers · points</div>';
    for (let i = 0; i < 8; i++) {
      h += '<div class="crow"><span class="cn">' + (i + 1) + '</span><input class="inp" id="ca' + i + '" data-cf="a' + i + '" maxlength="32" placeholder="' + (i < 2 ? 'Answer ' + (i + 1) : 'Optional') + '" value="' + esc(f.a[i][0]) + '" autocomplete="off">' +
        '<input class="inp pts" id="cp' + i + '" data-cf="p' + i + '" inputmode="numeric" maxlength="2" placeholder="' + SSEngine.AUTO_POINTS[i] + '" value="' + esc(f.a[i][1]) + '"></div>';
    }
    h += '</div><div class="grid2 mt">' + btn(ui.cedit ? '✓ Save changes' : '＋ Add question', 'data-ui="csave"', 'gold') + btn(ui.cedit ? 'Cancel' : 'Clear', 'data-ui="cclear"') + '</div></div>';
    h += '<div class="sec"><div class="lbl">Saved questions · ' + list.length + '</div>';
    if (!list.length) h += '<p class="note">None yet — your first one will appear here.</p>';
    list.slice().reverse().forEach(q => {
      h += '<div class="citem"><div class="cq">' + esc(q.q) + '</div><div class="ca">' + q.a.map(p => esc(p[0]) + ' <b>' + p[1] + '</b>').join(' · ') + '</div>' +
        '<div class="grid2 mt">' + btn('Edit', 'data-ui="cedit" data-id="' + esc(q.id) + '"', 'sm') + btn('Delete', 'data-ui="cdel" data-id="' + esc(q.id) + '"', 'sm') + '</div></div>';
    });
    h += '</div>';
    return h;
  }

  function saveCustom(list, msg) {
    direct({ c: 'customSave', list: list });
    if (msg) toast(msg);
  }

  function customAction(act, id) {
    const list = (META.custom || []).slice();
    if (act === 'csave') {
      const f = ui.cform;
      const q = f.q.trim();
      const answers = f.a.filter(p => p[0].trim()).map(p => [p[0].trim(), parseInt(p[1], 10) || 0]);
      if (q.length < 3) { toast('Write the question first'); return; }
      if (answers.length < 2) { toast('Add at least 2 answers'); return; }
      const item = { id: ui.cedit || undefined, q: q, a: answers };
      const idx = ui.cedit ? list.findIndex(x => x.id === ui.cedit) : -1;
      if (idx >= 0) list[idx] = item; else list.push(item);
      saveCustom(list, ui.cedit ? 'Question updated ✓' : 'Question added ✓');
      ui.cedit = null; ui.cform = blankForm();
    } else if (act === 'cclear') {
      ui.cedit = null; ui.cform = blankForm();
    } else if (act === 'cedit') {
      const q = list.find(x => x.id === id);
      if (!q) return;
      ui.cedit = id;
      ui.cform = { q: q.q, a: Array.from({ length: 8 }, (_, i) => q.a[i] ? [q.a[i][0], String(q.a[i][1])] : ['', '']) };
      const sheet = document.querySelector('.sheet'); if (sheet) sheet.scrollTop = 0;
    } else if (act === 'cdel') {
      const q = list.find(x => x.id === id);
      if (!q || !window.confirm('Delete "' + q.q + '"?')) return;
      saveCustom(list.filter(x => x.id !== id), 'Deleted');
      if (ui.cedit === id) { ui.cedit = null; ui.cform = blankForm(); }
    }
    renderSheet();
  }

  function openSheet() { ui.sheet = 'menu'; renderSheet(); $('#sheetWrap').classList.add('open'); }
  function closeSheet() { ui.sheet = null; $('#sheetWrap').classList.remove('open'); }

  /* ------------------------------------------------------------------ */
  /* events                                                             */
  document.addEventListener('click', e => {
    const t = e.target.closest('[data-c],[data-ui],[data-set],[data-tg],[data-cat],[data-ln-none],[data-preset],[data-emb]');
    if (!t || t.disabled) return;
    if (t.dataset.ui) {
      switch (t.dataset.ui) {
        case 'menu': openSheet(); break;
        case 'close': closeSheet(); break;
        case 'preview': ui.preview = !ui.preview; render(); break;
        case 'howto': ui.howto = !ui.howto; render(); break;
        case 'awake':
          awake.on = !awake.on;
          try { localStorage.setItem('ss.host.awake', awake.on ? '1' : '0'); } catch (err) { /* private mode */ }
          if (awake.on) keepAwake(); else sleepAllowed();
          renderSheet();
          toast(awake.on ? 'Screen stays on ✓' : 'Screen can lock again');
          break;
        case 'custom': ui.sheet = 'custom'; renderSheet(); $('#sheetWrap').classList.add('open'); break;
        case 'picker': ui.sheet = 'picker'; renderSheet(); $('#sheetWrap').classList.add('open'); break;
        case 'pickcat': ui.pickCat = t.dataset.cat || 'all'; renderSheet(); break;
        case 'pick':
          send('swap', { id: t.dataset.id });
          closeSheet();
          toast('Question chosen ✓');
          break;
        case 'csave': case 'cclear': case 'cedit': case 'cdel': customAction(t.dataset.ui, t.dataset.id); break;
      }
      return;
    }
    if (!S) return;
    if (t.dataset.set) {
      const k = t.dataset.set, v = t.dataset.val;
      if (k === 'times') setSettings({ times: v.split(',').map(Number) });
      else setSettings({ [k]: /^\d+$/.test(v) ? Number(v) : v });
      if (k === 'strikeSound') direct({ c: 'testSound', name: 'strike', style: v });   // hear it on the TV
      return;
    }
    if (t.dataset.tg) { const k = t.dataset.tg; setSettings({ [k]: !S.settings[k] }); return; }
    if (t.dataset.emb !== undefined) {
      const em = S.settings.emblems.slice();
      const i = Number(t.dataset.emb);
      em[i] = em[i] === t.dataset.val ? '' : t.dataset.val;
      setSettings({ emblems: em });
      return;
    }
    if (t.dataset.preset) { const p = SSEngine.PRESETS[t.dataset.preset]; if (p) { setSettings(p.settings); toast(p.label + ' setup ✓'); } return; }
    if (t.dataset.cat) {
      const c = t.dataset.cat;
      const cats = S.settings.cats.indexOf(c) >= 0 ? S.settings.cats.filter(x => x !== c) : S.settings.cats.concat(c);
      if (!cats.length) { toast('Keep at least one topic'); return; }
      setSettings({ cats: cats });
      return;
    }
    if (t.dataset.lnNone !== undefined) {
      const qi = Number(t.dataset.lnNone);
      const key = S.ln.player + '_' + qi;
      send('lnAnswer', { q: qi, i: -1, text: ui.lnText[key] || '' });
      return;
    }
    const c = t.dataset.c;
    if (t.dataset.confirm && !window.confirm(t.dataset.confirm)) return;
    const args = {};
    ['i', 'team', 'n', 'q', 'sec', 'delta'].forEach(k => { if (t.dataset[k] !== undefined) args[k] = Number(t.dataset[k]); });
    if (t.dataset.play !== undefined) args.play = t.dataset.play === '1';
    if (t.dataset.act) args.act = t.dataset.act;
    if (c === 'settings-rounds') { setSettings({ rounds: S.settings.rounds + 1 }); toast('Added a round'); return; }
    if (['start', 'lobby', 'finish', 'award', 'resetQuestions'].indexOf(c) >= 0) closeSheet();
    if (c === 'start' || c === 'lobby') { ui.lnText = {}; ui.preview = false; }
    send(c, args);
  });

  document.addEventListener('change', e => {
    const t = e.target;
    if (!S) return;
    if (t.id === 't0' || t.id === 't1') {
      const teams = S.settings.teams.slice();
      teams[t.id === 't0' ? 0 : 1] = t.value;
      setSettings({ teams: teams });
    } else if (t.dataset && t.dataset.lnname !== undefined) {
      send('lnName', { p: Number(t.dataset.lnname), name: t.value });
    } else if (t.id === 'vol' || t.id === 'vol2') {
      setSettings({ volume: Number(t.value) / 100 });
      direct({ c: 'testSound', name: 'click' });
    }
  });
  document.addEventListener('input', e => {
    const t = e.target;
    if (t.dataset && t.dataset.lntext !== undefined && S && S.ln) ui.lnText[S.ln.player + '_' + t.dataset.lntext] = t.value;
    if (t.id === 'pickSearch') { ui.pickQ = t.value; renderSheet(); return; }
    if (t.dataset && t.dataset.cf) {
      const k = t.dataset.cf;
      if (k === 'q') ui.cform.q = t.value;
      else if (k[0] === 'a') ui.cform.a[Number(k.slice(1))][0] = t.value;
      else if (k[0] === 'p') { t.value = t.value.replace(/[^0-9]/g, ''); ui.cform.a[Number(k.slice(1))][1] = t.value; }
    }
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Enter' && e.target && e.target.dataset && e.target.dataset.lntext !== undefined && S && S.ln) {
      e.preventDefault();
      const qi = Number(e.target.dataset.lntext);
      send('lnAnswer', { q: qi, i: -1, text: e.target.value });
      e.target.blur();
    }
  });
  $('#sheetWrap').addEventListener('click', e => { if (e.target.id === 'sheetWrap') closeSheet(); });

  /* ------------------------------------------------------------------ */
  /* phone niceties (iPhone first)                                      */

  // iOS Safari only shows :active (button press) styles when a touch listener exists
  document.addEventListener('touchstart', () => {}, { passive: true });

  // Keep the screen on during the game. The Screen Wake Lock API needs https (or the
  // laptop itself), and phones reach the game over plain http on the home Wi-Fi — so
  // phones loop a tiny silent video instead, which stops iPhones (and Android) auto-locking.
  const awake = { on: true, lock: null, video: null };
  try { awake.on = localStorage.getItem('ss.host.awake') !== '0'; } catch (e) { /* private mode */ }
  const nativeLock = 'wakeLock' in navigator && window.isSecureContext;
  if (!nativeLock) {
    const v = document.createElement('video');
    v.setAttribute('playsinline', ''); v.setAttribute('webkit-playsinline', '');
    v.setAttribute('title', 'Survey Showdown'); v.setAttribute('aria-hidden', 'true');
    v.loop = true; v.preload = 'auto';
    v.style.cssText = 'position:fixed;left:-200px;top:-200px;width:4px;height:4px;opacity:0;pointer-events:none';
    v.addEventListener('ended', () => { v.currentTime = 0; v.play().catch(() => {}); });
    document.body.appendChild(v);
    awake.video = v;
    // loaded into memory up front: iOS only plays on a tap, and Safari needs byte-range
    // support for videos served over http, which a blob doesn't need
    fetch('media/keepawake.mp4').then(r => (r.ok ? r.blob() : Promise.reject(r.status)))
      .then(b => { v.src = URL.createObjectURL(new Blob([b], { type: 'video/mp4' })); })
      .catch(() => { awake.video = null; v.remove(); });
  }
  function keepAwake() {
    if (!awake.on || document.hidden) return;
    if (nativeLock) {
      if (!awake.lock) {
        navigator.wakeLock.request('screen').then(l => {
          awake.lock = l;
          l.addEventListener('release', () => { awake.lock = null; });
        }).catch(() => {});
      }
    } else if (awake.video && awake.video.src && awake.video.paused) {
      awake.video.play().catch(() => {});
    }
  }
  function sleepAllowed() {
    if (awake.lock) { awake.lock.release().catch(() => {}); awake.lock = null; }
    if (awake.video) awake.video.pause();
  }
  // play() must run inside a tap on iOS: every tap re-arms it (cheap when already playing)
  ['click', 'touchend'].forEach(ev => document.addEventListener(ev, keepAwake, { capture: true, passive: true }));
  document.addEventListener('visibilitychange', keepAwake);

  let toastT = null;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg; t.classList.add('show');
    clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2200);
  }

  renderStatus();
})();
