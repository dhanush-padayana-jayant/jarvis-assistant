'use strict';
// Tiny store: a JSON file on disk (atomic writes), optionally mirrored to a free Supabase table so data
// survives hosts that wipe their disk on restart (Render's free plan does).
const fs = require('fs');
const path = require('path');

function createStore(dir, opts = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'jarvis.json');
  const fetchImpl = opts.fetchImpl || fetch;
  const remote = opts.supabaseUrl && opts.supabaseKey
    ? { url: opts.supabaseUrl.replace(/\/+$/, ''), key: opts.supabaseKey } : null;
  let data = { reminders: [], todos: [], notes: [], seq: 0 };
  const merge = raw => { if (raw && typeof raw === 'object') for (const k of Object.keys(data)) if (raw[k] !== undefined) data[k] = raw[k]; };
  try { merge(JSON.parse(fs.readFileSync(file, 'utf8'))); } catch { /* first run */ }

  const headers = () => ({ apikey: remote.key, authorization: 'Bearer ' + remote.key, 'content-type': 'application/json' });
  let pushing = Promise.resolve();
  let timer = null;

  async function init() {
    if (!remote) return { remote: false };
    try {
      const r = await fetchImpl(`${remote.url}/rest/v1/jarvis_state?id=eq.main&select=data`, { headers: headers(), signal: AbortSignal.timeout(10000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const rows = await r.json();
      if (rows[0] && rows[0].data) merge(rows[0].data);
      return { remote: true, loaded: !!rows[0] };
    } catch (e) {
      console.error('supabase load failed:', e.message);
      return { remote: true, error: e.message };
    }
  }

  function pushRemote() {
    if (!remote) return pushing;
    const body = JSON.stringify({ id: 'main', data, updated_at: new Date().toISOString() });
    pushing = pushing.then(async () => {
      try {
        const r = await fetchImpl(`${remote.url}/rest/v1/jarvis_state?on_conflict=id`, {
          method: 'POST', headers: { ...headers(), prefer: 'resolution=merge-duplicates,return=minimal' }, body, signal: AbortSignal.timeout(10000) });
        if (!r.ok) console.error('supabase save failed: HTTP', r.status);
      } catch (e) { console.error('supabase save failed:', e.message); }
    });
    return pushing;
  }

  function flush() {
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data));
    fs.renameSync(tmp, file);
    return pushRemote();
  }
  function save() {
    if (timer) return;
    timer = setTimeout(() => { timer = null; try { flush(); } catch (e) { console.error('save failed', e.message); } }, 300);
    timer.unref();
  }
  function nextId(prefix) { data.seq += 1; return prefix + data.seq; }
  return { data, save, flush, nextId, init };
}
module.exports = { createStore };
