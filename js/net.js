/*
 * Survey Showdown — messaging between the TV board, host phones and buzzers.
 *
 * Transports (used together; duplicates are filtered by message id):
 *   1. Local server  — Server-Sent Events (/api/stream) + POST (/api/send).
 *                      Falls back to polling (/api/poll) if SSE is unavailable
 *                      (e.g. the PowerShell server).
 *   2. Online       — opened from a plain web address (GitHub Pages): an encrypted internet
 *                      connection between the phone and the TV (online.js).
 *   3. Same computer — BroadcastChannel + localStorage events, so a host window
 *                      on the laptop works even when index.html is opened directly.
 */
(function (global) {
  'use strict';

  const params = new URLSearchParams(location.search);
  const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-5);
  const CHANNEL = 'survey-showdown-v1';
  // a web host that only serves files: there is no game server to talk to
  const STATIC = /\.(github\.io|netlify\.app|pages\.dev)$/.test(location.hostname) || params.has('online');
  const hash = new URLSearchParams(location.hash.slice(1));   // the online secrets: after the #, so they never reach the web host

  class Link {
    /**
     * @param {'display'|'host'|'buzzer'} role
     * @param {{key?:string, onMessage?:Function, onStatus?:Function, onConnect?:Function}} opts
     */
    constructor(role, opts) {
      opts = opts || {};
      this.role = role;
      this.key = opts.key || params.get('k') || '';
      this.onMessage = opts.onMessage || function () {};
      this.onStatus = opts.onStatus || function () {};
      this.onConnect = opts.onConnect || function () {};
      this.seen = new Map();
      this.status = { online: false, mode: 'none', denied: false, display: 0, host: 0, buzzer: 0 };
      this.isHttp = /^https?:$/.test(location.protocol);
      this.pollId = uid();
      this.pollSeq = -1;
      this.polling = false;
      this.es = null;
      this.sseFails = 0;
      this.setupLocal();
      this.online = null;
      if (role !== 'display' && hash.get('r')) this.startOnline(hash.get('r'), hash.get('k') || '');
      else if (!STATIC) { if (this.isHttp) this.connect(); }
      else {
        this.isHttp = false;                     // the board calls startOnline() itself once it has a room
        if (role !== 'display' && params.get('local') !== '1') setTimeout(() => this.setStatus({ denied: true }), 0);
      }
      document.addEventListener('visibilitychange', () => { if (!document.hidden) this.ensure(); });
      global.addEventListener('online', () => this.ensure());
      global.addEventListener('pageshow', () => this.ensure());
    }

    /* ---------------- online (no game server) ---------------- */
    startOnline(room, key) {
      this.isHttp = false;
      this.closeES();
      if (!global.SSOnline || !global.SSOnline.supported) return;
      const on = {
        message: m => this.handleRaw(m),
        status: st => this.setStatus(st),
        open: () => { try { this.onConnect(); } catch (e) { console.error(e); } }
      };
      this.online = this.role === 'display' ? global.SSOnline.board(room, key, on) : global.SSOnline.phone(this.role, room, key, on);
    }

    /* ---------------- sending ---------------- */
    /** opts.keepalive: only for a goodbye sent while the page is closing. */
    send(type, data, opts) {
      const msg = Object.assign({ type: type, id: uid(), from: this.role, t: Date.now() }, data || {});
      this.seen.set(msg.id, Date.now());
      const raw = JSON.stringify(msg);
      try { if (this.bc) this.bc.postMessage(raw); } catch (e) { /* ignore */ }
      try { localStorage.setItem('ss.bus.' + this.role, raw); } catch (e) { /* storage full or blocked */ }
      if (this.online) this.online.send(msg);
      else if (this.isHttp && !this.status.denied) {
        // keepalive ONLY for a goodbye while the page closes: browsers cap in-flight keepalive
        // requests and silently fail the rest ("Failed to fetch") — after a few hundred taps
        // and heartbeats the phone's taps stopped reaching the TV.
        const closing = !!(opts && opts.keepalive);
        fetch('/api/send?role=' + this.role + '&k=' + encodeURIComponent(this.key), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: raw,
          keepalive: closing && raw.length < 2000,
          cache: 'no-store'
        }).then(r => {
          this.sent = (this.sent || 0) + 1;
          if (r.status === 403) this.setStatus({ denied: true, online: false });
          else if (r.ok && this.sendFailed) { this.sendFailed = false; this.onConnect(); }
          if (r.body && r.body.cancel) r.body.cancel().catch(() => {});   // done with it: free the request
        }).catch(e => {
          this.sendErrors = (this.sendErrors || 0) + 1;
          this.lastSendError = String(e && e.message || e);
          this.sendFailed = true;                   // resync on the next message / reconnect
        });
      }
      return msg;
    }

    /* ---------------- receiving ---------------- */
    handleRaw(raw) {
      let m;
      try { m = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (e) { return; }
      if (!m || typeof m !== 'object') return;
      if (m.type === 'presence') {
        this.setStatus({ display: m.display || 0, host: m.host || 0, buzzer: m.buzzer || 0 });
        return;
      }
      if (!m.id || this.seen.has(m.id)) return;
      this.seen.set(m.id, Date.now());
      if (this.seen.size > 600) {
        const cut = Date.now() - 120000;
        for (const [k, t] of this.seen) if (t < cut) this.seen.delete(k);
      }
      if (m.from === this.role) return;          // ignore messages from my own role
      try { this.onMessage(m); } catch (e) { console.error(e); }
    }

    setStatus(patch) {
      const before = JSON.stringify(this.status);
      Object.assign(this.status, patch);
      if (JSON.stringify(this.status) !== before) {
        try { this.onStatus(Object.assign({}, this.status)); } catch (e) { console.error(e); }
      }
    }

    /* ---------------- local (same computer) ---------------- */
    setupLocal() {
      try {
        this.bc = new BroadcastChannel(CHANNEL);
        this.bc.onmessage = e => this.handleRaw(e.data);
      } catch (e) { this.bc = null; }
      global.addEventListener('storage', e => {
        if (e.key && e.key.indexOf('ss.bus.') === 0 && e.newValue) this.handleRaw(e.newValue);
      });
    }

    /* ---------------- server: SSE with polling fallback ---------------- */
    connect() {
      if (!this.isHttp || this.polling) return;
      if (!global.EventSource) return this.startPolling();
      this.closeES();
      let opened = false;
      const es = new EventSource('/api/stream?role=' + this.role + '&k=' + encodeURIComponent(this.key));
      this.es = es;
      es.onopen = () => {
        opened = true;
        this.sseFails = 0;
        this.setStatus({ online: true, mode: 'live', denied: false });
        try { this.onConnect(); } catch (e) { console.error(e); }
      };
      es.onmessage = e => this.handleRaw(e.data);
      es.onerror = () => {
        if (this.es !== es) return;
        this.setStatus({ online: false });
        if (es.readyState === 2 /* CLOSED */) {
          this.closeES();
          // Find out why: bad key (403), no SSE support (404 -> poll) or server down.
          this.probe().then(kind => {
            if (kind === 'denied') this.setStatus({ denied: true });
            else if (kind === 'noapi') { this.setStatus({ mode: 'local' }); setTimeout(() => this.connect(), 15000); }
            else if (kind === 'poll') this.startPolling();
            else setTimeout(() => this.connect(), opened ? 1500 : 3000);
          });
        }
      };
    }

    probe() {
      return fetch('/api/poll?role=' + this.role + '&k=' + encodeURIComponent(this.key) + '&id=' + this.pollId + '&since=999999999', { cache: 'no-store' })
        .then(r => r.status === 403 ? 'denied' : r.status === 404 ? 'noapi' : (r.ok ? 'poll' : 'down'))
        .catch(() => 'down');
    }

    closeES() {
      if (this.es) { try { this.es.close(); } catch (e) { /* ignore */ } }
      this.es = null;
    }

    startPolling() {
      if (this.polling) return;
      this.closeES();
      this.polling = true;
      this.pollSeq = -1;
      const tick = () => {
        if (!this.polling) return;
        const url = '/api/poll?role=' + this.role + '&k=' + encodeURIComponent(this.key) +
          '&id=' + this.pollId + '&since=' + this.pollSeq;
        fetch(url, { cache: 'no-store' })
          .then(r => {
            if (r.status === 403) { this.setStatus({ online: false, denied: true }); return null; }
            if (r.status === 404) { this.polling = false; this.setStatus({ online: false, mode: 'local' }); setTimeout(() => this.connect(), 15000); return null; }
            return r.json();
          })
          .then(j => {
            if (!j) return;
            const wasOnline = this.status.online;
            this.pollSeq = j.seq;
            this.setStatus(Object.assign({ online: true, mode: 'poll', denied: false }, j.presence || {}));
            if (!wasOnline) { try { this.onConnect(); } catch (e) { console.error(e); } }
            (j.msgs || []).forEach(m => this.handleRaw(m));
          })
          .catch(() => this.setStatus({ online: false }))
          .then(() => { if (this.polling) setTimeout(tick, this.status.denied ? 4000 : (document.hidden ? 1500 : 280)); });
      };
      tick();
    }

    /** Called when the page becomes visible again (phones suspend connections). */
    ensure() {
      if (this.online) { this.online.reconnect(); return; }
      if (!this.isHttp) return;
      if (this.polling) return;
      if (!this.es || this.es.readyState !== 1 /* not OPEN */) this.connect();
    }

    /**
     * Start a fresh connection now. Phones (iPhones especially) can leave a live
     * stream looking "open" after it silently died, so the host calls this when the
     * board stops answering.
     */
    reconnect() {
      if (this.online) { this.online.reconnect(); return; }
      if (!this.isHttp || this.status.denied) return;
      if (this.polling) return;              // polling recovers by itself on the next tick
      this.connect();                        // connect() closes the old stream first
    }
  }

  Link.STATIC = STATIC;
  global.SSLink = Link;
  global.SSParams = params;
})(window);
