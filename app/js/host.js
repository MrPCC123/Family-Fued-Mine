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
  const link = new SSLink('host', {
    onMessage: m => {
      if (m.type === 'state' && m.state) {
        const first = !S;
        S = m.state; META = m.meta || {}; lastStateAt = Date.now();
        // Only rebuild the screen when something besides the clock changed — rebuilding
        // every second would swallow taps that land mid-redraw (Lightning Round!).
        const sig = stateSig(S, META);
        if (sig === lastSig) { updateClock(); renderStatus(); return; }
        lastSig = sig;
        render();
        if (first) toast('Connected to the TV ✓');
      }
    },
    onStatus: st => { net = st; renderStatus(); },
    onConnect: () => link.send('hello')
  });
  link.send('hello');
  const helloTimer = setInterval(() => { if (!S) link.send('hello'); else clearInterval(helloTimer); }, 1500);
  setInterval(() => link.send('ping'), 4000);
  setInterval(renderStatus, 3000);

  let lastSig = null;
  function stateSig(st, meta) {
    const copy = Object.assign({}, st, { rev: 0 });
    if (st.ln) copy.ln = Object.assign({}, st.ln, { timer: Object.assign({}, st.ln.timer, { left: 0, endsAt: 0 }) });
    if (st.clock) copy.clock = Object.assign({}, st.clock, { left: 0, endsAt: 0 });
    return JSON.stringify(copy) + '|' + JSON.stringify(meta || {});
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

  // An accidental double tap must not count twice (e.g. two strikes).
  let lastCmd = '', lastCmdAt = 0;
  function send(c, extra) {
    const sig = c + JSON.stringify(extra || {});
    const now = Date.now();
    if (sig === lastCmd && now - lastCmdAt < 350) return;   // a real double tap lands within ~0.3s
    lastCmd = sig; lastCmdAt = now;
    if (navigator.vibrate) { try { navigator.vibrate(c === 'wrong' ? [35, 50, 35] : 12); } catch (e) { /* ignore */ } }
    link.send('cmd', { cmd: Object.assign({ c: c }, extra || {}) });
  }
  function setSettings(patch) { link.send('cmd', { cmd: { c: 'settings', settings: patch } }); }

  /* ------------------------------------------------------------------ */
  function tvConnected() {
    if (!S) return false;
    if (net.online && net.display > 0) return true;
    return Date.now() - lastStateAt < 15000;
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
    if (tvConnected()) {
      dot.className = 'sdot ok';
      txt.textContent = (net.display || 0) > 1 ? '⚠ ' + net.display + ' boards open' : 'TV connected';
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
        '<div class="field"><div class="lbl">Rounds</div>' + seg('rounds', [[3, '3'], [4, '4'], [5, '5'], [6, '6'], [8, '8']], st.rounds) + '</div>' +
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
      return '<div class="split"><div class="col">' +
        '<div class="phase blue"><div class="eyebrow">' + esc(roundLabel()) + '</div>' +
        '<div class="t">Get one player from each team ready</div>' +
        '<div class="d">When they\'re at the "buzzers", show the question on the TV and read it out.</div></div>' +
        questionCard(r, true) +
        '<div class="grid2 mt">' + btn('↻ Swap question', 'data-c="swap"') + btn('📋 Choose one', 'data-ui="picker"') + '</div>' +
        '<div class="mt">' + btn(ui.preview ? 'Hide answers' : 'Peek at answers', 'data-ui="preview"', 'sm') + '</div>' +
        '</div><div class="col">' + (ui.preview ? answerList(r, true) : '') + '</div></div>';
    },

    board() {
      const r = S.round;
      // phone: one column; tablet / landscape: question + controls left, answers right
      return '<div class="split"><div class="col">' + questionCard(r) + phaseCard(r) + '</div><div class="col">' + answerList(r) + '</div></div>';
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

  function questionCard(r, intro) {
    const showAr = S.settings.arabic && r.qa;
    return '<div class="card"><div class="eyebrow">' + esc(intro ? 'Topic · ' + catName(r.cat) : roundLabel() + ' · ' + catName(r.cat)) + '</div>' +
      '<div class="qbox">' + esc(r.q) + (showAr ? '<span class="qa ar">' + esc(r.qa) + '</span>' : '') + '</div>' +
      '<div class="read-aloud mt">🎤 Read this out loud</div></div>';
  }

  function phaseCard(r) {
    const fo = r.faceoff;
    switch (r.phase) {
      case 'faceoff':
        if (fo.step === 'buzz') {
          return '<div class="phase"><div class="t">⚡ Face-off — who buzzed first?</div>' + clockRow(r) +
            '<div class="d">Tap the team whose player answered first' + (S.settings.phoneBuzzers ? ' — or let them buzz in on their phones' : (S.settings.keyBuzzers ? ' (or they can hit Left/Right Shift on the laptop)' : '')) + '.</div>' +
            '<div class="row">' + btn(T(0), 'data-c="buzz" data-team="0"', 'blue big') + btn(T(1), 'data-c="buzz" data-team="1"', 'blue big') + '</div></div>';
        }
        if (fo.step === 'answer') {
          let d;
          if (!fo.tries.length) d = 'Tap their answer below if it\'s on the board — or ✕ if it isn\'t.';
          else {
            const p = fo.tries[0];
            d = p.i >= 0
              ? T(p.team) + ' found #' + (p.i + 1) + '. Can ' + T(fo.turn) + ' find a higher one? Tap it, or ✕.'
              : T(p.team) + ' missed. Any answer on the board wins it for ' + T(fo.turn) + '.';
          }
          return '<div class="phase"><div class="t">🎤 Answering: ' + T(fo.turn) + '</div><div class="d">' + d + '</div>' +
            (!fo.tries.length ? '<div class="row">' + btn('Oops — it was ' + T(1 - fo.turn), 'data-c="buzz" data-team="' + (1 - fo.turn) + '"', 'sm ghost') + '</div>' : '') + '</div>';
        }
        return '<div class="phase"><div class="t">🏆 ' + T(fo.winner) + ' won the face-off!</div><div class="d">Ask them: play this question, or pass it to ' + T(1 - fo.winner) + '? Tap their choice below.</div></div>';
      case 'play': {
        const pips = '<span class="pips">' + [0, 1, 2].map(i => '<i class="' + (i < r.strikes ? 'on' : '') + '">✕</i>').join('') + '</span>';
        return '<div class="phase blue"><div class="t">▶ Playing: ' + T(r.control) + ' ' + pips + '</div>' +
          '<div class="d">Go down the line — tap each answer they find. Wrong answer? Tap ✕. Three strikes and ' + T(1 - r.control) + ' can steal.</div>' + clockRow(r) + '</div>';
      }
      case 'steal':
        return '<div class="phase red"><div class="t">🎯 Steal! One guess for ' + T(1 - r.control) + '</div>' +
          '<div class="d">They can talk it over. If their answer is on the board, tap it — they steal ' + (r.bank * r.mult) + ' points. If not, tap ✕ and the points stay with ' + T(r.control) + '.</div>' + clockRow(r) + '</div>';
      case 'done':
        return '<div class="phase green"><div class="t">' + (r.why === 'steal' ? '💥 Stolen! +' : '🎉 +') + r.awarded + ' points for ' + T(r.winner) + '</div>' +
          '<div class="d">Tap any hidden answer to show it on the TV (no points). Then continue.</div>' +
          (r.answers.some(a => !a.shown) ? '<div class="row">' + btn('Reveal all remaining', 'data-c="revealAll"', 'sm') + '</div>' : '') + '</div>';
      default: return '';
    }
  }

  function clockRow(r) {
    if (r.phase === 'done') return '';
    const c = S.clock;
    if (c && c.running) return '<div class="row clockrow"><span class="clk">⏱ ' + c.left + 's</span>' + btn('Stop timer', 'data-c="clock" data-act="stop"', 'sm') + '</div>';
    return '<div class="row clockrow">' + btn('⏱ 10s timer', 'data-c="clock" data-act="start" data-sec="10"', 'sm') + btn('⏱ 20s timer', 'data-c="clock" data-act="start" data-sec="20"', 'sm') + '</div>';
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

  function answerList(r, preview) {
    return '<div class="answers">' + r.answers.map((a, i) => {
      const cls = 'ans' + (a.shown ? ' shown' : '') + (a.late ? ' late' : '');
      const attrs = preview || a.shown ? '' : 'data-c="reveal" data-i="' + i + '"';
      return '<button class="' + cls + '" ' + attrs + '><span class="no">' + (a.shown ? '✓' : i + 1) + '</span><span class="tx" dir="auto">' + esc(a.text) + arSmall(a.text, r.qid) + '</span><span class="pt">' + a.pts + '</span></button>';
    }).join('') + '</div>';
  }

  function howtoCard() {
    return '<div class="card howto"><div class="eyebrow">How to host</div>' +
      (ui.howto ? '<ol>' +
        '<li><b>Face-off:</b> one player from each team. Read the question; whoever buzzes first answers. Tap the matching answer (or ✕). The higher answer wins.</li>' +
        '<li><b>Play or pass:</b> the winning team chooses to play or hand it over.</li>' +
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
      const r = S.round;
      let main;
      switch (r.phase) {
        case 'faceoff':
          main = r.faceoff.step === 'decide'
            ? '<div class="grid2">' + btn('▶ Play', 'data-c="decide" data-play="1"', 'gold big') + btn('Pass ↷', 'data-c="decide" data-play="0"', 'big') + '</div>'
            : btn('✕ Not on the board', 'data-c="wrong"', 'red big');
          break;
        case 'play': main = btn('✕ Wrong — strike ' + Math.min(3, r.strikes + 1), 'data-c="wrong"', 'red big'); break;
        case 'steal': main = btn('✕ Steal failed', 'data-c="wrong"', 'red big'); break;
        case 'done': { const n = nextStep(); main = btn(n.label, 'data-c="next"', n.cls + ' big'); break; }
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
      h += '<div class="sec"><div class="lbl">Fix the round</div>' +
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
    h += '<div class="sec"><div class="lbl">TV &amp; sound</div>' +
      btn(META.rules ? 'Hide the rules on the TV' : '📖 Show the rules on the TV', 'data-c="rules"', 'sm') + '<div class="mt"></div>' +
      tgl('sound', 'Sound effects', 'Played through the TV', st.sound) +
      tgl('music', 'Lobby music', 'Soft music on the welcome & winner screens', st.music) +
      '<div class="mt" style="display:flex;gap:10px;align-items:center"><input type="range" min="0" max="100" step="5" id="vol2" value="' + Math.round(st.volume * 100) + '"><button class="b sm" style="width:auto" data-c="testSound">▶ Test</button></div>' +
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
    link.send('cmd', { cmd: { c: 'customSave', list: list } });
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
      link.send('cmd', { cmd: { c: 'testSound', name: 'click' } });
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

  let toastT = null;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg; t.classList.add('show');
    clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2200);
  }

  renderStatus();
})();
