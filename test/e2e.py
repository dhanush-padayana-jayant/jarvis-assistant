"""Browser end-to-end test of the Jarvis PWA against the real server and a scripted fake Gemini."""
import subprocess, sys, time, os
from playwright.sync_api import sync_playwright

PORT = 3111
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
srv = subprocess.Popen(['node', 'test/e2e_server.js', str(PORT)], cwd=root, stdout=subprocess.PIPE, text=True)
srv.stdout.readline()
base = f'http://127.0.0.1:{PORT}'
ok = fail = 0
def check(name, cond, extra=''):
    global ok, fail
    if cond: ok += 1; print('PASS', name)
    else: fail += 1; print('FAIL', name, extra)

NATIVE_STUB = """
window.__native = {alarms: [], opened: [], urls: [], spoken: []};
window.JarvisNative = {
  setAlarm: (at, text, kind) => window.__native.alarms.push([at, text, kind]),
  cancelAlarm: id => {}, openApp: n => window.__native.opened.push(n), openUrl: u => window.__native.urls.push(u),
  speak: t => { window.__native.spoken.push(t); setTimeout(() => window.__jarvisSpoke && window.__jarvisSpoke(), 10); },
  listen: lang => { window.__native.listening = lang; }, stopListening: () => {}
};
"""
try:
    with sync_playwright() as p:
        b = p.chromium.launch()
        # ---- laptop-style browser
        ctx = b.new_context(viewport={'width': 1100, 'height': 800}, timezone_id='Asia/Calcutta')
        pg = ctx.new_page(); errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' and 'Failed to load resource' not in m.text else None)
        pg.goto(base)
        check('login screen shown first', pg.locator('#login').is_visible())
        check('PIN box asks for the full text keyboard, not the number pad', pg.get_attribute('#pin', 'inputmode') == 'text')
        pg.fill('#pin', '0000'); pg.click('#loginForm button'); pg.wait_for_timeout(500)
        check('wrong PIN message', 'Wrong PIN' in pg.inner_text('#loginMsg'))
        pg.fill('#pin', '1234'); pg.click('#loginForm button'); pg.wait_for_selector('#app:not(.hidden)')
        check('connected after right PIN', pg.locator('#app').is_visible())
        check('reactor is centred on screen', abs(pg.evaluate("(() => { const r = document.getElementById('orb').getBoundingClientRect(); return r.left + r.width/2 - innerWidth/2; })()")) < 3)
        check('brain dot on', 'on' in (pg.get_attribute('#stBrain', 'class') or ''))
        check('laptop dot off (no helper)', 'on' not in (pg.get_attribute('#stLaptop', 'class') or ''))
        pg.click('#btnSettings')
        check('default voice is the robotic server voice', pg.input_value('#voice') == '')
        with pg.expect_response(lambda r: r.url.endswith('/api/tts'), timeout=8000) as rr:
            pg.click('#btnTest')
        check('robot voice requested from server and returned audio', rr.value.status == 200 and rr.value.headers.get('content-type') == 'audio/wav')
        pg.wait_for_selector("#caption:text-is('STANDING BY')", timeout=8000)
        check('reactor returns to standing by after speaking', True)
        pg.click('#btnCloseSettings')
        pg.screenshot(path='/tmp/jarvis_ui.png')
        pg.fill('#text', 'hello there'); pg.press('#text', 'Enter'); pg.wait_for_selector('.b.ai >> text=You said: hello there')
        check('chat round trip', True)
        pg.fill('#text', 'start a timer'); pg.press('#text', 'Enter'); pg.wait_for_selector('.b.ai >> text=Done. set_timer')
        pg.click('#btnLists'); pg.wait_for_timeout(300)
        check('timer visible in lists', 'egg' in pg.inner_text('#lists'))
        pg.click('#btnClosePanel')
        pg.wait_for_selector('.b.ai >> text=Timer done: egg', timeout=8000)
        check('timer fires and is announced in-app', True)
        pg.wait_for_timeout(1500); pg.click('#btnLists'); pg.wait_for_timeout(300)
        check('fired timer removed from lists', 'egg' not in pg.inner_text('#lists'))
        pg.click('#btnClosePanel')
        pg.fill('#text', 'open google'); pg.press('#text', 'Enter'); pg.wait_for_selector('a.go')
        check('open_url gives a safe tappable link', pg.get_attribute('a.go', 'href') == 'https://www.google.com' and 'noopener' in pg.get_attribute('a.go', 'rel'))
        pg.fill('#text', 'say <script> please'); pg.press('#text', 'Enter'); pg.wait_for_selector('.b.ai >> text=reply')
        check('model text is not interpreted as HTML (XSS)', pg.evaluate('window.__xss') is None and pg.locator('.b.ai img').count() == 0)
        pg.fill('#text', 'open whatsapp unknown'); pg.press('#text', 'Enter'); pg.wait_for_selector('.b.ai >> text=laptop helper is not running')
        check('app command on a laptop with no helper explains instead of failing', True)
        pg.reload(); pg.wait_for_selector('#app:not(.hidden)')
        check('PIN remembered after reload', True)
        pg.click('#btnSettings'); pg.click('#btnLogout'); pg.wait_for_selector('#login:not(.hidden)')
        check('disconnect returns to login', True)
        check('no JS errors (laptop)', not errs, errs)

        # ---- phone with the native Android bridge stub
        ctx2 = b.new_context(viewport={'width': 400, 'height': 800}, timezone_id='Asia/Calcutta', user_agent='Mozilla/5.0 (Linux; Android 14) Mobile')
        ctx2.add_init_script(NATIVE_STUB)
        ph = ctx2.new_page(); errs2 = []
        ph.on('pageerror', lambda e: errs2.append(str(e)))
        ph.goto(base); ph.fill('#pin', '1234'); ph.click('#loginForm button'); ph.wait_for_selector('#app:not(.hidden)')
        ph.fill('#text', 'set a timer'); ph.press('#text', 'Enter'); ph.wait_for_selector('.b.ai >> text=Done. set_timer')
        n = ph.evaluate('window.__native')
        check('native alarm scheduled for timer', len(n['alarms']) == 1 and n['alarms'][0][2] == 'timer', n)
        ph.wait_for_timeout(300)
        check('reply spoken through native TTS', any('Done' in s for s in n['spoken']) or any('Done' in s for s in ph.evaluate('window.__native.spoken')))
        ph.fill('#text', 'open whatsapp please'); ph.press('#text', 'Enter'); ph.wait_for_selector('.b.ai >> text=Opening Whatsapp')
        check('native app open requested', ph.evaluate('window.__native.opened') == ['Whatsapp'])
        ph.click('#btnMic'); ph.wait_for_timeout(200)
        check('mic uses native recogniser', ph.evaluate('window.__native.listening') == 'en-IN')
        ph.evaluate("window.__jarvisHeard('hello from the mic')"); ph.wait_for_selector('.b.me >> text=hello from the mic')
        check('native speech result is sent to Jarvis', True)
        # hands-free wake word via native
        ph.check('#optHands'); ph.wait_for_timeout(200)
        ph.evaluate("window.__jarvisHeard('what time is it')"); ph.wait_for_timeout(400)
        check('hands-free ignores speech without wake word', ph.locator('.b.me >> text=what time is it').count() == 0)
        ph.evaluate("window.__jarvisHeard('Hey Jarvis, tell me a joke')"); ph.wait_for_selector('.b.me >> text=tell me a joke')
        check('wake word triggers command and is stripped', True)
        check('no JS errors (phone)', not errs2, errs2)
        b.close()
finally:
    srv.terminate()
print(f'\n{ok} passed, {fail} failed')
sys.exit(1 if fail else 0)
