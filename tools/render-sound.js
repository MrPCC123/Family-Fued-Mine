// Render one of the game's synthesized sounds to a WAV file (to listen to, or to check
// its shape), using the real app/js/sound.js in headless Chrome. No audio is played.
// Run: node tools/render-sound.js strike [out.wav]      (a style: strike:uhoh, strike:bonk)
'use strict';
const fs = require('fs');
const path = require('path');
const puppeteer = require('puppeteer-core');
const H = require('./harness');

const spec = process.argv[2] || 'strike';
const [name, arg] = spec.split(':');
const out = path.resolve(process.argv[3] || path.join(__dirname, 'e2e-shots', 'sound-' + spec.replace(':', '-') + '.wav'));
const SECONDS = 1.6;

(async () => {
  const browser = await H.launchBrowser(puppeteer);
  try {
    const page = await browser.newPage();
    await page.setContent('<!doctype html><html><body></body></html>');
    // sound.js creates its AudioContext on demand: hand it an offline one instead
    await page.evaluate(sec => {
      window.__offline = new OfflineAudioContext(1, Math.round(44100 * sec), 44100);
      window.AudioContext = function () { return window.__offline; };
    }, SECONDS);
    await page.addScriptTag({ content: fs.readFileSync(path.join(H.ROOT, 'app', 'js', 'sound.js'), 'utf8') });
    const res = await page.evaluate(async (n, a) => {
      window.SSSound.setVolume(0.8);
      window.SSSound.play(n, a);
      const buf = await window.__offline.startRendering();
      const d = buf.getChannelData(0);
      // loudness every 10 ms → where the sound is on and off
      const env = [];
      for (let i = 0; i < d.length; i += 441) {
        let s = 0; const end = Math.min(d.length, i + 441);
        for (let j = i; j < end; j++) s += d[j] * d[j];
        env.push(Math.sqrt(s / (end - i)));
      }
      const peak = d.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
      // brightness: the energy's RMS frequency (raspy buzzers score high, soft tones low)
      let e = 0, de = 0;
      for (let i = 1; i < d.length; i++) { e += d[i] * d[i]; de += (d[i] - d[i - 1]) * (d[i] - d[i - 1]); }
      const bright = e ? 44100 / (2 * Math.PI) * Math.sqrt(de / e) : 0;
      // 16-bit PCM WAV
      const pcm = new DataView(new ArrayBuffer(44 + d.length * 2));
      const str = (o, t) => { for (let i = 0; i < t.length; i++) pcm.setUint8(o + i, t.charCodeAt(i)); };
      str(0, 'RIFF'); pcm.setUint32(4, 36 + d.length * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
      pcm.setUint32(16, 16, true); pcm.setUint16(20, 1, true); pcm.setUint16(22, 1, true);
      pcm.setUint32(24, 44100, true); pcm.setUint32(28, 88200, true); pcm.setUint16(32, 2, true); pcm.setUint16(34, 16, true);
      str(36, 'data'); pcm.setUint32(40, d.length * 2, true);
      for (let i = 0; i < d.length; i++) pcm.setInt16(44 + i * 2, Math.max(-1, Math.min(1, d[i])) * 32767, true);
      let bin = ''; const bytes = new Uint8Array(pcm.buffer);
      for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
      return { env: env, peak: peak, bright: bright, wav: btoa(bin) };
    }, name, arg);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, Buffer.from(res.wav, 'base64'));
    // describe the on/off pattern
    const on = res.env.map(v => v > 0.02);
    const parts = [];
    let start = null;
    on.forEach((v, i) => {
      if (v && start === null) start = i;
      if ((!v || i === on.length - 1) && start !== null) { parts.push([start * 10, (v ? i + 1 : i) * 10]); start = null; }
    });
    console.log(spec + ': ' + parts.map(p => 'sound ' + p[0] + '–' + p[1] + ' ms (' + (p[1] - p[0]) + ' ms)').join(', ') + ' · peak ' + res.peak.toFixed(2) + ' · brightness ' + Math.round(res.bright) + ' Hz');
    console.log('wrote ' + out);
  } finally {
    await browser.closeSafely();
  }
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
