'use strict';
// Command queue between the server and a laptop helper (long polling, outbound only from the laptop).
const crypto = require('crypto');

function createDevices(clock = Date.now) {
  const queues = new Map();   // device -> [{id, action, value}]
  const waiters = new Map();  // device -> resolve fn of a pending poll
  const pending = new Map();  // id -> {resolve, timer}
  const seen = new Map();     // device -> last poll time

  function isOnline(device, now = clock()) { return now - (seen.get(device) || 0) < 45000; }

  function deliver(device) {
    const q = queues.get(device) || [];
    const w = waiters.get(device);
    if (w && q.length) { waiters.delete(device); clearTimeout(w.timer); w.resolve(q.shift()); }
  }

  function enqueue(device, cmd, waitMs = 8000) {
    const id = crypto.randomBytes(6).toString('hex');
    const item = { id, action: cmd.action, value: cmd.value == null ? '' : String(cmd.value) };
    if (!queues.has(device)) queues.set(device, []);
    const q = queues.get(device);
    if (q.length >= 20) return Promise.resolve({ ok: false, message: 'too many waiting commands' });
    q.push(item);
    deliver(device);
    return new Promise(resolve => {
      const timer = setTimeout(() => { pending.delete(id); resolve({ ok: false, message: 'no answer from the laptop helper in time' }); }, waitMs);
      pending.set(id, { resolve, timer });
    });
  }

  function poll(device, timeoutMs = 25000) {
    seen.set(device, clock());
    const q = queues.get(device) || [];
    if (q.length) return Promise.resolve(q.shift());
    return new Promise(resolve => {
      const old = waiters.get(device);
      if (old) { clearTimeout(old.timer); old.resolve(null); }
      const timer = setTimeout(() => { waiters.delete(device); seen.set(device, clock()); resolve(null); }, timeoutMs);
      waiters.set(device, { resolve, timer });
    });
  }

  function report(id, result) {
    const p = pending.get(id);
    if (!p) return false;
    clearTimeout(p.timer); pending.delete(id);
    p.resolve({ ok: !!result.ok, message: String(result.message || '').slice(0, 200) });
    return true;
  }

  return { enqueue, poll, report, isOnline };
}
module.exports = { createDevices };
