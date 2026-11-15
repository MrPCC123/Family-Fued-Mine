/*
 * Survey Showdown — sound effects, synthesised live with the Web Audio API
 * (no audio files, works offline). Call SSSound.unlock() from a click first.
 */
(function (global) {
  'use strict';

  let ctx = null, master = null, comp = null;
  let enabled = true, volume = 0.8;
  let noiseBuf = null;

  function ensure() {
    if (!ctx) {
      const AC = global.AudioContext || global.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = volume;
      comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -14; comp.knee.value = 18; comp.ratio.value = 4;
      comp.attack.value = 0.003; comp.release.value = 0.2;
      master.connect(comp); comp.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    return ctx;
  }

  function noise() {
    if (noiseBuf) return noiseBuf;
    const c = ensure();
    const len = c.sampleRate * 1.5;
    noiseBuf = c.createBuffer(1, len, c.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return noiseBuf;
  }

  /** One oscillator note with an exponential envelope. */
  function tone(o) {
    const c = ensure();
    if (!c || !enabled) return;
    const t0 = c.currentTime + (o.t || 0);
    const dur = o.dur || 0.3;
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = o.type || 'sine';
    osc.frequency.setValueAtTime(o.f || 440, t0);
    if (o.glide) osc.frequency.exponentialRampToValueAtTime(o.glide, t0 + (o.glideTime || dur));
    if (o.detune) osc.detune.value = o.detune;
    const peak = Math.max(0.0002, o.vol == null ? 0.25 : o.vol);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(peak, t0 + (o.attack || 0.006));
    if (o.hold) g.gain.setValueAtTime(peak, t0 + (o.attack || 0.006) + o.hold);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    let node = osc;
    if (o.lp) {
      const f = c.createBiquadFilter();
      f.type = 'lowpass'; f.frequency.value = o.lp; f.Q.value = o.q || 0.7;
      node.connect(f); node = f;
    }
    node.connect(g); g.connect(master);
    osc.start(t0); osc.stop(t0 + dur + 0.05);
  }

  /**
   * One friendly note for the ✕ sound: clear mid-range tones (no deep layer, no buzzer
   * rasp), quick soft start and a smooth fade. layers = [[frequency multiple, wave, level]].
   * pluck: decays like a struck key instead of holding.
   */
  function note(t, dur, f, fEnd, vol, layers, cutoff, pluck) {
    const c = ensure();
    if (!c || !enabled) return;
    const t0 = c.currentTime + t;
    const out = c.createGain();
    out.gain.setValueAtTime(0.0001, t0);
    out.gain.linearRampToValueAtTime(vol, t0 + 0.012);
    if (pluck) out.gain.setTargetAtTime(0.0001, t0 + 0.02, dur / 3.5);
    else {
      out.gain.setValueAtTime(vol, t0 + dur - 0.07);
      out.gain.setTargetAtTime(0.0001, t0 + dur - 0.07, 0.025);
    }
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass'; lp.frequency.value = cutoff; lp.Q.value = 0.6;
    layers.forEach(l => {
      const o = c.createOscillator();
      o.type = l[1];
      o.frequency.setValueAtTime(f * l[0], t0);
      if (fEnd !== f) o.frequency.exponentialRampToValueAtTime(fEnd * l[0], t0 + dur);
      const g = c.createGain(); g.gain.value = l[2];
      o.connect(g); g.connect(lp);
      o.start(t0); o.stop(t0 + dur + 0.2);
    });
    lp.connect(out); out.connect(master);
  }
  const BEEP = [[1, 'triangle', 0.7], [1, 'square', 0.1], [2, 'sine', 0.16]];   // a clean, rounded beep
  const SOFT = [[1, 'triangle', 0.75], [2, 'sine', 0.2]];
  const KNOCK = [[1, 'sine', 0.8], [2.76, 'sine', 0.18]];                        // wood-block-ish overtone

  /** The ✕ sounds (host menu → ✕ sound). All are short-then-long. */
  const STRIKES = {
    // beep… beeeep: same note twice, like a game-show "wrong" (E5)
    beep() { note(0, 0.15, 659, 659, 0.38, BEEP, 2400); note(0.21, 0.5, 659, 640, 0.38, BEEP, 2400); },
    // uh-oh: a playful step down (A5 → F5), the second note sliding a little lower
    uhoh() { note(0, 0.16, 880, 870, 0.36, SOFT, 3000); note(0.22, 0.5, 698, 622, 0.36, SOFT, 3000); },
    // bonk-bonk: two soft knocks (C6 → A5)
    bonk() { note(0, 0.22, 1047, 990, 0.32, KNOCK, 4000, true); note(0.2, 0.6, 880, 800, 0.32, KNOCK, 4000, true); }
  };

  /** Filtered noise burst (whooshes, shimmer). */
  function hiss(o) {
    const c = ensure();
    if (!c || !enabled) return;
    const t0 = c.currentTime + (o.t || 0);
    const dur = o.dur || 0.4;
    const src = c.createBufferSource();
    src.buffer = noise();
    const f = c.createBiquadFilter();
    f.type = o.type || 'bandpass';
    f.Q.value = o.q || 1.2;
    f.frequency.setValueAtTime(o.f1 || 400, t0);
    f.frequency.exponentialRampToValueAtTime(o.f2 || 4000, t0 + dur);
    const g = c.createGain();
    const peak = o.vol == null ? 0.12 : o.vol;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(peak, t0 + dur * (o.peakAt || 0.4));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f); f.connect(g); g.connect(master);
    src.start(t0); src.stop(t0 + dur + 0.05);
  }

  const N = { C4: 261.63, D4: 293.66, E4: 329.63, F4: 349.23, G4: 392.0, A4: 440.0, B4: 493.88,
    C5: 523.25, D5: 587.33, E5: 659.25, F5: 698.46, G5: 783.99, A5: 880.0, B5: 987.77,
    C6: 1046.5, D6: 1174.66, E6: 1318.51, G6: 1567.98, C7: 2093.0 };

  const bell = (f, t, vol) => {
    tone({ f: f, t: t, dur: 1.1, vol: vol, type: 'sine' });
    tone({ f: f * 2.0, t: t, dur: 0.6, vol: vol * 0.35, type: 'sine' });
    tone({ f: f * 3.01, t: t, dur: 0.35, vol: vol * 0.12, type: 'triangle' });
  };

  const SFX = {
    /** answer tile flips over */
    reveal() {
      hiss({ f1: 900, f2: 5200, dur: 0.22, vol: 0.05, q: 0.8 });
      bell(N.E6, 0.05, 0.22);
      bell(N.B5, 0.05, 0.12);
    },
    /** the #1 answer */
    top() {
      SFX.reveal();
      [N.E6, N.G6, N.C7].forEach((f, i) => tone({ f: f, t: 0.2 + i * 0.07, dur: 0.5, vol: 0.09, type: 'triangle' }));
    },
    /** soft flip for answers revealed after the round (no points) */
    late() {
      hiss({ f1: 700, f2: 3000, dur: 0.18, vol: 0.035 });
      tone({ f: N.A5, t: 0.03, dur: 0.5, vol: 0.09 });
    },
    /** wrong answer / strike: one of the friendly ✕ sounds (default: beep… beeeep) */
    strike(style) { (STRIKES[style] || STRIKES.beep)(); },
    /** player buzzes in during the face-off */
    buzz(team) {
      const base = team === 1 ? 660 : 523;
      tone({ f: base, glide: base * 1.5, glideTime: 0.12, type: 'square', dur: 0.2, vol: 0.09, lp: 3000 });
      tone({ f: base * 1.5, t: 0.12, type: 'square', dur: 0.28, vol: 0.09, lp: 3000 });
    },
    /** short positive chime (face-off won, steal success…) */
    chime() {
      [N.C5, N.E5, N.G5].forEach((f, i) => tone({ f: f, t: i * 0.06, dur: 0.5, vol: 0.12, type: 'triangle' }));
    },
    whoosh() { hiss({ f1: 250, f2: 3800, dur: 0.45, vol: 0.09, q: 0.9 }); },
    /** dramatic steal chance */
    steal() {
      hiss({ f1: 200, f2: 1600, dur: 0.6, vol: 0.06 });
      [N.A4, N.C5, N.A4, N.D5].forEach((f, i) => tone({ f: f / 2, t: i * 0.16, dur: 0.22, vol: 0.14, type: 'sawtooth', lp: 1400 }));
    },
    /** round won */
    win() {
      [N.C5, N.E5, N.G5, N.C6].forEach((f, i) => tone({ f: f, t: i * 0.09, dur: 0.35, vol: 0.13, type: 'triangle' }));
      [N.C5, N.E5, N.G5, N.C6].forEach(f => tone({ f: f, t: 0.42, dur: 1.2, vol: 0.07, type: 'sine' }));
      hiss({ t: 0.4, f1: 3000, f2: 9000, dur: 0.8, vol: 0.03, type: 'highpass' });
    },
    /** round intro sting */
    intro() {
      hiss({ f1: 150, f2: 5000, dur: 0.7, vol: 0.08, q: 0.7, peakAt: 0.85 });
      [N.G4, N.C5, N.E5, N.G5].forEach(f => tone({ f: f, t: 0.62, dur: 1.4, vol: 0.06, type: 'sawtooth', lp: 2600 }));
      tone({ f: N.C4 / 2, t: 0.62, dur: 1.2, vol: 0.18, type: 'sine' });
    },
    /** question appears */
    question() { hiss({ f1: 500, f2: 2600, dur: 0.35, vol: 0.06 }); tone({ f: N.G5, t: 0.15, dur: 0.4, vol: 0.06 }); },
    tick(left) { tone({ f: left <= 3 ? 1400 : 1100, type: 'square', dur: 0.06, vol: 0.06, lp: 4000 }); },
    timerStart() { tone({ f: N.C6, dur: 0.15, vol: 0.1, type: 'triangle' }); tone({ f: N.G6, t: 0.1, dur: 0.25, vol: 0.1, type: 'triangle' }); },
    timeUp() {
      tone({ f: 87, type: 'sawtooth', dur: 1.1, vol: 0.22, hold: 0.8, lp: 900 });
      tone({ f: 92, type: 'square', dur: 1.1, vol: 0.12, hold: 0.8, lp: 700 });
    },
    /** duplicate answer in the Lightning Round */
    dup() {
      tone({ f: 330, type: 'square', dur: 0.12, vol: 0.12, lp: 2200 });
      tone({ f: 330, t: 0.16, type: 'square', dur: 0.12, vol: 0.12, lp: 2200 });
    },
    /** lightning answer points pop in */
    points(pts) {
      if (!pts) { tone({ f: 150, type: 'sawtooth', dur: 0.35, vol: 0.12, lp: 800 }); return; }
      bell(pts >= 25 ? N.G6 : N.E6, 0, 0.16);
    },
    /** game winner / lightning success */
    fanfare() {
      const seq = [[N.G4, 0], [N.C5, 0.14], [N.E5, 0.28], [N.G5, 0.42], [N.E5, 0.62], [N.G5, 0.76], [N.C6, 0.95]];
      seq.forEach(([f, t]) => { tone({ f: f, t: t, dur: 0.32, vol: 0.13, type: 'triangle' }); tone({ f: f * 2, t: t, dur: 0.2, vol: 0.03 }); });
      [N.C5, N.E5, N.G5, N.C6].forEach(f => tone({ f: f, t: 0.95, dur: 2.0, vol: 0.06, type: 'sawtooth', lp: 2400 }));
      hiss({ t: 0.95, f1: 4000, f2: 10000, dur: 1.4, vol: 0.03, type: 'highpass' });
    },
    /** lightning round missed */
    lose() {
      [N.G4, N.F4, N.E4, N.D4 * 0.97].forEach((f, i) => tone({ f: f, t: i * 0.32, dur: i === 3 ? 1.0 : 0.3, vol: 0.12, type: 'triangle' }));
    },
    click() { tone({ f: 1800, type: 'square', dur: 0.03, vol: 0.03, lp: 5000 }); },
    undo() { tone({ f: N.G5, glide: N.C5, dur: 0.18, vol: 0.06, type: 'triangle' }); }
  };

  /* ---------------- lobby music: a soft, original synth loop ---------------- */
  // I–vi–IV–V style progression in C (generic), one chord per bar at ~96 BPM.
  const CHORDS = [
    { root: 130.81, notes: [261.63, 329.63, 392.0, 493.88] },  // Cmaj7
    { root: 110.0, notes: [220.0, 261.63, 329.63, 392.0] },    // Am7
    { root: 87.31, notes: [174.61, 220.0, 261.63, 329.63] },   // Fmaj7
    { root: 98.0, notes: [196.0, 246.94, 293.66, 392.0] }      // G6-ish
  ];
  const ARP = [0, 1, 2, 3, 2, 1, 2, 3];
  const music = { on: false, timer: null, next: 0, step: 0, bus: null, level: 0.11 };
  const BEAT = 60 / 96;

  function musicBus() {
    const c = ensure();
    if (!c) return null;
    if (!music.bus) {
      music.bus = c.createGain();
      music.bus.gain.value = 0.0001;
      const lp = c.createBiquadFilter();
      lp.type = 'lowpass'; lp.frequency.value = 2400;
      music.bus.connect(lp); lp.connect(master);
    }
    return music.bus;
  }
  function mNote(f, t, dur, vol, type, attack) {
    const c = ctx, bus = music.bus;
    const o = c.createOscillator(), g = c.createGain();
    o.type = type || 'triangle';
    o.frequency.setValueAtTime(f, t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + (attack || 0.02));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(bus);
    o.start(t); o.stop(t + dur + 0.05);
  }
  function scheduleMusic() {
    if (!music.on || !ctx) return;
    while (music.next < ctx.currentTime + 0.35) {
      const t = music.next;
      const bar = Math.floor(music.step / 8) % CHORDS.length;
      const ch = CHORDS[bar];
      const i = music.step % 8;
      if (i === 0) {
        ch.notes.forEach(f => { mNote(f, t, BEAT * 8.2, 0.035, 'sawtooth', 0.45); mNote(f * 1.003, t, BEAT * 8.2, 0.025, 'sawtooth', 0.5); });
        mNote(ch.root, t, BEAT * 3.6, 0.14, 'sine', 0.03);
      }
      if (i === 4) mNote(ch.root, t, BEAT * 3.6, 0.1, 'sine', 0.03);
      mNote(ch.notes[ARP[i]] * 2, t, BEAT * 0.9, i % 2 ? 0.035 : 0.05, 'triangle', 0.01);
      music.next += BEAT / 2;
      music.step++;
    }
  }
  function startMusic() {
    if (music.on || !enabled) return;
    const c = ensure();
    if (!c || c.state !== 'running') return;
    musicBus();
    music.on = true;
    music.next = c.currentTime + 0.1;
    music.bus.gain.cancelScheduledValues(c.currentTime);
    music.bus.gain.setTargetAtTime(music.level, c.currentTime, 0.6);
    scheduleMusic();
    music.timer = setInterval(scheduleMusic, 120);
  }
  function stopMusic() {
    if (!music.on) return;
    music.on = false;
    clearInterval(music.timer);
    if (ctx && music.bus) { music.bus.gain.cancelScheduledValues(ctx.currentTime); music.bus.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.35); }
  }

  global.SSSound = {
    music(on) { if (on) startMusic(); else stopMusic(); },
    get musicPlaying() { return music.on; },
    unlock() { ensure(); },
    get ready() { return !!ctx && ctx.state === 'running'; },
    setEnabled(v) { enabled = !!v; if (!enabled) stopMusic(); },
    setVolume(v) {
      volume = Math.max(0, Math.min(1, Number(v) || 0));
      if (master) master.gain.setTargetAtTime(volume, ctx.currentTime, 0.03);
    },
    play(name, arg) {
      if (!enabled || !SFX[name]) return;
      if (!ensure()) return;
      try { SFX[name](arg); } catch (e) { console.warn('sound', name, e); }
    }
  };
})(window);
