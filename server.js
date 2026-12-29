'use strict';
// Jarvis server: static PWA + JSON API. Zero npm dependencies.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { createStore } = require('./lib/store');
const { createDevices } = require('./lib/devices');
const { createTools } = require('./lib/tools');
const gemini = require('./lib/gemini');
const { createTts } = require('./lib/tts');
const { tryFast } = require('./lib/fast');

const PUBLIC = path.join(__dirname, 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };

function sha(s) { return crypto.createHash('sha256').update(String(s)).digest(); }

function createServer(opts = {}) {
  const env = opts.env || process.env;
  const PIN = env.JARVIS_PIN || '';
  const KEY = env.GEMINI_API_KEY || '';
  const models = [...new Set([env.GEMINI_MODEL, 'gemini-flash-lite-latest', 'gemini-flash-latest'].filter(Boolean))];
  const store = opts.store || createStore(env.DATA_DIR || path.join(__dirname, 'data'), { supabaseUrl: env.SUPABASE_URL, supabaseKey: env.SUPABASE_SERVICE_KEY, fetchImpl: opts.fetchImpl });
  const now = opts.now || (() => Date.now());
  const devices = opts.devices || createDevices(now);
  const fetchImpl = opts.fetchImpl || fetch;
  const tts = createTts(opts.espeakBin || env.ESPEAK_BIN || 'espeak-ng');
  const ttsHits = new Map();

  async function fetchJson(url) {
    const r = await fetchImpl(url, { signal: AbortSignal.timeout(10000), headers: { 'user-agent': 'jarvis-assistant/1.0' } });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }
  async function fetchText(url) {
    const r = await fetchImpl(url, { signal: AbortSignal.timeout(10000), headers: { 'user-agent': 'jarvis-assistant/1.0' } });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.text();
  }

  // --- rate limits and PIN lockout (in memory) ---
  const fails = new Map();      // ip -> [timestamps]
  const hits = new Map();       // ip -> [timestamps]
  function recent(map, ip, windowMs) {
    const t = now(); const arr = (map.get(ip) || []).filter(x => t - x < windowMs); map.set(ip, arr); return arr;
  }
  function authOk(req) {
    if (!PIN) return false;
    const ip = req.socket.remoteAddress || '?';
    if (recent(fails, ip, 600000).length >= 10) return 'locked';
    const given = req.headers['x-jarvis-pin'] || '';
    const ok = crypto.timingSafeEqual(sha(given), sha(PIN));
    if (!ok) fails.get(ip).push(now());
    return ok;
  }

  function send(res, code, obj, headers = {}) {
    const body = JSON.stringify(obj);
    res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers });
    res.end(body);
  }
  function readBody(req, limit = 20000) {
    return new Promise((resolve, reject) => {
      let n = 0; const chunks = [];
      req.on('data', c => { n += c.length; if (n > limit) { reject(Object.assign(new Error('too big'), { status: 413 })); req.destroy(); } else chunks.push(c); });
      req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch { reject(Object.assign(new Error('bad json'), { status: 400 })); } });
      req.on('error', reject);
    });
  }

  function publicState() {
    const d = store.data;
    return {
      reminders: d.reminders.filter(r => !r.done).sort((a, b) => a.at - b.at).slice(0, 100),
      todos: d.todos.filter(t => !t.done).slice(0, 100),
      notes: d.notes.slice(-50).reverse(),
      laptopOnline: devices.isOnline('laptop', now()),
      serverTime: now(),
    };
  }

  const SECURITY = {
    'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY',
    'content-security-policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  };

  function serveStatic(req, res, pathname) {
    let rel = pathname === '/' ? '/index.html' : pathname;
    const file = path.normalize(path.join(PUBLIC, rel));
    if (!file.startsWith(PUBLIC + path.sep)) { res.writeHead(404); return res.end(); }
    fs.readFile(file, (err, buf) => {
      if (err) { res.writeHead(404, { 'content-type': 'text/plain' }); return res.end('Not found'); }
      const ext = path.extname(file);
      res.writeHead(200, { 'content-type': MIME[ext] || 'application/octet-stream', 'cache-control': ext === '.html' || file.endsWith('sw.js') ? 'no-cache' : 'public, max-age=3600', ...SECURITY });
      res.end(buf);
    });
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const p = url.pathname;
    try {
      if (p === '/health') return send(res, 200, { status: 'ok', configured: { pin: !!PIN, gemini: !!KEY }, laptopOnline: devices.isOnline('laptop', now()), cloudStorage: !!(env.SUPABASE_URL && env.SUPABASE_SERVICE_KEY) });
      if (!p.startsWith('/api/')) return serveStatic(req, res, p);

      const a = authOk(req);
      if (a === 'locked') return send(res, 429, { error: 'Too many wrong PINs. Wait 10 minutes.' });
      if (!PIN) return send(res, 503, { error: 'Server setup incomplete: set JARVIS_PIN in the server settings.' });
      if (!a) return send(res, 401, { error: 'Wrong PIN' });
      const ip = req.socket.remoteAddress || '?';

      if (p === '/api/ping') return send(res, 200, { ok: true, gemini: !!KEY });

      if (p === '/api/state' && req.method === 'GET') return send(res, 200, publicState());

      if (p === '/api/ack' && req.method === 'POST') {
        const b = await readBody(req);
        const r = store.data.reminders.find(x => x.id === b.id);
        if (r) { r.done = true; store.save(); }
        return send(res, 200, { ok: true });
      }

      if (p === '/api/chat' && req.method === 'POST') {
        if (recent(hits, ip, 60000).length >= 40) return send(res, 429, { reply: 'Slow down a little, you are sending requests too fast.' });
        hits.get(ip).push(now());
        const b = await readBody(req);
        const text = String(b.text || '').trim();
        if (!text) return send(res, 400, { error: 'empty' });
        const device = ['phone', 'phone-native', 'laptop'].includes(b.device) ? b.device : 'unknown';
        const tz = typeof b.tz === 'string' && b.tz.length < 60 ? b.tz : 'UTC';
        const tools = createTools({ store, devices, fetchJson, fetchText, now, tz, device });
        const helperOnline = devices.isOnline('laptop', now());
        try {
          const fast = await tryFast({ text, device, tz, helperOnline, tools, devices, now: now() });
          if (fast) return send(res, 200, { reply: fast.reply, actions: fast.actions, state: publicState(), fast: true });
        } catch (e) { console.error('fast path error', String(e.message).slice(0, 200)); }
        if (!KEY) return send(res, 200, { reply: 'My brain is not connected yet. Add GEMINI_API_KEY in the server settings.', actions: [] });
        try {
          const out = await gemini.chat({ apiKey: KEY, models, text, history: b.history, tools, tz, device, helperOnline: devices.isOnline('laptop', now()), now: now(), fetchImpl });
          return send(res, 200, { reply: out.reply, actions: out.actions, state: publicState() });
        } catch (e) {
          console.error('gemini error', e.status || '', String(e.message).slice(0, 200));
          return send(res, 200, { reply: gemini.friendlyError(e), actions: [] });
        }
      }

      if (p === '/api/tts' && req.method === 'POST') {
        if (recent(ttsHits, ip, 60000).length >= 60) return send(res, 429, { error: 'too many speech requests' });
        ttsHits.get(ip).push(now());
        const b = await readBody(req);
        try {
          const wav = await tts.synth(b.text);
          res.writeHead(200, { 'content-type': 'audio/wav', 'cache-control': 'no-store', 'content-length': wav.length });
          return res.end(wav);
        } catch (e) {
          return send(res, e.code === 'EMPTY' ? 400 : 503, { error: e.code === 'UNAVAILABLE' ? 'robot voice is not installed on this server' : 'speech failed' });
        }
      }

      // Laptop helper endpoints
      if (p === '/api/device/poll' && req.method === 'GET') {
        const cmd = await devices.poll('laptop', Number(url.searchParams.get('wait')) || 25000);
        return send(res, 200, { command: cmd });
      }
      if (p === '/api/device/result' && req.method === 'POST') {
        const b = await readBody(req);
        return send(res, 200, { ok: devices.report(String(b.id || ''), b) });
      }
      return send(res, 404, { error: 'not found' });
    } catch (e) {
      if (e.status) return send(res, e.status, { error: e.message });
      console.error('server error', e);
      return send(res, 500, { error: 'server error' });
    }
  });
  server.store = store; server.devices = devices;
  return server;
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  const s = createServer();
  s.store.init().then(info => {
    s.listen(port, () => console.log(`Jarvis on :${port} (pin ${process.env.JARVIS_PIN ? 'set' : 'MISSING'}, gemini ${process.env.GEMINI_API_KEY ? 'set' : 'MISSING'}, cloud storage ${info.remote ? (info.error ? 'ERROR' : 'on') : 'off'})`));
  });
  const bye = () => { Promise.resolve(s.store.flush()).finally(() => process.exit(0)); setTimeout(() => process.exit(0), 3000); };
  process.on('SIGTERM', bye); process.on('SIGINT', bye);
}
module.exports = { createServer };
