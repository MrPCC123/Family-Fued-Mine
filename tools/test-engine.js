// Plays full games through app/js/engine.js in Node — run: node tools/test-engine.js
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

function load() {
  const store = {};
  const ctx = {
    console,
    localStorage: {
      getItem: k => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: k => { delete store[k]; }
    },
    Date, Math, JSON
  };
  ctx.window = ctx; ctx.globalThis = ctx;
  vm.createContext(ctx);
  for (const f of ['questions.js', 'engine.js']) {
    const p = path.join(__dirname, '..', 'app', 'js', f);
    vm.runInContext(fs.readFileSync(p, 'utf8'), ctx, { filename: p });
  }
  return ctx;
}

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.log('  ✗ ' + name + '\n    ' + (e.stack || e).toString().split('\n').slice(0, 3).join('\n    ')); process.exitCode = 1; }
}

function newGame(settings) {
  const ctx = load();
  const fxLog = [];
  const eng = new ctx.SSEngine(ctx.SS_QUESTIONS, { onChange: (s, fx) => fxLog.push(...fx) });
  if (settings) eng.dispatch({ c: 'settings', settings });
  return { eng, s: () => eng.state, fx: fxLog, ctx };
}

console.log('Engine tests');

test('start → intro → board', () => {
  const g = newGame({ rounds: 4 });
  g.eng.dispatch({ c: 'start' });
  assert.strictEqual(g.s().screen, 'intro');
  assert.strictEqual(g.s().roundNo, 1);
  g.eng.dispatch({ c: 'next' });
  assert.strictEqual(g.s().screen, 'board');
  assert.strictEqual(g.s().round.phase, 'faceoff');
});

test('classic multipliers 1,1,2,3', () => {
  const g = newGame({ rounds: 4, scoring: 'classic' });
  const m = [1, 2, 3, 4].map(n => g.ctx.SSEngine.multiplierFor(g.s().settings, n));
  assert.deepStrictEqual(m, [1, 1, 2, 3]);
});

test('face-off: top answer wins outright, play, clear board', () => {
  const g = newGame({ rounds: 3 });
  g.eng.dispatch({ c: 'start' }); g.eng.dispatch({ c: 'show' });
  g.eng.dispatch({ c: 'buzz', team: 1 });
  g.eng.dispatch({ c: 'reveal', i: 0 });
  assert.strictEqual(g.s().round.faceoff.step, 'decide');
  assert.strictEqual(g.s().round.faceoff.winner, 1);
  g.eng.dispatch({ c: 'decide', play: true });
  assert.strictEqual(g.s().round.control, 1);
  const n = g.s().round.answers.length;
  for (let i = 1; i < n; i++) g.eng.dispatch({ c: 'reveal', i });
  const r = g.s().round;
  assert.strictEqual(r.phase, 'done');
  assert.strictEqual(r.winner, 1);
  const sum = r.answers.reduce((a, x) => a + x.pts, 0);
  assert.strictEqual(g.s().teams[1].score, sum * r.mult);
});

test('face-off: second team finds a higher answer and wins', () => {
  const g = newGame();
  g.eng.dispatch({ c: 'start' }); g.eng.dispatch({ c: 'show' });
  g.eng.dispatch({ c: 'buzz', team: 0 });
  g.eng.dispatch({ c: 'reveal', i: 3 });
  assert.strictEqual(g.s().round.faceoff.turn, 1);
  g.eng.dispatch({ c: 'reveal', i: 1 });
  assert.strictEqual(g.s().round.faceoff.winner, 1);
});

test('face-off: both miss → back to buzz', () => {
  const g = newGame();
  g.eng.dispatch({ c: 'start' }); g.eng.dispatch({ c: 'show' });
  g.eng.dispatch({ c: 'buzz', team: 0 });
  g.eng.dispatch({ c: 'wrong' });
  g.eng.dispatch({ c: 'wrong' });
  assert.strictEqual(g.s().round.faceoff.step, 'buzz');
  assert.strictEqual(g.s().round.strikes, 0);
});

test('face-off: first misses, second gets any answer', () => {
  const g = newGame();
  g.eng.dispatch({ c: 'start' }); g.eng.dispatch({ c: 'show' });
  g.eng.dispatch({ c: 'buzz', team: 1 });
  g.eng.dispatch({ c: 'wrong' });
  g.eng.dispatch({ c: 'reveal', i: 4 });
  assert.strictEqual(g.s().round.faceoff.winner, 0);
});

test('strict order: no reveal or ✕ before someone buzzes, or while deciding play/pass', () => {
  // The bug from game night: answers revealed before a team was picked counted for
  // nobody, ✕ did nothing, and the question never ended.
  const g = newGame({ rounds: 3 });
  g.eng.dispatch({ c: 'start' }); g.eng.dispatch({ c: 'show' });
  const r0 = () => g.s().round;
  assert.strictEqual(g.eng.dispatch({ c: 'reveal', i: 2 }), false, 'reveal before buzz is refused');
  assert.strictEqual(g.eng.dispatch({ c: 'wrong' }), false, '✕ before buzz is refused');
  assert.strictEqual(g.eng.dispatch({ c: 'revealAll' }), false, 'reveal-all mid-round is refused');
  assert.ok(r0().answers.every(a => !a.shown));
  assert.strictEqual(r0().bank, 0);
  // face-off: team 0 finds #3, team 1 misses → team 0 wins the face-off
  g.eng.dispatch({ c: 'buzz', team: 0 });
  g.eng.dispatch({ c: 'reveal', i: 2 });
  assert.strictEqual(r0().faceoff.turn, 1);
  g.eng.dispatch({ c: 'wrong' });
  assert.strictEqual(r0().faceoff.step, 'decide');
  assert.strictEqual(r0().faceoff.winner, 0);
  // while they decide, nothing else counts
  assert.strictEqual(g.eng.dispatch({ c: 'reveal', i: 1 }), false, 'reveal during play/pass is refused');
  assert.strictEqual(g.eng.dispatch({ c: 'wrong' }), false, '✕ during play/pass is refused');
  g.eng.dispatch({ c: 'decide', play: true });
  // play: three ✕ always count and always lead to the steal
  g.eng.dispatch({ c: 'reveal', i: 0 });
  g.eng.dispatch({ c: 'wrong' }); g.eng.dispatch({ c: 'wrong' });
  assert.strictEqual(r0().strikes, 2);
  g.eng.dispatch({ c: 'wrong' });
  assert.strictEqual(r0().phase, 'steal');
  g.eng.dispatch({ c: 'wrong' });                        // steal fails
  assert.strictEqual(r0().phase, 'done');
  assert.strictEqual(r0().winner, 0);
  assert.strictEqual(g.eng.dispatch({ c: 'wrong' }), false, '✕ after the round is refused');
  assert.ok(g.eng.dispatch({ c: 'revealAll' }), 'reveal-all works once the round is over');
  assert.ok(r0().answers.every(a => a.shown));
});

test('face-off: both miss twice → misses counted, still back to buzz', () => {
  const g = newGame();
  g.eng.dispatch({ c: 'start' }); g.eng.dispatch({ c: 'show' });
  for (let k = 0; k < 2; k++) { g.eng.dispatch({ c: 'buzz', team: k }); g.eng.dispatch({ c: 'wrong' }); g.eng.dispatch({ c: 'wrong' }); }
  const fo = g.s().round.faceoff;
  assert.strictEqual(fo.step, 'buzz');
  assert.strictEqual(fo.misses, 2);
  assert.strictEqual(g.eng.dispatch({ c: 'reveal', i: 0 }), false);
});

test('step key: changes between steps, not with reveals or strikes inside a step', () => {
  const g = newGame({ rounds: 3 });
  const K = () => g.ctx.SSEngine.stepKey(g.s());
  const keys = [];
  g.eng.dispatch({ c: 'start' }); keys.push(K());           // intro
  g.eng.dispatch({ c: 'show' }); keys.push(K());            // face-off: who tapped first
  g.eng.dispatch({ c: 'buzz', team: 0 }); keys.push(K());   // face-off: answering
  g.eng.dispatch({ c: 'reveal', i: 2 }); keys.push(K());    // face-off: the other team's try
  g.eng.dispatch({ c: 'wrong' }); keys.push(K());           // play or pass
  g.eng.dispatch({ c: 'decide', play: true }); const play = K(); keys.push(play);
  assert.strictEqual(new Set(keys).size, keys.length, 'every step has its own key');
  g.eng.dispatch({ c: 'reveal', i: 0 }); g.eng.dispatch({ c: 'wrong' }); g.eng.dispatch({ c: 'wrong' });
  assert.strictEqual(K(), play, 'reveals and strikes stay in the playing step');
  g.eng.dispatch({ c: 'wrong' });
  assert.notStrictEqual(K(), play, 'the 3rd strike moves on to the steal');
});

test('take turns: no face-off, teams alternate rounds, the starter can be swapped', () => {
  const g = newGame({ rounds: 4, starts: 'turns' });
  const E = g.ctx.SSEngine;
  g.eng.dispatch({ c: 'start' });
  assert.strictEqual(E.upcomingStarter(g.s()), 0, 'Team 1 starts round 1');
  g.eng.dispatch({ c: 'show' });
  let r = g.s().round;
  assert.strictEqual(r.phase, 'play', 'straight into playing');
  assert.strictEqual(r.control, 0);
  assert.strictEqual(g.eng.dispatch({ c: 'buzz', team: 1 }), false, 'no face-off');
  // finish round 1 (steal fails), round 2 is Team 2's
  for (let k = 0; k < 4; k++) g.eng.dispatch({ c: 'wrong' });
  assert.strictEqual(g.s().round.winner, 0);
  g.eng.dispatch({ c: 'next' });
  assert.strictEqual(E.upcomingStarter(g.s()), 1, 'Team 2 starts round 2');
  // swap at the intro: Team 1 starts round 2 instead…
  g.eng.dispatch({ c: 'starter' });
  assert.strictEqual(E.upcomingStarter(g.s()), 0);
  g.eng.dispatch({ c: 'show' });
  assert.strictEqual(g.s().round.control, 0);
  // …and swap back on the board before any answer
  g.eng.dispatch({ c: 'starter' });
  assert.strictEqual(g.s().round.control, 1);
  g.eng.dispatch({ c: 'reveal', i: 0 });
  assert.strictEqual(g.eng.dispatch({ c: 'starter' }), false, 'no swapping once answers are on the board');
  // undo goes back to before the reveal; the round still belongs to Team 2
  g.eng.dispatch({ c: 'undo' });
  assert.strictEqual(g.s().round.control, 1);
  // clear the board; round 3 alternates from who actually played (Team 2) → Team 1
  r = g.s().round;
  r.answers.forEach((a, i) => g.eng.dispatch({ c: 'reveal', i }));
  assert.strictEqual(g.s().round.why, 'clear');
  g.eng.dispatch({ c: 'next' });
  assert.strictEqual(E.upcomingStarter(g.s()), 0, 'round 3 goes to Team 1');
  // swapping the question keeps the same starter
  g.eng.dispatch({ c: 'show' });
  g.eng.dispatch({ c: 'swap' });
  assert.strictEqual(g.s().round.phase, 'play');
  assert.strictEqual(g.s().round.control, 0, 'still Team 1 after a question swap');
});

test('switching to take turns during a fresh face-off starts the turn', () => {
  const g = newGame({ rounds: 3 });
  g.eng.dispatch({ c: 'start' }); g.eng.dispatch({ c: 'show' });
  assert.strictEqual(g.s().round.phase, 'faceoff');
  g.eng.dispatch({ c: 'settings', settings: { starts: 'turns' } });
  assert.strictEqual(g.s().round.phase, 'play');
  assert.strictEqual(g.s().round.control, 0);
});

test('history from the game folder merges with the browser: played anywhere = played', () => {
  const g = newGame();
  g.eng.markUsed('a'); g.eng.markUsed('b');
  let saves = 0;
  g.eng.onHistory = () => { saves++; };
  const res = g.eng.mergeHistory({ used: ['b', 'c'], games: [{ id: 7, at: 5, teams: ['X', 'Y'], scores: [1, 0], winner: 0 }] });
  assert.ok(res.changed, 'the file added something');
  assert.ok(res.extra, 'this browser knew something the file did not');
  assert.ok(['a', 'b', 'c'].every(id => g.eng.used.has(id)));
  assert.strictEqual(g.eng.games.length, 1);
  assert.strictEqual(JSON.stringify(g.eng.historyData().used.sort()), JSON.stringify(['a', 'b', 'c']));
  g.eng.markUsed('d');
  assert.strictEqual(saves, 1, 'changes are reported so the board can save the file');
  const again = g.eng.mergeHistory(g.eng.historyData());
  assert.ok(!again.changed && !again.extra, 'merging the same history is a no-op');
  assert.strictEqual(JSON.stringify(g.eng.mergeHistory(null)), JSON.stringify({ changed: false, extra: false }));
});

test('player buzzer only counts the first press', () => {
  const g = newGame();
  g.eng.dispatch({ c: 'start' }); g.eng.dispatch({ c: 'show' });
  assert.ok(g.eng.dispatch({ c: 'buzz', team: 1, player: true }));
  assert.ok(!g.eng.dispatch({ c: 'buzz', team: 0, player: true }));
  assert.strictEqual(g.s().round.faceoff.first, 1);
});

test('three strikes → steal success gives the bank to the other team', () => {
  const g = newGame({ rounds: 3, scoring: 'flat' });
  g.eng.dispatch({ c: 'start' }); g.eng.dispatch({ c: 'show' });
  g.eng.dispatch({ c: 'buzz', team: 0 }); g.eng.dispatch({ c: 'reveal', i: 0 });
  g.eng.dispatch({ c: 'decide', play: true });
  g.eng.dispatch({ c: 'reveal', i: 1 });
  g.eng.dispatch({ c: 'wrong' }); g.eng.dispatch({ c: 'wrong' }); g.eng.dispatch({ c: 'wrong' });
  assert.strictEqual(g.s().round.phase, 'steal');
  g.eng.dispatch({ c: 'reveal', i: 2 });
  const r = g.s().round;
  assert.strictEqual(r.phase, 'done');
  assert.strictEqual(r.winner, 1);
  const a = r.answers;
  assert.strictEqual(g.s().teams[1].score, a[0].pts + a[1].pts + a[2].pts);
  assert.strictEqual(g.s().teams[0].score, 0);
});

test('steal fails → playing team keeps the bank', () => {
  const g = newGame({ scoring: 'flat' });
  g.eng.dispatch({ c: 'start' }); g.eng.dispatch({ c: 'show' });
  g.eng.dispatch({ c: 'buzz', team: 0 }); g.eng.dispatch({ c: 'reveal', i: 0 });
  g.eng.dispatch({ c: 'decide', play: false });
  assert.strictEqual(g.s().round.control, 1);
  ['wrong', 'wrong', 'wrong', 'wrong'].forEach(c => g.eng.dispatch({ c }));
  const r = g.s().round;
  assert.strictEqual(r.winner, 1);
  assert.strictEqual(g.s().teams[1].score, r.answers[0].pts);
});

test('undo restores previous state', () => {
  const g = newGame();
  g.eng.dispatch({ c: 'start' }); g.eng.dispatch({ c: 'show' });
  g.eng.dispatch({ c: 'buzz', team: 0 });
  g.eng.dispatch({ c: 'reveal', i: 2 });
  assert.ok(g.s().round.answers[2].shown);
  g.eng.dispatch({ c: 'undo' });
  assert.ok(!g.s().round.answers[2].shown);
  assert.strictEqual(g.s().round.bank, 0);
  assert.strictEqual(g.s().round.faceoff.step, 'answer');
});

test('late reveals after the round give no points', () => {
  const g = newGame({ scoring: 'flat' });
  g.eng.dispatch({ c: 'start' }); g.eng.dispatch({ c: 'show' });
  g.eng.dispatch({ c: 'award', team: 0 });
  const before = g.s().teams[0].score;
  g.eng.dispatch({ c: 'reveal', i: 0 });
  assert.ok(g.s().round.answers[0].late);
  assert.strictEqual(g.s().teams[0].score, before);
  g.eng.dispatch({ c: 'revealAll' });
  assert.ok(g.s().round.answers.every(a => a.shown));
});

test('swap question only before reveals, and never repeats in a game', () => {
  const g = newGame();
  g.eng.dispatch({ c: 'start' });
  const q1 = g.s().round.qid;
  g.eng.dispatch({ c: 'swap' });
  const q2 = g.s().round.qid;
  assert.notStrictEqual(q1, q2);
  g.eng.dispatch({ c: 'show' }); g.eng.dispatch({ c: 'buzz', team: 0 }); g.eng.dispatch({ c: 'reveal', i: 1 });
  assert.ok(!g.eng.dispatch({ c: 'swap' }));
});

test('questions do not repeat across many games until the pool is used up', () => {
  const g = newGame({ rounds: 5, lightning: false });
  const seen = new Set();
  let repeats = 0;
  const pool = g.ctx.SS_QUESTIONS.main.length;
  for (let game = 0; game < Math.floor(pool / 5) - 4; game++) {   // margin: last few picks may re-use to avoid near-duplicates
    g.eng.dispatch({ c: 'start' });
    for (let r = 0; r < 5; r++) {
      const id = g.s().round.qid;
      if (seen.has(id)) repeats++;
      seen.add(id);
      g.eng.dispatch({ c: 'show' });
      g.eng.dispatch({ c: 'buzz', team: 0 }); g.eng.dispatch({ c: 'reveal', i: 0 });
      g.eng.dispatch({ c: 'award', team: 0 });
      g.eng.dispatch({ c: 'next' });
    }
  }
  assert.strictEqual(repeats, 0, repeats + ' repeats');
});

test('one topic per round where possible (variety)', () => {
  const g = newGame({ rounds: 5 });
  g.eng.dispatch({ c: 'start' });
  const cats = [];
  for (let r = 0; r < 5; r++) {
    cats.push(g.s().round.cat);
    g.eng.dispatch({ c: 'show' }); g.eng.dispatch({ c: 'award', team: 0 }); g.eng.dispatch({ c: 'next' });
  }
  assert.strictEqual(new Set(cats).size, 5, cats.join(','));
});

test('lightning sets never contain two overlapping questions', () => {
  const g = newGame();
  const byId = new Map(g.ctx.SS_QUESTIONS.lightning.map(q => [q.id, q]));
  for (let i = 0; i < 300; i++) {
    const set = g.eng.pickLightning(5, []);
    assert.strictEqual(set.length, 5);
    const groups = set.map(q => byId.get(q.id).g).filter(Boolean);
    assert.strictEqual(new Set(groups).size, groups.length, 'dup group in ' + set.map(q => q.id).join(','));
  }
});

test('a game never repeats an overlap group (6 rounds, 200 games)', () => {
  const g = newGame({ rounds: 6, lightning: false });
  const byId = new Map(g.ctx.SS_QUESTIONS.main.map(q => [q.id, q]));
  for (let game = 0; game < 200; game++) {
    g.eng.dispatch({ c: 'start' });
    const groups = [];
    for (let r = 0; r < 6; r++) {
      const q = byId.get(g.s().round.qid);
      if (q.g) groups.push(q.g);
      g.eng.dispatch({ c: 'show' }); g.eng.dispatch({ c: 'buzz', team: 0 }); g.eng.dispatch({ c: 'reveal', i: 0 });
      g.eng.dispatch({ c: 'award', team: 0 }); g.eng.dispatch({ c: 'next' });
    }
    assert.strictEqual(new Set(groups).size, groups.length, 'game ' + game + ': ' + groups.join(','));
  }
});

test('tie after last round → tiebreaker round ×3', () => {
  const g = newGame({ rounds: 1, lightning: false });
  g.eng.dispatch({ c: 'start' }); g.eng.dispatch({ c: 'show' });
  g.eng.dispatch({ c: 'award', team: 0 });
  g.eng.dispatch({ c: 'score', team: 1, set: g.s().teams[0].score });
  g.eng.dispatch({ c: 'next' });
  assert.strictEqual(g.s().screen, 'intro');
  assert.ok(g.s().round.tiebreak);
  assert.strictEqual(g.s().round.mult, 3);
});

test('full game into Lightning Round, duplicate check, win', () => {
  const g = newGame({ rounds: 1, target: 50, times: [20, 25] });
  g.eng.dispatch({ c: 'start' }); g.eng.dispatch({ c: 'show' });
  g.eng.dispatch({ c: 'buzz', team: 1 }); g.eng.dispatch({ c: 'reveal', i: 0 });
  g.eng.dispatch({ c: 'award', team: 1 });
  g.eng.dispatch({ c: 'next' });
  const s = g.s();
  assert.strictEqual(s.screen, 'lightning');
  assert.strictEqual(s.ln.team, 1);
  assert.strictEqual(s.ln.qs.length, 5);
  g.eng.dispatch({ c: 'lnTimer', act: 'start' });
  assert.strictEqual(g.s().ln.stage, 'run');
  assert.ok(g.s().ln.timer.running);
  // player 1 answers: #2 answer each time except a pass + a no-match
  g.eng.dispatch({ c: 'lnAnswer', i: 1 });
  g.eng.dispatch({ c: 'lnPass' });
  g.eng.dispatch({ c: 'lnAnswer', i: -1, text: 'Something odd' });
  g.eng.dispatch({ c: 'lnAnswer', i: 2 });
  g.eng.dispatch({ c: 'lnAnswer', i: 3 });
  assert.strictEqual(g.s().ln.cur, 1, 'comes back to the passed question');
  g.eng.dispatch({ c: 'lnAnswer', i: 0 });
  assert.strictEqual(g.s().ln.stage, 'reveal', 'all answered → reveal');
  for (let i = 0; i < 5; i++) g.eng.dispatch({ c: 'lnReveal' });
  const ln = g.s().ln;
  const p1 = ln.entries[0].reduce((a, e) => a + e.pts, 0);
  if (p1 >= 50) {
    assert.ok(ln.done && ln.won, 'player 1 alone reached the goal');
  } else {
    g.eng.dispatch({ c: 'lnNext' });
    assert.ok(g.s().ln.hide);
    const dupBefore = g.fx.filter(f => f.k === 'lnDup').length;
    g.eng.dispatch({ c: 'lnAnswer', q: 0, i: 1 }); // same as player 1 → duplicate
    assert.strictEqual(g.fx.filter(f => f.k === 'lnDup').length, dupBefore + 1);
    assert.strictEqual(g.s().ln.entries[1][0].i, null);
    for (let q = 0; q < 5; q++) g.eng.dispatch({ c: 'lnAnswer', q, i: 0 });
    for (let i = 0; i < 5; i++) g.eng.dispatch({ c: 'lnReveal' });
    assert.ok(g.s().ln.done);
  }
  g.eng.dispatch({ c: 'next' });
  assert.strictEqual(g.s().screen, 'final');
});

test('lightning timer ticks and times out into reveal', () => {
  const g = newGame({ rounds: 1, times: [5, 5] });
  g.eng.dispatch({ c: 'start' }); g.eng.dispatch({ c: 'show' });
  g.eng.dispatch({ c: 'buzz', team: 0 }); g.eng.dispatch({ c: 'reveal', i: 0 });
  g.eng.dispatch({ c: 'award', team: 0 }); g.eng.dispatch({ c: 'next' });
  g.eng.dispatch({ c: 'lnTimer', act: 'start' });
  g.s().ln.timer.endsAt = Date.now() - 1;   // pretend time passed
  g.eng.tick();
  assert.strictEqual(g.s().ln.timer.left, 0);
  assert.ok(!g.s().ln.timer.running);
  assert.strictEqual(g.s().ln.stage, 'reveal');
  assert.ok(g.fx.some(f => f.k === 'timeUp'));
});

test('state survives a reload (localStorage)', () => {
  const ctx = load();
  const e1 = new ctx.SSEngine(ctx.SS_QUESTIONS, {});
  e1.dispatch({ c: 'start' }); e1.dispatch({ c: 'show' }); e1.dispatch({ c: 'buzz', team: 1 });
  const e2 = new ctx.SSEngine(ctx.SS_QUESTIONS, {});
  assert.strictEqual(e2.state.round.qid, e1.state.round.qid);
  assert.ok(e2.resumed);
  assert.strictEqual(e2.canUndo, e1.canUndo);
});

test('custom family questions: cleaned, auto points, played', () => {
  const g = newGame({ rounds: 3, cats: ['custom', 'food'] });
  g.eng.setCustom([
    { q: 'Name something Teta always cooks', a: [['Maqluba', ''], ['Musakhan', ''], ['Knafeh', '']] },
    { q: 'x', a: [['too short question', 5], ['b', 3]] },                 // dropped: question too short
    { q: 'Only one answer here', a: [['one', 10]] },                     // dropped: < 2 answers
    { q: 'Name a cousin who is always late', a: [['Omar', 10], ['Sami', 40], ['Lina', 20]] }
  ]);
  const c = g.eng.custom;
  assert.strictEqual(c.length, 2);
  assert.deepStrictEqual(c[0].a.map(p => p[1]), [36, 24, 15]);
  assert.deepStrictEqual(c[1].a.map(p => p[0]), ['Sami', 'Lina', 'Omar'], 'sorted by points');
  assert.ok(c.every(q => q.cat === 'custom' && q.id));
  // only custom + food selected → first rounds should include a custom question (weighted)
  let sawCustom = false;
  for (let i = 0; i < 20 && !sawCustom; i++) {
    g.eng.dispatch({ c: 'start' });
    for (let r = 0; r < 3; r++) {
      if (g.s().round.cat === 'custom') sawCustom = true;
      g.eng.dispatch({ c: 'show' }); g.eng.dispatch({ c: 'buzz', team: 0 }); g.eng.dispatch({ c: 'reveal', i: 0 });
      g.eng.dispatch({ c: 'award', team: 0 }); g.eng.dispatch({ c: 'next' });
    }
  }
  assert.ok(sawCustom, 'custom question was played');
});

test('adding the first custom question switches its topic on', () => {
  const g = newGame({ cats: ['food', 'world'] });
  assert.ok(g.s().settings.cats.indexOf('custom') < 0);
  g.eng.setCustom([{ q: 'Name a family nickname', a: [['Abu Sami', 0], ['Habibi', 0]] }]);
  assert.ok(g.s().settings.cats.indexOf('custom') >= 0);
});

test('round log records every round result', () => {
  const g = newGame({ rounds: 2, lightning: false, scoring: 'flat' });
  g.eng.dispatch({ c: 'start' });
  for (let r = 0; r < 2; r++) {
    g.eng.dispatch({ c: 'show' }); g.eng.dispatch({ c: 'buzz', team: r }); g.eng.dispatch({ c: 'reveal', i: 0 });
    g.eng.dispatch({ c: 'award', team: r }); g.eng.dispatch({ c: 'next' });
  }
  const log = g.s().log;
  assert.strictEqual(log.length, 2);
  assert.deepStrictEqual(Array.from(log, x => x.winner), [0, 1]);
  assert.ok(log.every(x => x.pts > 0 && x.q));
});

test('finished games are recorded once (undo + redo does not duplicate)', () => {
  const g = newGame({ rounds: 1, lightning: false });
  g.eng.dispatch({ c: 'start' }); g.eng.dispatch({ c: 'show' });
  g.eng.dispatch({ c: 'buzz', team: 1 }); g.eng.dispatch({ c: 'reveal', i: 0 });
  g.eng.dispatch({ c: 'award', team: 1 });
  g.eng.dispatch({ c: 'next' });
  assert.strictEqual(g.s().screen, 'final');
  assert.strictEqual(g.eng.games.length, 1);
  assert.strictEqual(g.eng.games[0].winner, 1);
  g.eng.dispatch({ c: 'undo' });
  g.eng.dispatch({ c: 'next' });
  assert.strictEqual(g.eng.games.length, 1, 'still one record');
  g.eng.dispatch({ c: 'start' }); g.eng.dispatch({ c: 'show' }); g.eng.dispatch({ c: 'buzz', team: 0 }); g.eng.dispatch({ c: 'reveal', i: 0 });
  g.eng.dispatch({ c: 'award', team: 0 }); g.eng.dispatch({ c: 'next' });
  assert.strictEqual(g.eng.games.length, 2, 'second game recorded');
});

test('board countdown clock runs, expires and stops at round end', () => {
  const g = newGame();
  g.eng.dispatch({ c: 'start' }); g.eng.dispatch({ c: 'show' });
  g.eng.dispatch({ c: 'clock', act: 'start', sec: 10 });
  assert.ok(g.s().clock.running);
  assert.strictEqual(g.s().clock.left, 10);
  g.s().clock.endsAt = Date.now() - 1;
  g.eng.tick();
  assert.strictEqual(g.s().clock.left, 0);
  assert.ok(!g.s().clock.running);
  assert.ok(g.fx.some(f => f.k === 'clockUp'));
  g.eng.dispatch({ c: 'clock', act: 'start', sec: 15 });
  g.eng.dispatch({ c: 'buzz', team: 0 }); g.eng.dispatch({ c: 'reveal', i: 0 }); g.eng.dispatch({ c: 'award', team: 0 });
  assert.ok(!g.s().clock.running, 'clock stops when the round is won');
});

test('a running countdown is cleared when the stage changes (face-off → play → steal)', () => {
  const g = newGame();
  g.eng.dispatch({ c: 'start' }); g.eng.dispatch({ c: 'show' });
  g.eng.dispatch({ c: 'clock', act: 'start', sec: 10 });
  g.eng.dispatch({ c: 'buzz', team: 0 }); g.eng.dispatch({ c: 'reveal', i: 0 });
  assert.ok(g.s().clock && g.s().clock.running, 'still running during the face-off');
  g.eng.dispatch({ c: 'decide', play: true });
  assert.strictEqual(g.s().clock, null, 'cleared when play starts');
  g.eng.dispatch({ c: 'clock', act: 'start', sec: 20 });
  ['wrong', 'wrong', 'wrong'].forEach(c => g.eng.dispatch({ c }));
  assert.strictEqual(g.s().round.phase, 'steal');
  assert.strictEqual(g.s().clock, null, 'cleared when the steal starts');
});

test('a 20-round game on one topic never repeats a question', () => {
  const g = newGame({ rounds: 20, lightning: false, cats: ['islam'], starts: 'turns' });
  g.eng.dispatch({ c: 'start' });
  for (let r = 0; r < 20; r++) {
    g.eng.dispatch({ c: 'show' }); g.eng.dispatch({ c: 'reveal', i: 0 });
    g.eng.dispatch({ c: 'award', team: r ? 0 : 1 }); g.eng.dispatch({ c: 'next' });
  }
  assert.strictEqual(g.s().screen, 'final');
  assert.strictEqual(new Set(g.s().gameQ).size, 20);
});

test('presets produce valid settings', () => {
  const g = newGame();
  Object.values(g.ctx.SSEngine.PRESETS).forEach(p => {
    g.eng.dispatch({ c: 'settings', settings: p.settings });
    const st = g.s().settings;
    Object.keys(p.settings).forEach(k => assert.deepStrictEqual(st[k], p.settings[k], k));
  });
});

test('rounds are always even: every choice, every preset, and odd numbers saved by older versions', () => {
  const g = newGame({ rounds: 15 });
  const E = g.ctx.SSEngine;
  E.ROUND_CHOICES.forEach(n => assert.strictEqual(n % 2, 0, n + ' is odd'));
  Object.values(E.PRESETS).forEach(p => assert.ok(E.ROUND_CHOICES.includes(p.settings.rounds), p.label));
  const again = new E(g.ctx.SS_QUESTIONS, {});   // the same browser storage, opened with this version
  assert.strictEqual(again.state.settings.rounds, 16);
});

test('settings are sanitised', () => {
  const g = newGame({ rounds: 99, teams: ['   ', 'A very very long team name that goes on'], cats: ['nope'], volume: 7 });
  const st = g.s().settings;
  assert.strictEqual(st.rounds, 20);
  assert.strictEqual(st.teams[0], 'Falcons');
  assert.ok(st.teams[1].length <= 22);
  assert.strictEqual(st.cats.length, g.ctx.SSEngine.CATEGORIES.length);
  assert.strictEqual(st.volume, 1);
  assert.strictEqual(st.strikeSound, 'gameshow', 'default ✕ sound');
  g.eng.dispatch({ c: 'settings', settings: { strikeSound: 'marimba' } });
  assert.strictEqual(g.s().settings.strikeSound, 'marimba');
  g.eng.dispatch({ c: 'settings', settings: { strikeSound: 'horror' } });
  assert.strictEqual(g.s().settings.strikeSound, 'gameshow', 'unknown ✕ sound falls back to the default');
  // an old saved default ("beep", before sfxV 2) moves to the new default once; a fresh choice of beep stays
  const old = g.ctx.SSEngine.sanitizeSettings({ strikeSound: 'beep' });
  assert.strictEqual(old.strikeSound, 'gameshow');
  assert.strictEqual(g.ctx.SSEngine.sanitizeSettings({ strikeSound: 'beep', sfxV: 2 }).strikeSound, 'beep');
});

console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`);
