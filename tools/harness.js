// Shared test harness: start a real game server (Node, Python or PowerShell) on a spare
// port with a temporary data folder, and open the TV board and phone host in headless Chrome.
'use strict';
const { spawn, execSync } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');

const ROOT = process.env.SS_ROOT ? path.resolve(process.env.SS_ROOT) : path.join(__dirname, '..');   // SS_ROOT: test another copy of the game
const wait = ms => new Promise(r => setTimeout(r, ms));

const CHROME = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  path.join(process.env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe'),
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
].find(p => { try { return fs.statSync(p).isFile(); } catch (e) { return false; } });

/** SS_SERVER=python|powershell picks the server; Node is the default. */
function whichServer() {
  return ['python', 'powershell'].indexOf(process.env.SS_SERVER) >= 0 ? process.env.SS_SERVER : 'node';
}

async function startServer(which) {
  const want = 9100 + Math.floor(Math.random() * 800);
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-test-'));
  const env = Object.assign({}, process.env, { SS_DATA_DIR: data });
  const opts = { env: env, stdio: ['ignore', 'pipe', 'pipe'] };
  const child = which === 'python'
    ? spawn('python', ['-u', path.join(ROOT, 'server.py'), '--port', String(want)], opts)
    : which === 'powershell'
      ? spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(ROOT, 'server.ps1'), '-Port', String(want)], opts)
      : spawn(process.execPath, [path.join(ROOT, 'server.js'), '--port', String(want)], opts);
  let port = want;
  child.stdout.on('data', d => { const m = /localhost:(\d+)/.exec(String(d)); if (m) port = Number(m[1]); });
  child.stderr.on('data', () => { /* quiet */ });
  const getJSON = p => new Promise((res, rej) => http.get({ host: '127.0.0.1', port: port, path: p }, r => {
    let b = ''; r.on('data', c => { b += c; }); r.on('end', () => { try { res(JSON.parse(b)); } catch (e) { rej(e); } });
  }).on('error', rej));
  let info = null;
  for (let i = 0; i < 130 && !info; i++) { try { info = await getJSON('/api/info'); } catch (e) { await wait(150); } }   // PowerShell can take ~10 s
  const stop = () => {
    try {
      if (process.platform === 'win32') execSync('taskkill /PID ' + child.pid + ' /T /F', { stdio: 'ignore' });
      else child.kill();
    } catch (e) { /* already gone */ }
    try { fs.rmSync(data, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  };
  if (!info) { stop(); throw new Error(which + ' server did not start'); }
  return { which: which, info: info, get port() { return port; }, stop: stop };
}

async function launchBrowser(puppeteer) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-test-chrome-'));
  const browser = await puppeteer.launch({
    executablePath: CHROME, headless: true, userDataDir: profile,
    args: ['--autoplay-policy=no-user-gesture-required', '--no-first-run', '--no-default-browser-check', '--mute-audio']
  });
  // closing headless Chrome can hang: give it 3 s, then make sure it's gone
  browser.closeSafely = async () => {
    await Promise.race([browser.close().catch(() => {}), wait(3000)]);
    try { const p = browser.process(); if (p && !p.killed) p.kill(); } catch (e) { /* gone */ }
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) { /* in use: temp folder */ }
  };
  return browser;
}

/** Collect page errors (anything that would break the controller on a real phone). */
function watchErrors(page, name, errors) {
  page.on('pageerror', e => errors.push(name + ': ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !/favicon|ERR_|404|net::/.test(m.text())) errors.push(name + ' console: ' + m.text()); });
}

async function waitFor(page, fn, arg, label, timeout) {
  try { await page.waitForFunction(fn, { timeout: timeout || 6000, polling: 50 }, arg); }
  catch (e) { throw new Error('Timed out waiting for: ' + label); }
}

module.exports = { ROOT, CHROME, wait, whichServer, startServer, launchBrowser, watchErrors, waitFor };
