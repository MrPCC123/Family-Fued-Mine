/*
 * Survey Showdown — TV board.
 * Owns the game engine, renders every screen, plays sounds/animations and
 * relays state to host phones.
 */
(function () {
  'use strict';

  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const later = (ms, fn) => setTimeout(fn, ms);

  const BANK = window.SS_QUESTIONS || { main: [], lightning: [] };
  const CATS = SSEngine.CATEGORIES;
  const catName = id => (CATS.find(c => c.id === id) || {}).name || '';
  const stage = $('#stage');

  /* ================================================================== */
  /* scaling: a fixed 1920×1080 stage scaled to any screen               */
  function fitStage() {
    const s = Math.min(window.innerWidth / 1920, window.innerHeight / 1080);
    stage.style.transform = 'translate(-50%, -50%) scale(' + s + ')';
    sizeConfetti();
  }
  window.addEventListener('resize', fitStage);

  /* ================================================================== */
  /* server info + QR codes                                             */
  const info = { http: /^https?:$/.test(location.protocol), key: '', urls: [], idx: 0, server: null, loaded: false };

  function hostUrl() { return info.urls[info.idx] || ''; }

  function loadInfo() {
    if (!info.http) { info.loaded = true; renderQR(); return; }
    if (SSLink.STATIC) { goOnline(); return; }
    fetch('/api/info', { cache: 'no-store' })
      .then(r => r.json())
      .then(j => {
        info.key = j.key || '';
        info.urls = j.hostUrls || [];
        info.server = j.server || null;
        try { const saved = parseInt(localStorage.getItem('ss.v1.addrIdx'), 10); if (saved >= 0 && saved < info.urls.length) info.idx = saved; } catch (e) { /* ignore */ }
      })
      .catch(() => { /* opened from a static server without the API */ })
      .then(() => { info.loaded = true; renderQR(); broadcast(); loadCustomFile(); loadHistoryFile(); });
  }

  /** Opened from a web address (GitHub Pages): the host's phone connects over the internet. */
  function goOnline() {
    historyReady = true;                                  // no game folder here: this browser remembers
    if (!window.SSOnline || !SSOnline.supported) { info.loaded = true; renderQR(); return; }
    info.online = true;
    SSOnline.boardRoom().then(r => {
      const page = f => new URL(f, location.href.split(/[?#]/)[0]).href + (new URLSearchParams(location.search).has('online') ? location.search : '');
      info.urls = [page('host.html') + '#r=' + r.room + '&k=' + r.key];
      info.buzzUrl = page('buzz.html') + '#r=' + r.room;
      link.startOnline(r.room, r.key);
      info.loaded = true;
      renderQR(); broadcast();
    });
  }

  /* Family questions are also kept in a file next to the game (via the local
     server), so they survive cleared browser data, port changes and copying
     the game folder to another laptop. */
  function saveCustomFile() {
    if (!info.http || !info.server) return;
    fetch('/api/custom?role=display&k=' + encodeURIComponent(info.key), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(engine.custom)
    }).catch(() => {});
  }
  function loadCustomFile() {
    if (!info.http || !info.server) return;
    fetch('/api/custom', { cache: 'no-store' })
      .then(r => r.json())
      .then(list => {
        if (!Array.isArray(list)) return;
        const mine = JSON.stringify(engine.custom);
        if (list.length && JSON.stringify(SSEngine.sanitizeCustom(list)) !== mine) engine.setCustom(list, { quiet: true });
        else if (!list.length && engine.custom.length) saveCustomFile();   // first run: move browser copy into the file
      })
      .catch(() => {});
  }

  /* Played questions + finished games are kept in the game folder too, so questions don't
     repeat in another browser or after browser data is cleared. Played anywhere = played. */
  let historyReady = false, historyTimer = null;
  function loadHistoryFile() {
    if (!info.http || !info.server) { historyReady = true; return; }
    fetch('/api/history', { cache: 'no-store' })
      .then(r => r.json())
      .then(data => {
        const res = engine.mergeHistory(data);
        historyReady = true;
        if (res.extra) saveHistoryFile();               // this browser knew games/questions the file didn't
        if (res.changed) { renderHof(); broadcast(); }
      })
      .catch(() => { historyReady = true; });
  }
  function saveHistoryFile() {
    if (!info.http || !info.server) return;
    clearTimeout(historyTimer);
    historyTimer = setTimeout(() => {
      fetch('/api/history?role=display&k=' + encodeURIComponent(info.key), {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(engine.historyData())
      }).catch(() => {});
    }, 800);
  }

  function renderQR() {
    const card = $('#qrCard'), box = $('#qrBox');
    const url = hostUrl();
    card.classList.toggle('no-server', !url);
    if (!info.loaded) { box.innerHTML = ''; return; }
    if (!info.http || !info.urls.length && !info.server) {
      $('#qrTitle').textContent = 'Host from your phone';
      $('#qrSub').textContent = 'Needs the game launcher';
      box.innerHTML = '<div class="qr-empty">Double-click <b>START&nbsp;GAME</b> in the game folder to get a QR code for the host\'s phone.<br><br>Or press <b>H</b> to host from this laptop.</div>';
      $('#qrUrl').textContent = '';
      $('#qrAlt').textContent = '';
    } else if (!url) {
      $('#qrTitle').textContent = 'Connect to Wi-Fi';
      $('#qrSub').textContent = 'This laptop has no network address';
      box.innerHTML = '<div class="qr-empty">Join the same Wi-Fi as the host\'s phone, then press <b>F5</b>.<br><br>Or press <b>H</b> to host from this laptop.</div>';
      $('#qrUrl').textContent = '';
      $('#qrAlt').textContent = '';
    } else {
      $('#qrTitle').textContent = 'Scan to be the host';
      $('#qrSub').textContent = info.online ? 'Point your phone\'s camera at the code' : 'Phone must be on the same Wi-Fi';
      box.innerHTML = SSQR.svg(url, { ecl: 'M', border: 2, dark: '#071230' });
      $('#qrUrl').textContent = info.online ? 'Works on any Wi-Fi or mobile data' : url.replace(/^https?:\/\//, '');
      $('#qrAlt').textContent = info.urls.length > 1 ? 'Not connecting? Press A to try another address (' + (info.idx + 1) + ' of ' + info.urls.length + ')' : '';
      $('#miniQr .q').innerHTML = SSQR.svg(url, { ecl: 'L', border: 2, dark: '#071230' });
    }
    updateMiniQR();
    renderPresence();
  }

  function updateMiniQR() {
    const s = engine.state;
    $('#miniQr').hidden = !(s.settings.showQR && hostUrl() && s.screen === 'board');
  }

  /* ================================================================== */
  /* messaging                                                          */
  let netStatus = { online: false, host: 0 };
  let lastHostAt = 0;

  const link = new SSLink('display', {
    onMessage: onMessage,
    onStatus: st => {
      const extra = (st.display || 0) > 1 && !((netStatus.display || 0) > 1);
      netStatus = st; renderPresence(); renderBuzzCount();
      if (extra) toast('⚠ Another game board is open — please close the extra tab or window', 6000);
    },
    onConnect: () => broadcast()
  });

  function hostConnected() { return (netStatus.host || 0) > 0 || Date.now() - lastHostAt < 12000; }

  /* ---- host ↔ board sync ----
   * Every board page has an id. The host follows the newest board only and addresses its
   * taps to it; each tap has an id, so a resent tap is applied once and just confirmed
   * again; and each tap carries the step the host saw, so a tap made on an out-of-date
   * screen is refused instead of landing in the wrong step. Every state update lists the
   * taps it confirms (acks) and the ones it refused (stale). */
  const BOARD = { id: Math.random().toString(36).slice(2, 10), boot: Date.now(), seq: 0, done: new Map(), acks: [], stale: [], passive: false, otherPings: 0 };
  const remember = (list, id, max) => { list.push(id); if (list.length > max) list.shift(); };

  function hostCommand(cmd) {
    if (cmd.to) {
      if (cmd.to !== BOARD.id) { setPassive(true); return; }             // meant for another board
      setPassive(false);
    } else if (BOARD.passive) return;                                    // unaddressed: only the board in charge obeys
    if (cmd.id) {
      if (BOARD.done.has(cmd.id)) { broadcast(); return; }                // a resend: already applied, confirm again
      BOARD.done.set(cmd.id, Date.now());
      if (BOARD.done.size > 500) BOARD.done.delete(BOARD.done.keys().next().value);
      remember(BOARD.acks, cmd.id, 40);
    }
    if (cmd.at !== undefined && cmd.at !== SSEngine.stepKey(engine.state)) {   // tapped on an out-of-date screen
      if (cmd.id) remember(BOARD.stale, cmd.id, 20);
      broadcast();
      return;
    }
    runCommand(cmd);
    broadcast();                                                           // always confirm (coalesced)
  }

  // closing this window: tell the phone right away, so it switches to another open board
  window.addEventListener('pagehide', () => { try { link.send('bye', { board: BOARD.id }, { keepalive: true }); } catch (e) { /* closing */ } });

  /** Another board is in charge (the host follows the newest one): pause this one. */
  function setPassive(on) {
    if (BOARD.passive === on) return;
    BOARD.passive = on;
    $('#passiveWrap').hidden = !on;
    if (on) closeModals();
  }

  function onMessage(m) {
    if (m.from === 'host') {
      const wasConnected = hostConnected();
      lastHostAt = Date.now();
      if (!wasConnected) { renderPresence(); toast('📱 Host connected'); SSSound.play('chime'); }
    }
    switch (m.type) {
      case 'hello': if (!m.to || m.to === BOARD.id) broadcast(); break;
      case 'ping':
        renderPresence();
        // a heartbeat back, so the host notices a dead connection within seconds
        link.send('pong', { board: BOARD.id, boot: BOARD.boot, seq: BOARD.seq });
        if (m.active && m.active !== BOARD.id) { if (++BOARD.otherPings >= 2) setPassive(true); }
        else if (m.active === BOARD.id) { BOARD.otherPings = 0; setPassive(false); }
        break;
      case 'cmd': if (m.from === 'host') hostCommand(m.cmd || {}); break;
      case 'buzz':
        if (!BOARD.passive && engine.state.settings.phoneBuzzers && (m.team === 0 || m.team === 1)) engine.dispatch({ c: 'buzz', team: m.team, player: true });
        break;
      default: break;
    }
  }

  function runCommand(cmd) {
    switch (cmd.c) {
      case 'resetQuestions': engine.resetUsed(); toast('Question history cleared — all questions are fresh again'); broadcast(); return;
      case 'customSave': engine.setCustom(cmd.list || []); saveCustomFile(); return;
      case 'buzzQR': toggleBuzzQR(cmd.show); return;
      case 'rules': toggleRules(cmd.show); return;
      case 'hardReset': engine.hardReset(); return;
      case 'testSound': SSSound.unlock(); SSSound.play(cmd.name || 'reveal', cmd.name === 'strike' ? (cmd.style || engine.state.settings.strikeSound) : undefined); return;
      case 'fullscreen': toggleFullscreen(); return;
      case 'help': openModal('help'); return;
      default: {
        const changed = engine.dispatch(cmd);
        if (!changed) broadcast();   // keep phones in sync even if nothing changed
        return changed;
      }
    }
  }

  /** What the laptop keyboard should do next, when a key was pressed out of order. */
  function orderHint(c) {
    const s = engine.state, r = s.round;
    if (s.screen !== 'board' || !r || (c !== 'reveal' && c !== 'wrong' && c !== 'revealAll' && c !== 'decide')) return '';
    if (r.phase === 'faceoff') {
      if (r.faceoff.step === 'buzz') return 'Pick who tapped first: press ← or → (or Left / Right Shift)';
      if (r.faceoff.step === 'decide') return teamName(r.faceoff.winner) + ' won the face-off: press P to play or O to pass';
      if (c === 'decide') return 'Finish the face-off first: number key for an answer, X if it\'s not on the board';
    }
    if (c === 'revealAll' && r.phase !== 'done') return 'Reveal the rest after the round is over';
    if (r.phase === 'done') return 'Round over: press R to show the rest, Space for the next round';
    return '';
  }
  function teamName(i) { return engine.state.teams[i].name; }

  // Coalesce several calls in the same tick into one message. A microtask (not a
  // timer) so it is never delayed when the browser throttles a background tab.
  let bQueued = false;
  function broadcast() {
    if (bQueued) return;
    bQueued = true;
    Promise.resolve().then(() => {
      bQueued = false;
      link.send('state', {
        state: engine.state,
        meta: {
          board: BOARD.id, boot: BOARD.boot, seq: ++BOARD.seq, acks: BOARD.acks.slice(), stale: BOARD.stale.slice(),
          canUndo: engine.canUndo, stats: engine.stats(), hostUrl: hostUrl(), server: info.server, soundReady: SSSound.ready, custom: engine.custom, buzzQR: $('#buzzWrap').classList.contains('open'), rules: $('#rulesWrap').classList.contains('open'), buzzers: netStatus.buzzer || 0, boards: netStatus.display || 1, record: gameRecord().table
        }
      });
    });
  }
  setInterval(broadcast, 12000);
  // if the board window was hidden/minimised, resync the phones as soon as it's back
  document.addEventListener('visibilitychange', () => { if (!document.hidden) broadcast(); });
  window.addEventListener('focus', () => broadcast());

  /* ================================================================== */
  /* engine                                                             */
  const engine = new SSEngine(BANK, { onChange: (s, fx, prev) => { render(s, prev, fx); playFx(fx, s, prev); broadcast(); } });
  engine.onHistory = () => { if (historyReady) saveHistoryFile(); };   // keep the game folder's copy up to date

  /* ================================================================== */
  /* text fitting                                                       */
  function fitLine(el, max, min) {
    el.style.whiteSpace = 'nowrap';
    let size = max;
    el.style.fontSize = size + 'px';
    while (size > min && el.scrollWidth > el.clientWidth + 1) { size -= 2; el.style.fontSize = size + 'px'; }
    return size;
  }
  /** Fits text on one line if possible, otherwise wraps (2 lines) and shrinks to fit the box height. */
  function fitBlock(el, max, minOneLine, min, maxH) {
    const size = fitLine(el, max, minOneLine);
    if (el.scrollWidth <= el.clientWidth + 1) return;
    el.style.whiteSpace = 'normal';
    let s = Math.min(size, max);
    el.style.fontSize = s + 'px';
    while (s > min && (el.scrollHeight > maxH + 1 || el.scrollWidth > el.clientWidth + 1)) { s -= 2; el.style.fontSize = s + 'px'; }
  }
  const fitAnswer = el => fitBlock(el, 50, 38, 24, 110);
  /** Fits a board tile: English alone gets the full height; with an Arabic subtitle both share it. */
  function fitTile(t) {
    const txt = t.querySelector('.ans-text');
    if (!t.classList.contains('has-ar')) { fitAnswer(txt); return; }
    fitBlock(txt, 44, 32, 22, 62);
    fitLine(t.querySelector('.ans-ar'), 32, 18);
  }
  /** Arabic subtitle for an answer, or '' when subtitles are off or there's no translation (custom questions). */
  function arabicFor(text, qid) {
    const st = engine.state.settings;
    return st && st.arabic && window.SSAnswerAr ? window.SSAnswerAr(text, qid) : '';
  }
  function fitQuestion() {
    const el = $('#qText');
    const hasAr = !$('#qAr').hidden;
    el.style.whiteSpace = 'normal';
    let s = hasAr ? 48 : 58;
    const maxH = hasAr ? 78 : 124;
    el.style.fontSize = s + 'px';
    while (s > 28 && el.scrollHeight > maxH + 1) { s -= 2; el.style.fontSize = s + 'px'; }
  }

  /* ================================================================== */
  /* number tweening                                                    */
  function tween(el, to, opts) {
    opts = opts || {};
    const from = el._val == null ? to : el._val;
    el._val = to;
    cancelAnimationFrame(el._raf);
    if (from === to || opts.instant || document.hidden) { el.textContent = to; return; }   // hidden pages get no animation frames
    const dur = opts.dur || Math.min(1400, 350 + Math.abs(to - from) * 6);
    const t0 = performance.now() + (opts.delay || 0);
    const step = now => {
      const p = Math.max(0, Math.min(1, (now - t0) / dur));
      const e = 1 - Math.pow(1 - p, 3);
      el.textContent = Math.round(from + (to - from) * e);
      if (p < 1) el._raf = requestAnimationFrame(step);
    };
    el._raf = requestAnimationFrame(step);
  }

  /* ================================================================== */
  /* board tiles                                                        */
  const boardEl = $('#board');
  const tiles = [];
  for (let i = 0; i < 8; i++) {
    const t = document.createElement('div');
    t.className = 'tile empty';
    t.innerHTML = '<div class="tile-inner"><div class="face front"><span class="num"></span></div>' +
      '<div class="face back"><div class="ans"><div class="ans-text" dir="auto"></div><div class="ans-ar ar"></div></div><div class="pts"></div></div></div>';
    boardEl.appendChild(t);
    tiles.push(t);
  }

  function placeTiles(n) {
    n = Math.min(8, n);
    const rows = Math.max(1, Math.min(4, Math.ceil(n / 2)));
    const used = new Set();
    const pos = [];
    for (let i = 0; i < n; i++) {
      const col = i < rows ? 1 : 2;
      const row = i < rows ? i + 1 : i - rows + 1;
      pos.push([col, row]); used.add(col + ':' + row);
    }
    for (let row = 1; row <= 4; row++) for (let col = 1; col <= 2; col++) {
      if (!used.has(col + ':' + row) && pos.length < 8) pos.push([col, row]);
    }
    tiles.forEach((t, k) => { t.style.gridColumn = pos[k][0]; t.style.gridRow = pos[k][1]; });
  }

  let tileQid = null;
  const flipTimers = [];
  function renderTiles(r, fx) {
    const newQuestion = tileQid !== r.qid;
    if (newQuestion) {
      flipTimers.forEach(clearTimeout); flipTimers.length = 0;
      document.body.classList.add('no-anim');
      tiles.forEach(t => t.classList.remove('shown', 'late', 'just', 'top'));
      placeTiles(r.answers.length);
      void boardEl.offsetWidth;
      requestAnimationFrame(() => requestAnimationFrame(() => { if (!firstPaint) document.body.classList.remove('no-anim'); }));
    }
    tileQid = r.qid;
    const stagger = {};
    (fx || []).forEach(f => { if (f.k === 'reveal' && f.stagger) stagger[f.i] = f.stagger; });
    tiles.forEach((t, k) => {
      const a = r.answers[k];
      if (!a) { t.className = 'tile empty'; t.querySelector('.ans-text').dataset.v = ''; return; }   // forget the text so a later question re-fits it
      t.classList.remove('empty');
      t.querySelector('.num').textContent = k + 1;
      const txt = t.querySelector('.ans-text');
      const ar = arabicFor(a.text, r.qid);
      if (txt.dataset.v !== a.text || txt.dataset.ar !== ar) {
        txt.dataset.v = a.text; txt.dataset.ar = ar;
        txt.textContent = a.text;
        t.querySelector('.ans-ar').textContent = ar;
        t.classList.toggle('has-ar', !!ar);
        fitTile(t);
      }
      t.querySelector('.pts').textContent = a.pts;
      t.classList.toggle('top', k === 0);
      if (a.shown && !t.classList.contains('shown')) {
        const go = () => {
          t.classList.toggle('late', !!a.late);
          t.classList.add('shown', 'just');
          later(1900, () => t.classList.remove('just'));
        };
        if (stagger[k]) flipTimers.push(later(stagger[k] * 280, go)); else go();
      } else if (!a.shown && t.classList.contains('shown')) {
        t.classList.remove('shown', 'late', 'just');
      } else if (a.shown) {
        t.classList.toggle('late', !!a.late);
      }
    });
  }

  /* ================================================================== */
  /* rendering                                                          */
  let firstPaint = true;
  let lastScreen = null;

  function showScreen(name) {
    if (name === lastScreen) return;
    document.body.dataset.screen = name;
    if (lastScreen) {
      $('#banner').classList.remove('show');
      $('#xOverlay').classList.remove('show');
    }
    $$('.screen').forEach(el => el.classList.toggle('active', el.id === 'scr-' + name));
    if (lastScreen === 'final' || lastScreen === 'lightning') stopConfetti();
    lastScreen = name;
  }

  function render(s, prev, fx) {
    document.body.classList.toggle('reduce', !!s.settings.reduceMotion);
    SSSound.setEnabled(s.settings.sound);
    SSSound.setVolume(s.settings.volume);
    showScreen(s.screen);
    updateMusic(s);
    renderLobby(s);
    if (s.round) { renderIntro(s); renderBoard(s, prev, fx); }
    if (s.ln) renderLightning(s, prev, fx);
    if (s.screen === 'final') renderFinal(s);
    updateMiniQR();
    if ($('#settingsWrap').classList.contains('open')) renderSettings();
    if (prev && prev.settings && !prev.settings.phoneBuzzers && s.settings.phoneBuzzers) later(30, () => toggleBuzzQR(true));
  }

  function updateMusic(s) {
    s = s || engine.state;
    const want = unlocked && s.settings.sound && s.settings.music && (s.screen === 'lobby' || s.screen === 'final');
    SSSound.music(want);
  }

  function renderLobby(s) {
    const st = s.settings;
    $('#lobbyTeam0').textContent = (st.emblems[0] ? st.emblems[0] + ' ' : '') + st.teams[0];
    $('#lobbyTeam1').textContent = (st.emblems[1] ? st.emblems[1] + ' ' : '') + st.teams[1];
    const scoring = st.scoring === 'flat' ? 'simple scoring' : st.scoring === 'rising' ? 'rising points' : 'double & triple finale';
    $('#lobbySum').innerHTML = '<span><b>' + st.rounds + '</b> rounds</span><span>' + scoring + '</span>' +
      (st.lightning ? '<span>⚡ Lightning Round · goal <b>' + st.target + '</b></span>' : '') +
      (st.phoneBuzzers ? '<span>📲 phone buzzers</span>' : '');
    renderPresence();
    renderHof();
  }

  const bootAt = Date.now();
  function renderPresence() {
    const ok = hostConnected();
    const alt = $('#qrAlt');
    if (alt && info.online) {
      alt.textContent = netStatus.online || !info.loaded || Date.now() - bootAt < 12000 ? '' : 'No internet connection — check this laptop\'s Wi-Fi';
    } else if (alt && hostUrl() && !ok && Date.now() - bootAt > 45000) {
      alt.innerHTML = 'Phone not connecting? Use the <b>same Wi-Fi</b>, and on the laptop allow the game in Windows Firewall (Private network).' +
        (info.urls.length > 1 ? ' Or press <b>A</b> to try another address.' : '');
    } else if (alt && hostUrl() && ok) {
      alt.textContent = info.urls.length > 1 ? 'Press A to switch address (' + (info.idx + 1) + ' of ' + info.urls.length + ')' : '';
    }
    const st = $('#qrStatus');
    if (st) {
      st.innerHTML = ok
        ? '<span class="dot ok"></span><span>Host connected</span>'
        : '<span class="dot"></span><span>Waiting for a host…</span>';
    }
    const hint = $('#lobbyHint');
    if (hint) {
      hint.innerHTML = ok
        ? '<span class="dot ok"></span><span>The host is setting up the game…</span>'
        : (hostUrl()
          ? '<span class="dot"></span><span>Scan the code to host — or press <b>Space</b> to start with the keyboard</span>'
          : '<span class="dot"></span><span>Press <b>H</b> to host from this laptop — or <b>Space</b> to start with the keyboard</span>');
    }
  }

  function renderIntro(s) {
    const r = s.round;
    const last = !r.tiebreak && r.no === s.settings.rounds && s.settings.rounds > 1;
    $('#introLabel').textContent = r.tiebreak ? 'TIEBREAKER' : (last ? 'FINAL ROUND' : 'ROUND');
    const num = $('#introNum');
    num.textContent = r.tiebreak ? 'SUDDEN DEATH' : r.no;
    num.classList.toggle('word', r.tiebreak);
    const m = $('#introMult');
    m.hidden = r.mult <= 1;
    m.textContent = r.mult === 2 ? 'DOUBLE POINTS · ×2' : r.mult === 3 ? 'TRIPLE POINTS · ×3' : '×' + r.mult;
    $('#introCat').innerHTML = 'Topic: <b>' + esc(catName(r.cat)) + '</b>' +
      (s.settings.starts === 'turns' ? ' &nbsp;·&nbsp; <b>' + esc(s.teams[SSEngine.upcomingStarter(s)].name) + '</b> play first' : '');
    const sc = s.teams;
    const lead = sc[0].score === sc[1].score ? -1 : (sc[0].score > sc[1].score ? 0 : 1);
    $('#introScore').innerHTML = r.no > 1 || r.tiebreak
      ? sc.map((t, i) => '<span class="' + (i === lead ? 'lead' : '') + '">' + esc(t.name) + '<b>' + t.score + '</b></span>').join('')
      : '';
  }

  function teamCard(i) { return $('#team' + i); }

  function renderBoard(s, prev, fx) {
    const r = s.round;
    const pr = prev && prev.round && prev.round.qid === r.qid ? prev.round : null;

    // teams
    [0, 1].forEach(i => {
      const card = teamCard(i);
      card.querySelector('.tc-name').innerHTML = (s.settings.emblems[i] ? '<span class="emb">' + esc(s.settings.emblems[i]) + '</span>' : '') + esc(s.teams[i].name);
      const scoreEl = card.querySelector('.tc-score');
      const hasRoundWin = (fx || []).some(f => f.k === 'roundWin' && f.team === i);
      const newGame = !prev || !prev.round || (s.roundNo === 1 && s.teams[i].score === 0);
      tween(scoreEl, s.teams[i].score, { delay: hasRoundWin ? 900 : 0, instant: firstPaint || newGame });
      let active = false, stealing = false, tag = 'PLAYING';
      if (r.phase === 'play' && r.control === i) active = true;
      if (r.phase === 'faceoff' && r.faceoff.step === 'answer' && r.faceoff.turn === i) { active = true; tag = 'ANSWERING'; }
      if (r.phase === 'faceoff' && r.faceoff.step === 'decide' && r.faceoff.winner === i) { active = true; tag = 'FACE-OFF WIN'; }
      if (r.phase === 'steal' && r.control !== i) { stealing = true; tag = 'STEALING'; }
      if (r.phase === 'done' && r.winner === i) { active = true; tag = 'ROUND WINNER'; }
      card.classList.toggle('active', active);
      card.classList.toggle('stealing', stealing);
      card.querySelector('.tc-tag').textContent = tag;
    });

    // centre: round, bank, strikes
    let rl = r.tiebreak ? 'TIEBREAKER' : 'ROUND ' + r.no;
    let chip = '';
    if (r.tiebreak) chip = '<span class="tb">SUDDEN DEATH ×' + r.mult + '</span>';
    else if (r.mult > 1) chip = '<span class="mult">' + (r.mult === 2 ? 'DOUBLE' : 'TRIPLE') + ' ×' + r.mult + '</span>';
    $('#bRound').innerHTML = '<span>' + rl + '</span>' + chip;
    const bankEl = $('#bankVal');
    const bankShown = r.phase === 'done' ? r.awarded : r.bank * (r.mult || 1);
    const bankBefore = bankEl._val;
    tween(bankEl, bankShown, { instant: firstPaint || !pr });
    if (pr && bankShown > (bankBefore || 0)) { const b = $('#bank'); b.classList.remove('bump'); void b.offsetWidth; b.classList.add('bump'); }
    $$('#strikes span').forEach((el, i) => el.classList.toggle('on', i < r.strikes));
    renderClock(s);

    // question
    const qText = $('#qText'), qAr = $('#qAr'), qCard = $('#qCard');
    const showAr = !!(s.settings.arabic && r.qa);
    if (qText.dataset.v !== r.q || qAr.dataset.v !== String(showAr)) {
      qText.dataset.v = r.q; qAr.dataset.v = String(showAr);
      qText.textContent = r.q;
      qAr.textContent = r.qa || '';
      qAr.hidden = !showAr;
      qCard.classList.toggle('has-ar', showAr);
      fitQuestion();
    }
    if ((fx || []).some(f => f.k === 'question' || f.k === 'swap')) { qCard.classList.remove('enter'); void qCard.offsetWidth; qCard.classList.add('enter'); }
    $('#scr-board').classList.toggle('steal', r.phase === 'steal');

    renderTiles(r, fx);
    renderPhase(s);
    renderRoundDots(s);
  }

  const CRING = 2 * Math.PI * 44;
  $('#clockProg').style.strokeDasharray = CRING;
  function renderClock(s) {
    const c = s.clock, el = $('#clock');
    const show = !!(c && (c.running || c.left === 0) && s.round && s.round.phase !== 'done');
    el.hidden = !show;
    if (!show) { el.classList.remove('done', 'low'); return; }
    $('#clockNum').textContent = c.left;
    $('#clockProg').style.strokeDashoffset = CRING * (1 - (c.dur ? c.left / c.dur : 0));
    el.classList.toggle('low', c.left <= 3 && c.left > 0);
    el.classList.toggle('done', c.left === 0);
  }

  /* ---------------- family record (finished games) ---------------- */
  function gameRecord() {
    const games = engine.games;
    const wins = {};
    games.forEach(g => {
      if (g.winner == null || !g.teams) return;
      const name = g.teams[g.winner];
      const key = String(name).toLowerCase();
      wins[key] = wins[key] || { name: name, n: 0 };
      wins[key].n++;
    });
    const table = Object.values(wins).sort((a, b) => b.n - a.n).slice(0, 3);
    return { games: games, last: games[games.length - 1] || null, table: table };
  }
  function renderHof() {
    const el = $('#lobbyHof');
    const rec = gameRecord();
    if (!rec.last) { el.hidden = true; return; }
    const g = rec.last;
    const w = g.teams[g.winner], l = g.teams[1 - g.winner];
    el.hidden = false;
    el.innerHTML = '🏆 <span>Last game: <b>' + esc(w) + '</b> beat ' + esc(l) + ' ' + g.scores[g.winner] + '–' + g.scores[1 - g.winner] + '</span>' +
      (rec.table.length ? '<span>· Wins: ' + rec.table.map(t => esc(t.name) + ' <b>' + t.n + '</b>').join(' · ') + '</span>' : '');
  }

  function phaseInfo(s) {
    const r = s.round;
    const T = i => s.teams[i].name;
    switch (r.phase) {
      case 'faceoff': {
        const fo = r.faceoff;
        if (fo.step === 'buzz') return { tag: 'FACE-OFF', text: 'One player from each team — fastest buzzer answers first', cls: 'gold' };
        if (fo.step === 'answer') return { tag: 'FACE-OFF', text: T(fo.turn) + ' — what\'s your answer?', cls: 'gold' };
        return { tag: 'FACE-OFF WON', text: T(fo.winner) + ' — play or pass?', cls: 'gold' };
      }
      case 'play': {
        const left = r.answers.filter(a => !a.shown).length;
        return { tag: 'PLAYING', text: T(r.control) + ' · ' + left + ' answer' + (left === 1 ? '' : 's') + ' left on the board', cls: '' };
      }
      case 'steal':
        return { tag: 'STEAL', text: T(1 - r.control) + ' — one guess to steal ' + (r.bank * r.mult) + ' points', cls: 'red' };
      case 'done':
        if (r.why === 'steal') return { tag: 'STOLEN', text: r.awarded + ' points stolen by ' + T(r.winner) + '!', cls: 'green' };
        return { tag: 'ROUND WON', text: '+' + r.awarded + ' points for ' + T(r.winner), cls: 'green' };
      default: return { tag: '', text: '', cls: '' };
    }
  }

  function renderPhase(s) {
    const p = phaseInfo(s);
    const pill = $('#phasePill');
    const html = '<span class="tag">' + esc(p.tag) + '</span><span>' + esc(p.text) + '</span>';
    if (pill.dataset.v === html) return;
    pill.dataset.v = html;
    pill.innerHTML = html;
    pill.className = 'phase-pill ' + p.cls;
    void pill.offsetWidth;
    pill.classList.add('swap');
  }

  function renderRoundDots(s) {
    const total = s.settings.rounds + (s.extra || 0);
    let h = '';
    // long games: the dots would run into the status bar, so the label alone says it
    if (total <= 10) for (let i = 1; i <= total; i++) h += '<i class="' + (i < s.roundNo ? 'done' : i === s.roundNo ? 'now' : '') + '"></i>';
    h += '<span>ROUND ' + s.roundNo + ' OF ' + total + '</span>';
    $('#roundDots').innerHTML = h;
  }

  /* ---------------- lightning ---------------- */
  const lnRows = [[], []];
  [0, 1].forEach(p => {
    const col = $('#lnCol' + p);
    for (let q = 0; q < 5; q++) {
      const row = document.createElement('div');
      row.className = 'ln-row';
      row.innerHTML = '<div class="ln-ans"><span></span></div><div class="ln-pts"></div><div class="lock">LOCKED IN</div>';
      col.insertBefore(row, col.querySelector('.ln-cover'));
      lnRows[p].push(row);
    }
  });
  const ptsShown = new Set();
  const RING = 2 * Math.PI * 88;
  $('#lnProg').style.strokeDasharray = RING;
  let lnKey = null;

  function renderLightning(s, prev, fx) {
    const ln = s.ln;
    const key = ln.qs.map(q => q.id).join(',') + '|' + ln.team;
    if (key !== lnKey) { ptsShown.clear(); lnKey = key; }
    $('#lnTeam').textContent = s.teams[ln.team].name + ' · reach ' + s.settings.target + ' points to win';
    [0, 1].forEach(p => {
      const col = $('#lnCol' + p);
      col.classList.toggle('active', p === ln.player && !ln.done);
      col.classList.toggle('covered', p === 0 && !!ln.hide);
      col.querySelector('.nm').textContent = (ln.names[p] || 'PLAYER ' + (p + 1)).toUpperCase();
      ln.entries[p].forEach((e, q) => {
        const row = lnRows[p][q];
        const k = p + '-' + q;
        const span = row.querySelector('.ln-ans span');
        const text = e.text || (e.i === -1 ? '—' : '');
        const ar = e.i !== null && e.i >= 0 ? arabicFor(e.text, ln.qs[q].id) : '';
        if (span.dataset.v !== text + '|' + ar) {
          span.dataset.v = text + '|' + ar;
          span.innerHTML = esc(text) + (ar ? '<b class="ln-ar ar">' + esc(ar) + '</b>' : '');
        }
        row.querySelector('.ln-pts').textContent = e.pts;
        const wasShown = row.classList.contains('shown');
        row.classList.toggle('shown', !!e.shown);
        row.classList.toggle('entered', e.i !== null);
        row.classList.toggle('passed', !!e.pass && e.i === null);
        row.querySelector('.lock').textContent = e.pass && e.i === null ? 'PASSED' : 'LOCKED IN';
        row.classList.toggle('current', !ln.done && p === ln.player && q === ln.cur && (ln.stage === 'run' || ln.stage === 'ready'));
        row.classList.toggle('zero', e.pts === 0);
        if (!e.shown) { ptsShown.delete(k); row.classList.remove('pts-on'); }
        else if (!ptsShown.has(k)) {
          if (wasShown || firstPaint) { ptsShown.add(k); row.classList.add('pts-on'); }
          else {
            SSSound.play('whoosh');
            later(950, () => {
              const cur = engine.state.ln;
              if (!cur || !cur.entries[p][q].shown) return;
              ptsShown.add(k); row.classList.add('pts-on');
              SSSound.play('points', cur.entries[p][q].pts);
              renderLnTotals(engine.state);
            });
          }
        } else row.classList.add('pts-on');
      });
    });
    // timer
    const t = ln.timer;
    $('#lnTime').textContent = t.left;
    $('#lnProg').style.strokeDashoffset = RING * (1 - (t.dur ? t.left / t.dur : 0));
    const timer = $('#lnTimer');
    timer.classList.toggle('low', t.left <= 5 && t.left > 0 && t.running);
    timer.classList.toggle('idle', !t.running);
    timer.classList.toggle('running', !!t.running);
    // question strip
    const strip = $('#lnQ');
    let qi = ln.cur;
    if (ln.stage === 'reveal') { qi = ln.entries[ln.player].findIndex(e => !e.shown); }
    if (ln.done || qi < 0) {
      strip.style.opacity = 0;
    } else {
      strip.style.opacity = 1;
      strip.querySelector('.qn').textContent = 'Q' + (qi + 1);
      const qa = s.settings.arabic && ln.qs[qi].qa ? ln.qs[qi].qa : '';
      strip.querySelector('.qt').innerHTML = esc(ln.qs[qi].q) + (qa ? ' <span class="ar qa-inline">· ' + esc(qa) + '</span>' : '');
      strip.classList.toggle('dim', ln.stage === 'ready');
    }
    renderLnTotals(s);
  }

  function renderLnTotals(s) {
    const ln = s.ln;
    if (!ln) return;
    let total = 0;
    const sums = [0, 0];
    ln.entries.forEach((row, p) => row.forEach((e, q) => { if (e.shown && ptsShown.has(p + '-' + q)) { total += e.pts; sums[p] += e.pts; } }));
    [0, 1].forEach(p => { $('#lnCol' + p + ' .sum').textContent = sums[p]; });
    tween($('#lnTotal'), total, { instant: firstPaint });
    const pct = Math.min(100, (total / s.settings.target) * 100);
    $('#lnBar i').style.width = pct + '%';
    $('#lnBar').classList.toggle('full', total >= s.settings.target);
    $('#lnGoal').textContent = s.settings.target;
  }

  /* ---------------- final ---------------- */
  function renderFinal(s) {
    const w = s.winner == null ? (s.teams[0].score >= s.teams[1].score ? 0 : 1) : s.winner;
    $('#finName').textContent = s.teams[w].name;
    $('#finEmblem').textContent = s.settings.emblems[w] || '';
    fitLine($('#finName'), 180, 80);
    $('#finScores').innerHTML = [0, 1].map(i =>
      '<div class="fs' + (i === w ? ' win' : '') + '">' + esc(s.teams[i].name) + '<b>' + s.teams[i].score + '</b></div>').join('');
    const fl = $('#finLn');
    if (s.ln && s.ln.done) {
      const total = SSEngine.lnTotal(s.ln);
      fl.hidden = false;
      fl.classList.toggle('miss', !s.ln.won);
      fl.textContent = s.ln.won
        ? '⚡ Won the Lightning Round with ' + total + ' points!'
        : '⚡ Lightning Round: ' + total + ' points — so close!';
    } else fl.hidden = true;
    const log = s.log || [];
    $('#finRounds').innerHTML = log.map(x =>
      '<span>' + (x.tiebreak ? 'Tiebreak' : 'R' + x.no) + '<b>' + esc(s.teams[x.winner].name) + '</b><i>+' + x.pts + '</i>' + (x.why === 'steal' ? ' 💥' : '') + '</span>').join('');
    const rec = gameRecord();
    const me = rec.table.find(t => t.name.toLowerCase() === String(s.teams[w].name).toLowerCase());
    $('#finRecord').innerHTML = me && rec.games.length > 1
      ? esc(s.teams[w].name) + ' have now won <b>' + me.n + '</b> game' + (me.n === 1 ? '' : 's') + ' on this laptop'
      : '';
  }

  /* ================================================================== */
  /* effects                                                            */
  function showX(n) {
    const o = $('#xOverlay');
    o.innerHTML = Array.from({ length: n }, () => '<div class="x"><svg><use href="#i-x"/></svg></div>').join('');
    o.classList.remove('show'); void o.offsetWidth; o.classList.add('show');
    if (!engine.state.settings.reduceMotion) { stage.classList.remove('shake'); void stage.offsetWidth; stage.classList.add('shake'); }
  }

  let bannerTimer = null;
  function banner(line1, line2, line3, opts) {
    opts = opts || {};
    const b = $('#banner');
    b.querySelector('.b1').textContent = line1 || '';
    const b2 = b.querySelector('.b2');
    b2.textContent = line2 || '';
    b.querySelector('.b3').textContent = line3 || '';
    b.classList.toggle('red', !!opts.red);
    b2.classList.toggle('gold-text', !opts.red);
    b.style.animationDuration = (opts.dur || 2.6) + 's';
    b.classList.remove('show'); void b.offsetWidth; b.classList.add('show');
    b2.style.fontSize = '';
    fitLine(b2, 100, 54);
    clearTimeout(bannerTimer);
    bannerTimer = later((opts.dur || 2.6) * 1000, () => b.classList.remove('show'));
  }

  let toastTimer = null;
  function toast(msg, ms) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = later(ms || 2600, () => t.classList.remove('show'));
  }

  function floatPlus(team, pts) {
    const card = teamCard(team);
    const el = document.createElement('div');
    el.className = 'plus';
    el.textContent = '+' + pts;
    card.appendChild(el);
    later(1900, () => el.remove());
  }

  function flashTeam(team) {
    const c = teamCard(team);
    c.classList.remove('buzzed'); void c.offsetWidth; c.classList.add('buzzed');
  }

  /** Run a delayed effect only if the game is still where it was when scheduled. */
  function laterIf(ms, stillValid, fn) {
    const qid = engine.state.round && engine.state.round.qid;
    const screen = engine.state.screen;
    later(ms, () => {
      const now = engine.state;
      if (now.screen !== screen) return;
      if (qid && (!now.round || now.round.qid !== qid)) return;
      if (stillValid && !stillValid(now)) return;
      fn();
    });
  }

  function playFx(list, s, prev) {
    const T = i => s.teams[i].name;
    (list || []).forEach(f => {
      switch (f.k) {
        case 'reveal':
          if (f.stagger) later(f.stagger * 280, () => SSSound.play('late'));
          else SSSound.play(f.late ? 'late' : f.top ? 'top' : 'reveal');
          break;
        case 'strike': SSSound.play('strike', s.settings.strikeSound); showX(f.n); break;
        case 'x': SSSound.play('strike', s.settings.strikeSound); showX(1); break;
        case 'buzz':
          SSSound.play('buzz', f.team); flashTeam(f.team);
          banner(f.player ? 'BUZZED IN FIRST' : 'FACE-OFF', T(f.team), 'What\'s your answer?', { dur: 1.8 });
          break;
        case 'turn': {
          const missed = s.round.faceoff.tries[0] && s.round.faceoff.tries[0].i < 0;
          laterIf(1300, n => n.round.phase === 'faceoff', () => toast(missed ? 'Over to ' + T(f.team) + ' — any answer on the board wins!' : 'Over to ' + T(f.team) + ' — can you beat it?'));
          break;
        }
        case 'foReset': laterIf(1300, n => n.round.phase === 'faceoff', () => { toast('Nobody found one — next two players!'); SSSound.play('whoosh'); }); break;
        case 'foWin': laterIf(900, n => n.round.phase === 'faceoff' && n.round.faceoff.step === 'decide', () => { SSSound.play('chime'); banner('FACE-OFF WON', T(f.team), 'Play or pass?', { dur: 2.2 }); }); break;
        case 'control':
          SSSound.play('whoosh');
          toast(f.turns ? T(f.team) + ' play this round!' : f.passed ? T(1 - f.team) + ' passed — over to ' + T(f.team) : T(f.team) + ' — your turn to play!');
          break;
        case 'steal': laterIf(1400, n => n.round.phase === 'steal', () => { SSSound.play('steal'); banner('STEAL CHANCE', T(f.team), 'One guess for ' + (s.round.bank * s.round.mult) + ' points', { red: true, dur: 2.8 }); }); break;
        case 'roundWin':
          laterIf(f.why === 'defend' ? 1300 : 850, n => n.round.phase === 'done', () => {
            SSSound.play('win');
            floatPlus(f.team, f.pts);
            banner(f.why === 'steal' ? 'STOLEN!' : f.why === 'clear' ? 'BOARD CLEARED!' : 'ROUND WON', T(f.team), '+' + f.pts + ' points', { dur: 2.8 });
            if (f.why === 'steal' || f.why === 'clear' || f.pts >= 150) burstConfetti(f.why === 'clear' ? 2600 : 1800);
          });
          break;
        case 'intro': SSSound.play('intro'); if ($('#buzzWrap').classList.contains('open') || $('#rulesWrap').classList.contains('open')) closeModals(); break;
        case 'question': SSSound.play('question'); break;
        case 'swap': SSSound.play('whoosh'); toast('New question'); break;
        case 'custom': toast('✎ Family questions saved (' + f.n + ')'); break;
        case 'lnIntro': SSSound.play('intro'); banner('BONUS ROUND', T(s.ln.team), 'Lightning Round — reach ' + s.settings.target + ' points', { dur: 3 }); break;
        case 'timerStart': SSSound.play('timerStart'); break;
        case 'tick': SSSound.play('tick', f.left); break;
        case 'timeUp': SSSound.play('timeUp'); toast('⏱ Time\'s up!'); break;
        case 'clockUp': SSSound.play('timeUp'); toast('⏱ Time\'s up!'); break;
        case 'lnDup': SSSound.play('dup'); banner('ALREADY SAID', 'Try again!', 'Player 1 gave that answer', { red: true, dur: 1.6 }); break;
        case 'lnAllIn': toast('All five answered!'); break;
        case 'lnP1Done': laterIf(1300, null, () => toast('Player 1 scored ' + f.total + ' — Player 2, your turn next!', 3500)); break;
        case 'lnP2': SSSound.play('whoosh'); toast('Player 2 — get ready! Player 1\'s answers are hidden'); break;
        case 'lnWin':
          laterIf(1300, null, () => { SSSound.play('fanfare'); burstConfetti(6000); banner('YOU DID IT!', f.total + ' POINTS', 'Lightning Round won by ' + T(s.ln.team) + '!', { dur: 4 }); });
          break;
        case 'lnLose':
          laterIf(1300, null, () => { SSSound.play('lose'); banner('SO CLOSE!', f.total + ' points', 'Goal was ' + s.settings.target, { dur: 3.2 }); });
          break;
        case 'final': later(300, () => { SSSound.play('fanfare'); burstConfetti(7000); }); break;
        case 'undo': SSSound.play('undo'); toast('↶ Undone'); break;
        default: break;
      }
    });
  }

  /* ================================================================== */
  /* confetti                                                           */
  const cv = $('#confetti');
  const cx = cv.getContext('2d');
  let parts = [], confettiUntil = 0, confettiRaf = 0;
  function sizeConfetti() {
    // confetti doesn't need retina sharpness — keep the canvas ≤ ~1920px wide so 4K TVs stay smooth
    const dpr = Math.min(window.devicePixelRatio || 1, 1920 / Math.max(1, window.innerWidth), 1.5);
    cv.width = Math.round(window.innerWidth * dpr); cv.height = Math.round(window.innerHeight * dpr);
    cx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  function burstConfetti(ms) {
    if (engine.state.settings.reduceMotion) return;
    confettiUntil = performance.now() + (ms || 4000);
    if (!confettiRaf) confettiRaf = requestAnimationFrame(confettiStep);
  }
  function stopConfetti() { confettiUntil = 0; }
  const COLORS = ['#FFD45E', '#F5BF36', '#FFF0C2', '#5B8CFF', '#8FB3FF', '#FFFFFF', '#2F6BFF'];
  function confettiStep(now) {
    const W = window.innerWidth, Hh = window.innerHeight;
    if (now < confettiUntil && parts.length < 420) {
      for (let i = 0; i < 7; i++) {
        parts.push({
          x: Math.random() * W, y: -20, vx: (Math.random() - 0.5) * 3, vy: 2 + Math.random() * 4,
          r: 5 + Math.random() * 7, a: Math.random() * Math.PI, va: (Math.random() - 0.5) * 0.25,
          c: COLORS[(Math.random() * COLORS.length) | 0], s: Math.random() < 0.5
        });
      }
    }
    cx.clearRect(0, 0, W, Hh);
    parts = parts.filter(p => p.y < Hh + 30);
    parts.forEach(p => {
      p.x += p.vx + Math.sin(p.a) * 0.6; p.y += p.vy; p.a += p.va; p.vy += 0.03;
      cx.save(); cx.translate(p.x, p.y); cx.rotate(p.a); cx.fillStyle = p.c;
      if (p.s) cx.fillRect(-p.r / 2, -p.r / 4, p.r, p.r / 2); else { cx.beginPath(); cx.arc(0, 0, p.r / 2.6, 0, Math.PI * 2); cx.fill(); }
      cx.restore();
    });
    if (parts.length || now < confettiUntil) confettiRaf = requestAnimationFrame(confettiStep);
    else { confettiRaf = 0; cx.clearRect(0, 0, W, Hh); }
  }

  /* ================================================================== */
  /* settings panel (laptop)                                            */
  function openModal(which) {
    closeModals();
    if (which === 'settings') { renderSettings(); $('#settingsWrap').classList.add('open'); }
    if (which === 'help') $('#helpWrap').classList.add('open');
    if (which === 'buzz') { renderBuzzQR(); $('#buzzWrap').classList.add('open'); }
    if (which === 'rules') $('#rulesWrap').classList.add('open');
  }
  function toggleRules(show) {
    const open = $('#rulesWrap').classList.contains('open');
    const want = typeof show === 'boolean' ? show : !open;
    if (want) openModal('rules'); else $('#rulesWrap').classList.remove('open');
    broadcast();
  }
  function buzzUrl() { if (info.buzzUrl) return info.buzzUrl; const u = hostUrl(); return u ? u.replace('/host?', '/buzz?') : ''; }
  function renderBuzzQR() {
    const u = buzzUrl();
    $('#buzzQr').innerHTML = u ? SSQR.svg(u, { ecl: 'M', border: 2, dark: '#071230' }) : '<div class="qr-empty" style="color:#13306F;padding:40px;font-size:26px">Phone buzzers need the game launcher (START GAME) and Wi-Fi.</div>';
    $('#buzzUrl').textContent = u.replace(/^https?:\/\//, '');
    renderBuzzCount();
  }
  function renderBuzzCount() {
    const n = netStatus.buzzer || 0;
    const el = $('#buzzCount');
    if (el) el.innerHTML = n ? '<span class="dot ok"></span><span>' + n + ' buzzer' + (n === 1 ? '' : 's') + ' connected</span>' : '<span class="dot"></span><span>No buzzers yet</span>';
  }
  function toggleBuzzQR(show) {
    const open = $('#buzzWrap').classList.contains('open');
    const want = typeof show === 'boolean' ? show : !open;
    if (want && !engine.state.settings.phoneBuzzers) setSetting({ phoneBuzzers: true });
    if (want) openModal('buzz'); else $('#buzzWrap').classList.remove('open');
    broadcast();
  }
  function closeModals() { $$('.modal-wrap:not(.passive-wrap)').forEach(m => m.classList.remove('open')); }
  function modalOpen() { return $$('.modal-wrap:not(.passive-wrap)').some(m => m.classList.contains('open')); }

  function renderSettings() {
    const s = engine.state, st = s.settings, stats = engine.stats();
    const focused = document.activeElement && document.activeElement.id;
    const tg = (key, label, sub) => '<div class="toggle-row' + (st[key] ? ' on' : '') + '" data-toggle="' + key + '"><div>' + label + (sub ? '<small>' + sub + '</small>' : '') + '</div><div class="switch"></div></div>';
    const seg = (key, opts) => '<div class="seg">' + opts.map(o => '<button data-seg="' + key + '" data-val="' + o[0] + '" class="' + (String(st[key]) === String(o[0]) ? 'on' : '') + '">' + o[1] + '</button>').join('') + '</div>';
    const hasArabic = BANK.main.some(q => q.qa);
    $('#settingsModal').innerHTML =
      '<button class="close-x" data-close="settings" aria-label="Close">✕</button>' +
      '<h2>Settings</h2><p class="lead">Changes apply right away and are remembered on this laptop. The host can change these from the phone too.</p>' +
      '<div class="set-grid">' +
      '<div class="set-row"><label for="setT0">Team 1 name</label><input type="text" id="setT0" maxlength="22" value="' + esc(st.teams[0]) + '"></div>' +
      '<div class="set-row"><label for="setT1">Team 2 name</label><input type="text" id="setT1" maxlength="22" value="' + esc(st.teams[1]) + '"></div>' +
      '<div class="set-row"><div class="lbl">Sound</div>' + tg('sound', 'Sound effects', 'Buzzers, dings and music stings') + '</div>' +
      '<div class="set-row"><div class="lbl">Music</div>' + tg('music', 'Lobby music', 'Soft music on the welcome and winner screens') + '</div>' +
      '<div class="set-row"><div class="lbl">Volume · ' + Math.round(st.volume * 100) + '%</div><input class="range" type="range" min="0" max="100" step="5" id="setVol" value="' + Math.round(st.volume * 100) + '"><div class="seg"><button data-act="testSound">▶ Test sound</button></div></div>' +
      '<div class="set-row"><div class="lbl">Who answers first each round</div>' + seg('starts', [['faceoff', 'Face-off (tap first)'], ['turns', 'Take turns']]) + '</div>' +
      '<div class="set-row"><div class="lbl">✕ sound (wrong answer)</div>' + seg('strikeSound', [['gameshow', 'Game show'], ['horn', 'Soft horn'], ['marimba', 'Marimba'], ['bubble', 'Bubble'], ['beep', 'Beep-beep']]) + '</div>' +
      '<div class="set-row"><div class="lbl">Rounds per game</div>' + seg('rounds', [[3, '3'], [4, '4'], [5, '5'], [6, '6'], [8, '8'], [10, '10'], [12, '12'], [15, '15'], [20, '20']]) + '</div>' +
      '<div class="set-row"><div class="lbl">Points</div>' + seg('scoring', [['classic', 'Classic ×1 ×2 ×3'], ['rising', 'Rising'], ['flat', 'All ×1']]) + '</div>' +
      '<div class="set-row full"><div class="lbl">Question topics · ' + stats.fresh + ' of ' + stats.pool + ' not played yet</div><div class="seg">' +
      CATS.filter(c => c.id !== 'custom' || engine.custom.length).map(c => { const b = stats.byCat.find(x => x.id === c.id); return '<button class="chip-btn' + (st.cats.indexOf(c.id) >= 0 ? ' on' : '') + '" data-cat="' + c.id + '">' + c.name + '<small>' + b.total + ' questions</small></button>'; }).join('') +
      '</div></div>' +
      '<div class="set-row"><div class="lbl">Lightning Round</div>' + tg('lightning', 'Bonus round at the end', 'Two players, five quick questions') + '</div>' +
      '<div class="set-row"><div class="lbl">Lightning goal & timers</div>' + seg('target', [[150, '150'], [200, '200 pts'], [250, '250']]) + seg('times', [['15,20', '15s / 20s'], ['20,25', '20s / 25s'], ['25,30', '25s / 30s'], ['30,35', '30s / 35s']]) + '</div>' +
      '<div class="set-row"><div class="lbl">Board</div>' + tg('showQR', 'Small host QR during play', 'So a new host can join anytime') + '</div>' +
      '<div class="set-row"><div class="lbl">Buzzers</div>' + tg('keyBuzzers', 'Laptop keys as buzzers', 'Left Shift = Team 1 · Right Shift = Team 2') + '</div>' +
      '<div class="set-row"><div class="lbl">Phone buzzers</div>' + tg('phoneBuzzers', 'Players buzz in from their phones', 'Shows a QR code for players to scan') + '</div>' +
      (hasArabic ? '<div class="set-row"><div class="lbl">Language</div>' + tg('arabic', 'Arabic subtitles · عربي', 'Questions and answers in Arabic too') + '</div>' : '') +
      '<div class="set-row"><div class="lbl">Motion</div>' + tg('reduceMotion', 'Calmer animations', 'Less movement and no confetti') + '</div>' +
      '</div>' +
      '<div class="actions">' +
      '<button class="btn gold" data-act="close">Done</button>' +
      (s.screen === 'lobby' ? '<button class="btn" data-act="start">▶ Start game</button>' : '<button class="btn" data-act="restart">↻ Restart game</button><button class="btn" data-act="lobby">⌂ Back to setup</button>') +
      '<button class="btn" data-act="resetQuestions">Reset played questions</button>' +
      '<button class="btn" data-act="help">Keyboard shortcuts</button>' +
      '</div>';
    if (focused) { const el = document.getElementById(focused); if (el) { el.focus(); const v = el.value; el.value = ''; el.value = v; } }
  }

  function setSetting(patch) { engine.dispatch({ c: 'settings', settings: patch }); }

  $('#settingsModal').addEventListener('click', e => {
    const t = e.target.closest('[data-toggle],[data-seg],[data-cat],[data-act],[data-close]');
    if (!t) return;
    const st = engine.state.settings;
    if (t.dataset.toggle) {
      const k = t.dataset.toggle; setSetting({ [k]: !st[k] });
      if (k === 'sound' && !st.sound) { SSSound.setEnabled(true); SSSound.play('chime'); }
      if (k === 'phoneBuzzers' && !st.phoneBuzzers) toggleBuzzQR(true);
    }
    else if (t.dataset.seg) {
      const k = t.dataset.seg, v = t.dataset.val;
      if (k === 'times') setSetting({ times: v.split(',').map(Number) });
      else setSetting({ [k]: /^\d+$/.test(v) ? Number(v) : v });
      if (k === 'strikeSound') { SSSound.unlock(); SSSound.play('strike', v); }     // hear it right away
    } else if (t.dataset.cat) {
      const c = t.dataset.cat;
      const cats = st.cats.indexOf(c) >= 0 ? st.cats.filter(x => x !== c) : st.cats.concat(c);
      if (cats.length) setSetting({ cats: cats });
    } else if (t.dataset.close) closeModals();
    else {
      switch (t.dataset.act) {
        case 'close': closeModals(); break;
        case 'testSound': SSSound.unlock(); SSSound.play('top'); break;
        case 'start': closeModals(); engine.dispatch({ c: 'start' }); break;
        case 'restart': if (confirm('Restart the game? Scores go back to 0.')) { closeModals(); engine.dispatch({ c: 'start' }); } break;
        case 'lobby': if (confirm('Leave this game and go back to the setup screen?')) { closeModals(); engine.dispatch({ c: 'lobby' }); } break;
        case 'resetQuestions': if (confirm('Mark every question as unplayed?')) { engine.resetUsed(); renderSettings(); toast('All questions are fresh again'); broadcast(); } break;
        case 'help': openModal('help'); break;
      }
    }
  });
  $('#settingsModal').addEventListener('change', e => {
    if (e.target.id === 'setT0' || e.target.id === 'setT1') {
      const teams = engine.state.settings.teams.slice();
      teams[e.target.id === 'setT0' ? 0 : 1] = e.target.value;
      setSetting({ teams: teams });
    }
  });
  $('#settingsModal').addEventListener('input', e => {
    if (e.target.id === 'setVol') {
      const v = Number(e.target.value) / 100;
      SSSound.setVolume(v);
      clearTimeout(e.target._t);
      e.target._t = setTimeout(() => { setSetting({ volume: v }); SSSound.play('click'); }, 200);
    }
  });
  $('#helpWrap').addEventListener('click', e => { if (e.target.closest('[data-close]') || e.target.id === 'helpWrap') closeModals(); });
  $('#buzzWrap').addEventListener('click', e => { if (e.target.closest('[data-close]') || e.target.id === 'buzzWrap') closeModals(); });
  $('#rulesWrap').addEventListener('click', e => { if (e.target.closest('[data-close]') || e.target.id === 'rulesWrap') closeModals(); });
  $('#settingsWrap').addEventListener('click', e => { if (e.target.id === 'settingsWrap') closeModals(); });
  $('#gear').addEventListener('click', () => openModal('settings'));
  // "Use this board": become the newest board, so the host's phone switches to it
  $('#takeOver').addEventListener('click', e => {
    e.stopPropagation();
    BOARD.boot = Date.now(); BOARD.otherPings = 0;
    setPassive(false);
    broadcast();
    toast('This board is in control now');
  });

  /* ================================================================== */
  /* keyboard                                                           */
  function cmd(c, extra) {
    unlock();
    if (BOARD.passive) { toast('This board is paused: the host\'s phone is using another board'); return; }
    if (runCommand(Object.assign({ c: c }, extra || {})) === false) {
      const hint = orderHint(c);
      if (hint) toast(hint);
    }
  }

  document.addEventListener('keydown', e => {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) {
      if (e.key === 'Escape') e.target.blur();
      return;
    }
    if (e.ctrlKey && (e.key === 'z' || e.key === 'Z')) { e.preventDefault(); cmd('undo'); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    unlock();
    if (modalOpen()) {
      if (['Escape', 's', 'S', '?', 'b', 'B', 'i', 'I', ' ', 'Enter'].indexOf(e.key) >= 0) { closeModals(); e.preventDefault(); broadcast(); }
      return;
    }
    const s = engine.state;
    const r = s.round;
    const k = e.key;
    // buzzers: Left / Right Shift
    if (e.key === 'Shift' || e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
      const right = e.code === 'ShiftRight' || (e.code !== 'ShiftLeft' && e.location === 2);
      if (s.settings.keyBuzzers && s.screen === 'board' && r && r.phase === 'faceoff' && r.faceoff.step === 'buzz' && !e.repeat) {
        cmd('buzz', { team: right ? 1 : 0, player: true });
      }
      return;
    }
    if (/^[1-8]$/.test(k) && s.screen === 'board') { cmd('reveal', { i: Number(k) - 1 }); e.preventDefault(); return; }
    switch (k) {
      case 'x': case 'X': if (s.screen === 'board') cmd('wrong'); break;
      case ' ': case 'Enter':
        e.preventDefault();
        if (s.screen === 'lightning') {
          if (k === ' ') { if (s.ln.stage !== 'reveal') cmd('lnTimer', { act: 'toggle' }); else cmd('lnReveal'); }
          else if (s.ln.done) cmd('next'); else cmd('lnReveal');
        } else cmd('next');
        break;
      case 'ArrowLeft': case 'ArrowRight': {
        const team = k === 'ArrowLeft' ? 0 : 1;
        // ← / → only pick who buzzed first (changing the playing team mid-round is
        // a fix that lives in the host menu, so a stray key can't wreck the round)
        if (s.screen === 'board' && r && r.phase === 'faceoff' && (r.faceoff.step === 'buzz' || (r.faceoff.step === 'answer' && !r.faceoff.tries.length))) cmd('buzz', { team: team });
        break;
      }
      case 'p': case 'P': if (s.screen === 'board') cmd('decide', { play: true }); break;
      case 'o': case 'O': if (s.screen === 'board') cmd('decide', { play: false }); break;
      case 'r': case 'R': if (s.screen === 'board') cmd('revealAll'); break;
      case 'z': case 'Z': cmd('undo'); break;
      case 'w': case 'W': cmd('swap'); break;
      case 'n': case 'N':
        if (s.screen === 'lightning') { if (s.ln.done) cmd('next'); else cmd('lnNext'); } else cmd('next');
        break;
      case 'd': case 'D': if (s.screen === 'lightning') cmd('lnDup'); break;
      case 'f': case 'F': toggleFullscreen(); break;
      case 'h': case 'H': openHostWindow(); break;
      case 's': case 'S': case 'Escape': if (k === 'Escape') break; openModal('settings'); break;
      case 'm': case 'M': { const on = !s.settings.sound; setSetting({ sound: on }); toast(on ? '🔊 Sound on' : '🔇 Sound off'); break; }
      case 'q': case 'Q': setSetting({ showQR: !s.settings.showQR }); break;
      case 'a': case 'A':
        if (info.urls.length > 1) {
          info.idx = (info.idx + 1) % info.urls.length;
          try { localStorage.setItem('ss.v1.addrIdx', info.idx); } catch (err) { /* ignore */ }
          renderQR(); broadcast();
          toast('QR now uses ' + hostUrl().replace(/^https?:\/\//, '').split('/')[0]);
        }
        break;
      case '?': case '/': openModal('help'); break;
      case 'b': case 'B': toggleBuzzQR(); break;
      case 'i': case 'I': toggleRules(); break;
      default: return;
    }
  });

  function openHostWindow() {
    const url = 'host.html' + (info.key ? '?k=' + encodeURIComponent(info.key) + '&local=1' : '?local=1');
    const w = window.open(url, 'ss-host', 'popup=yes,width=470,height=900');
    if (!w) toast('Allow pop-ups to open the host panel');
  }

  /* ================================================================== */
  /* fullscreen, audio unlock, wake lock, cursor                         */
  let unlocked = false;
  function unlock() {
    SSSound.unlock();
    if (unlocked) return;
    unlocked = true;
    $('#unlock').hidden = true;
    document.body.classList.remove('locked');
    requestWakeLock();
    broadcast();
    setTimeout(() => updateMusic(), 50);
  }
  function toggleFullscreen() {
    const d = document;
    if (!d.fullscreenElement) { (d.documentElement.requestFullscreen || d.documentElement.webkitRequestFullscreen || function () {}).call(d.documentElement); }
    else (d.exitFullscreen || d.webkitExitFullscreen).call(d);
  }
  $('#unlock').addEventListener('click', e => {
    e.stopPropagation();
    unlock();
    if (!document.fullscreenElement) toggleFullscreen();
    SSSound.play('chime');
  });
  document.addEventListener('pointerdown', () => unlock(), { capture: true });

  let wakeLock = null;
  function requestWakeLock() {
    if (!('wakeLock' in navigator)) return;
    navigator.wakeLock.request('screen').then(l => {
      wakeLock = l;
      l.addEventListener('release', () => { wakeLock = null; });   // re-acquired when visible again
    }).catch(() => {});
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && unlocked && !wakeLock) requestWakeLock(); });

  let mouseTimer = null;
  document.addEventListener('mousemove', () => {
    document.body.classList.add('mouse-active');
    document.body.classList.remove('hide-cursor');
    clearTimeout(mouseTimer);
    mouseTimer = setTimeout(() => { document.body.classList.remove('mouse-active'); if (!modalOpen()) document.body.classList.add('hide-cursor'); }, 2800);
  });

  /* ================================================================== */
  /* boot                                                               */
  fitStage();
  render(engine.state, null, []);
  firstPaint = false;
  requestAnimationFrame(() => requestAnimationFrame(() => document.body.classList.remove('no-anim')));
  if (engine.resumed) later(600, () => toast('Welcome back — your game was resumed', 3200));
  // The board opens as a normal browser tab. Most browsers only allow sound after a click
  // (the "click once" prompt does that and goes fullscreen); if this browser already
  // allows it, skip the prompt entirely.
  try { SSSound.unlock(); } catch (e) { /* ignore */ }
  later(500, () => {
    if (SSSound.ready && !unlocked) {
      unlocked = true;
      $('#unlock').hidden = true;
      document.body.classList.remove('locked');
      requestWakeLock();
      updateMusic();
    }
  });
  loadInfo();
  setInterval(() => engine.tick(), 200);
  setInterval(renderPresence, 5000);
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => {
      tiles.forEach(t => { if (t.querySelector('.ans-text').dataset.v) fitTile(t); });
      fitQuestion();
      if (engine.state.screen === 'final') renderFinal(engine.state);
    });
  }
  window.SSDisplay = { engine: engine, link: link, toast: toast, banner: banner, board: BOARD };
})();
