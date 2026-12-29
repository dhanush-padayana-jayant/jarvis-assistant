'use strict';
// Robotic text-to-speech through the free espeak-ng program (installed in the Docker image).
// Text goes in on stdin (never on the command line), a WAV comes out on stdout.
const { spawn } = require('child_process');

function createTts(bin = 'espeak-ng') {
  const cache = new Map();             // small cache of recent phrases
  function synth(text) {
    const t = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 600);
    if (!t) return Promise.reject(Object.assign(new Error('empty'), { code: 'EMPTY' }));
    if (cache.has(t)) return Promise.resolve(cache.get(t));
    return new Promise((resolve, reject) => {
      // en-gb male voice, a little slow and low; the browser adds the metallic effect.
      const p = spawn(bin, ['-v', 'en-gb+m3', '-s', '140', '-p', '18', '-g', '3', '--stdin', '--stdout'], { stdio: ['pipe', 'pipe', 'ignore'] });
      const out = []; let size = 0; let settled = false;
      const fail = e => { if (!settled) { settled = true; reject(e); } };
      const timer = setTimeout(() => { p.kill('SIGKILL'); fail(Object.assign(new Error('timeout'), { code: 'TIMEOUT' })); }, 10000);
      p.on('error', e => { clearTimeout(timer); fail(Object.assign(new Error('espeak unavailable'), { code: e.code === 'ENOENT' ? 'UNAVAILABLE' : 'FAILED' })); });
      p.stdout.on('data', c => { size += c.length; if (size > 8e6) { p.kill('SIGKILL'); fail(Object.assign(new Error('too large'), { code: 'FAILED' })); } else out.push(c); });
      p.on('close', code => {
        clearTimeout(timer);
        const buf = Buffer.concat(out);
        if (settled) return;
        if (code !== 0 || buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF') return fail(Object.assign(new Error('espeak failed'), { code: 'FAILED' }));
        settled = true;
        if (cache.size >= 30) cache.delete(cache.keys().next().value);
        cache.set(t, buf); resolve(buf);
      });
      p.stdin.on('error', () => {});
      p.stdin.end(t);
    });
  }
  return { synth };
}
module.exports = { createTts };
