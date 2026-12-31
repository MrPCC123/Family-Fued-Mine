// Online mode test: the board and an iPhone-sized host in two separate browsers (nothing shared),
// connected only over the internet, play a round; then the phone and the TV each reload.
// Run: node tools/test-online.js                      (local files, real public relays)
//      SS_URL=https://…/ node tools/test-online.js    (the published game)
'use strict';
const http = require('http'), fs = require('fs'), path = require('path'), assert = require('assert');
const H = require('./harness');
const puppeteer = require('puppeteer-core');
const APP = path.join(H.ROOT, 'app');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.mp4': 'video/mp4' };
let passed = 0;
async function test(name, fn) { const t = Date.now(); await fn(); passed++; console.log('  ✓ ' + name + ' (' + ((Date.now() - t) / 1000).toFixed(1) + ' s)'); }

(async () => {
  let base = process.env.SS_URL, srv = null;
  const q = [];
  if (!base) {                                               // like GitHub Pages: files only, no game server
    srv = http.createServer((rq, rs) => {
      const f = path.join(APP, decodeURIComponent(rq.url.split('?')[0]).replace(/\/$/, '/index.html'));
      if (!f.startsWith(APP) || !fs.existsSync(f)) { rs.writeHead(404); rs.end('Not found'); return; }
      rs.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(rs);
    });
    await new Promise(r => srv.listen(0, '127.0.0.1', r));
    base = 'http://localhost:' + srv.address().port + '/';
    q.push('online=1');
  }
  const url = base + (q.length ? '?' + q.join('&') : '');
  console.log('Online test: ' + url);
  const A = await H.launchBrowser(puppeteer), B = await H.launchBrowser(puppeteer), errors = [];
  try {
    const board = await A.newPage(); H.watchErrors(board, 'board', errors);
    await board.setViewport({ width: 1280, height: 720 });
    await board.goto(url);
    const phone = await B.newPage(); H.watchErrors(phone, 'phone', errors);
    await phone.setViewport({ width: 390, height: 664, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    const tv = () => board.evaluate(() => { const s = SSDisplay.engine.state; return { rev: s.rev, screen: s.screen, phase: s.round && s.round.phase, step: s.round && s.round.faceoff.step, strikes: s.round && s.round.strikes, shown: s.round && s.round.answers.map(a => a.shown) }; });
    const synced = label => H.waitFor(phone, rev => window.SSHost && SSHost.state && SSHost.state.rev >= rev && !SSHost.busy, tvRev, label, 12000);
    let tvRev = 0;
    const tap = async (sel, label) => { await phone.waitForSelector(sel, { timeout: 8000 }); await phone.evaluate(s => document.querySelector(s).click(), sel); await H.wait(60); await H.waitFor(phone, () => !SSHost.busy, null, label, 12000); tvRev = (await tv()).rev; await synced(label); };

    let link;
    await test('the TV shows a QR code with an online host link', async () => {
      await H.waitFor(board, () => document.querySelector('#qrBox svg'), null, 'QR code', 8000);
      const png = await (await board.$('#qrBox svg')).screenshot({ encoding: 'base64' });
      await board.addScriptTag({ path: require.resolve('jsqr') });
      link = await board.evaluate(async b64 => {
        const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode();
        const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
        const x = c.getContext('2d'); x.drawImage(img, 0, 0);
        const d = x.getImageData(0, 0, c.width, c.height), r = jsQR(d.data, c.width, c.height);
        return r && r.data;
      }, png);
      assert.ok(link && link.indexOf(base + 'host.html') === 0 && /#r=.+&k=.+/.test(link), 'QR code reads: ' + link);
      fs.mkdirSync(path.join(__dirname, 'e2e-shots'), { recursive: true });
      await board.screenshot({ path: path.join(__dirname, 'e2e-shots', 'online-lobby.png') });
    });
    await test('the phone opens the link and connects', async () => {
      await phone.goto(link);
      await H.waitFor(phone, () => window.SSHost && SSHost.state && document.getElementById('cover').hidden, null, 'phone connected', 25000);
      await H.waitFor(board, () => /Host connected/.test(document.getElementById('qrStatus').textContent), null, 'TV says host connected', 8000);
      await phone.screenshot({ path: path.join(__dirname, 'e2e-shots', 'online-phone.png') });
    });
    await test('start, face-off, answers and ✕ from the phone', async () => {
      await phone.evaluate(() => SSHost.link.send('cmd', { cmd: { c: 'start', to: SSHost.active } }));
      await H.waitFor(phone, () => SSHost.state.screen === 'intro', null, 'round intro on the phone', 10000);
      await tap('[data-c="show"]', 'show the question');
      assert.strictEqual((await tv()).screen, 'board');
      await tap('[data-c="buzz"][data-team="0"]', 'team A tapped first');
      assert.strictEqual((await tv()).step, 'answer');
      await tap('[data-c="reveal"][data-i="0"]', 'top answer');
      await tap('[data-c="decide"][data-play="1"]', 'play');
      assert.strictEqual((await tv()).phase, 'play');
      const t0 = Date.now();
      await tap('#foot [data-c="wrong"]', 'a ✕');
      console.log('    one tap, phone → TV → confirmed: ' + (Date.now() - t0) + ' ms');
      assert.strictEqual((await tv()).strikes, 1);
      const a = (await tv()).shown, b = await phone.evaluate(() => SSHost.state.round.answers.map(x => x.shown));
      assert.deepStrictEqual(a, b);
    });
    await test('the phone reloads and picks up where it was', async () => {
      await phone.reload();
      await H.waitFor(phone, () => window.SSHost && SSHost.state && SSHost.state.round && SSHost.state.round.strikes === 1, null, 'phone back', 25000);
    });
    await test('the TV reloads and the same phone finds it again', async () => {
      await board.reload();
      const id = await board.evaluate(() => SSDisplay.board.id);
      await H.waitFor(phone, x => SSHost.active === x, id, 'phone follows the reloaded board', 30000);
      await tap('#foot [data-c="wrong"]', 'a ✕ after the reload');
      assert.strictEqual((await tv()).strikes, 2);
    });
    await test('Take turns: a whole round with no face-off', async () => {
      const send = cmd => phone.evaluate(c => SSHost.link.send('cmd', { cmd: Object.assign(c, { to: SSHost.active }) }), cmd);
      await send({ c: 'settings', settings: { starts: 'turns' } });
      await H.waitFor(phone, () => SSHost.state.settings.starts === 'turns', null, 'take turns switched on', 8000);
      await send({ c: 'start' });
      await H.waitFor(phone, () => SSHost.state.screen === 'intro', null, 'new game', 8000);
      await tap('[data-c="show"]', 'show the question');
      assert.strictEqual((await tv()).phase, 'play', 'the first team should be answering straight away');
      await tap('[data-c="reveal"][data-i="0"]', 'an answer');
      await tap('[data-c="reveal"][data-i="1"]', 'another answer');
      for (let i = 1; i <= 3; i++) {
        await tap('#foot [data-c="wrong"]', '✕ ' + i);
        assert.strictEqual((await tv()).strikes, i, '✕ number ' + i + ' did not count');
        await H.wait(1000);                                  // a person's pace: faster repeats are ignored as double taps
      }
      assert.strictEqual((await tv()).phase, 'steal');
      await tap('#foot [data-c="wrong"]', 'steal fails');
      assert.strictEqual((await tv()).phase, 'done');
      await tap('[data-c="next"]', 'next round');
      assert.strictEqual((await tv()).screen, 'intro');
    });
    console.log('  relay used: ' + await phone.evaluate(() => SSHost.link.online.via.relay.url));
    assert.deepStrictEqual(errors, []);
    console.log('\n' + passed + ' passed');
  } catch (e) { console.log('  ✗ ' + (e.stack || e)); errors.forEach(x => console.log('    ' + x)); process.exitCode = 1; }
  await Promise.all([A.closeSafely(), B.closeSafely()]);
  if (srv) srv.close();
  process.exit(process.exitCode || 0);
})();
