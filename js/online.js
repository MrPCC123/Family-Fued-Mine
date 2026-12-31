/*
 * Survey Showdown — online mode: phones reach the TV over the internet.
 *
 * Used only when the game is opened from a plain web address (GitHub Pages), where there is no
 * START GAME server to pass messages on. Same messages as the local server, but they travel through
 * free public MQTT brokers over secure WebSockets, which works on any Wi-Fi or mobile data. The TV
 * listens on all of them; the phone tries all of them and keeps the first one the TV answers on.
 * Everything is end-to-end encrypted (AES-GCM), and the topic names are derived from the secret in
 * the QR code, so a broker only sees scrambled bytes.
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
   * kinds: m = a game message · hb = heartbeat                                              */
  class Base {
    constructor(on) {
      this.on = on;                                          // { message(raw, role), status(patch), open() }
      this.brokers = []; this.queue = Promise.resolve(); this.inbox = Promise.resolve();
      this.stats = { in: 0, out: 0 };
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
        brokers.forEach(b => { if (b.publish(topic, bytes)) this.stats.out++; });
      }).catch(e => console.error(e));
    }
  }

  /* ------------------------------------------------------------------ */
  /* the TV                                                              */
  class OnlineBoard extends Base {
    constructor(room, key, on) {
      super(on);
      this.phones = new Map();                               // phone id -> { chan, last, via }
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
        else if (now() - p.last > 60000) this.phones.delete(id);
      });
      this.on.status({ online: this.brokers.some(b => b.ready), mode: 'online', denied: false, display: 1, host: c.host, buzzer: c.buzzer });
    }
    phone(id, chan) {
      let p = this.phones.get(id);
      if (!p || p.chan !== chan) { p = { id: id, chan: chan, last: 0, via: null }; this.phones.set(id, p); }
      const isNew = now() - p.last > 10000;
      p.last = now();
      if (isNew) this.presence();
      return p;
    }
    async fromRelay(broker, topic, bytes) {
      const chan = this.chans.find(c => c.topic + '/up' === topic);
      const env = chan && await open(chan.key, bytes);
      if (!env || typeof env.p !== 'string') return;
      this.stats.in++;
      const p = this.phone(env.p, chan);
      p.via = broker;
      if (env.k === 'hb') this.toRelay([broker], chan, chan.topic + '/down', { p: p.id, k: 'hb' });
      else if (env.k === 'm' && env.d) this.on.message(Object.assign({}, env.d, { from: chan.role }));   // the secret decides the role, not the phone
    }

    send(msg) {
      if (!this.chans) return;
      this.chans.forEach(chan => {
        if (chan.role === 'buzzer' && msg.type === 'pong') return;
        const env = { k: 'm', d: chan.role === 'buzzer' ? forBuzzer(msg) : msg };
        const via = new Set();
        this.phones.forEach(p => { if (p.chan === chan && p.via && now() - p.last < 15000) via.add(p.via); });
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
      this.via = null; this.heard = 0; this.up = false;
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
      this.stats.in++;
      this.heard = now();
      if (!this.via) {
        this.via = broker; this.searching = false; this.waiting = [];
        this.brokers.forEach(b => { if (b !== broker) b.close(); });
        this.brokers = [broker];
      }
      if (!this.up) {
        this.up = true;
        this.on.status({ online: true, mode: 'online', denied: false, display: 1 });
        this.on.open();
      }
      if (env.k === 'm' && env.d) this.on.message(Object.assign({}, env.d, { from: 'display' }));
    }
    beat() {
      if (document.hidden) return;
      const quiet = now() - this.heard > 9000;
      if (this.up && quiet) { this.up = false; this.on.status({ online: false, display: 0 }); }
      if (quiet && !this.searching) this.search();
      this.post({ p: this.id, k: 'hb' });
    }

    post(env) {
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
      if (!this.chan || now() - this.heard < 4000) return;                   // the connection is fine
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
