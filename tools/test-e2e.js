// End-to-end test: real server + real Chrome (headless). The phone host page plays
// a whole game by tapping its own buttons while we check the TV board updates.
// Run: node tools/test-e2e.js        (skips if Chrome/Edge isn't installed)
'use strict';
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');
const assert = require('assert');

let puppeteer;
try { puppeteer = require('puppeteer-core'); } catch (e) { console.log('E2E skipped: run `npm install` in tools/ first'); process.exit(0); }

const CHROME = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  path.join(process.env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe'),
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
].find(p => { try { return fs.statSync(p).isFile(); } catch (e) { return false; } });
if (!CHROME) { console.log('E2E skipped: no Chrome/Edge found'); process.exit(0); }

const PORT = 9100 + Math.floor(Math.random() * 800);
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-e2e-'));
const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-e2e-chrome-'));
const SHOTS = path.join(__dirname, 'e2e-shots');
fs.mkdirSync(SHOTS, { recursive: true });

// SS_SERVER=python runs the same test against the Python fallback server
const WHICH = ['python', 'powershell'].indexOf(process.env.SS_SERVER) >= 0 ? process.env.SS_SERVER : 'node';
const ENV = Object.assign({}, process.env, { SS_DATA_DIR: DATA });
const server = WHICH === 'python'
  ? spawn('python', ['-u', path.join(__dirname, '..', 'server.py'), '--port', String(PORT)], { env: ENV, stdio: ['ignore', 'pipe', 'pipe'] })
  : WHICH === 'powershell'
    ? spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, '..', 'server.ps1'), '-Port', String(PORT)], { env: ENV, stdio: ['ignore', 'pipe', 'pipe'] })
    : spawn(process.execPath, [path.join(__dirname, '..', 'server.js'), '--port', String(PORT)], { env: ENV, stdio: ['ignore', 'pipe', 'pipe'] });
let port = PORT;
server.stdout.on('data', d => { const m = /localhost:(\d+)/.exec(String(d)); if (m) port = Number(m[1]); });
let browser = null;
const cleanup = () => {
  try {
    if (process.platform === 'win32') require('child_process').execSync('taskkill /PID ' + server.pid + ' /T /F', { stdio: 'ignore' });
    else server.kill();
  } catch (e) { /* already gone */ }
  try { fs.rmSync(DATA, { recursive: true, force: true }); } catch (e) { /* ignore */ }
};
process.on('exit', cleanup);

const getJSON = p => new Promise((res, rej) => http.get({ host: '127.0.0.1', port, path: p }, r => {
  let b = ''; r.on('data', c => { b += c; }); r.on('end', () => { try { res(JSON.parse(b)); } catch (e) { rej(e); } });
}).on('error', rej));
const wait = ms => new Promise(r => setTimeout(r, ms));

async function waitFor(page, fn, arg, label, timeout) {
  try { await page.waitForFunction(fn, { timeout: timeout || 6000, polling: 60 }, arg); }
  catch (e) { throw new Error('Timed out waiting for: ' + label); }
}
async function tap(page, sel, label) {
  await waitFor(page, s => { const el = document.querySelector(s); return el && !el.disabled; }, sel, 'button ' + (label || sel));
  await page.evaluate(s => document.querySelector(s).click(), sel);
  await wait(420);   // human pace: the host ignores identical taps within 350 ms
}
const boardState = board => board.evaluate(() => window.SSDisplay.engine.state);

let passed = 0;
async function step(name, fn) {
  try { await fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.log('  ✗ ' + name + '\n    ' + String(e.message || e).split('\n')[0]); process.exitCode = 1; throw e; }
}

(async () => {
  console.log('End-to-end tests (' + WHICH + ' server, ' + path.basename(CHROME) + ', headless)');
  let info = null;
  for (let i = 0; i < 50 && !info; i++) { try { info = await getJSON('/api/info'); } catch (e) { await wait(150); } }
  if (!info) throw new Error('server did not start');
  browser = await puppeteer.launch({
    executablePath: CHROME, headless: true, userDataDir: PROFILE,
    args: ['--autoplay-policy=no-user-gesture-required', '--no-first-run', '--no-default-browser-check', '--mute-audio']
  });
  const errors = [];
  const watch = (page, name) => {
    page.on('pageerror', e => errors.push(name + ': ' + e.message));
    page.on('console', m => { if (m.type() === 'error' && !/favicon|ERR_|404/.test(m.text())) errors.push(name + ' console: ' + m.text()); });
  };
  const board = await browser.newPage();
  watch(board, 'board');
  await board.setViewport({ width: 1920, height: 1080 });
  await board.goto('http://localhost:' + port + '/', { waitUntil: 'load' });
  const host = await browser.newPage();
  watch(host, 'host');
  await host.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  // a different origin from the board, so messages must go through the server
  await host.goto('http://127.0.0.1:' + port + '/host?k=' + info.key, { waitUntil: 'load' });
  await board.bringToFront();   // the TV is the visible window (animation frames only run there)

  try {
    await step('board shows the lobby with a QR code', async () => {
      await waitFor(board, () => document.querySelector('#scr-lobby.active') && document.querySelector('#qrBox svg'), null, 'lobby + QR');
    });

    await step('phone connects and shows the setup screen', async () => {
      await waitFor(host, () => document.getElementById('cover').hidden && document.querySelector('[data-c=start]'), null, 'host setup');
    });

    await step('renaming a team on the phone updates the TV', async () => {
      await host.evaluate(() => { const i = document.getElementById('t0'); i.value = 'Eagles'; i.dispatchEvent(new Event('change', { bubbles: true })); });
      await waitFor(board, () => /Eagles/.test(document.getElementById('lobbyTeam0').textContent), null, 'team name on TV');
    });

    await step('Quick preset → 3 rounds', async () => {
      await tap(host, '[data-preset=quick]');
      await waitFor(board, () => window.SSDisplay.engine.state.settings.rounds === 3, null, 'rounds = 3');
    });

    await step('start → round intro → question on the board', async () => {
      await tap(host, '[data-c=start]');
      await waitFor(board, () => document.querySelector('#scr-intro.active'), null, 'intro screen');
      await tap(host, '[data-c=show]');
      await waitFor(board, () => document.querySelector('#scr-board.active'), null, 'board screen');
      const s = await boardState(board);
      const hostQ = await host.evaluate(() => document.querySelector('.qbox').textContent);
      assert.ok(hostQ.indexOf(s.round.q) === 0, 'phone shows the same question');
      await board.screenshot({ path: path.join(SHOTS, '01-board.png') });
    });

    await step('face-off: buzz, answer, play', async () => {
      await tap(host, '[data-c=buzz][data-team="0"]');
      await tap(host, '[data-c=reveal][data-i="1"]');
      await waitFor(board, () => document.querySelectorAll('.tile.shown').length === 1, null, 'one tile flipped');
      await tap(host, '[data-c=wrong]');            // other team misses → team 1 wins the face-off
      await waitFor(host, () => document.querySelector('[data-c=decide][data-play="1"]'), null, 'play/pass buttons');
      await tap(host, '[data-c=decide][data-play="1"]');
      await waitFor(board, () => window.SSDisplay.engine.state.round.phase === 'play', null, 'play phase');
      const s = await boardState(board);
      assert.strictEqual(s.round.phase, 'play');
      assert.strictEqual(s.round.control, 0);
    });

    await step('a double tap on ✕ only counts one strike', async () => {
      await waitFor(host, () => document.querySelector('[data-c=wrong]'), null, 'strike button');
      await host.evaluate(() => { const b = document.querySelector('[data-c=wrong]'); b.click(); b.click(); });
      await wait(900);
      assert.strictEqual((await boardState(board)).round.strikes, 1);
    });

    await step('three strikes → steal fails → points to the playing team', async () => {
      await tap(host, '[data-c=wrong]'); await wait(300);
      await tap(host, '[data-c=wrong]');
      await waitFor(board, () => window.SSDisplay.engine.state.round.phase === 'steal', null, 'steal phase');
      await waitFor(board, () => document.querySelectorAll('#strikes span.on').length === 3, null, 'three strike boxes lit');
      await tap(host, '[data-c=wrong]');
      await waitFor(board, () => window.SSDisplay.engine.state.round.phase === 'done', null, 'round done');
      const s = await boardState(board);
      assert.ok(s.teams[0].score > 0, 'team 1 scored');
      await waitFor(board, () => Number(document.querySelector('#team0 .tc-score').textContent) > 0, null, 'score on TV', 4000);
    });

    await step('undo from the phone restores the round', async () => {
      const before = (await boardState(board)).teams[0].score;
      await tap(host, '[data-c=undo]');
      await waitFor(board, () => window.SSDisplay.engine.state.round.phase === 'steal', null, 'back to steal');
      assert.strictEqual((await boardState(board)).teams[0].score, 0);
      await tap(host, '[data-c=reveal][data-i="0"]');   // this time the steal succeeds
      await waitFor(board, () => window.SSDisplay.engine.state.round.phase === 'done', null, 'round done');
      const s = await boardState(board);
      assert.ok(s.teams[1].score > 0 && s.round.why === 'steal', 'team 2 stole (before: ' + before + ')');
    });

    await step('Arabic subtitles from the phone → Arabic under the answers on the TV and the phone', async () => {
      await tap(host, '[data-c=revealAll]');
      const toggleArabic = async () => {
        await tap(host, '[data-ui=menu]');
        await tap(host, '#sheet [data-tg=arabic]');
        await tap(host, '#sheet [data-ui=close]');
      };
      await toggleArabic();
      await waitFor(board, () => window.SSDisplay.engine.state.settings.arabic === true, null, 'Arabic setting on');
      await waitFor(board, () => {
        const tiles = [...document.querySelectorAll('.tile.shown')].filter(t => /[a-z]/i.test(t.querySelector('.ans-text').textContent));
        return tiles.length > 0 && tiles.every(t => t.classList.contains('has-ar') && /[؀-ۿ]/.test(t.querySelector('.ans-ar').textContent));
      }, null, 'Arabic under every lettered answer on the TV');
      await waitFor(host, () => document.querySelectorAll('.ans .tx small.ar').length >= 3, null, 'Arabic on the phone');
      await board.screenshot({ path: path.join(SHOTS, '01b-arabic.png') });
      await toggleArabic();                                  // back off for the rest of the run
      await waitFor(board, () => !document.querySelector('.tile.has-ar'), null, 'Arabic off again');
    });

    await step('countdown: phone starts a 10s timer, TV shows it', async () => {
      await tap(host, '[data-c=next]');
      await tap(host, '[data-c=show]');
      await tap(host, '[data-c=clock][data-sec="10"]');
      await waitFor(board, () => !document.getElementById('clock').hidden, null, 'clock visible');
      await wait(1300);
      const left = await board.evaluate(() => Number(document.getElementById('clockNum').textContent));
      assert.ok(left <= 9 && left >= 7, 'clock counting down (' + left + ')');
    });

    await step('question picker swaps the question', async () => {
      // only possible before reveals: go via the menu
      await tap(host, '[data-ui=menu]');
      await tap(host, '#sheet [data-ui=picker]');
      await waitFor(host, () => document.querySelectorAll('.pq[data-ui=pick]').length > 5, null, 'picker list');
      const pick = await host.evaluate(() => { const b = document.querySelector('.pq[data-ui=pick]'); return b.querySelector('b').textContent; });
      await tap(host, '.pq[data-ui=pick]');
      await waitFor(board, q => document.getElementById('qText').textContent === q, pick, 'picked question on TV');
    });

    await step('clear the board to win rounds 2 and 3', async () => {
      for (let round = 2; round <= 3; round++) {
        if (round === 3) { await tap(host, '[data-c=next]'); await tap(host, '[data-c=show]'); }
        await tap(host, '[data-c=buzz][data-team="0"]');
        await tap(host, '[data-c=reveal][data-i="0"]');
        await tap(host, '[data-c=decide][data-play="1"]');
        const n = (await boardState(board)).round.answers.length;
        for (let i = 1; i < n; i++) await tap(host, '[data-c=reveal][data-i="' + i + '"]');
        await waitFor(board, () => window.SSDisplay.engine.state.round.phase === 'done', null, 'round ' + round + ' done');
      }
    });

    await step('Lightning Round: answers, duplicate buzz, reveal, win or lose', async () => {
      await tap(host, '[data-c=next]');
      await waitFor(board, () => document.querySelector('#scr-lightning.active'), null, 'lightning screen');
      await tap(host, '[data-c=lnTimer][data-act=start]');
      for (let q = 0; q < 5; q++) await tap(host, '.ln-q.cur [data-c=lnAnswer][data-i="0"]', 'P1 answer ' + (q + 1));
      for (let i = 0; i < 5; i++) await tap(host, '[data-c=lnReveal]');
      await waitFor(board, () => document.querySelectorAll('#lnCol0 .ln-row.shown').length === 5, null, 'P1 rows shown');
      const s = await boardState(board);
      if (!s.ln.done) {
        await tap(host, '[data-c=lnNext]');
        await tap(host, '[data-c=lnTimer][data-act=start]');
        // same answer as player 1 → duplicate buzzer, not recorded
        await host.evaluate(() => document.querySelector('.ln-q.cur [data-c=lnAnswer].taken').click());
        await wait(400);
        assert.strictEqual((await boardState(board)).ln.entries[1][0].i, null, 'duplicate rejected');
        for (let q = 0; q < 5; q++) await tap(host, '.ln-q.cur [data-c=lnAnswer]:not(.taken)', 'P2 answer ' + (q + 1));
        for (let i = 0; i < 5; i++) await tap(host, '[data-c=lnReveal]');
      }
      await waitFor(board, () => window.SSDisplay.engine.state.ln.done, null, 'lightning done');
      await wait(1300);
      await board.screenshot({ path: path.join(SHOTS, '02-lightning.png') });
    });

    await step('winner screen with round summary, recorded in history', async () => {
      await tap(host, '[data-c=next]');
      await waitFor(board, () => document.querySelector('#scr-final.active') && document.querySelectorAll('#finRounds span').length === 3, null, 'final + 3 round chips');
      const games = await board.evaluate(() => window.SSDisplay.engine.games.length);
      assert.strictEqual(games, 1);
      await wait(1200);
      await board.screenshot({ path: path.join(SHOTS, '03-final.png') });
    });

    await step('phone buzzer: first buzz wins the face-off', async () => {
      await tap(host, '[data-c=start]');
      await tap(host, '[data-c=show]');
      await board.evaluate(() => window.SSDisplay.engine.dispatch({ c: 'settings', settings: { phoneBuzzers: true } }));
      const buzz = await browser.newPage();
      watch(buzz, 'buzzer');
      await buzz.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
      await buzz.goto('http://127.0.0.1:' + port + '/buzz?k=' + info.key, { waitUntil: 'load' });
      await waitFor(buzz, () => !document.getElementById('pick').hidden, null, 'team picker');
      await buzz.evaluate(() => document.querySelector('[data-team="1"]').click());
      await waitFor(buzz, () => document.getElementById('big').classList.contains('live'), null, 'buzzer live');
      await buzz.evaluate(() => document.getElementById('big').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
      await waitFor(board, () => window.SSDisplay.engine.state.round.faceoff.first === 1, null, 'team 2 buzzed first');
      await waitFor(buzz, () => document.getElementById('big').classList.contains('won'), null, '"You\'re first!" on the buzzer');
      const leaked = await buzz.evaluate(() => JSON.stringify(window.__lastState || '').includes('pts'));
      assert.ok(!leaked);
      await buzz.close();
    });

    await step('no JavaScript errors on any page', async () => {
      assert.deepStrictEqual(errors, []);
    });
  } catch (e) {
    try { await board.screenshot({ path: path.join(SHOTS, 'failure-board.png') }); await host.screenshot({ path: path.join(SHOTS, 'failure-host.png') }); } catch (err) { /* ignore */ }
  }
  console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}` + (errors.length ? '\nPage errors:\n  ' + errors.join('\n  ') : ''));
  await browser.close();
  try { fs.rmSync(PROFILE, { recursive: true, force: true }); } catch (e) { /* chrome may still hold files */ }
  cleanup();
})().catch(async e => { console.error(e); process.exitCode = 1; try { if (browser) await browser.close(); } catch (err) { /* ignore */ } cleanup(); });
