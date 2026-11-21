// Integration test for server.js: relay, presence, auth, polling, custom-questions file.
// Run: node tools/test-server.js   (uses a temp data folder — never touches .runtime/)
'use strict';
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');
const assert = require('assert');

const PORT = 8000 + Math.floor(Math.random() * 900);
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-test-'));
const server = spawn(process.execPath, [path.join(__dirname, '..', 'server.js'), '--port', String(PORT)], {
  env: Object.assign({}, process.env, { SS_DATA_DIR: DATA }), stdio: ['ignore', 'pipe', 'pipe']
});
let port = PORT;
process.on('exit', () => { try { server.kill(); } catch (e) { /* already gone */ } });
server.stdout.on('data', d => { const m = /localhost:(\d+)/.exec(String(d)); if (m) port = Number(m[1]); });

const req = (method, p, body) => new Promise((resolve, reject) => {
  const data = body == null ? null : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
  const r = http.request({ host: '127.0.0.1', port, path: p, method, headers: data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {} }, res => {
    let out = ''; res.on('data', c => { out += c; });
    res.on('end', () => { let j = null; try { j = JSON.parse(out); } catch (e) { /* text */ } resolve({ status: res.statusCode, json: j, text: out, type: res.headers['content-type'] }); });
  });
  r.on('error', reject);
  if (data) r.write(data);
  r.end();
});

function sse(p) {
  const events = [];
  const r = http.get({ host: '127.0.0.1', port, path: p }, res => {
    events.status = res.statusCode;
    let buf = '';
    res.on('data', c => {
      buf += c;
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const chunk = buf.slice(0, i); buf = buf.slice(i + 2);
        const line = chunk.split('\n').find(l => l.startsWith('data: '));
        if (line) { try { events.push(JSON.parse(line.slice(6))); } catch (e) { /* ignore */ } }
      }
    });
  });
  events.close = () => r.destroy();
  return events;
}
const wait = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms) => { const t0 = Date.now(); while (Date.now() - t0 < (ms || 3000)) { if (fn()) return true; await wait(40); } return false; };

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.log('  ✗ ' + name + '\n    ' + String(e.stack || e).split('\n').slice(0, 3).join('\n    ')); process.exitCode = 1; }
}

(async () => {
  console.log('Server tests');
  await until(() => false, 900);   // give the server a moment to start
  let key;

  await test('serves the board, host and buzzer pages', async () => {
    for (const p of ['/', '/host', '/buzz', '/js/questions.js']) {
      const r = await req('GET', p);
      assert.strictEqual(r.status, 200, p);
    }
    assert.strictEqual((await req('GET', '/../server.js')).status !== 200, true, 'no path traversal');
  });

  await test('info gives the key and phone URL to the laptop', async () => {
    const r = await req('GET', '/api/info');
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.server, 'node');
    assert.ok(/^[a-z0-9]{6,12}$/.test(r.json.key));
    key = r.json.key;
    if (r.json.addresses.length) assert.ok(r.json.hostUrls[0].includes('/host?k=' + key));
  });

  await test('wrong key is rejected', async () => {
    assert.strictEqual((await req('GET', '/api/poll?role=host&k=nope&since=-1')).status, 403);
    assert.strictEqual((await req('POST', '/api/send?role=host&k=nope', { type: 'cmd' })).status, 403);
  });

  await test('relay: board state reaches phones, host commands reach the board', async () => {
    const display = sse('/api/stream?role=display&k=');
    const host = sse('/api/stream?role=host&k=' + key);
    await until(() => display.status && host.status);
    assert.strictEqual(display.status, 200);
    await req('POST', '/api/send?role=display&k=', { type: 'state', id: 's1', state: { screen: 'lobby', name: 'نسور' } });
    assert.ok(await until(() => host.some(m => m.type === 'state' && m.id === 's1')), 'host got state');
    assert.strictEqual(host.find(m => m.id === 's1').state.name, 'نسور', 'UTF-8 intact');
    await req('POST', '/api/send?role=host&k=' + key, { type: 'cmd', id: 'c1', cmd: { c: 'start' } });
    assert.ok(await until(() => display.some(m => m.type === 'cmd' && m.id === 'c1')), 'board got command');
    assert.ok(display.find(m => m.id === 'c1').serverTime > 0);
    assert.ok(!host.some(m => m.id === 'c1'), 'host does not get its own commands');
    assert.ok(await until(() => display.some(m => m.type === 'presence' && m.host >= 1)), 'presence counts the host');
    // a phone that connects later gets the latest board state straight away
    const late = sse('/api/stream?role=host&k=' + key);
    assert.ok(await until(() => late.some(m => m.id === 's1')), 'late phone got cached state');
    display.close(); host.close(); late.close();
  });

  await test('player buzzers get a slim state without the answers', async () => {
    const buzzer = sse('/api/stream?role=buzzer&k=' + key);
    await until(() => buzzer.status);
    await req('POST', '/api/send?role=display&k=', {
      type: 'state', id: 's3',
      state: { screen: 'board', settings: { phoneBuzzers: true }, teams: [{ name: 'A', score: 5 }, { name: 'B', score: 0 }],
        round: { phase: 'faceoff', faceoff: { step: 'buzz', first: null }, answers: [{ text: 'SECRET', pts: 40 }] } }
    });
    assert.ok(await until(() => buzzer.some(m => m.id === 's3')));
    const m = buzzer.find(x => x.id === 's3');
    assert.ok(!JSON.stringify(m).includes('SECRET'), 'answers must not reach buzzers');
    assert.strictEqual(m.state.round.faceoff.step, 'buzz');
    assert.strictEqual(m.state.settings.phoneBuzzers, true);
    buzzer.close();
  });

  await test('polling fallback returns messages since a sequence number', async () => {
    const first = await req('GET', '/api/poll?role=host&k=' + key + '&id=p1&since=-1');
    assert.strictEqual(first.status, 200);
    const seq = first.json.seq;
    await req('POST', '/api/send?role=display&k=', { type: 'state', id: 's2', state: { screen: 'board' } });
    const next = await req('GET', '/api/poll?role=host&k=' + key + '&id=p1&since=' + seq);
    assert.ok(next.json.msgs.some(m => m.id === 's2'));
  });

  await test('family questions are saved to and read from the data folder', async () => {
    const list = [{ id: 'c-1', q: 'Name something Teta cooks', a: [['Maqluba', 36], ['Musakhan', 24]] }];
    const put = await req('POST', '/api/custom?role=display&k=', list);
    assert.strictEqual(put.status, 200);
    assert.ok(fs.existsSync(path.join(DATA, 'custom-questions.json')));
    const got = await req('GET', '/api/custom');
    assert.deepStrictEqual(got.json, list);
    assert.strictEqual((await req('POST', '/api/custom?role=display&k=', { not: 'a list' })).status, 400);
  });

  await test('played questions + finished games are kept in the data folder', async () => {
    assert.deepStrictEqual((await req('GET', '/api/history')).json, {}, 'empty at first');
    const hist = { v: 1, used: ['w-beach', 'f-pizza'], games: [{ id: 1, at: 2, teams: ['A', 'B'], scores: [10, 5], winner: 0 }] };
    assert.strictEqual((await req('POST', '/api/history?role=display&k=', hist)).status, 200);
    assert.ok(fs.existsSync(path.join(DATA, 'history.json')));
    assert.deepStrictEqual((await req('GET', '/api/history')).json, hist);
    assert.strictEqual((await req('POST', '/api/history?role=display&k=', ['a list'])).status, 400);
  });

  console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`);
  server.kill();
  try { fs.rmSync(DATA, { recursive: true, force: true }); } catch (e) { /* ignore */ }
})();
