// Test harness: real server + scripted fake Gemini, used by e2e.py. Not part of production.
const { createServer } = require('../server');
const os = require('os'), fs = require('fs'), path = require('path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jv-e2e-'));
const fetchImpl = async (url, init) => {
  url = String(url);
  if (!url.includes('generativelanguage')) return { ok: false, status: 404, json: async () => ({}), text: async () => '' };
  const body = JSON.parse(init.body);
  const last = body.contents[body.contents.length - 1];
  const part = last.parts[0];
  const say = text => ({ ok: true, status: 200, json: async () => ({ candidates: [{ content: { role: 'model', parts: [{ text }] } }] }) });
  const call = (name, args) => ({ ok: true, status: 200, json: async () => ({ candidates: [{ content: { role: 'model', parts: [{ functionCall: { name, args } }] } }] }) });
  if (part.functionResponse) {
    const r = part.functionResponse.response.result;
    return say(r && r.ok ? 'Done. ' + (part.functionResponse.name) : 'Failed: ' + JSON.stringify(r));
  }
  const t = part.text.toLowerCase();
  if (t.includes('volume')) return call('laptop_control', { action: 'volume_set', value: '35' });
  if (t.includes('calculator')) return call('laptop_control', { action: 'open_app', value: 'calculator' });
  if (t.includes('timer')) return call('set_timer', { seconds: 2, label: 'egg' });
  if (t.includes('google')) return call('open_website', { url: 'https://example.com' });
  if (t.includes('whatsapp')) return call('open_phone_app', { name: /unknown/.test(t) ? 'Zzz Unknown' : 'WhatsApp' });
  if (t.includes('<script>')) return say('<img src=x onerror=window.__xss=1> reply');
  return say('You said: ' + part.text);
};
const fakeBin = require('path').join(dir, 'espeak-ng');
require('fs').copyFileSync(require('path').join(__dirname, 'fake_espeak.py'), fakeBin); require('fs').chmodSync(fakeBin, 0o755);
const s = createServer({ env: { JARVIS_PIN: '1234', GEMINI_API_KEY: 'k', DATA_DIR: dir, ESPEAK_BIN: fakeBin }, fetchImpl });
s.listen(Number(process.argv[2]) || 3111, '127.0.0.1', () => console.log('ready'));
