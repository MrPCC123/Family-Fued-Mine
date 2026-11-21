// Host controller tests: whatever the host taps, however fast, and whatever the Wi-Fi
// does, the phone must always show exactly what the TV board shows, and the game's own
// bookkeeping must add up. Checked after EVERY tap.
//
// Run: node tools/test-host.js            (Node server)
//      SS_SERVER=python node tools/test-host.js   |   SS_SERVER=powershell ...
//      SS_SEED=123 SS_MONKEY=1000 node tools/test-host.js   (replay / longer random play)
'use strict';
const path = require('path');
const assert = require('assert');
const H = require('./harness');

let puppeteer;
try { puppeteer = require('puppeteer-core'); } catch (e) { console.log('Host tests skipped: run `npm install` in tools/ first'); process.exit(0); }
if (!H.CHROME) { console.log('Host tests skipped: no Chrome/Edge found'); process.exit(0); }

const WHICH = H.whichServer();
const SEED = Number(process.env.SS_SEED) || 20261115;
const MONKEY_STEPS = Number(process.env.SS_MONKEY) || 260;
const SHOTS = path.join(__dirname, 'e2e-shots');

// small seeded random generator (mulberry32): a failing random run can be replayed with SS_SEED
function rng(seed) {
  return () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const STEPS = ['Face-off', 'Play / pass', 'Playing', 'Steal', 'Points'];
const stepIndex = r => (r.phase === 'faceoff' ? (r.faceoff.step === 'decide' ? 1 : 0) : { play: 2, steal: 3, done: 4 }[r.phase]);

/** What the phone shows right now (runs inside the host page). */
function readHost() {
  const q = s => document.querySelector(s);
  const S = window.SSHost && window.SSHost.state;
  return {
    rev: S ? S.rev : null,
    screen: S ? S.screen : null,
    busy: window.SSHost ? window.SSHost.busy : true,
    shown: [...document.querySelectorAll('#main .answers .ans')].map(a => a.classList.contains('shown')),
    step: (q('.steps li.now span') || {}).textContent || null,
    foot: (q('#foot') ? q('#foot').innerText : '').replace(/\s+/g, ' ').trim(),
    pips: document.querySelectorAll('#main .step-card .pips i.on').length,
    scores: [...document.querySelectorAll('#scores .sc .v')].map(e => Number(e.textContent)),
    cmds: [...document.querySelectorAll('#foot [data-c], #main [data-c]')].map(b => b.dataset.c),
    cover: !document.getElementById('cover').hidden
  };
}

/** Differences between the TV's state and what the phone shows ([] = in sync). */
function diff(s, h) {
  const out = [];
  if (h.cover) out.push('phone shows the "connecting" cover');
  if (h.rev !== s.rev) out.push('phone has update ' + h.rev + ', TV is at ' + s.rev);
  if (h.screen !== s.screen) out.push('phone on ' + h.screen + ', TV on ' + s.screen);
  const has = c => h.cmds.indexOf(c) >= 0;
  if (s.screen === 'board' && s.round) {
    const r = s.round, fo = r.faceoff;
    const want = r.answers.map(a => a.shown);
    if (JSON.stringify(want) !== JSON.stringify(h.shown)) out.push('ticked answers ' + JSON.stringify(h.shown) + ', TV ' + JSON.stringify(want));
    if (h.step !== STEPS[stepIndex(r)]) out.push('step "' + h.step + '", TV "' + STEPS[stepIndex(r)] + '"');
    if (r.phase === 'faceoff' && fo.step === 'buzz') {
      if (!/tapped first/.test(h.foot)) out.push('step 1 should ask who tapped first, footer: ' + h.foot);
      if (has('reveal') || has('wrong')) out.push('answers or ✕ offered before anyone tapped first');
    } else if (r.phase === 'faceoff' && fo.step === 'answer') {
      if (!/Not on the board/.test(h.foot)) out.push('face-off answer step without ✕, footer: ' + h.foot);
    } else if (r.phase === 'faceoff') {
      if (!/Play/.test(h.foot) || !/Pass/.test(h.foot)) out.push('play / pass missing, footer: ' + h.foot);
      if (has('reveal') || has('wrong')) out.push('answers or ✕ offered during play or pass');
    } else if (r.phase === 'play') {
      if (h.foot.indexOf('strike ' + (r.strikes + 1) + ' of 3') < 0) out.push('footer "' + h.foot + '" but the TV has ' + r.strikes + ' strike(s)');
      if (h.pips !== r.strikes) out.push(h.pips + ' strike boxes lit, the TV has ' + r.strikes);
    } else if (r.phase === 'steal') {
      if (!/Steal failed/.test(h.foot)) out.push('steal step without "Steal failed", footer: ' + h.foot);
    } else if (r.phase === 'done') {
      if (has('wrong')) out.push('✕ offered after the round');
      if (!has('next')) out.push('no way on to the next round');
    }
  }
  if (s.screen !== 'lobby' && JSON.stringify(h.scores) !== JSON.stringify(s.teams.map(t => t.score))) out.push('scores ' + h.scores + ', TV ' + s.teams.map(t => t.score));
  if (s.screen === 'intro' && !/Show question/.test(h.foot)) out.push('intro without "Show question", footer: ' + h.foot);
  return out;
}

/** The game's own bookkeeping must always add up. */
function invariants(s) {
  const out = [];
  const r = s.round;
  if (s.screen === 'board' && r) {
    if (r.strikes < 0 || r.strikes > 3) out.push('strikes = ' + r.strikes);
    if (r.phase === 'play' && r.strikes >= 3) out.push('still playing with 3 strikes');
    if (r.phase === 'steal' && r.strikes !== 3) out.push('steal without 3 strikes');
    const bank = r.answers.filter(a => a.shown && !a.late).reduce((t, a) => t + a.pts, 0);
    if (bank !== r.bank) out.push('bank ' + r.bank + ' but the revealed answers add up to ' + bank);
    if (r.phase === 'faceoff' && r.faceoff.step === 'buzz' && r.answers.some(a => a.shown)) out.push('answers shown before anyone tapped first');
    if (r.phase !== 'done' && r.answers.some(a => a.late)) out.push('a no-points reveal before the round ended');
    if (r.phase === 'done' && !(r.winner === 0 || r.winner === 1)) out.push('round over without a winner');
    if (r.phase === 'done' && r.awarded !== r.bank * r.mult) out.push('awarded ' + r.awarded + ' is not bank × multiplier');
  }
  const sums = [0, 0];
  (s.log || []).forEach(x => { sums[x.winner] += x.pts; });
  if (s.teams[0].score !== sums[0] || s.teams[1].score !== sums[1]) out.push('scores ' + s.teams.map(t => t.score) + ' do not match the round results ' + sums);
  return out;
}

let passed = 0;
async function test(name, fn) {
  if (process.env.SS_ONLY && !new RegExp(process.env.SS_ONLY, 'i').test(name)) return;   // run one test: SS_ONLY="two boards"
  try { await fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.log('  ✗ ' + name + '\n    ' + String(e.message || e).split('\n').slice(0, 4).join('\n    ')); process.exitCode = 1; }
}

(async () => {
  console.log('Host controller tests (' + WHICH + ' server, iPhone-sized phone)');
  const srv = await H.startServer(WHICH);
  const browser = await H.launchBrowser(puppeteer);
  const errors = [];
  let done = false;
  const finish = async () => {
    if (done) return; done = true;
    await browser.closeSafely();
    srv.stop();
  };
  try {
    const boardUrl = 'http://localhost:' + srv.port + '/';
    const board = await browser.newPage();
    H.watchErrors(board, 'board', errors);
    await board.setViewport({ width: 1920, height: 1080 });
    await board.goto(boardUrl, { waitUntil: 'load' });
    const host = await browser.newPage({ type: 'window' });   // its own window: visible, like a phone in someone's hand
    H.watchErrors(host, 'host', errors);
    await host.setViewport({ width: 390, height: 664, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });   // iPhone 14/15 in Safari
    // a different origin from the board, so everything goes through the server (like a real phone)
    await host.goto('http://127.0.0.1:' + srv.port + '/host?k=' + srv.info.key, { waitUntil: 'load' });
    await board.bringToFront();   // the TV is the visible window
    await H.waitFor(host, () => window.SSHost && window.SSHost.state && document.querySelector('[data-c=start]'), null, 'phone connected', 15000);

    const B = () => board.evaluate(() => window.SSDisplay.engine.state);
    /** Wait until the phone has no tap in flight and shows exactly what the TV shows. */
    async function synced(label, timeout) {
      const end = Date.now() + (timeout || 5000);
      let d = ['never checked'];
      while (Date.now() < end) {
        const s = await B();
        const h = await host.evaluate(readHost);
        d = h.busy ? ['a tap is still waiting for the TV'] : diff(s, h);
        if (!d.length) {
          const inv = invariants(s);
          if (inv.length) throw new Error(label + ': game bookkeeping is wrong: ' + inv.join('; '));
          return s;
        }
        await H.wait(60);
      }
      if (d[0] === 'a tap is still waiting for the TV') {          // say which tap, and what the TV knows about it
        const p = await host.evaluate(() => ({ pending: window.SSHost.pending, gaveUp: window.SSHost.lastGiveUp, queued: window.SSHost.queued, lastSeq: window.SSHost.lastSeq, active: window.SSHost.active, net: window.SSHost.net }));
        const id = (p.pending && p.pending.cmd.id) || (p.gaveUp && p.gaveUp.id);
        const b = await board.evaluate(id => ({ id: window.SSDisplay.board.id, seq: window.SSDisplay.board.seq, sawTap: window.SSDisplay.board.done.has(id), acked: window.SSDisplay.board.acks.indexOf(id) >= 0, step: SSEngine.stepKey(window.SSDisplay.engine.state) }), id);
        d.push('phone: ' + JSON.stringify(p), 'TV: ' + JSON.stringify(b));
      }
      throw new Error(label + ': phone and TV disagree: ' + d.join('; '));
    }
    // human pace: tapping the SAME button again within 0.35 s counts as an accidental double tap
    let lastTapSel = '', lastTapAt = 0;
    async function tap(sel, label) {
      if (sel === lastTapSel && Date.now() - lastTapAt < 400) await H.wait(400 - (Date.now() - lastTapAt));
      await H.waitFor(host, q => { const b = document.querySelector(q); return b && !b.disabled; }, sel, 'button ' + (label || sel), 5000);
      await host.evaluate(q => document.querySelector(q).click(), sel);
      lastTapSel = sel; lastTapAt = Date.now();          // measured from the real tap
      return synced(label || sel);
    }
    const hidden = s => s.round.answers.findIndex(a => !a.shown);
    /** Make the phone stop hearing the TV for a while (taps still go out). */
    const deafen = (ms, deadStream) => host.evaluate((ms, deadStream) => {
      const L = window.SSHost.link;
      if (deadStream && L.es) { L.es.onmessage = null; return 'dead stream'; }   // looks open, delivers nothing (the iPhone failure)
      const orig = L.handleRaw;
      L.handleRaw = () => {};
      setTimeout(() => { L.handleRaw = orig; }, ms);
      return 'dropping';
    }, ms, !!deadStream);
    const sse = WHICH !== 'powershell';   // the PowerShell server only polls
    /** Game settings straight from the phone (test setup only). */
    const setSettings = async patch => {
      await host.evaluate(p => window.SSHost.link.send('cmd', { cmd: { c: 'settings', settings: p, to: window.SSHost.active } }), patch);
      await H.waitFor(board, p => Object.keys(p).every(k => JSON.stringify(window.SSDisplay.engine.state.settings[k]) === JSON.stringify(p[k])), patch, 'settings applied');
    };
    /** From wherever the game is, tap through to a round in the "playing" step. */
    async function toPlay() {
      let s = await synced('start of test');
      for (let guard = 0; guard < 16; guard++) {
        const r = s.round;
        if (s.screen === 'board' && r.phase === 'play') return s;
        if (s.screen === 'lobby' || s.screen === 'final') s = await tap('[data-c=start]', 'start a game');
        else if (s.screen === 'intro') s = await tap('[data-c=show]', 'show question');
        else if (s.screen !== 'board') throw new Error('toPlay: unexpected screen ' + s.screen);
        else if (r.phase === 'done') s = await tap('[data-c=next]', 'next round');
        else if (r.phase === 'steal') s = await tap('[data-c=wrong]', 'steal fails');
        else if (r.faceoff.step === 'buzz') s = await tap('[data-c=buzz][data-team="0"]', 'A tapped first');
        else if (r.faceoff.step === 'answer') s = await tap(r.answers[0].shown ? '[data-c=wrong]' : '[data-c=reveal][data-i="0"]', 'face-off answer');
        else s = await tap('[data-c=decide][data-play="1"]', 'play');
      }
      throw new Error('toPlay: could not reach the playing step');
    }
    async function toSteal() {
      let s = await toPlay();
      while (s.round.phase === 'play') s = await tap('[data-c=wrong]', 'strike');
      if (s.round.phase !== 'steal') throw new Error('toSteal: ended in ' + s.round.phase);
      return s;
    }
    async function toNewRound() {
      let s = await synced('start of test');
      if (s.screen === 'board' && s.round.phase !== 'done') { await toSteal(); s = await tap('[data-c=wrong]', 'steal fails'); }
      if (s.screen === 'board') s = await tap('[data-c=next]', 'next round');
      if (s.screen === 'intro') s = await tap('[data-c=show]', 'show question');
      if (!(s.screen === 'board' && s.round.phase === 'faceoff' && s.round.faceoff.step === 'buzz')) throw new Error('toNewRound: got ' + s.screen);
      return s;
    }
    // plenty of rounds and no Lightning Round for the scripted tests (the random play turns it back on)
    await setSettings({ rounds: 10, lightning: false });

    await test('game night: A first, oops B, back to A, answers, 3 ✕, steal', async () => {
      await tap('[data-c=start]'); await tap('[data-c=show]');
      await tap('[data-c=buzz][data-team="0"]', 'A tapped first');
      await tap('[data-c=buzz][data-team="1"]', 'oops: B was first');
      await tap('[data-c=buzz][data-team="0"]', 'oops: A was first');
      let s = await tap('[data-c=reveal][data-i="2"]', 'A says #3');
      assert.strictEqual(s.round.faceoff.turn, 1, 'B answers next');
      s = await tap('[data-c=wrong]', 'B misses');
      assert.strictEqual(s.round.faceoff.winner, 0);
      await tap('[data-c=decide][data-play="1"]', 'A plays');
      await tap('[data-c=reveal][data-i="0"]', 'reveal #1');
      await tap('[data-c=reveal][data-i="1"]', 'reveal #2');
      for (let k = 1; k <= 3; k++) s = await tap('[data-c=wrong]', 'strike ' + k);
      assert.strictEqual(s.round.phase, 'steal');
      s = await tap('[data-c=wrong]', 'steal fails');
      assert.strictEqual(s.round.why, 'defend');
      await tap('[data-c=revealAll]', 'show the rest');
      await tap('[data-c=next]', 'next round');
    });

    await test('pass, steal succeeds, undo, the steal fails instead', async () => {
      await toNewRound();
      await tap('[data-c=buzz][data-team="1"]', 'B tapped first');
      let s = await tap('[data-c=reveal][data-i="0"]', 'B finds #1');
      assert.strictEqual(s.round.faceoff.winner, 1);
      s = await tap('[data-c=decide][data-play="0"]', 'B passes');
      assert.strictEqual(s.round.control, 0);
      for (let k = 1; k <= 3; k++) s = await tap('[data-c=wrong]', 'A strike ' + k);
      s = await tap('[data-c=reveal][data-i="' + hidden(s) + '"]', 'B steals');
      assert.strictEqual(s.round.why, 'steal');
      s = await tap('[data-c=undo]', 'undo the steal');
      assert.strictEqual(s.round.phase, 'steal');
      assert.strictEqual(s.round.winner, null);
      s = await tap('[data-c=wrong]', 'steal fails');
      assert.strictEqual(s.round.why, 'defend');
      await tap('[data-c=next]', 'next round');
    });

    await test('both miss twice, the third pair settles it, board cleared (no steal)', async () => {
      let s = await toNewRound();
      for (let k = 0; k < 2; k++) {
        await tap('[data-c=buzz][data-team="' + k + '"]'); await tap('[data-c=wrong]');
        s = await tap('[data-c=wrong]', 'both missed (' + (k + 1) + ')');
        assert.strictEqual(s.round.faceoff.step, 'buzz');
        assert.strictEqual(s.round.faceoff.misses, k + 1);
      }
      await tap('[data-c=buzz][data-team="0"]');
      await tap('[data-c=reveal][data-i="1"]', 'A finds #2');
      s = await tap('[data-c=reveal][data-i="0"]', 'B finds #1');
      assert.strictEqual(s.round.faceoff.winner, 1);
      s = await tap('[data-c=decide][data-play="1"]', 'B plays');
      while (s.round.phase === 'play') s = await tap('[data-c=reveal][data-i="' + hidden(s) + '"]', 'clearing the board');
      assert.strictEqual(s.round.why, 'clear');
      assert.strictEqual(await host.evaluate(() => (document.querySelector('.steps li.skip span') || {}).textContent), 'Steal', 'the steal step shows as skipped');
      await tap('[data-c=next]', 'next round');
    });

    await test('fast fingers: a double tap counts once, quick different answers all count', async () => {
      await toNewRound();
      await tap('[data-c=buzz][data-team="0"]'); await tap('[data-c=reveal][data-i="0"]'); await tap('[data-c=decide][data-play="1"]');
      await host.evaluate(() => { const b = document.querySelector('[data-c=wrong]'); b.click(); b.click(); });
      let s = await synced('double tap on ✕');
      assert.strictEqual(s.round.strikes, 1, 'one strike');
      await host.evaluate(() => { document.querySelector('[data-c=reveal][data-i="1"]').click(); document.querySelector('[data-c=reveal][data-i="2"]').click(); });
      s = await synced('two answers tapped quickly');
      assert.ok(s.round.answers[1].shown && s.round.answers[2].shown, 'both answers counted');
      s = await tap('[data-c=wrong]', 'strike 2');
      assert.strictEqual(s.round.strikes, 2);
    });

    await test('slow Wi-Fi: a 4th ✕ tapped on the old screen cannot end the steal', async () => {
      let s = await toPlay();
      while (s.round.strikes < 2) s = await tap('[data-c=wrong]', 'strike');
      await deafen(1300, false);                                                             // the TV's replies are slow to arrive
      await host.evaluate(() => document.querySelector('[data-c=wrong]').click());          // 3rd ✕ → steal
      await H.wait(420);
      const still = await host.evaluate(() => document.getElementById('foot').innerText);
      assert.ok(/strike 3 of 3/.test(still), 'the phone still shows the old screen: ' + still);
      await host.evaluate(() => document.querySelector('[data-c=wrong]').click());          // tapped on that old screen
      s = await synced('after the slow taps', 12000);
      assert.strictEqual(s.round.phase, 'steal', 'the steal is still on (TV says ' + s.round.phase + ')');
      assert.strictEqual(s.round.strikes, 3);
    });

    await test('a connection that silently dies heals itself; the tap counts exactly once', async () => {
      let s = await toSteal();
      const i = hidden(s);
      const bank = s.round.bank;
      await deafen(4000, sse);
      await host.evaluate(i => document.querySelector('[data-c=reveal][data-i="' + i + '"]').click(), i);
      s = await synced('after the dead connection', 15000);
      assert.ok(s.round.answers[i].shown, 'the answer was revealed');
      assert.strictEqual(s.round.bank, bank + s.round.answers[i].pts, 'counted exactly once');
      assert.strictEqual(s.round.why, 'steal');
    });

    await test('if the TV changes while the phone hears nothing, the phone catches up by itself', async () => {
      const s0 = await synced('before');
      if (!(s0.screen === 'board' && s0.round.phase === 'done')) { await toSteal(); await tap('[data-c=wrong]', 'steal fails'); }
      await deafen(4000, sse);
      await board.keyboard.press('r');                       // laptop: reveal the rest
      const s = await synced('caught up without any tap', 16000);
      assert.ok(s.round.answers.every(a => a.shown));
    });

    await test('real touch taps, like a finger on an iPhone', async () => {
      const touch = async (sel, label) => {
        await H.waitFor(host, q => document.querySelector(q), sel, 'button ' + label);
        await host.tap(sel);
        return synced(label);
      };
      await toNewRound();
      await touch('[data-c=buzz][data-team="1"]', 'B tapped first');
      let s = await touch('[data-c=wrong]', 'B misses');
      s = await touch('[data-c=reveal][data-i="0"]', 'A finds #1');
      assert.strictEqual(s.round.faceoff.winner, 0);
      s = await touch('[data-c=decide][data-play="1"]', 'A plays');
      s = await touch('[data-c=wrong]', 'strike 1');
      assert.strictEqual(s.round.strikes, 1);
      await host.screenshot({ path: path.join(SHOTS, '03-host-touch.png') });
    });

    await test('two boards open: the phone follows the newest, the old one pauses', async () => {
      await toPlay();
      const board2 = await browser.newPage({ type: 'window' });
      try {
      H.watchErrors(board2, 'board2', errors);
      await board2.setViewport({ width: 1280, height: 720 });
      await board2.goto(boardUrl, { waitUntil: 'load' });
      const id1 = await board.evaluate(() => window.SSDisplay.board.id);
      const id2 = await board2.evaluate(() => window.SSDisplay.board.id);
      await H.waitFor(host, id => window.SSHost.active === id, id2, 'phone follows the newest board', 8000);
      await H.waitFor(board, () => !document.getElementById('passiveWrap').hidden, null, 'old board shows "paused"', 12000);
      const oldRev = (await B()).rev;
      const rev2 = await board2.evaluate(() => window.SSDisplay.engine.state.rev);
      await host.evaluate(() => document.querySelector('[data-c=wrong]').click());
      await H.waitFor(board2, r => window.SSDisplay.engine.state.rev > r, rev2, 'the newest board took the tap');
      await H.wait(500);
      assert.strictEqual((await B()).rev, oldRev, 'the paused board ignored the tap');
      await board.keyboard.press('x');
      await H.wait(300);
      assert.strictEqual((await B()).rev, oldRev, 'the paused board ignores its keyboard too');
      await board.evaluate(() => document.getElementById('takeOver').click());          // "Use this board"
      await H.waitFor(host, id => window.SSHost.active === id, id1, 'phone switched back', 8000);
      await H.waitFor(board, () => document.getElementById('passiveWrap').hidden, null, 'first board unpaused');
      } finally {
        await board2.close().catch(() => {});
      }
      await synced('back on the first board', 8000);
    });

    await test('take turns: no face-off, teams alternate rounds, the starter can be swapped', async () => {
      let s = await toSteal();
      s = await tap('[data-c=wrong]', 'steal fails');
      await setSettings({ starts: 'turns' });
      s = await tap('[data-c=next]', 'next round');
      assert.strictEqual(s.screen, 'intro');
      const first = await host.evaluate(() => document.querySelector('.rstep .t').textContent);
      assert.ok(/play first/.test(first), 'the intro says who plays first: ' + first);
      const before = await board.evaluate(() => SSEngine.upcomingStarter(window.SSDisplay.engine.state));
      s = await tap('[data-c=starter]', 'the other team starts instead');
      assert.strictEqual(await board.evaluate(() => SSEngine.upcomingStarter(window.SSDisplay.engine.state)), 1 - before);
      s = await tap('[data-c=show]', 'show the question');
      assert.strictEqual(s.round.phase, 'play', 'straight into playing');
      assert.strictEqual(s.round.control, 1 - before);
      assert.strictEqual(await host.evaluate(() => document.querySelectorAll('.steps li').length), 3, 'three steps: playing, steal, points');
      s = await tap('[data-c=starter]', 'swap back before any answer');
      assert.strictEqual(s.round.control, before);
      s = await tap('[data-c=reveal][data-i="0"]', 'first answer');
      assert.strictEqual(await host.evaluate(() => !!document.querySelector('[data-c=starter]')), false, 'no swapping once answers are showing');
      while (s.round.phase === 'play') s = await tap('[data-c=wrong]', 'strike');
      s = await tap('[data-c=wrong]', 'steal fails');
      s = await tap('[data-c=next]', 'next round');
      assert.strictEqual(await board.evaluate(() => SSEngine.upcomingStarter(window.SSDisplay.engine.state)), 1 - before, 'the next round goes to the other team');
      s = await tap('[data-c=show]', 'show the question');
      assert.strictEqual(s.round.control, 1 - before);
      await host.screenshot({ path: path.join(SHOTS, '03b-host-turns.png') });
      await setSettings({ starts: 'faceoff' });
    });

    await test('random play: ' + MONKEY_STEPS + ' random taps, phone and TV agree after every one (seed ' + SEED + ')', async () => {
      await setSettings({ rounds: 3, lightning: true });
      // a fresh game, so the first half really plays face-offs (the second half takes turns)
      await host.evaluate(() => window.SSHost.link.send('cmd', { cmd: { c: 'start', to: window.SSHost.active } }));
      await H.waitFor(board, () => window.SSDisplay.engine.state.screen === 'intro' && window.SSDisplay.engine.state.roundNo === 1, null, 'a fresh game', 8000);
      await synced('fresh game for random play', 8000);
      const rand = rng(SEED);
      const ALLOWED = ['start', 'show', 'next', 'buzz', 'reveal', 'wrong', 'decide', 'revealAll', 'undo', 'clock',
        'lnTimer', 'lnAnswer', 'lnPass', 'lnClear', 'lnReveal', 'lnNext', 'lnDup', 'lnHide', 'lnGoto', 'starter', 'none'];
      const seen = new Set(), counts = {}, trail = [];
      let switched = false;
      for (let n = 0; n < MONKEY_STEPS; n++) {
        // second half: teams take turns (only once a face-off has been played, so both modes get covered)
        if (!switched && n >= Math.floor(MONKEY_STEPS / 2) && seen.has('buzz') && seen.has('decide')) { switched = true; await setSettings({ starts: 'turns' }); }
        const opts = await host.evaluate(allowed => {
          const els = [...document.querySelectorAll('#foot [data-c], #main [data-c], #main [data-ln-none]')]
            .filter(b => !b.disabled && b.offsetParent !== null && b.tagName === 'BUTTON');
          return els.map((b, i) => { b.dataset.mk = String(i); return { i: i, c: b.dataset.c || 'none' }; })
            .filter(o => allowed.indexOf(o.c) >= 0 && !(o.c === 'start' && !document.querySelector('.final-card') && window.SSHost.state.screen !== 'lobby'));
        }, ALLOWED);
        if (!opts.length) throw new Error('no button to tap at random step ' + n);
        let pick = opts[Math.floor(rand() * opts.length)];
        if (pick.c === 'undo' && rand() > 0.2) pick = opts[Math.floor(rand() * opts.length)];   // undo now and then, not constantly
        if (pick.c === 'lnGoto' && rand() > 0.25) pick = opts[Math.floor(rand() * opts.length)];  // just moves between Lightning questions
        if (pick.c === 'undo' && n < 4) pick = opts.find(o => o.c !== 'undo') || pick;              // keep the fresh game
        seen.add(pick.c); counts[pick.c] = (counts[pick.c] || 0) + 1;
        await host.evaluate(i => { const b = document.querySelector('[data-mk="' + i + '"]'); if (b) b.click(); }, pick.i);
        const st = await synced('random tap ' + (n + 1) + ' (' + pick.c + ')', 9000);
        const where = st.screen + (st.round && st.screen === 'board' ? ':' + st.round.phase + (st.round.phase === 'faceoff' ? '/' + st.round.faceoff.step : '') : '');
        if (trail[trail.length - 1] !== where) trail.push(where);
      }
      const info = ' (taps: ' + JSON.stringify(counts) + '; screens: ' + trail.slice(0, 40).join(' > ') + ')';
      ['buzz', 'reveal', 'wrong', 'decide', 'next'].forEach(c => assert.ok(seen.has(c), 'random play never tapped "' + c + '"' + info));
    });

    await test('no JavaScript errors, and not one message failed to send', async () => {
      assert.deepStrictEqual(errors, []);
      const phone = await host.evaluate(() => window.SSHost.net);
      const tv = await board.evaluate(() => ({ sent: window.SSDisplay.link.sent || 0, errors: window.SSDisplay.link.sendErrors || 0, lastError: window.SSDisplay.link.lastSendError || '' }));
      assert.strictEqual(phone.errors, 0, 'phone: ' + phone.errors + ' of ' + phone.sent + ' sends failed (' + phone.lastError + ')');
      assert.strictEqual(tv.errors, 0, 'TV: ' + tv.errors + ' of ' + tv.sent + ' sends failed (' + tv.lastError + ')');
    });
  } catch (e) {
    console.log('  ✗ setup: ' + (e.message || e));
    process.exitCode = 1;
  }
  await finish();
  console.log('\n' + passed + ' passed' + (process.exitCode ? ', some FAILED' : ''));
  process.exit(process.exitCode || 0);
})();
