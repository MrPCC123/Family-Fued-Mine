#!/usr/bin/env node
/*
 * Survey Showdown — local game server (zero dependencies, Node 14+)
 * ------------------------------------------------------------------
 * Serves the TV board (/) and the phone host controller (/host) and relays
 * messages between them over Server-Sent Events. Everything stays on your
 * local Wi-Fi — nothing is sent to the internet.
 *
 *   node server.js            start on port 8090 (or the next free port)
 *   node server.js --open     ...and open the board in the default browser
 *   node server.js --port 9000
 *
 * Protocol (shared with server.py / server.ps1):
 *   GET  /api/info                         -> { key, port, addresses[], hostUrls[] }
 *   GET  /api/stream?role=R&k=KEY          -> SSE stream of messages for role R
 *   GET  /api/poll?role=R&k=KEY&since=N    -> { seq, msgs[] }  (polling fallback)
 *   POST /api/send?role=R&k=KEY  {msg}     -> relays msg to the other roles
 * Roles: "display" (the TV board), "host" (phone controller), "buzzer" (player phones)
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { exec, spawn } = require('child_process');

const APP_DIR = path.join(__dirname, 'app');
const DATA_DIR = process.env.SS_DATA_DIR || path.join(__dirname, '.runtime');   // override for tests
const args = process.argv.slice(2);
const argVal = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};
const START_PORT = parseInt(argVal('--port', process.env.PORT || '8090'), 10);
const OPEN_BROWSER = args.includes('--open');

/* ---------- host key (kept between restarts so phones can reconnect) ---------- */
function loadKey() {
  const file = path.join(DATA_DIR, 'host-key.txt');
  try { fs.mkdirSync(DATA_DIR, { recursive: true }); } catch (e) { /* ignore */ }
  try {
    const k = fs.readFileSync(file, 'utf8').trim();
    if (/^[a-z0-9]{6,12}$/.test(k)) return k;
  } catch (e) { /* first run */ }
  const k = crypto.randomBytes(4).toString('hex').slice(0, 6);
  try { fs.writeFileSync(file, k); } catch (e) { /* read-only folder is fine */ }
  return k;
}
const KEY = loadKey();

/* ---------- network helpers ---------- */
function lanAddresses() {
  const out = [];
  const ifs = os.networkInterfaces();
  for (const [name, list] of Object.entries(ifs)) {
    for (const a of list || []) {
      const fam = typeof a.family === 'string' ? a.family : (a.family === 4 ? 'IPv4' : 'IPv6');
      if (a.internal || fam !== 'IPv4' || a.address.startsWith('169.254.')) continue;
      const virtual = /(vethernet|virtualbox|vmware|hyper-v|wsl|docker|vbox|tailscale|zerotier|bluetooth|loopback|vpn)/i.test(name);
      const priv = /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address);
      const wifi = /(wi-?fi|wlan|wireless)/i.test(name);
      out.push({ name, address: a.address, score: (virtual ? 0 : 4) + (priv ? 2 : 0) + (wifi ? 1 : 0) });
    }
  }
  out.sort((a, b) => b.score - a.score);
  return out;
}
const ownAddresses = () => new Set(['127.0.0.1', '::1', ...lanAddresses().map(a => a.address)]);
function isLocalRequest(req) {
  const ra = (req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  return ownAddresses().has(ra);
}

/* ---------- message relay ---------- */
const ROLES = new Set(['display', 'host', 'buzzer']);
const clients = new Set();           // { res, role }
let lastState = null;                // latest {type:'state'} message from the board
let seq = 0;
const backlog = [];                  // [{seq, to:Set(roles), msg}] for polling clients
const BACKLOG_MAX = 400;

function counts() {
  const c = { display: 0, host: 0, buzzer: 0 };
  for (const cl of clients) c[cl.role]++;
  for (const p of pollers.values()) if (Date.now() - p.seen < 6000) c[p.role]++;
  return c;
}
const pollers = new Map();           // id -> {role, seen}

function sseWrite(res, obj) {
  try { res.write('data: ' + JSON.stringify(obj) + '\n\n'); } catch (e) { /* closed */ }
}
/** Player buzzers only need to know when to light up — never send them the answers. */
function forRole(role, msg) {
  if (role !== 'buzzer' || !msg || msg.type !== 'state' || !msg.state) return msg;
  const s = msg.state, r = s.round;
  return {
    type: 'state', id: msg.id, from: msg.from,
    state: {
      screen: s.screen,
      settings: { phoneBuzzers: !!(s.settings && s.settings.phoneBuzzers) },
      teams: (s.teams || []).map(t => ({ name: t.name })),
      round: r ? { phase: r.phase, faceoff: { step: r.faceoff.step, first: r.faceoff.first } } : null
    }
  };
}
function deliver(toRoles, msg, exceptRes) {
  seq++;
  backlog.push({ seq, to: toRoles, msg });
  if (backlog.length > BACKLOG_MAX) backlog.shift();
  for (const cl of clients) if (toRoles.has(cl.role) && cl.res !== exceptRes) sseWrite(cl.res, forRole(cl.role, msg));
}
function broadcastPresence() {
  const msg = Object.assign({ type: 'presence' }, counts());
  deliver(new Set(ROLES), msg);
}

function authorised(role, key, req) {
  if (!ROLES.has(role)) return false;
  if (key === KEY) return true;
  // The board itself may connect without the key when it runs on this computer.
  return role === 'display' && isLocalRequest(req);
}

/* ---------- static files ---------- */
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.txt': 'text/plain; charset=utf-8'
};
const ROUTES = { '/': '/index.html', '/host': '/host.html', '/buzz': '/buzz.html', '/editor': '/editor.html' };

function serveStatic(req, res, pathname) {
  let rel = ROUTES[pathname] || pathname;
  try { rel = decodeURIComponent(rel); } catch (e) { return send(res, 400, 'Bad path'); }
  const file = path.normalize(path.join(APP_DIR, rel));
  if (!file.startsWith(APP_DIR)) return send(res, 403, 'Forbidden');
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, 'Not found');
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-store'
    });
    fs.createReadStream(file).pipe(res);
  });
}
function send(res, code, body, type) {
  res.writeHead(code, { 'Content-Type': type || 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}
const json = (res, obj, code) => send(res, code || 200, JSON.stringify(obj), 'application/json; charset=utf-8');

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > limit) { reject(new Error('too big')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/* ---------- API ---------- */
function apiInfo(req, res, port) {
  const addrs = lanAddresses();
  const local = isLocalRequest(req);
  json(res, {
    server: 'node',
    port,
    key: local ? KEY : null,
    addresses: addrs.map(a => ({ name: a.name, address: a.address })),
    hostUrls: local ? addrs.map(a => `http://${a.address}:${port}/host?k=${KEY}`) : []
  });
}

function apiStream(req, res, url) {
  const role = url.searchParams.get('role');
  const key = url.searchParams.get('k') || '';
  if (!authorised(role, key, req)) return json(res, { error: 'bad key' }, 403);
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no'
  });
  res.write('retry: 1500\n\n');
  const client = { res, role };
  clients.add(client);
  if (role !== 'display' && lastState) sseWrite(res, forRole(role, lastState));
  broadcastPresence();
  const ping = setInterval(() => { try { res.write(': ping\n\n'); } catch (e) { /* closed */ } }, 15000);
  req.on('close', () => { clearInterval(ping); clients.delete(client); broadcastPresence(); });
}

function apiPoll(req, res, url) {
  const role = url.searchParams.get('role');
  const key = url.searchParams.get('k') || '';
  if (!authorised(role, key, req)) return json(res, { error: 'bad key' }, 403);
  const id = url.searchParams.get('id') || 'anon';
  const isNew = !pollers.has(id);
  pollers.set(id, { role, seen: Date.now() });
  if (isNew) broadcastPresence();
  const since = parseInt(url.searchParams.get('since') || '-1', 10);
  let msgs;
  if (since < 0) msgs = (role !== 'display' && lastState) ? [forRole(role, lastState)] : [];
  else msgs = backlog.filter(b => b.seq > since && b.to.has(role)).map(b => forRole(role, b.msg));
  json(res, { seq, msgs, presence: counts() });
}

async function apiSend(req, res, url) {
  const role = url.searchParams.get('role');
  const key = url.searchParams.get('k') || '';
  if (!authorised(role, key, req)) return json(res, { error: 'bad key' }, 403);
  let msg;
  try { msg = JSON.parse(await readBody(req, 2 * 1024 * 1024)); } catch (e) { return json(res, { error: 'bad body' }, 400); }
  if (!msg || typeof msg !== 'object') return json(res, { error: 'bad body' }, 400);
  msg.from = role;
  if (role === 'display') {
    if (msg.type === 'state') lastState = msg;
    deliver(new Set(['host', 'buzzer']), msg);
  } else {
    msg.serverTime = Date.now();
    deliver(new Set(['display']), msg);
  }
  json(res, { ok: true, seq });
}

/* ---------- family questions saved to a file (survive browser resets / other laptops) ---------- */
const CUSTOM_FILE = path.join(DATA_DIR, 'custom-questions.json');
function apiCustomGet(req, res) {
  fs.readFile(CUSTOM_FILE, 'utf8', (err, txt) => {
    if (err) return json(res, []);
    try { const list = JSON.parse(txt); json(res, Array.isArray(list) ? list : []); } catch (e) { json(res, []); }
  });
}
async function apiCustomPut(req, res, url) {
  if (!authorised('display', url.searchParams.get('k') || '', req)) return json(res, { error: 'not allowed' }, 403);
  let list;
  try { list = JSON.parse(await readBody(req, 512 * 1024)); } catch (e) { return json(res, { error: 'bad body' }, 400); }
  if (!Array.isArray(list)) return json(res, { error: 'expected a list' }, 400);
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(CUSTOM_FILE + '.tmp', JSON.stringify(list, null, 2));
    fs.renameSync(CUSTOM_FILE + '.tmp', CUSTOM_FILE);
  } catch (e) { return json(res, { error: 'could not save' }, 500); }
  json(res, { ok: true, count: list.length });
}

/* ---------- server ---------- */
function createServer(port) {
  const server = http.createServer((req, res) => {
    let url;
    try { url = new URL(req.url, 'http://localhost'); } catch (e) { return send(res, 400, 'Bad request'); }
    const p = url.pathname;
    if (req.method === 'OPTIONS') return send(res, 204, '');
    if (p === '/api/info') return apiInfo(req, res, port);
    if (p === '/api/stream') return apiStream(req, res, url);
    if (p === '/api/poll') return apiPoll(req, res, url);
    if (p === '/api/send' && req.method === 'POST') return apiSend(req, res, url).catch(() => json(res, { error: 'failed' }, 500));
    if (p === '/api/custom' && req.method === 'GET') return apiCustomGet(req, res);
    if (p === '/api/custom' && req.method === 'POST') return apiCustomPut(req, res, url).catch(() => json(res, { error: 'failed' }, 500));
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');
    return serveStatic(req, res, p);
  });
  server.keepAliveTimeout = 65000;
  return server;
}

/** Is a Survey Showdown server already answering on this port? */
function probeExisting(port) {
  return new Promise(resolve => {
    const req = http.get({ host: '127.0.0.1', port, path: '/api/info', timeout: 1500 }, res => {
      let body = '';
      res.on('data', d => { body += d; });
      res.on('end', () => { try { resolve(!!JSON.parse(body).server); } catch (e) { resolve(false); } });
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => { req.destroy(); resolve(false); });
  });
}

function listen(port, attempt) {
  const server = createServer(port);
  server.once('error', async err => {
    if (err.code === 'EADDRINUSE') {
      if (attempt === 0 && await probeExisting(port)) {
        console.log('\n  Survey Showdown is already running (another window) - opening the board.');
        console.log('  You can close this window.\n');
        if (OPEN_BROWSER) openBrowser('http://localhost:' + port + '/');
        setTimeout(() => process.exit(0), 4000);
        return;
      }
      if (attempt < 20) return listen(port + 1, attempt + 1);
    }
    console.error('\n  Could not start the server: ' + err.message);
    process.exit(1);
  });
  server.listen(port, '0.0.0.0', () => banner(port));
}

function banner(port) {
  const addrs = lanAddresses();
  const line = '-'.repeat(64);
  console.log('\n  ' + line);
  console.log('   SURVEY SHOWDOWN  -  game server is running');
  console.log('  ' + line);
  console.log('   TV board (this laptop):  http://localhost:' + port + '/');
  if (addrs.length) {
    console.log('   Phone host (same Wi-Fi): http://' + addrs[0].address + ':' + port + '/host?k=' + KEY);
    if (addrs.length > 1) console.log('   Other addresses:         ' + addrs.slice(1).map(a => a.address).join(', '));
  } else {
    console.log('   No Wi-Fi/LAN address found - connect to Wi-Fi to use a phone as host.');
  }
  console.log('  ' + line);
  console.log('   Scan the QR code on the TV with your phone to become the host.');
  console.log('   If Windows asks about the firewall, click "Allow" (private networks).');
  console.log('   Keep this window open while playing. Close it to stop the game.');
  console.log('  ' + line + '\n');
  if (OPEN_BROWSER) openBrowser('http://localhost:' + port + '/');
}

/** Chrome or Edge, so the board can open as a clean app window with sound allowed. */
function findAppBrowser() {
  if (process.platform !== 'win32' || args.includes('--plain')) return null;
  const pf = process.env.ProgramFiles || 'C:\\Program Files';
  const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const local = process.env.LOCALAPPDATA || '';
  const candidates = [
    path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    local && path.join(local, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe')
  ].filter(Boolean);
  return candidates.find(p => { try { return fs.statSync(p).isFile(); } catch (e) { return false; } }) || null;
}

function openBrowser(url) {
  const plain = () => {
    const cmd = process.platform === 'win32' ? `start "" "${url}"`
      : process.platform === 'darwin' ? `open "${url}"` : `xdg-open "${url}"`;
    exec(cmd, () => { /* ignore */ });
  };
  const exe = findAppBrowser();
  if (!exe) return plain();
  // Own profile folder so these settings always apply (even if the browser is already open)
  // and the game's saved state lives with the game.
  const profile = path.join(DATA_DIR, 'browser-profile');
  try {
    const child = spawn(exe, [
      '--app=' + url,
      '--autoplay-policy=no-user-gesture-required',
      '--user-data-dir=' + profile,
      '--no-first-run', '--no-default-browser-check', '--disable-features=Translate',
      '--window-size=1600,900'
    ], { detached: true, stdio: 'ignore' });
    child.on('error', plain);
    child.unref();
  } catch (e) { plain(); }
}

// presence cleanup for polling clients
setInterval(() => {
  let changed = false;
  for (const [id, p] of pollers) if (Date.now() - p.seen > 8000) { pollers.delete(id); changed = true; }
  if (changed) broadcastPresence();
}, 4000);

listen(START_PORT, 0);
