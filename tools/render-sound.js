// Render the game's synthesized sounds to WAV files and measure them, using the real
// app/js/sound.js in headless Chrome (offline rendering: nothing is played aloud).
//
//   node tools/render-sound.js strike:gameshow strike:horn reveal     (one or more sounds)
//
// For each sound it writes tools/e2e-shots/sound-<name>.wav and a spectrogram .png, and prints:
//   timing     when the sound is on (e.g. a short note, then a long one)
//   pitch      main pitch of the loudest part (low = gloomy, high = shrill)
//   bright     spectral centroid (how bright / sharp the sound is overall)
//   >2kHz      share of the energy above 2 kHz (where harshness and grit live)
//   rough      amplitude flutter at 20–150 Hz (what makes a buzzer rasp; 0 = smooth)
//   attack     time from start to full volume (too fast = clicky, too slow = mushy)
//   peak/rms   loudness
'use strict';
const fs = require('fs');
const path = require('path');
const puppeteer = require('puppeteer-core');
const H = require('./harness');

const specs = process.argv.slice(2).filter(a => !a.startsWith('--'));
if (!specs.length) specs.push('strike');
const OUT = path.join(__dirname, 'e2e-shots');
const SECONDS = 1.8;

(async () => {
  const browser = await H.launchBrowser(puppeteer);
  const soundJs = fs.readFileSync(path.join(H.ROOT, 'app', 'js', 'sound.js'), 'utf8');
  fs.mkdirSync(OUT, { recursive: true });
  const rows = [];
  try {
    for (const spec of specs) {
      const page = await browser.newPage();
      await page.setContent('<!doctype html><html><body><canvas id="c" width="900" height="300"></canvas></body></html>');
      // sound.js makes its AudioContext on demand: hand it an offline one instead
      await page.evaluate(sec => {
        window.__offline = new OfflineAudioContext(1, Math.round(44100 * sec), 44100);
        window.AudioContext = function () { return window.__offline; };
      }, SECONDS);
      await page.addScriptTag({ content: soundJs });
      const res = await page.evaluate(async spec => {
        const [name, arg] = spec.split(':');
        window.SSSound.setVolume(0.8);
        window.SSSound.play(name, arg);
        const buf = await window.__offline.startRendering();
        const d = buf.getChannelData(0), sr = buf.sampleRate, n = d.length;

        // ---- FFT helper (radix-2, in place)
        const fft = (re, im) => {
          const N = re.length;
          for (let i = 1, j = 0; i < N; i++) {
            let bit = N >> 1;
            for (; j & bit; bit >>= 1) j ^= bit;
            j ^= bit;
            if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
          }
          for (let len = 2; len <= N; len <<= 1) {
            const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang), half = len >> 1;
            for (let i = 0; i < N; i += len) {
              let cr = 1, ci = 0;
              for (let k = 0; k < half; k++) {
                const a = i + k, b = a + half;
                const vr = re[b] * cr - im[b] * ci, vi = re[b] * ci + im[b] * cr;
                re[b] = re[a] - vr; im[b] = im[a] - vi; re[a] += vr; im[a] += vi;
                const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
              }
            }
          }
        };

        // ---- on/off timing (10 ms loudness)
        const env10 = [];
        for (let i = 0; i < n; i += 441) {
          let s = 0; const end = Math.min(n, i + 441);
          for (let j = i; j < end; j++) s += d[j] * d[j];
          env10.push(Math.sqrt(s / (end - i)));
        }
        const parts = []; let start = null;
        env10.forEach((v, i) => {
          const on = v > 0.015;
          if (on && start === null) start = i;
          if ((!on || i === env10.length - 1) && start !== null) { parts.push([start * 10, (on ? i + 1 : i) * 10]); start = null; }
        });

        // ---- spectrum: centroid, share above 2 kHz, spectrogram columns
        const N = 2048, hop = 512, win = new Float32Array(N);
        for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1));
        let wSum = 0, cSum = 0, hiE = 0, allE = 0, maxFrameE = 0;
        const frames = [];
        for (let s0 = 0; s0 + N <= n; s0 += hop) {
          const re = new Float32Array(N), im = new Float32Array(N);
          for (let i = 0; i < N; i++) re[i] = d[s0 + i] * win[i];
          fft(re, im);
          const mag = new Float32Array(N / 2);
          let e = 0, c = 0, hi = 0;
          for (let k = 1; k < N / 2; k++) {
            const m2 = re[k] * re[k] + im[k] * im[k];
            mag[k] = Math.sqrt(m2);
            const f = k * sr / N;
            e += m2; c += f * m2; if (f > 2000) hi += m2;
          }
          frames.push({ mag, e, c, hi });
          if (e > maxFrameE) maxFrameE = e;
        }
        frames.forEach(fr => { if (fr.e > maxFrameE * 0.02) { wSum += fr.e; cSum += fr.c; hiE += fr.hi; allE += fr.e; } });
        const centroid = wSum ? cSum / wSum : 0;

        // ---- roughness: 20–150 Hz flutter of the loudness envelope, relative to its level
        const a1 = Math.exp(-1 / (0.0015 * sr));
        let lp = 0;
        const env = new Float32Array(n);
        for (let i = 0; i < n; i++) { lp = a1 * lp + (1 - a1) * d[i] * d[i]; env[i] = Math.sqrt(lp); }
        const hpA = Math.exp(-2 * Math.PI * 20 / sr), lpA = Math.exp(-2 * Math.PI * 150 / sr);
        let hpPrevIn = 0, hpOut = 0, bp = 0, sumBp2 = 0, sumEnv = 0, cnt = 0;
        const envMax = env.reduce((m, v) => Math.max(m, v), 0);
        for (let i = 0; i < n; i++) {
          hpOut = hpA * (hpOut + env[i] - hpPrevIn); hpPrevIn = env[i];
          bp = lpA * bp + (1 - lpA) * hpOut;
          if (env[i] > envMax * 0.3) { sumBp2 += bp * bp; sumEnv += env[i]; cnt++; }
        }
        const rough = cnt ? Math.sqrt(sumBp2 / cnt) / (sumEnv / cnt) : 0;

        // ---- pitch of the loudest 100 ms (autocorrelation, 70–1200 Hz)
        let bestI = 0, bestE = 0;
        for (let i = 0; i + 4410 < n; i += 441) { let e = 0; for (let j = i; j < i + 4410; j += 4) e += d[j] * d[j]; if (e > bestE) { bestE = e; bestI = i; } }
        let pitch = 0, bestR = 0;
        for (let lag = Math.floor(sr / 1200); lag <= Math.floor(sr / 70); lag++) {
          let r = 0, e1 = 0, e2 = 0;
          for (let j = bestI; j < bestI + 3000; j++) { r += d[j] * d[j + lag]; e1 += d[j] * d[j]; e2 += d[j + lag] * d[j + lag]; }
          const nr = r / Math.sqrt(e1 * e2 + 1e-12);
          if (nr > bestR + 0.01) { bestR = nr; pitch = sr / lag; }
        }

        // ---- attack of the first note (start → 90% of its peak)
        let peak1 = 0, onset = -1;
        const firstEnd = parts.length ? parts[0][1] * sr / 1000 : n;
        for (let i = 0; i < firstEnd; i++) peak1 = Math.max(peak1, env[i]);
        let attack = 0;
        for (let i = 0; i < firstEnd; i++) {
          if (onset < 0 && env[i] > peak1 * 0.05) onset = i;
          if (onset >= 0 && env[i] >= peak1 * 0.9) { attack = (i - onset) / sr * 1000; break; }
        }
        let peak = 0, sq = 0, on = 0;
        for (let i = 0; i < n; i++) { const v = Math.abs(d[i]); if (v > peak) peak = v; if (env[i] > envMax * 0.1) { sq += d[i] * d[i]; on++; } }

        // ---- spectrogram (log frequency 60 Hz–8 kHz, dB colour scale)
        const cv = document.getElementById('c'), g = cv.getContext('2d'), W = cv.width, Hh = cv.height;
        g.fillStyle = '#040A1C'; g.fillRect(0, 0, W, Hh);
        const img = g.createImageData(W, Hh);
        const fMin = 60, fMax = 8000, maxMag = frames.reduce((m, fr) => Math.max(m, fr.mag.reduce((a, b) => Math.max(a, b), 0)), 1e-9);
        for (let x = 0; x < W; x++) {
          const fr = frames[Math.min(frames.length - 1, Math.floor(x / W * frames.length))];
          for (let y = 0; y < Hh; y++) {
            const f = fMin * Math.pow(fMax / fMin, 1 - y / Hh);
            const k = Math.max(1, Math.min(N / 2 - 1, Math.round(f * N / sr)));
            const db = 20 * Math.log10(fr.mag[k] / maxMag + 1e-9);
            const v = Math.max(0, Math.min(1, (db + 70) / 70));
            const o = (y * W + x) * 4;
            img.data[o] = Math.round(255 * Math.min(1, v * 1.6));            // dark → blue → gold → white
            img.data[o + 1] = Math.round(255 * Math.max(0, v * 1.4 - 0.4));
            img.data[o + 2] = Math.round(255 * (v < 0.5 ? v * 1.6 : 0.8 - (v - 0.5)));
            img.data[o + 3] = 255;
          }
        }
        g.putImageData(img, 0, 0);
        g.fillStyle = 'rgba(255,255,255,.55)'; g.font = '12px sans-serif';
        [100, 250, 500, 1000, 2000, 4000].forEach(f => { const y = Hh * (1 - Math.log(f / fMin) / Math.log(fMax / fMin)); g.fillRect(0, y, 6, 1); g.fillText(f >= 1000 ? f / 1000 + 'k' : String(f), 8, y + 4); });

        // ---- 16-bit WAV
        const pcm = new DataView(new ArrayBuffer(44 + n * 2));
        const str = (o, t) => { for (let i = 0; i < t.length; i++) pcm.setUint8(o + i, t.charCodeAt(i)); };
        str(0, 'RIFF'); pcm.setUint32(4, 36 + n * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
        pcm.setUint32(16, 16, true); pcm.setUint16(20, 1, true); pcm.setUint16(22, 1, true);
        pcm.setUint32(24, sr, true); pcm.setUint32(28, sr * 2, true); pcm.setUint16(32, 2, true); pcm.setUint16(34, 16, true);
        str(36, 'data'); pcm.setUint32(40, n * 2, true);
        for (let i = 0; i < n; i++) pcm.setInt16(44 + i * 2, Math.max(-1, Math.min(1, d[i])) * 32767, true);
        let bin = ''; const bytes = new Uint8Array(pcm.buffer);
        for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
        return { parts, centroid, hiShare: allE ? hiE / allE : 0, rough, pitch, attack, peak, rms: on ? Math.sqrt(sq / on) : 0,
          wav: btoa(bin), png: cv.toDataURL('image/png').split(',')[1] };
      }, spec);
      await page.close();
      const base = path.join(OUT, 'sound-' + spec.replace(':', '-'));
      fs.writeFileSync(base + '.wav', Buffer.from(res.wav, 'base64'));
      fs.writeFileSync(base + '.png', Buffer.from(res.png, 'base64'));
      rows.push({ spec, res });
    }
  } finally {
    await browser.closeSafely();
  }
  const pad = (v, w) => String(v).padEnd(w);
  console.log(pad('sound', 18) + pad('timing (ms)', 26) + pad('pitch', 8) + pad('bright', 9) + pad('>2kHz', 8) + pad('rough', 8) + pad('attack', 9) + 'peak / rms');
  rows.forEach(({ spec, res }) => {
    console.log(pad(spec, 18) + pad(res.parts.map(p => p[0] + '–' + p[1]).join(', '), 26) + pad(Math.round(res.pitch) + 'Hz', 8) +
      pad(Math.round(res.centroid) + 'Hz', 9) + pad((res.hiShare * 100).toFixed(1) + '%', 8) + pad(res.rough.toFixed(3), 8) +
      pad(res.attack.toFixed(0) + 'ms', 9) + res.peak.toFixed(2) + ' / ' + res.rms.toFixed(3));
  });
  console.log('WAV + spectrogram PNG files in ' + path.relative(process.cwd(), OUT));
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
