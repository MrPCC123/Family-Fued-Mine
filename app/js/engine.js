/*
 * Survey Showdown — game engine.
 * Runs inside the TV board page, which is the single source of truth. Host phones
 * send commands ({c:'reveal', i:2} …); the engine applies them, records undo
 * history, saves to localStorage (so a refresh resumes the game) and reports
 * effects (sounds/animations) back to the board.
 */
(function (global) {
  'use strict';

  const LS = {
    state: 'ss.v1.state',
    hist: 'ss.v1.history',
    used: 'ss.v1.used',
    settings: 'ss.v1.settings',
    custom: 'ss.v1.custom',
    games: 'ss.v1.games'
  };

  const CATEGORIES = [
    { id: 'world', name: 'Everyday Life', sub: 'Things everyone knows' },
    { id: 'food', name: 'Food & Drink', sub: 'Snacks, dishes & drinks' },
    { id: 'home', name: 'Family & Home', sub: 'Parents, kids & guests' },
    { id: 'kids', name: 'Kids & School', sub: 'Great with younger players' },
    { id: 'modern', name: 'Phones & Modern Life', sub: 'Apps, Wi-Fi & gadgets' },
    { id: 'travel', name: 'Travel & Places', sub: 'Airports, holidays & landmarks' },
    { id: 'nature', name: 'Animals & Nature', sub: 'Pets, wild animals & the outdoors' },
    { id: 'fun', name: 'Sports, Games & Fun', sub: 'Sports, hobbies & free time' },
    { id: 'islam', name: 'Islam', sub: 'Qur\'an & authentic Sunnah' },
    { id: 'arab', name: 'Home & Heritage', sub: 'A small sprinkle of UAE · Palestine · Jordan' },
    { id: 'custom', name: 'Our Family', sub: 'Your own questions' }
  ];
  // topics added after a settings file may have been saved: switched on once for existing players
  const NEW_TOPICS = { 2: ['nature', 'fun'], 3: ['islam'] };
  const TOPICS_V = 3;
  // always even, so that in Take turns both teams start the same number of rounds
  const ROUND_CHOICES = [2, 4, 6, 8, 10, 12, 16, 20];
  const AUTO_POINTS = [36, 24, 15, 10, 7, 4, 3, 1];

  /** Clean up user-written questions: 2–8 answers, points descending (auto if blank). */
  function sanitizeCustom(list) {
    if (!Array.isArray(list)) return [];
    const out = [];
    const seen = new Set();
    list.forEach(item => {
      if (!item || typeof item !== 'object') return;
      const q = String(item.q || '').replace(/\s+/g, ' ').trim().slice(0, 100);
      if (q.length < 3) return;
      let answers = (Array.isArray(item.a) ? item.a : [])
        .map(p => [String((p && p[0]) || '').replace(/\s+/g, ' ').trim().slice(0, 32), parseInt(p && p[1], 10)])
        .filter(p => p[0]);
      if (answers.length < 2) return;
      answers = answers.slice(0, 8);
      if (answers.some(p => !(p[1] > 0))) answers = answers.map((p, i) => [p[0], p[1] > 0 ? p[1] : AUTO_POINTS[i]]);
      answers.sort((x, y) => y[1] - x[1]);
      let id = String(item.id || '').replace(/[^a-z0-9-]/gi, '').slice(0, 24);
      if (!id || seen.has(id)) id = 'c-' + Math.random().toString(36).slice(2, 9);
      seen.add(id);
      out.push({ id: id, cat: 'custom', q: q, a: answers, qa: String(item.qa || '').trim().slice(0, 120) || undefined });
    });
    return out.slice(0, 200);
  }

  const DEFAULTS = {
    teams: ['Falcons', 'Olives'],
    emblems: ['🦅', '🫒'],      // team badges shown on the board
    rounds: 4,
    scoring: 'classic',       // classic (×1 … ×2 ×3) | flat (all ×1) | rising (×1 ×2 ×3 …)
    cats: CATEGORIES.map(c => c.id),
    lightning: true,
    target: 200,
    times: [20, 25],
    sound: true,
    music: true,              // soft music on the lobby & winner screens
    volume: 0.8,
    showQR: true,             // small QR in the corner of the board during play
    arabic: false,            // Arabic subtitle under each question (when available)
    keyBuzzers: true,         // laptop Left Shift / Right Shift act as face-off buzzers
    phoneBuzzers: false,      // players can use their phones as buzzers
    reduceMotion: false,
    strikeSound: 'gameshow',  // the ✕ sound: gameshow | horn | marimba | bubble | beep
    starts: 'faceoff'         // who answers first each round: faceoff (tap first) | turns (teams take turns)
  };
  const STRIKE_SOUNDS = ['gameshow', 'horn', 'marimba', 'bubble', 'beep'];

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const clone = o => JSON.parse(JSON.stringify(o));
  const load = (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } };
  const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* full/blocked */ } };

  function sanitizeSettings(raw) {
    const s = Object.assign({}, DEFAULTS, raw || {});
    const names = Array.isArray(s.teams) ? s.teams : DEFAULTS.teams;
    s.teams = [0, 1].map(i => {
      const n = String(names[i] == null ? '' : names[i]).replace(/\s+/g, ' ').trim().slice(0, 22);
      return n || DEFAULTS.teams[i];
    });
    const em = Array.isArray(s.emblems) ? s.emblems : DEFAULTS.emblems;
    s.emblems = [0, 1].map(i => {
      const e = String(em[i] == null ? '' : em[i]).trim();
      return e && e.length <= 8 ? e : '';
    });
    s.rounds = clamp(parseInt(s.rounds, 10) || DEFAULTS.rounds, 1, 20);
    if (['classic', 'flat', 'rising'].indexOf(s.scoring) < 0) s.scoring = 'classic';
    const valid = new Set(CATEGORIES.map(c => c.id));
    s.cats = (Array.isArray(s.cats) ? s.cats : DEFAULTS.cats).filter(c => valid.has(c));
    const tv = parseInt(s.topicsV, 10) || 1;
    Object.keys(NEW_TOPICS).forEach(v => { if (tv < Number(v)) NEW_TOPICS[v].forEach(c => { if (s.cats.indexOf(c) < 0) s.cats.push(c); }); });
    s.topicsV = TOPICS_V;
    if (!s.cats.length) s.cats = DEFAULTS.cats.slice();
    s.lightning = !!s.lightning;
    s.target = clamp(parseInt(s.target, 10) || 200, 50, 400);
    const t = Array.isArray(s.times) ? s.times : DEFAULTS.times;
    s.times = [clamp(parseInt(t[0], 10) || 20, 5, 90), clamp(parseInt(t[1], 10) || 25, 5, 90)];
    s.sound = !!s.sound;
    s.volume = clamp(Number(s.volume), 0, 1);
    if (isNaN(s.volume)) s.volume = DEFAULTS.volume;
    ['music', 'showQR', 'arabic', 'keyBuzzers', 'phoneBuzzers', 'reduceMotion'].forEach(k => { s[k] = !!s[k]; });
    // the ✕ sound's old default ("beep", which the family didn't like) moves to the new default once
    if ((parseInt(s.sfxV, 10) || 1) < 2 && s.strikeSound === 'beep') s.strikeSound = DEFAULTS.strikeSound;
    s.sfxV = 2;
    if (STRIKE_SOUNDS.indexOf(s.strikeSound) < 0) s.strikeSound = DEFAULTS.strikeSound;
    if (s.starts !== 'turns') s.starts = 'faceoff';
    return s;
  }

  function multiplierFor(settings, roundNo) {
    const n = settings.rounds;
    if (settings.scoring === 'flat') return 1;
    if (settings.scoring === 'rising') return Math.min(roundNo, 3);
    // classic: last round ×3, the one before ×2, the rest ×1 (2 rounds: ×1, ×2)
    if (n >= 3) return roundNo === n ? 3 : roundNo === n - 1 ? 2 : 1;
    if (n === 2) return roundNo === 2 ? 2 : 1;
    return 1;
  }

  function freshState(settings) {
    return {
      v: 1,
      rev: 0,
      screen: 'lobby',               // lobby | intro | board | lightning | final
      settings: settings,
      teams: settings.teams.map(n => ({ name: n, score: 0 })),
      roundNo: 0,
      extra: 0,                      // tie-breaker rounds added
      gameQ: [],                     // question ids used this game
      round: null,
      ln: null,
      winner: null,
      startedAt: null
    };
  }

  /* ======================================================================= */

  class Engine {
    constructor(bank, opts) {
      bank = bank || { main: [], lightning: [] };
      this.baseMain = bank.main || [];
      this.baseLightning = bank.lightning || [];
      this.custom = sanitizeCustom(load(LS.custom, []));
      this.rebuildBank();
      this.onChange = (opts && opts.onChange) || function () {};
      this.used = new Set(load(LS.used, []));
      this.history = load(LS.hist, []);
      const settings = sanitizeSettings(load(LS.settings, {}));
      const saved = load(LS.state, null);
      if (saved && saved.v === 1 && saved.screen) {
        this.s = saved;
        this.s.settings = sanitizeSettings(Object.assign({}, settings, saved.settings));
        if (this.s.ln && this.s.ln.timer) this.s.ln.timer.running = false;   // never resume a running clock
        this.s.clock = null;
        this.resumed = saved.screen !== 'lobby';
      } else {
        this.s = freshState(settings);
        this.resumed = false;
      }
      // an odd number saved by an older version goes up to the next even one
      if (this.s.settings.rounds % 2) this.s.settings.rounds++;
    }

    rebuildBank() {
      this.bank = { main: this.baseMain.concat(this.custom), lightning: this.baseLightning };
      this.bankIndex = new Map(this.bank.main.concat(this.bank.lightning).map(q => [q.id, q]));
    }

    /** Replace the family's own questions (from the host's editor). */
    setCustom(list, opts) {
      const before = this.custom.length;
      this.custom = sanitizeCustom(list);
      save(LS.custom, this.custom);
      this.rebuildBank();
      const st = this.s.settings;
      if (this.custom.length > before && st.cats.indexOf('custom') < 0) st.cats = st.cats.concat('custom');
      this.s.rev = (this.s.rev || 0) + 1;
      this.persist();
      this.onChange(this.s, opts && opts.quiet ? [] : [{ k: 'custom', n: this.custom.length }], this.s);
    }

    /* ---------- finished-games history (family rivalry) ---------- */
    get games() { return load(LS.games, []); }
    setGames(list) { save(LS.games, Array.isArray(list) ? list.slice(-60) : []); this.historyChanged(); }
    recordGame() {
      const s = this.s;
      if (!s.startedAt) return;
      const list = this.games.filter(g => g.id !== s.startedAt);   // undo + redo never duplicates
      list.push({
        id: s.startedAt,
        at: Date.now(),
        teams: s.teams.map(t => t.name),
        scores: s.teams.map(t => t.score),
        winner: s.winner,
        rounds: (s.log || []).length,
        ln: s.ln && s.ln.done ? { won: !!s.ln.won, total: lnTotal(s.ln) } : null
      });
      this.setGames(list);
    }
    clearGames() { this.setGames([]); }

    get state() { return this.s; }
    get canUndo() { return this.history.length; }

    /* ---------- persistence ---------- */
    persist() {
      save(LS.state, this.s);
      save(LS.hist, this.history.slice(-50));
      save(LS.settings, this.s.settings);
    }
    markUsed(id) { this.used.add(id); this.saveUsed(); }
    unmarkUsed(id) { this.used.delete(id); this.saveUsed(); }
    resetUsed() { this.used.clear(); this.saveUsed(); }
    saveUsed() { save(LS.used, Array.from(this.used)); this.historyChanged(); }

    /* The played list and finished games are also kept in a file in the game folder (via the
       board and the local server), so questions don't repeat when the browser changes or its
       data is cleared. */
    historyChanged() { try { if (this.onHistory) this.onHistory(); } catch (e) { /* ignore */ } }
    historyData() { return { v: 1, used: Array.from(this.used), games: this.games }; }
    /** Merge the file's history into this browser's: played anywhere = played. */
    mergeHistory(data) {
      const out = { changed: false, extra: false };
      if (!data || typeof data !== 'object') return out;
      const fileUsed = new Set((Array.isArray(data.used) ? data.used : []).filter(x => typeof x === 'string'));
      fileUsed.forEach(id => { if (!this.used.has(id)) { this.used.add(id); out.changed = true; } });
      this.used.forEach(id => { if (!fileUsed.has(id)) out.extra = true; });
      if (out.changed) save(LS.used, Array.from(this.used));
      const mine = this.games;
      const byId = new Map(mine.map(g => [g.id, g]));
      const fileGames = (Array.isArray(data.games) ? data.games : []).filter(g => g && typeof g === 'object' && g.id);
      fileGames.forEach(g => { if (!byId.has(g.id)) { byId.set(g.id, g); out.changed = true; } });
      const fileIds = new Set(fileGames.map(g => g.id));
      if (mine.some(g => !fileIds.has(g.id))) out.extra = true;
      if (out.changed) save(LS.games, Array.from(byId.values()).sort((a, b) => (a.at || 0) - (b.at || 0)).slice(-60));
      return out;
    }

    stats() {
      const cats = new Set(this.s.settings.cats);
      const pool = this.bank.main.filter(q => cats.has(q.cat));
      return {
        main: this.bank.main.length,
        pool: pool.length,
        fresh: pool.filter(q => !this.used.has(q.id)).length,
        lightning: this.bank.lightning.length,
        lightningFresh: this.bank.lightning.filter(q => !this.used.has(q.id)).length,
        byCat: CATEGORIES.map(c => ({
          id: c.id,
          total: this.bank.main.filter(q => q.cat === c.id).length,
          fresh: this.bank.main.filter(q => q.cat === c.id && !this.used.has(q.id)).length
        }))
      };
    }

    /* ---------- question picking ---------- */
    pickMain(exclude, opts) {
      opts = opts || {};
      const s = this.s;
      const cats = new Set(s.settings.cats);
      const ex = new Set(exclude || []);
      let pool = this.bank.main.filter(q => cats.has(q.cat) && !ex.has(q.id));
      if (!pool.length) pool = this.bank.main.filter(q => !ex.has(q.id));
      if (!pool.length) pool = this.bank.main.slice();
      let fresh = pool.filter(q => !this.used.has(q.id));
      if (!fresh.length) {
        // every question in these topics has been played — start the cycle again
        pool.forEach(q => this.used.delete(q.id));
        this.saveUsed();
        fresh = pool.slice();
      }
      if (opts.maxAnswers) {
        const f = fresh.filter(q => q.a.length <= opts.maxAnswers);
        if (f.length) fresh = f;
      }
      // never two near-duplicate questions (same group) in one game
      // (near the end of a full cycle, re-using an old question beats a near-duplicate)
      const usedGroups = new Set((s.gameQ || []).map(id => (this.bankIndex.get(id) || {}).g).filter(Boolean));
      if (usedGroups.size) {
        const groupOk = q => !q.g || !usedGroups.has(q.g);
        let f = fresh.filter(groupOk);
        if (!f.length) f = pool.filter(groupOk);
        if (f.length) fresh = f;
      }
      // Pick a topic first (avoiding topics already played this game) for variety,
      // the family's own questions a little more often, and Home & Heritage only as a sprinkle.
      const playedCats = new Set((s.gameQ || []).map(id => (this.bankIndex.get(id) || {}).cat));
      const byCat = {};
      fresh.forEach(q => { (byCat[q.cat] = byCat[q.cat] || []).push(q); });
      let catIds = Object.keys(byCat);
      const unplayed = catIds.filter(c => !playedCats.has(c));
      if (unplayed.length) catIds = unplayed;
      const weights = catIds.map(c => (c === 'custom' ? 2.2 : c === 'arab' ? 0.7 : 1));
      let r = Math.random() * weights.reduce((a, b) => a + b, 0);
      let cat = catIds[0];
      for (let i = 0; i < catIds.length; i++) { r -= weights[i]; if (r <= 0) { cat = catIds[i]; break; } }
      const list = byCat[cat];
      return list[Math.floor(Math.random() * list.length)];
    }

    pickLightning(count, exclude) {
      const ex = new Set(exclude || []);
      const avoidGroups = new Set(Array.from(ex).map(id => (this.bankIndex.get(id) || {}).g).filter(Boolean));
      let pool = this.bank.lightning.filter(q => !ex.has(q.id));
      let fresh = pool.filter(q => !this.used.has(q.id));
      if (fresh.length < count * 2) {
        pool.forEach(q => this.used.delete(q.id));
        fresh = pool.slice();
      }
      const out = [];
      const copy = fresh.slice();
      // first pass: one question per overlap group; second pass fills up if needed
      for (let pass = 0; pass < 2 && out.length < count; pass++) {
        const pick = copy.filter(q => pass === 1 || !q.g || !avoidGroups.has(q.g));
        while (out.length < count && pick.length) {
          const q = pick.splice(Math.floor(Math.random() * pick.length), 1)[0];
          if (pass === 0 && q.g && avoidGroups.has(q.g)) continue;
          out.push(q);
          copy.splice(copy.indexOf(q), 1);
          if (q.g) avoidGroups.add(q.g);
        }
      }
      out.forEach(q => this.used.add(q.id));
      this.saveUsed();
      return out;
    }

    /* ---------- dispatch ---------- */
    /**
     * Apply a command. Returns true when something changed.
     * cmd = { c: 'reveal', i: 3 } etc. Use c:'undo' to undo.
     */
    dispatch(cmd) {
      if (!cmd || typeof cmd.c !== 'string') return false;
      if (cmd.c === 'undo') return this.undo();
      const handler = H[cmd.c];
      if (!handler) return false;
      const before = JSON.stringify(this.s);
      const ctx = { fx: [], eng: this, cmd: cmd };
      let result;
      try {
        result = handler(this.s, cmd, ctx);
      } catch (e) {
        console.error('Command failed', cmd, e);
        this.s = JSON.parse(before);
        return false;
      }
      if (result === false) { this.s = JSON.parse(before); return false; }
      const changed = JSON.stringify(this.s) !== before;
      if (changed) {
        if (!NO_HISTORY.has(cmd.c)) {
          this.history.push(before);
          if (this.history.length > 80) this.history.shift();
        }
        this.s.rev = (this.s.rev || 0) + 1;
        this.persist();
      }
      if (changed || ctx.fx.length) this.onChange(this.s, ctx.fx, JSON.parse(before));
      return changed;
    }

    undo() {
      if (!this.history.length) return false;
      const prev = this.s;
      const restored = JSON.parse(this.history.pop());
      restored.rev = (prev.rev || 0) + 1;
      // keep the current settings (sound etc.) — undo is about the game, not preferences
      restored.settings = prev.settings;
      if (restored.ln && restored.ln.timer) restored.ln.timer.running = false;
      restored.clock = null;
      this.s = restored;
      this.persist();
      this.onChange(this.s, [{ k: 'undo' }], prev);
      return true;
    }

    /** Called ~5×/second by the board to run the Lightning Round clock. */
    tick() {
      this.tickClock();
      const ln = this.s.ln;
      if (!ln || !ln.timer || !ln.timer.running || this.s.screen !== 'lightning') return;
      const left = Math.max(0, Math.ceil((ln.timer.endsAt - Date.now()) / 1000));
      if (left === ln.timer.left) return;
      const prev = clone(this.s);
      ln.timer.left = left;
      const fx = [];
      if (left > 0 && left <= 5) fx.push({ k: 'tick', left: left });
      if (left === 0) {
        ln.timer.running = false;
        fx.push({ k: 'timeUp' });
        if (ln.stage === 'run') ln.stage = 'reveal';
      }
      this.s.rev++;
      save(LS.state, this.s);
      this.onChange(this.s, fx, prev);
    }

    /** Optional countdown the host can start on the board (steal / thinking time). */
    tickClock() {
      const c = this.s.clock;
      if (!c || !c.running) return;
      const left = Math.max(0, Math.ceil((c.endsAt - Date.now()) / 1000));
      if (left === c.left) return;
      const prev = clone(this.s);
      c.left = left;
      const fx = [];
      if (left > 0 && left <= 3) fx.push({ k: 'tick', left: left });
      if (left === 0) { c.running = false; fx.push({ k: 'clockUp' }); }
      this.s.rev++;
      save(LS.state, this.s);
      this.onChange(this.s, fx, prev);
    }

    /** Replace the whole saved game (used by "reset everything"). */
    hardReset() {
      const settings = this.s.settings;
      this.s = freshState(settings);
      this.history = [];
      this.persist();
      this.onChange(this.s, [{ k: 'reset' }], null);
    }
  }

  // commands that should not create an undo step
  const NO_HISTORY = new Set(['settings', 'lnTimer', 'lnDup', 'lnHide', 'ping', 'clock']);

  /* ======================================================================= */
  /* helpers                                                                 */

  function makeRound(eng, s, opts) {
    opts = opts || {};
    const q = opts.q || eng.pickMain((s.gameQ || []).concat(opts.exclude || []), opts);
    s.gameQ = (s.gameQ || []).concat(q.id);
    eng.markUsed(q.id);
    return {
      no: s.roundNo,
      qid: q.id,
      cat: q.cat,
      q: q.q,
      qa: q.qa || '',
      answers: q.a.map(pair => ({ text: pair[0], pts: pair[1], shown: false, late: false })),
      mult: opts.tiebreak ? 3 : multiplierFor(s.settings, s.roundNo),
      tiebreak: !!opts.tiebreak,
      phase: 'faceoff',                                   // faceoff | play | steal | done
      faceoff: { step: 'buzz', first: null, turn: null, tries: [], winner: null },
      control: null,
      strikes: 0,
      bank: 0,
      winner: null,
      awarded: 0,
      why: null
    };
  }

  function advance(eng, s, fx) {
    const total = s.settings.rounds + (s.extra || 0);
    s.clock = null;
    if (!s.endNow && s.roundNo < total) {
      s.roundNo++;
      s.round = makeRound(eng, s, {});
      s.screen = 'intro';
      fx.push({ k: 'intro' });
      return;
    }
    const a = s.teams[0].score, b = s.teams[1].score;
    if (a === b) {
      s.extra = (s.extra || 0) + 1;
      s.roundNo++;
      s.round = makeRound(eng, s, { tiebreak: true });
      s.screen = 'intro';
      fx.push({ k: 'intro', tiebreak: true });
      return;
    }
    s.winner = a > b ? 0 : 1;
    if (s.settings.lightning && eng.bank.lightning.length >= 5) {
      s.ln = makeLightning(eng, s, s.winner);
      s.screen = 'lightning';
      fx.push({ k: 'lnIntro' });
    } else {
      s.screen = 'final';
      fx.push({ k: 'final' });
      eng.recordGame();
    }
  }

  /** Take-turns mode: the team that starts this round (Team 1 first, then they alternate). */
  function upcomingStarter(s) {
    const r = s.round;
    if (r && (r.starter === 0 || r.starter === 1)) return r.starter;
    return s.lastStarter === 0 || s.lastStarter === 1 ? 1 - s.lastStarter : 0;
  }

  /** Take-turns mode: skip the face-off and play-or-pass; this round's team plays straight away. */
  function startTurn(s, fx) {
    const r = s.round;
    if (!r || r.phase !== 'faceoff' || r.faceoff.step !== 'buzz' || r.answers.some(a => a.shown)) return;
    const team = upcomingStarter(s);
    r.starter = team; s.lastStarter = team; r.turns = true;
    r.faceoff.step = 'decide'; r.faceoff.winner = team;
    r.control = team; r.phase = 'play'; r.strikes = 0;
    fx.push({ k: 'control', team: team, turns: true });
  }

  function resolveFaceoff(r, fx) {
    const fo = r.faceoff;
    const t = fo.tries;
    const last = t[t.length - 1];
    if (t.length === 1) {
      if (last.i === 0) return winFaceoff(r, last.team, fx);          // top answer wins outright
      fo.turn = 1 - last.team;
      fx.push({ k: 'turn', team: fo.turn });
      return;
    }
    const p = t[t.length - 2], q = last;
    if (p.i < 0 && q.i < 0) {                                          // both missed: next pair
      fo.step = 'buzz'; fo.tries = []; fo.first = null; fo.turn = null;
      fo.misses = (fo.misses || 0) + 1;
      fx.push({ k: 'foReset' });
      return;
    }
    const winner = (p.i >= 0 && (q.i < 0 || p.i < q.i)) ? p.team : q.team;
    winFaceoff(r, winner, fx);
  }

  function winFaceoff(r, team, fx) {
    r.faceoff.winner = team;
    r.faceoff.step = 'decide';
    fx.push({ k: 'foWin', team: team });
  }

  function awardRound(s, team, fx, why) {
    const r = s.round;
    r.winner = team;
    r.awarded = r.bank * r.mult;
    r.why = why;
    s.teams[team].score += r.awarded;
    r.phase = 'done';
    if (s.clock) s.clock.running = false;
    s.log = (s.log || []).filter(x => x.no !== r.no);
    s.log.push({ no: r.no, q: r.q, winner: team, pts: r.awarded, why: why, mult: r.mult, tiebreak: !!r.tiebreak });
    fx.push({ k: 'roundWin', team: team, pts: r.awarded, why: why });
  }

  function makeLightning(eng, s, team) {
    const qs = eng.pickLightning(5, []);
    const t = s.settings.times;
    return {
      team: team,
      player: 0,
      stage: 'ready',                // ready | run | reveal
      qs: qs.map(q => ({ id: q.id, q: q.q, qa: q.qa || '', answers: q.a.map(p => ({ text: p[0], pts: p[1] })) })),
      entries: [0, 1].map(() => qs.map(() => ({ i: null, text: '', pts: 0, pass: false, shown: false }))),
      cur: 0,
      timer: { dur: t[0], left: t[0], running: false, endsAt: 0 },
      hide: false,
      done: false,
      won: null,
      names: ['', '']
    };
  }

  function lnTotal(ln) {
    let t = 0;
    ln.entries.forEach(row => row.forEach(e => { if (e.shown) t += e.pts; }));
    return t;
  }

  function nextOpen(ln, p, from) {
    const row = ln.entries[p];
    for (let k = 1; k <= row.length; k++) {
      const i = (from + k) % row.length;
      if (row[i].i === null && !row[i].shown) return i;
    }
    return from;
  }

  function stopTimer(ln) {
    if (ln.timer.running) {
      ln.timer.left = Math.max(0, Math.ceil((ln.timer.endsAt - Date.now()) / 1000));
      ln.timer.running = false;
    }
  }

  /* ======================================================================= */
  /* command handlers — return false to reject (state is restored)          */

  const H = {
    ping() { return false; },

    settings(s, c, ctx) {
      const next = sanitizeSettings(Object.assign({}, s.settings, c.settings || {}));
      s.settings = next;
      s.teams.forEach((t, i) => { t.name = next.teams[i]; });
      if (s.screen === 'lobby') s.teams.forEach(t => { t.score = 0; });
      if (next.starts === 'turns' && s.screen === 'board') startTurn(s, ctx.fx);
    },

    start(s, c, ctx) {
      s.teams = s.settings.teams.map(n => ({ name: n, score: 0 }));
      s.roundNo = 0; s.extra = 0; s.gameQ = []; s.round = null; s.ln = null; s.winner = null;
      s.endNow = false;
      s.log = [];
      s.clock = null;
      s.lastStarter = null;
      s.startedAt = Math.max(Date.now(), (s.startedAt || 0) + 1);   // also the game's id: never the same twice
      advance(ctx.eng, s, ctx.fx);
    },

    lobby(s) {
      s.screen = 'lobby';
      s.round = null; s.ln = null; s.winner = null; s.roundNo = 0; s.extra = 0; s.gameQ = []; s.endNow = false;
      s.log = []; s.clock = null; s.lastStarter = null;
      s.teams = s.settings.teams.map(n => ({ name: n, score: 0 }));
    },

    show(s, c, ctx) {
      if (s.screen !== 'intro') return false;
      s.screen = 'board';
      ctx.fx.push({ k: 'question' });
      if (s.settings.starts === 'turns') startTurn(s, ctx.fx);
    },

    /** Take-turns mode: let the other team start this round (before any answer or ✕). */
    starter(s, c, ctx) {
      const r = s.round;
      if (!r || s.settings.starts !== 'turns') return false;
      if (s.screen === 'intro') { r.starter = 1 - upcomingStarter(s); return; }
      if (s.screen !== 'board' || r.phase !== 'play' || !r.turns || r.strikes > 0 || r.answers.some(a => a.shown)) return false;
      const team = 1 - r.control;
      r.starter = team; s.lastStarter = team; r.control = team; r.faceoff.winner = team;
      ctx.fx.push({ k: 'control', team: team, turns: true });
    },

    /** Contextual "continue" (Space/Enter on the board, big button on the phone). */
    next(s, c, ctx) {
      switch (s.screen) {
        case 'lobby': return H.start(s, c, ctx);
        case 'intro': return H.show(s, c, ctx);
        case 'board':
          if (!s.round || s.round.phase !== 'done') return false;
          advance(ctx.eng, s, ctx.fx);
          return;
        case 'lightning':
          if (!s.ln || !s.ln.done) return false;
          s.screen = 'final';
          ctx.fx.push({ k: 'final' });
          ctx.eng.recordGame();
          return;
        default: return false;
      }
    },

    /** End the main game now and go to the Lightning Round / results. */
    finish(s, c, ctx) {
      if (s.screen !== 'board' && s.screen !== 'intro') return false;
      s.endNow = true;
      advance(ctx.eng, s, ctx.fx);
    },

    /* ----- face-off ----- */
    buzz(s, c, ctx) {
      const r = s.round;
      if (s.screen !== 'board' || !r || r.phase !== 'faceoff') return false;
      const fo = r.faceoff;
      const team = c.team === 1 ? 1 : 0;
      if (c.player) {                      // a player's buzzer: first press only
        if (fo.step !== 'buzz') return false;
      } else if (!(fo.step === 'buzz' || (fo.step === 'answer' && fo.tries.length === 0))) {
        return false;
      }
      fo.first = team; fo.turn = team; fo.step = 'answer'; fo.tries = [];
      ctx.fx.push({ k: 'buzz', team: team, player: !!c.player });
    },

    decide(s, c, ctx) {
      const r = s.round;
      if (s.screen !== 'board' || !r || r.phase !== 'faceoff' || r.faceoff.step !== 'decide') return false;
      const team = c.play ? r.faceoff.winner : 1 - r.faceoff.winner;
      r.control = team; r.phase = 'play'; r.strikes = 0;
      s.clock = null;                                   // a face-off timer never carries over
      ctx.fx.push({ k: 'control', team: team, passed: !c.play });
      if (r.answers.every(a => a.shown)) awardRound(s, team, ctx.fx, 'clear');
    },

    /* ----- answers & strikes ----- */
    reveal(s, c, ctx) {
      if (s.screen !== 'board' || !s.round) return false;
      const r = s.round;
      const a = r.answers[c.i];
      if (!a || a.shown) return false;
      const fx = ctx.fx;
      const take = () => { a.shown = true; r.bank += a.pts; fx.push({ k: 'reveal', i: c.i, top: c.i === 0, pts: a.pts }); };
      switch (r.phase) {
        case 'faceoff': {
          // Strict order: an answer only counts once we know which team is answering.
          // (Before the buzz, or while the winner decides play/pass, nothing can be revealed.)
          const fo = r.faceoff;
          if (fo.step !== 'answer') return false;
          take();
          fo.tries.push({ team: fo.turn, i: c.i });
          resolveFaceoff(r, fx);
          break;
        }
        case 'play':
          take();
          if (r.answers.every(x => x.shown)) awardRound(s, r.control, fx, 'clear');
          break;
        case 'steal':
          take();
          awardRound(s, 1 - r.control, fx, 'steal');
          break;
        case 'done':
          a.shown = true; a.late = true;
          fx.push({ k: 'reveal', i: c.i, late: true });
          break;
        default: return false;
      }
    },

    revealAll(s, c, ctx) {
      if (s.screen !== 'board' || !s.round || s.round.phase !== 'done') return false;
      let n = 0;
      s.round.answers.forEach((a, i) => { if (!a.shown) { a.shown = true; a.late = true; n++; ctx.fx.push({ k: 'reveal', i: i, late: true, stagger: n }); } });
      if (!n) return false;
    },

    wrong(s, c, ctx) {
      if (s.screen !== 'board' || !s.round) return false;
      const r = s.round, fx = ctx.fx;
      switch (r.phase) {
        case 'faceoff': {
          const fo = r.faceoff;
          if (fo.step !== 'answer') return false;          // nobody is answering yet / play-or-pass
          fx.push({ k: 'x', n: 1 });
          fo.tries.push({ team: fo.turn, i: -1 });
          resolveFaceoff(r, fx);
          break;
        }
        case 'play':
          r.strikes = Math.min(3, r.strikes + 1);
          fx.push({ k: 'strike', n: r.strikes });
          if (r.strikes >= 3) { r.phase = 'steal'; s.clock = null; fx.push({ k: 'steal', team: 1 - r.control }); }
          break;
        case 'steal':
          fx.push({ k: 'x', n: 1 });
          awardRound(s, r.control, fx, 'defend');
          break;
        default: return false;
      }
    },

    /* ----- manual overrides (host menu) ----- */
    control(s, c, ctx) {
      const r = s.round;
      if (s.screen !== 'board' || !r || r.phase === 'done') return false;
      const team = c.team === 1 ? 1 : 0;
      r.control = team;
      r.phase = 'play';
      if (r.faceoff.step !== 'decide') r.faceoff.winner = team;
      r.faceoff.step = 'decide';
      if (r.strikes >= 3) r.strikes = 2;
      ctx.fx.push({ k: 'control', team: team });
    },

    strikes(s, c, ctx) {
      const r = s.round;
      if (s.screen !== 'board' || !r || (r.phase !== 'play' && r.phase !== 'steal')) return false;
      r.strikes = clamp(parseInt(c.n, 10) || 0, 0, 3);
      if (r.strikes >= 3 && r.phase === 'play') { r.phase = 'steal'; ctx.fx.push({ k: 'steal', team: 1 - r.control }); }
      else if (r.strikes < 3 && r.phase === 'steal') r.phase = 'play';
    },

    award(s, c, ctx) {
      const r = s.round;
      if (s.screen !== 'board' || !r || r.phase === 'done') return false;
      awardRound(s, c.team === 1 ? 1 : 0, ctx.fx, 'manual');
    },

    score(s, c) {
      const t = s.teams[c.team === 1 ? 1 : 0];
      if (typeof c.set === 'number') t.score = Math.max(0, Math.round(c.set));
      else t.score = Math.max(0, t.score + Math.round(Number(c.delta) || 0));
    },

    swap(s, c, ctx) {
      if (s.screen === 'lightning') return H.lnSwap(s, c, ctx);
      const r = s.round;
      if ((s.screen !== 'board' && s.screen !== 'intro') || !r) return false;
      if (r.answers.some(a => a.shown)) return false;
      const old = r.qid;
      ctx.eng.unmarkUsed(old);
      s.gameQ = (s.gameQ || []).filter(id => id !== old);
      const opts = { tiebreak: r.tiebreak, exclude: [old].concat(c.avoid || []) };
      if (c.id && ctx.eng.bankIndex.get(c.id)) opts.q = ctx.eng.bankIndex.get(c.id);
      const nr = makeRound(ctx.eng, s, opts);
      nr.mult = r.mult;
      if (r.starter === 0 || r.starter === 1) nr.starter = r.starter;      // same team still starts
      s.round = nr;
      if (s.screen === 'board' && s.settings.starts === 'turns') startTurn(s, []);
      ctx.fx.push({ k: 'swap' });
    },

    /** Board countdown: {act:'start', sec} | {act:'stop'} */
    clock(s, c, ctx) {
      if (s.screen !== 'board' || !s.round || s.round.phase === 'done') return false;
      if (c.act === 'stop') {
        if (!s.clock || !s.clock.running) return false;
        s.clock = null;
        return;
      }
      const sec = clamp(parseInt(c.sec, 10) || 10, 3, 60);
      s.clock = { dur: sec, left: sec, running: true, endsAt: Date.now() + sec * 1000 };
      ctx.fx.push({ k: 'timerStart' });
    },

    /* ----- Lightning Round ----- */
    lnTimer(s, c, ctx) {
      const ln = s.ln;
      if (s.screen !== 'lightning' || !ln || ln.done) return false;
      const t = ln.timer;
      switch (c.act) {
        case 'start':
          if (ln.stage === 'ready') ln.stage = 'run';
          if (t.running || t.left <= 0) return false;
          t.running = true;
          t.endsAt = Date.now() + t.left * 1000;
          ctx.fx.push({ k: 'timerStart' });
          break;
        case 'pause':
          if (!t.running) return false;
          stopTimer(ln);
          ctx.fx.push({ k: 'timerPause' });
          break;
        case 'toggle':
          return H.lnTimer(s, { act: t.running ? 'pause' : 'start' }, ctx);
        case 'reset':
          t.running = false; t.left = t.dur;
          break;
        case 'add': {
          const sec = clamp(parseInt(c.sec, 10) || 5, -30, 30);
          t.left = clamp(t.left + sec, 0, 120);
          if (t.running) t.endsAt += sec * 1000;
          break;
        }
        default: return false;
      }
    },

    lnAnswer(s, c, ctx) {
      const ln = s.ln;
      if (s.screen !== 'lightning' || !ln || ln.done) return false;
      const p = ln.player;
      const qi = typeof c.q === 'number' ? c.q : ln.cur;
      const e = ln.entries[p] && ln.entries[p][qi];
      if (!e || e.shown) return false;
      const q = ln.qs[qi];
      const idx = typeof c.i === 'number' ? c.i : -1;
      if (idx >= 0 && !q.answers[idx]) return false;
      if (p === 1 && idx >= 0 && ln.entries[0][qi].i === idx) {
        ctx.fx.push({ k: 'lnDup', q: qi });         // same answer as player 1 — buzz, don't record
        return;
      }
      e.i = idx;
      e.pts = idx >= 0 ? q.answers[idx].pts : 0;
      e.text = idx >= 0 ? q.answers[idx].text : String(c.text || '').trim().slice(0, 40);
      e.pass = false;
      ln.cur = nextOpen(ln, p, qi);
      ctx.fx.push({ k: 'lnEntry', q: qi });
      if (ln.entries[p].every(x => x.i !== null) && ln.stage === 'run') {
        stopTimer(ln);
        ln.stage = 'reveal';
        ctx.fx.push({ k: 'lnAllIn' });
      }
    },

    lnPass(s, c) {
      const ln = s.ln;
      if (s.screen !== 'lightning' || !ln || ln.done) return false;
      const qi = typeof c.q === 'number' ? c.q : ln.cur;
      const e = ln.entries[ln.player][qi];
      if (!e || e.shown || e.i !== null) return false;
      e.pass = true;
      ln.cur = nextOpen(ln, ln.player, qi);
    },

    lnClear(s, c) {
      const ln = s.ln;
      if (s.screen !== 'lightning' || !ln || ln.done) return false;
      const qi = typeof c.q === 'number' ? c.q : ln.cur;
      const e = ln.entries[ln.player][qi];
      if (!e || e.shown) return false;
      Object.assign(e, { i: null, text: '', pts: 0, pass: false });
      ln.cur = qi;
    },

    lnGoto(s, c) {
      const ln = s.ln;
      if (s.screen !== 'lightning' || !ln) return false;
      const qi = clamp(parseInt(c.q, 10) || 0, 0, ln.qs.length - 1);
      if (ln.cur === qi) return false;
      ln.cur = qi;
    },

    lnDup(s, c, ctx) {
      if (s.screen !== 'lightning') return false;
      ctx.fx.push({ k: 'lnDup' });
    },

    lnReveal(s, c, ctx) {
      const ln = s.ln;
      if (s.screen !== 'lightning' || !ln || ln.done) return false;
      if (ln.stage === 'ready') return false;
      if (ln.stage === 'run') { stopTimer(ln); ln.stage = 'reveal'; }
      const p = ln.player;
      if (p === 1) ln.hide = false;
      const row = ln.entries[p];
      const idx = typeof c.q === 'number' ? c.q : row.findIndex(e => !e.shown);
      if (idx < 0 || !row[idx] || row[idx].shown) return false;
      row[idx].shown = true;
      ctx.fx.push({ k: 'lnReveal', p: p, q: idx, pts: row[idx].pts, i: row[idx].i });
      if (row.every(e => e.shown)) {
        const total = lnTotal(ln);
        if (total >= s.settings.target) {
          ln.done = true; ln.won = true;
          ctx.fx.push({ k: 'lnWin', total: total, delay: true });
        } else if (p === 1) {
          ln.done = true; ln.won = false;
          ctx.fx.push({ k: 'lnLose', total: total, delay: true });
        } else {
          ctx.fx.push({ k: 'lnP1Done', total: total });
        }
      }
    },

    lnNext(s, c, ctx) {
      const ln = s.ln;
      if (s.screen !== 'lightning' || !ln || ln.done || ln.player !== 0) return false;
      if (!ln.entries[0].every(e => e.shown)) return false;
      ln.player = 1;
      ln.stage = 'ready';
      ln.cur = 0;
      ln.hide = true;
      ln.timer = { dur: s.settings.times[1], left: s.settings.times[1], running: false, endsAt: 0 };
      ctx.fx.push({ k: 'lnP2' });
    },

    lnHide(s, c) {
      const ln = s.ln;
      if (s.screen !== 'lightning' || !ln) return false;
      ln.hide = typeof c.hide === 'boolean' ? c.hide : !ln.hide;
    },

    lnName(s, c) {
      const ln = s.ln;
      if (!ln) return false;
      ln.names[c.p === 1 ? 1 : 0] = String(c.name || '').trim().slice(0, 18);
    },

    lnSwap(s, c, ctx) {
      const ln = s.ln;
      if (s.screen !== 'lightning' || !ln || ln.player !== 0 || ln.stage !== 'ready') return false;
      const qi = clamp(parseInt(c.q, 10) || 0, 0, ln.qs.length - 1);
      const exclude = ln.qs.map(q => q.id);
      const fresh = ctx.eng.pickLightning(1, exclude)[0];
      if (!fresh) return false;
      ctx.eng.unmarkUsed(ln.qs[qi].id);
      ln.qs[qi] = { id: fresh.id, q: fresh.q, qa: fresh.qa || '', answers: fresh.a.map(p => ({ text: p[0], pts: p[1] })) };
      ln.entries.forEach(row => { row[qi] = { i: null, text: '', pts: 0, pass: false, shown: false }; });
    }
  };

  /**
   * Which step of the game this is (not how many answers/strikes). The host stamps each
   * tap with the step it saw; the board refuses a tap made on a screen that was already
   * out of date (e.g. a 4th ✕ that arrives after the 3rd already started the steal).
   */
  function stepKey(s) {
    if (!s) return '';
    const r = s.round;
    if (s.screen === 'board' && r) return ['board', r.no, r.qid, r.phase, r.faceoff.step, r.faceoff.tries.length, r.faceoff.misses || 0].join(':');
    if (s.screen === 'intro' && r) return ['intro', r.no, r.qid].join(':');
    if (s.screen === 'lightning' && s.ln) return ['ln', s.ln.player, s.ln.stage, s.ln.done ? 1 : 0].join(':');
    return s.screen + ':' + (s.startedAt || 0);
  }

  // One-tap setups for the host's setup screen
  Engine.ROUND_CHOICES = ROUND_CHOICES;
  Engine.PRESETS = {
    quick: { label: 'Quick', sub: '2 rounds · ~10 min', settings: { rounds: 2, scoring: 'classic', lightning: true } },
    classic: { label: 'Classic', sub: '4 rounds · ~25 min', settings: { rounds: 4, scoring: 'classic', lightning: true } },
    long: { label: 'Long', sub: '6 rounds · ~40 min', settings: { rounds: 6, scoring: 'classic', lightning: true } },
    kids: { label: 'Kids', sub: 'Easy topics', settings: { rounds: 4, scoring: 'flat', lightning: true, target: 150, times: [25, 30], cats: ['kids', 'world', 'food', 'home', 'nature', 'fun', 'custom'] } }
  };
  Engine.EMBLEMS = ['🦅', '🫒', '🐪', '🌴', '🦁', '🐎', '⭐', '🌙', '🔥', '☕', '💎', '🏆'];
  Engine.CATEGORIES = CATEGORIES;
  Engine.DEFAULTS = DEFAULTS;
  Engine.STRIKE_SOUNDS = STRIKE_SOUNDS;
  Engine.sanitizeSettings = sanitizeSettings;
  Engine.sanitizeCustom = sanitizeCustom;
  Engine.AUTO_POINTS = AUTO_POINTS;
  Engine.multiplierFor = multiplierFor;
  Engine.lnTotal = lnTotal;
  Engine.stepKey = stepKey;
  Engine.upcomingStarter = upcomingStarter;
  Engine.LS = LS;
  global.SSEngine = Engine;
})(typeof window !== 'undefined' ? window : globalThis);
