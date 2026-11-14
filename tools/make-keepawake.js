// Makes app/media/keepawake.mp4: a ~2-second, 64×64 black clip with a silent audio track.
// The host page loops it (hidden, inline) so an iPhone's screen doesn't auto-lock during
// the game. The real Screen Wake Lock API only works on https pages, and the phone reaches
// the laptop over plain http on the home Wi-Fi.
// Run once: node tools/make-keepawake.js   (uses your installed Chrome/Edge, no downloads)
'use strict';
const fs = require('fs');
const path = require('path');
const puppeteer = require('puppeteer-core');

const CHROME = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe'
].find(p => fs.existsSync(p));

(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage();
  await page.setContent('<!doctype html><html><body></body></html>');   // a real page: headless Chrome captures canvases there
  const record = () => page.evaluate(() => new Promise((resolve, reject) => {
    const type = 'video/mp4;codecs=avc1.42E01E,mp4a.40.2';   // H.264 baseline + AAC: plays everywhere, iOS included
    if (!MediaRecorder.isTypeSupported(type)) return reject(new Error('this browser cannot record ' + type));
    const c = document.createElement('canvas'); c.width = 64; c.height = 64;
    document.body.appendChild(c);                     // headless Chrome only captures canvases on the page
    const g = c.getContext('2d');
    g.fillStyle = '#000'; g.fillRect(0, 0, 64, 64);
    const video = c.captureStream(15);
    const ac = new AudioContext();
    const osc = ac.createOscillator(); const gain = ac.createGain(); gain.gain.value = 0;   // silence
    const dest = ac.createMediaStreamDestination();
    osc.connect(gain).connect(dest); osc.start();
    const rec = new MediaRecorder(new MediaStream([...video.getVideoTracks(), ...dest.stream.getAudioTracks()]),
      { mimeType: type });
    const chunks = [];
    rec.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
    rec.onstop = () => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result).split(',')[1]);
      fr.readAsDataURL(new Blob(chunks, { type: 'video/mp4' }));
    };
    let f = 0;
    const draw = setInterval(() => { g.fillStyle = f++ % 2 ? '#000' : '#0a0a0a'; g.fillRect(0, 0, 64, 64); }, 60);
    rec.start(500);   // with a timeslice the encoder starts reliably
    setTimeout(() => { rec.stop(); clearInterval(draw); }, 2500);
  }));
  // Chrome's H.264 encoder needs a warm-up: the first recording can come out without its
  // video track, so record until the clip has both tracks.
  let b64 = '';
  for (let attempt = 0; attempt < 4; attempt++) {
    b64 = await record();
    if ((Buffer.from(b64, 'base64').toString('latin1').match(/trak/g) || []).length >= 2) break;
  }
  const out = path.join(__dirname, '..', 'app', 'media', 'keepawake.mp4');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, Buffer.from(b64, 'base64'));

  // sanity check: the clip loads and plays in the browser
  const check = await page.evaluate(src => new Promise(resolve => {
    const v = document.createElement('video');
    v.muted = true; v.playsInline = true; v.src = src;
    v.onloadedmetadata = () => v.play().then(() => setTimeout(() => resolve({ ok: true, duration: v.duration, w: v.videoWidth, t: v.currentTime }), 600)).catch(e => resolve({ ok: false, err: String(e) }));
    v.onerror = () => resolve({ ok: false, err: 'load error' });
  }), 'data:video/mp4;base64,' + b64);
  // closing headless Chrome can hang after media recording: give it 3 s, then move on
  await Promise.race([browser.close().catch(() => {}), new Promise(r => setTimeout(r, 3000))]);
  try { browser.process() && browser.process().kill(); } catch (e) { /* already gone */ }
  console.log('wrote ' + path.relative(process.cwd(), out) + ' (' + fs.statSync(out).size + ' bytes)', check);
  const buf = fs.readFileSync(out);
  const tracks = (buf.toString('latin1').match(/trak/g) || []).length;
  console.log('tracks in the file: ' + tracks + ' (needs 2: video + silent audio)');
  process.exit(!check.ok || !(check.t > 0) || !(check.w > 0) || tracks < 2 ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
