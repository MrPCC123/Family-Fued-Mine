/*
 * Survey Showdown — online mode: phones reach the TV over the internet.
 *
 * Used only when the game is opened from a plain web address (GitHub Pages), where there is no
 * START GAME server to pass messages on. Same messages as the local server, two routes:
 *
 *   1. Relay  — free public MQTT brokers over secure WebSockets. Works on any network. The TV
 *               listens on all of them; a phone tries all of them and keeps the first one the TV
 *               answers on. Everything is end-to-end encrypted (AES-GCM), and the topic names are
 *               derived from the secret in the QR code, so a broker only sees scrambled bytes.
 *   2. Direct — once the relay works, phone and TV try a direct WebRTC link (set up through the
 *               encrypted relay). It is faster; the relay stays as the backup.
 *
 * Two separate secrets: hosts use room + key, player buzzers only the room. A buzzer phone can
 * therefore never read the answers or act as the host.
 */
(function (global) {
  'use strict';

  const RELAYS = [
    { url: 'wss://broker.emqx.io:8084/mqtt' },
    { url: 'wss://broker.hivemq.com:8884/mqtt' },
    { url: 'wss://public.cloud.shiftr.io', user: 'public', pass: 'public' },
    { url: 'wss://test.mosquitto.org:8081/mqtt' }
  ];
  const ICE = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }];
  const params = new URLSearchParams(location.search);
  const onThisComputer = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);

  const enc = s => new TextEncoder().encode(s);
  const dec = b => new TextDecoder().decode(b);
  const now = () => Date.now();
  function randomId(n) {
    const abc = '23456789abcdefghjkmnpqrstuvwxyz';          // no look-alikes (0/o, 1/l/i)
    let out = '';
    while (out.length < n) crypto.getRandomValues(new Uint8Array(n)).forEach(b => { if (b < 248 && out.length < n) out += abc[b % 31]; });
    return out;
  }

  /* ------------------------------------------------------------------ */
  /* encryption                                                          */
  async function derive(secret) {
    const base = await crypto.subtle.importKey('raw', enc(secret), 'PBKDF2', false, ['deriveBits']);
    const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: enc('survey-showdown-online-v1'), iterations: 100000, hash: 'SHA-256' }, base, 384));
    const key = await crypto.subtle.importKey('raw', bits.slice(0, 32), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
    return { key: key, topic: 'survey-showdown/v1/' + Array.from(bits.slice(32, 46), b => b.toString(16).padStart(2, '0')).join('') };
  }
  async function seal(key, obj) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, key, enc(JSON.stringify(obj))));
    const out = new Uint8Array(12 + ct.length);
    out.set(iv); out.set(ct, 12);
    return out;
  }
  async function open(key, bytes) {
    try { return JSON.parse(dec(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12) }, key, bytes.slice(12)))); }
    catch (e) { return null; }                               // not ours, or damaged
  }

  /* ------------------------------------------------------------------ */
  /* just enough MQTT 3.1.1: connect, subscribe, publish (QoS 0), ping   */
  const mstr = s => { const b = enc(s), o = new Uint8Array(b.length + 2); o[0] = b.length >> 8; o[1] = b.length & 255; o.set(b, 2); return o; };
  class Broker {
    constructor(relay, topics, on) {
      this.relay = relay; this.topics = topics; this.on = on;
      this.ws = null; this.ready = false; this.closed = false; this.tries = 0; this.buf = new Uint8Array(0);
      this.open();
    }
    open() {
      if (this.closed || this.ws) return;
      clearTimeout(this.retryTimer);
      let ws;
      try { ws = new WebSocket(this.relay.url, ['mqtt']); } catch (e) { this.retry(); return; }
      this.ws = ws; ws.binaryType = 'arraybuffer'; this.buf = new Uint8Array(0);
      this.guard = setTimeout(() => { if (this.ws === ws && !this.ready) { try { ws.close(); } catch (e) { /* closing */ } this.lost(ws); } }, 9000);
      ws.onopen = () => {
        const r = this.relay, flags = 0x02 | (r.user ? 0x80 : 0) | (r.pass ? 0x40 : 0);
        this.packet(0x10, [mstr('MQTT'), [4, flags, 0, 60], mstr('ss' + randomId(16)), r.user ? mstr(r.user) : [], r.pass ? mstr(r.pass) : []]);
      };
      ws.onmessage = e => { if (this.ws === ws) this.receive(new Uint8Array(e.data)); };
      ws.onclose = ws.onerror = () => this.lost(ws);
    }
    lost(ws) {
      if (this.ws !== ws) return;
      clearTimeout(this.guard); clearInterval(this.pinger);
      this.ws = null; this.ready = false;
      this.on.change(this);
      this.retry();
    }
    retry() {
      if (this.closed) return;
      clearTimeout(this.retryTimer);
      this.retryTimer = setTimeout(() => this.open(), Math.min(15000, 800 * Math.pow(1.8, this.tries++)));
    }
    kick() { if (!this.closed && !this.ws) { this.tries = 0; this.open(); } }
    close() {
      this.closed = true;
      clearTimeout(this.retryTimer); clearTimeout(this.guard); clearInterval(this.pinger);
      const ws = this.ws; this.ws = null; this.ready = false;
      if (ws) { try { if (ws.readyState === 1) ws.send(new Uint8Array([0xe0, 0])); ws.close(); } catch (e) { /* closing */ } }
    }
    receive(chunk) {
      let buf = chunk;
      if (this.buf.length) { buf = new Uint8Array(this.buf.length + chunk.length); buf.set(this.buf); buf.set(chunk, this.buf.length); }
      let i = 0;
      while (buf.length - i >= 2) {
        let len = 0, mult = 1, j = i + 1, b = 0;
        do { if (j >= buf.length) { j = -1; break; } b = buf[j++]; len += (b & 127) * mult; mult *= 128; } while (b & 128);
        if (j < 0 || buf.length < j + len) break;            // wait for the rest of the packet
        this.handle(buf[i], buf.subarray(j, j + len));
        i = j + len;
      }
      this.buf = buf.slice(i);
    }
    handle(head, body) {
      const type = head >> 4;
      if (type === 2) {                                      // CONNACK
        if (body[1] !== 0) { try { this.ws.close(); } catch (e) { /* closing */ } return; }
        clearTimeout(this.guard);
        this.ready = true; this.tries = 0;
        this.topics.forEach((t, i) => this.packet(0x82, [[0, i + 1], mstr(t), [0]]));
        clearInterval(this.pinger);
        this.pinger = setInterval(() => this.packet(0xc0, []), 25000);
        this.on.change(this);
      } else if (type === 3) {                               // PUBLISH
        const n = (body[0] << 8) | body[1];
        this.on.message(this, dec(body.subarray(2, 2 + n)), body.slice(2 + n + (((head >> 1) & 3) ? 2 : 0)));
      }
    }
    publish(topic, bytes) { return this.ready && this.packet(0x30, [mstr(topic), bytes]); }
    packet(head, parts) {
      const ws = this.ws;
      if (!ws || ws.readyState !== 1) return false;
      const arrs = parts.map(p => (p instanceof Uint8Array ? p : Uint8Array.from(p)));
      const len = arrs.reduce((n, a) => n + a.length, 0);
      const lb = []; let n = len;
      do { let d = n % 128; n = Math.floor(n / 128); if (n) d |= 128; lb.push(d); } while (n);
      const out = new Uint8Array(1 + lb.length + len);
      out[0] = head; out.set(lb, 1);
      let o = 1 + lb.length;
      arrs.forEach(a => { out.set(a, o); o += a.length; });
      try { ws.send(out); return true; } catch (e) { return false; }
    }
  }

  /* ------------------------------------------------------------------ */
  /* direct link (WebRTC data channel)                                   */
  const canDirect = () => !!global.RTCPeerConnection && !params.has('relayonly');
  /** One message with every address in it (no trickling): simple, and it fits one relay message. */
  function gathered(pc) {
    return new Promise(res => {
      if (pc.iceGatheringState === 'complete') return res();
      const t = setTimeout(res, 2500);
      pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') { clearTimeout(t); res(); } });
    });
  }
  const PART = 12000;                                        // long messages travel in pieces
  function dcSend(dc, env) {
    const s = JSON.stringify(env);
    if (s.length <= PART) { dc.send(s); return; }
    const id = randomId(6), n = Math.ceil(s.length / PART);
    for (let i = 0; i < n; i++) dc.send(JSON.stringify({ part: id, i: i, n: n, s: s.slice(i * PART, (i + 1) * PART) }));
  }
  function dcReader(onEnv) {
    let cur = null;                                          // the channel keeps its order, so one at a time is enough
    return e => {
      let m;
      try { m = JSON.parse(e.data); } catch (err) { return; }
      if (m && m.part) {
        if (!cur || cur.id !== m.part) cur = { id: m.part, s: [] };
        cur.s.push(m.s);
        if (cur.s.length < m.n) return;
        try { m = JSON.parse(cur.s.join('')); } catch (err) { m = null; }
        cur = null;
      }
      if (m) onEnv(m);
    };
  }

  /** Player buzzers only need to know when to light up — never send them the answers. */
  function forBuzzer(msg) {
    if (msg.type !== 'state' || !msg.state) return msg;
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

  /* ------------------------------------------------------------------ */
  /* shared by both sides. An envelope is { p: phone id, k: kind, d: data }
   * kinds: m = a game message · hb = heartbeat · offer / answer = direct link set-up          */
  class Base {
    constructor(on) {
      this.on = on;                                          // { message(raw, role), status(patch), open() }
      this.brokers = []; this.queue = Promise.resolve(); this.inbox = Promise.resolve();
      this.stats = { relayIn: 0, relayOut: 0, directIn: 0, directOut: 0 };
      this.relays = RELAYS;
      if (onThisComputer && params.get('relays')) this.relays = params.get('relays').split(',').map(u => ({ url: u }));   // tests
    }
    listen(topics) {
      this.brokers = this.relays.map(r => new Broker(r, topics, {
        change: b => this.brokerChange(b),
        message: (b, topic, bytes) => {
          this.inbox = this.inbox.then(() => this.fromRelay(b, topic, bytes)).catch(e => console.error(e));
        }
      }));
    }
    toRelay(brokers, chan, topic, env) {
      if (!brokers.length) return;
      this.queue = this.queue.then(async () => {
        const bytes = await seal(chan.key, env);
        brokers.forEach(b => { if (b.publish(topic, bytes)) this.stats.relayOut++; });
      }).catch(e => console.error(e));
    }
  }

  /* ------------------------------------------------------------------ */
  /* the TV                                                              */
  class OnlineBoard extends Base {
    constructor(room, key, on) {
      super(on);
      this.phones = new Map();                               // phone id -> { chan, last, via, relayAt, pc, dc }
      this.start(room, key);
    }
    async start(room, key) {
      const h = await derive(room + '|' + key), b = await derive(room);
      this.chans = [Object.assign(h, { role: 'host' }), Object.assign(b, { role: 'buzzer' })];
      this.listen(this.chans.map(c => c.topic + '/up'));
      setInterval(() => this.presence(), 2000);
      this.on.open();
    }
    brokerChange() { this.presence(); }
    presence() {
      const c = { host: 0, buzzer: 0 };
      this.phones.forEach((p, id) => {
        if (now() - p.last < 10000) c[p.chan.role]++;
        else if (now() - p.last > 60000) { this.drop(p); this.phones.delete(id); }
      });
      this.on.status({ online: this.brokers.some(b => b.ready) || [...this.phones.values()].some(p => p.dc && p.dc.readyState === 'open'), mode: 'online', denied: false, display: 1, host: c.host, buzzer: c.buzzer });
    }
    phone(id, chan) {
      let p = this.phones.get(id);
      if (!p || p.chan !== chan) { p = { id: id, chan: chan, last: 0, via: null, relayAt: 0, pc: null, dc: null }; this.phones.set(id, p); }
      const isNew = now() - p.last > 10000;
      p.last = now();
      if (isNew) this.presence();
      return p;
    }
    async fromRelay(broker, topic, bytes) {
      const chan = this.chans.find(c => c.topic + '/up' === topic);
      const env = chan && await open(chan.key, bytes);
      if (!env || typeof env.p !== 'string') return;
      this.stats.relayIn++;
      const p = this.phone(env.p, chan);
      p.via = broker; p.relayAt = now();
      this.fromPhone(p, env, 'relay');
    }
    fromPhone(p, env, route) {
      if (env.k === 'hb') this.reply(p, { p: p.id, k: 'hb' }, route);
      else if (env.k === 'offer') this.answer(p, env.d);
      else if (env.k === 'm' && env.d) this.on.message(Object.assign({}, env.d, { from: p.chan.role }));   // the secret decides the role, not the phone
    }
    reply(p, env, route) {
      if (route === 'direct' && p.dc && p.dc.readyState === 'open') { dcSend(p.dc, env); this.stats.directOut++; }
      else if (p.via) this.toRelay([p.via], p.chan, p.chan.topic + '/down', env);
    }
    async answer(p, offer) {
      if (!canDirect() || !offer) return;
      this.drop(p);
      const pc = p.pc = new RTCPeerConnection({ iceServers: ICE });
      pc.ondatachannel = e => {
        const dc = e.channel;
        dc.onopen = () => { if (p.pc === pc) p.dc = dc; };
        dc.onmessage = dcReader(env => { p.last = now(); this.stats.directIn++; this.fromPhone(p, env, 'direct'); });
        dc.onclose = () => { if (p.dc === dc) p.dc = null; };
      };
      try {
        await pc.setRemoteDescription(offer);
        await pc.setLocalDescription(await pc.createAnswer());
        await gathered(pc);
        if (p.pc === pc) this.reply(p, { p: p.id, k: 'answer', d: { type: 'answer', sdp: pc.localDescription.sdp } }, 'relay');
      } catch (e) { this.drop(p); }                          // no direct link: the relay carries on
    }
    drop(p) { if (p.pc) { try { p.pc.close(); } catch (e) { /* closing */ } } p.pc = null; p.dc = null; }

    send(msg) {
      if (!this.chans) return;
      this.chans.forEach(chan => {
        if (chan.role === 'buzzer' && msg.type === 'pong') return;
        const env = { k: 'm', d: chan.role === 'buzzer' ? forBuzzer(msg) : msg };
        const via = new Set();
        this.phones.forEach(p => {
          if (p.chan !== chan) return;
          if (p.dc && p.dc.readyState === 'open') { try { dcSend(p.dc, env); this.stats.directOut++; } catch (e) { /* the relay has it if needed */ } }
          if (p.via && now() - p.relayAt < 15000) via.add(p.via);   // this phone is listening on the relay
        });
        this.toRelay([...via], chan, chan.topic + '/down', env);
      });
    }
    reconnect() { this.brokers.forEach(b => b.kick()); }
  }

  /* ------------------------------------------------------------------ */
  /* a phone (host or buzzer)                                            */
  class OnlinePhone extends Base {
    constructor(role, room, key, on) {
      super(on);
      this.role = role; this.id = randomId(10);
      this.via = null; this.relayRx = 0; this.directRx = 0; this.up = false;
      this.pc = null; this.dc = null; this.directTries = 0; this.directAt = 0;
      this.waiting = [];
      this.start(room, key);
    }
    async start(room, key) {
      this.chan = await derive(this.role === 'host' ? room + '|' + key : room);
      this.search();
      setInterval(() => this.beat(), 3000);
    }
    /** Look for the TV on every relay; keep the first one it answers on. */
    search() {
      if (this.searching || !this.chan) return;
      this.searching = true;
      this.brokers.forEach(b => b.close());
      this.via = null;
      this.listen([this.chan.topic + '/down']);
    }
    brokerChange(b) {
      if (this.brokers.indexOf(b) < 0) return;
      if (b.ready) {
        this.toRelay([b], this.chan, this.chan.topic + '/up', { p: this.id, k: 'hb' });
        this.waiting.forEach(m => this.toRelay([b], this.chan, this.chan.topic + '/up', { p: this.id, k: 'm', d: m }));
      }
    }
    async fromRelay(broker, topic, bytes) {
      const env = await open(this.chan.key, bytes);
      if (!env || broker.closed) return;
      if (env.p && env.p !== this.id) return;                // meant for another phone
      this.stats.relayIn++;
      this.relayRx = now();
      if (!this.via) {
        this.via = broker; this.searching = false; this.waiting = [];
        this.brokers.forEach(b => { if (b !== broker) b.close(); });
        this.brokers = [broker];
      }
      this.alive();
      if (env.k === 'answer' && this.pc && this.pc.signalingState === 'have-local-offer') this.pc.setRemoteDescription(env.d).catch(() => this.dropDirect());
      this.fromBoard(env);
    }
    fromBoard(env) { if (env.k === 'm' && env.d) this.on.message(Object.assign({}, env.d, { from: 'display' })); }
    alive() {
      if (!this.up) {
        this.up = true;
        this.on.status({ online: true, mode: 'online', denied: false, display: 1 });
        this.on.open();
      }
      if (!this.pc && canDirect() && this.directTries < 4 && now() - this.directAt > 4000 * Math.pow(3, this.directTries)) this.goDirect();
    }
    directFresh() { return !!(this.dc && this.dc.readyState === 'open') && now() - this.directRx < 7000; }
    beat() {
      if (document.hidden) return;
      const heard = Math.max(this.relayRx, this.directRx);
      if (this.up && now() - heard > 9000) { this.up = false; this.on.status({ online: false, display: 0 }); }
      if (now() - heard > 9000 && !this.searching) { this.dropDirect(); this.search(); }
      if (this.searching && now() - heard > 9000) this.brokers.forEach(b => { if (!b.ready && b.tries > 3) b.kick(); });
      this.post({ p: this.id, k: 'hb' });
    }

    async goDirect() {
      this.directTries++; this.directAt = now();
      const pc = this.pc = new RTCPeerConnection({ iceServers: ICE });
      const dc = pc.createDataChannel('ss');
      const give = setTimeout(() => { if (this.pc === pc && !this.dc) this.dropDirect(); }, 15000);
      dc.onopen = () => { if (this.pc !== pc) return; clearTimeout(give); this.dc = dc; this.directRx = now(); this.directTries = 1; };
      dc.onmessage = dcReader(env => { this.directRx = now(); this.stats.directIn++; this.alive(); this.fromBoard(env); });
      dc.onclose = () => { if (this.dc === dc) this.dropDirect(); };
      pc.onconnectionstatechange = () => { if (this.pc === pc && pc.connectionState === 'failed') this.dropDirect(); };
      try {
        await pc.setLocalDescription(await pc.createOffer());
        await gathered(pc);
        if (this.pc === pc) this.post({ p: this.id, k: 'offer', d: { type: 'offer', sdp: pc.localDescription.sdp } });
      } catch (e) { this.dropDirect(); }
    }
    dropDirect() {
      const pc = this.pc;
      this.pc = null; this.dc = null; this.directAt = now();
      if (pc) { try { pc.close(); } catch (e) { /* closing */ } }
    }

    /** Direct when it is answering; otherwise the relay too (the TV ignores what it already has). */
    post(env) {
      if (this.dc && this.dc.readyState === 'open') { try { dcSend(this.dc, env); this.stats.directOut++; } catch (e) { /* relay below */ } }
      if (this.directFresh()) return true;
      const ready = this.brokers.filter(b => b.ready);
      this.toRelay(ready, this.chan, this.chan && this.chan.topic + '/up', env);
      return ready.length > 0;
    }
    send(msg) {
      if (!this.chan || !this.post({ p: this.id, k: 'm', d: msg })) {       // still connecting: say it once a relay is up
        this.waiting.push(msg);
        if (this.waiting.length > 5) this.waiting.shift();
      }
    }
    /** The phone woke up, or the board stopped answering. */
    reconnect() {
      if (!this.chan || this.directFresh()) return;
      if (now() - this.relayRx < 4000) return;                               // the relay is fine
      this.dropDirect(); this.directTries = Math.min(this.directTries, 1);
      if (this.searching) { this.brokers.forEach(b => b.kick()); return; }
      this.search();
    }
  }

  /* ------------------------------------------------------------------ */
  /** The TV's room: kept between visits so the host's phone finds the board again after a reload.
   *  A second board tab gets its own room, so two boards never answer the same phone. */
  async function boardRoom() {
    const fresh = () => ({ room: randomId(8), key: randomId(14) });
    const ok = r => r && /^[a-z0-9]{8}$/.test(r.room) && /^[a-z0-9]{14}$/.test(r.key);
    const read = s => { try { return JSON.parse(s.getItem('ss.v1.room')); } catch (e) { return null; } };
    const write = (s, r) => { try { s.setItem('ss.v1.room', JSON.stringify(r)); } catch (e) { /* private window */ } };
    let r = null;
    try { r = read(sessionStorage); } catch (e) { /* blocked */ }
    if (!ok(r)) { try { r = read(localStorage); } catch (e) { r = null; } }
    if (!ok(r)) r = fresh();
    if (navigator.locks) {
      const free = await new Promise(res => {
        const stop = new AbortController();
        const t = setTimeout(() => stop.abort(), 1500);                        // a reloading page lets go within moments
        navigator.locks.request('ss.room.' + r.room, { signal: stop.signal }, () => { clearTimeout(t); res(true); return new Promise(() => {}); }).catch(() => res(false));
      });
      if (!free) { r = fresh(); write(sessionStorage, r); return r; }
    }
    write(localStorage, r);
    return r;
  }

  global.SSOnline = {
    /** Can this browser do it? (needs a secure page: https, or this computer) */
    supported: !!(global.crypto && crypto.subtle && global.WebSocket && global.TextEncoder),
    boardRoom: boardRoom,
    board: (room, key, on) => new OnlineBoard(room, key, on),
    phone: (role, room, key, on) => new OnlinePhone(role, room, key, on)
  };
})(window);
