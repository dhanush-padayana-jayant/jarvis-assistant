'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const native = window.JarvisNative || null;
  const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  const DEVICE = native ? 'phone-native' : (isMobile ? 'phone' : 'laptop');
  const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const LS = { get: (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : v; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };

  let pin = LS.get('jv_pin', '');
  let history = [];
  let state = { reminders: [], todos: [], notes: [] };
  let skew = 0;                 // server clock minus device clock
  let busy = false, speaking = false, wantListen = false, rec = null, awaitingCommand = 0;
  const fired = new Set();
  let wakeLock = null;

  // ---------- helpers ----------
  function bubble(kind, text, link) {
    const b = document.createElement('div'); b.className = 'b ' + kind; b.textContent = text;
    if (link) { const a = document.createElement('a'); a.className = 'go'; a.href = link; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.textContent = 'Open ▸'; b.appendChild(document.createElement('br')); b.appendChild(a); }
    $('log').appendChild(b); $('log').scrollTop = $('log').scrollHeight; return b;
  }
  const CAPTIONS = { '': 'STANDING BY', listening: 'LISTENING', thinking: 'PROCESSING', speaking: 'SPEAKING' };
  function orb(cls) { $('orb').className = 'orb reactor' + (cls ? ' ' + cls : ''); $('caption').textContent = CAPTIONS[cls || ''] || ''; if (!cls) $('orb').style.setProperty('--amp', '0'); }
  $('orb').addEventListener('click', () => $('btnMic').click());
  async function api(path, opts = {}) {
    const r = await fetch(path, { ...opts, headers: { 'content-type': 'application/json', 'x-jarvis-pin': pin, ...(opts.headers || {}) } });
    let j = null; try { j = await r.json(); } catch {}
    return { status: r.status, json: j };
  }
  const clean = t => String(t).replace(/[*_`#>]/g, '').replace(/https?:\/\/\S+/g, 'link').replace(/\s+/g, ' ').trim();

  // ---------- login ----------
  async function connect() {
    const r = await api('/api/ping').catch(() => ({ status: 0 }));
    if (r.status === 200) {
      $('login').classList.add('hidden'); $('app').classList.remove('hidden');
      $('stBrain').classList.toggle('on', !!r.json.gemini);
      if (!r.json.gemini) bubble('sys', 'Connected, but the server has no GEMINI_API_KEY yet.');
      await refresh(); startLoops();
      if (!$('log').childElementCount) bubble('ai', 'Online. How can I help?');
      return true;
    }
    $('login').classList.remove('hidden'); $('app').classList.add('hidden');
    $('loginMsg').textContent = r.status === 401 ? 'Wrong PIN.' : r.status === 429 ? 'Too many attempts. Wait 10 minutes.' : r.status === 503 ? 'Server is missing JARVIS_PIN in its settings.' : r.status === 0 ? 'Cannot reach the server.' : 'Error ' + r.status;
    return false;
  }
  $('loginForm').addEventListener('submit', e => { e.preventDefault(); pin = $('pin').value; LS.set('jv_pin', pin); connect(); });
  $('btnLogout').addEventListener('click', () => { LS.set('jv_pin', ''); pin = ''; location.reload(); });

  // ---------- lists ----------
  async function refresh() {
    const r = await api('/api/state');
    if (r.status === 200) applyState(r.json);
  }
  function applyState(s) {
    state = s; skew = s.serverTime - Date.now();
    $('stLaptop').classList.toggle('on', !!s.laptopOnline);
    const L = $('lists'); L.textContent = '';
    const sec = (title, items, fmt) => {
      const d = document.createElement('div'); d.className = 'lst';
      const h = document.createElement('h3'); h.textContent = title; d.appendChild(h);
      if (!items.length) { const p = document.createElement('div'); p.className = 'empty'; p.textContent = 'Nothing here.'; d.appendChild(p); }
      const ul = document.createElement('ul');
      items.forEach(x => { const li = document.createElement('li'); fmt(li, x); ul.appendChild(li); });
      d.appendChild(ul); L.appendChild(d);
    };
    sec('Reminders and timers', s.reminders, (li, r) => { li.textContent = r.text; const sm = document.createElement('small'); sm.textContent = (r.kind === 'timer' ? 'timer · ' : '') + new Date(r.at).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit', second: r.kind === 'timer' ? '2-digit' : undefined }); li.appendChild(sm); });
    sec('To-dos', s.todos, (li, t) => { li.textContent = t.text; });
    sec('Notes', s.notes, (li, n) => { li.textContent = n.text; });
  }
  $('btnLists').addEventListener('click', () => { refresh(); $('panel').classList.remove('hidden'); });
  $('btnClosePanel').addEventListener('click', () => $('panel').classList.add('hidden'));
  $('btnSettings').addEventListener('click', () => $('settings').classList.remove('hidden'));
  $('btnCloseSettings').addEventListener('click', () => $('settings').classList.add('hidden'));

  // ---------- speech out ----------
  let voices = [];
  function loadVoices() {
    if (!window.speechSynthesis) return;
    voices = speechSynthesis.getVoices();
    const sel = $('voice'); const keep = LS.get('jv_voice', '');
    sel.textContent = '';
    const robot = document.createElement('option'); robot.value = ''; robot.textContent = 'Jarvis robotic (server voice)'; sel.appendChild(robot);
    const auto = document.createElement('option'); auto.value = '__browser'; auto.textContent = 'Browser voice (auto: British male)'; sel.appendChild(auto);
    voices.forEach(v => { const o = document.createElement('option'); o.value = v.name; o.textContent = v.name + ' (' + v.lang + ')'; sel.appendChild(o); });
    sel.value = (keep === '__browser' || (keep && voices.some(v => v.name === keep))) ? keep : '';
  }
  // Best free "Jarvis-like" voice: a British male voice if the device has one.
  const JARVIS_PREF = [/ryan.*online/i, /thomas.*online/i, /george/i, /google uk english male/i, /daniel/i, /arthur/i, /oliver/i, /malcolm/i, /james/i, /male/i];
  function pickVoice() {
    const chosen = $('voice').value;
    if (chosen && chosen !== '__browser') return voices.find(x => x.name === chosen) || null;
    const gb = voices.filter(v => /^en[-_]GB/i.test(v.lang));
    for (const re of JARVIS_PREF) { const m = gb.find(v => re.test(v.name)); if (m) return m; }
    return gb[0] || voices.find(v => /^en/i.test(v.lang)) || null;
  }
  if (window.speechSynthesis) { loadVoices(); speechSynthesis.onvoiceschanged = loadVoices; }
  else { const sel = $('voice'); const o = document.createElement('option'); o.value = ''; o.textContent = 'Jarvis robotic (server voice)'; sel.appendChild(o); }
  $('voice').addEventListener('change', () => LS.set('jv_voice', $('voice').value));
  $('rate').value = LS.get('jv_rate', '0.95');
  $('pitch').value = LS.get('jv_pitch', '0.8');
  $('pitch').addEventListener('change', () => LS.set('jv_pitch', $('pitch').value));
  $('rate').addEventListener('change', () => LS.set('jv_rate', $('rate').value));

  // Robotic voice: the server makes a plain robot WAV (espeak-ng); here it gets a metallic ring-modulation and a little echo.
  let actx = null, robotBroken = false, robotSrc = null;
  function unlockAudio() { try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); if (actx.state === 'suspended') actx.resume(); } catch {} }
  ['pointerdown', 'keydown', 'touchstart'].forEach(ev => document.addEventListener(ev, unlockAudio, { passive: true }));
  async function robotSpeak(text) {
    if (robotBroken || !actx) return false;
    try {
      const r = await fetch('/api/tts', { method: 'POST', headers: { 'content-type': 'application/json', 'x-jarvis-pin': pin }, body: JSON.stringify({ text }) });
      if (!r.ok) { if (r.status === 503) robotBroken = true; return false; }
      const audio = await actx.decodeAudioData(await r.arrayBuffer());
      if (actx.state === 'suspended') await actx.resume();
      const k = Math.max(0, Math.min(1, Number($('robot').value) / 100));   // robot strength 0..1
      const src = actx.createBufferSource(); src.buffer = audio; src.playbackRate.value = 1 - 0.12 * k;   // a little deeper
      const out = actx.createGain(); out.gain.value = 0.95;
      if (k > 0 && $('optRobot').checked) {
        // ring modulation: the classic metallic robot sound
        const mod = actx.createGain(); mod.gain.value = 1 - 0.6 * k;
        const osc = actx.createOscillator(); osc.type = 'sine'; osc.frequency.value = 48;
        const depth = actx.createGain(); depth.gain.value = 0.6 * k; osc.connect(depth); depth.connect(mod.gain); osc.start();
        // bit-crush: coarse steps make the voice sound digital
        const levels = Math.round(256 - 220 * k); const curve = new Float32Array(1024);
        for (let i = 0; i < curve.length; i++) { const x = i / 512 - 1; curve[i] = Math.round(x * levels / 2) / (levels / 2); }
        const crush = actx.createWaveShaper(); crush.curve = curve;
        const shelf = actx.createBiquadFilter(); shelf.type = 'highshelf'; shelf.frequency.value = 2200; shelf.gain.value = 4 + 6 * k;
        // two short echoes give the doubled, speaker-in-a-helmet feel
        const d1 = actx.createDelay(); d1.delayTime.value = 0.018; const d2 = actx.createDelay(); d2.delayTime.value = 0.037;
        const fb = actx.createGain(); fb.gain.value = 0.5 * k; const wet = actx.createGain(); wet.gain.value = 0.55 * k;
        src.connect(mod); mod.connect(crush); crush.connect(shelf); shelf.connect(out);
        shelf.connect(d1); d1.connect(d2); d2.connect(fb); fb.connect(d1); d1.connect(wet); d2.connect(wet); wet.connect(out);
        src.addEventListener('ended', () => { try { osc.stop(); } catch {} });
      } else { src.connect(out); }
      const an = actx.createAnalyser(); an.fftSize = 256; out.connect(an); out.connect(actx.destination);
      const buf = new Uint8Array(an.fftSize); let live = true;
      const tick = () => { if (!live) return; an.getByteTimeDomainData(buf); let m = 0; for (const v of buf) m = Math.max(m, Math.abs(v - 128)); $('orb').style.setProperty('--amp', Math.min(1, m / 60).toFixed(2)); requestAnimationFrame(tick); };
      tick(); robotSrc = src;
      await new Promise(res => { src.addEventListener('ended', res); src.start(); });
      live = false; robotSrc = null; return true;
    } catch { return false; }
  }
  function stopSpeech() { try { if (robotSrc) robotSrc.stop(); } catch {} if (window.speechSynthesis) speechSynthesis.cancel(); }

  function speak(text) {
    return new Promise(resolve => {
      const t = clean(text);
      if (!t || !$('optVoice').checked) return resolve();
      speaking = true; orb('speaking'); if (rec) stopRec(true);
      const done = () => { speaking = false; orb(''); resolve(); if (wantListen) setTimeout(startRec, 250); };
      if (native && native.speak) { window.__jarvisSpoke = done; native.speak(t); return; }
      const useRobot = !$('voice').value && !robotBroken;
      const browserSpeak = () => {
      if (!window.speechSynthesis) return done();
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(t);
      const v = pickVoice(); if (v) { u.voice = v; u.lang = v.lang; }
      u.rate = Number($('rate').value) || 1;
      u.pitch = Number($('pitch').value) || 1;
      u.onend = done; u.onerror = done;
      speechSynthesis.speak(u);
      };
      if (useRobot) { robotSpeak(t).then(ok => ok ? done() : browserSpeak()); } else browserSpeak();
    });
  }
  $('robot').value = LS.get('jv_robotk', '80');
  $('robot').addEventListener('change', () => LS.set('jv_robotk', $('robot').value));
  $('optRobot').checked = LS.get('jv_robot', '1') === '1';
  $('optRobot').addEventListener('change', () => LS.set('jv_robot', $('optRobot').checked ? '1' : '0'));
  $('btnTest').addEventListener('click', () => speak('Jarvis online. All systems are running.'));

  // ---------- speech in ----------
  const LANGS = [['en-IN', 'English (India)'], ['en-US', 'English (US)'], ['en-GB', 'English (UK)'], ['hi-IN', 'Hindi'], ['kn-IN', 'Kannada'], ['ta-IN', 'Tamil'], ['te-IN', 'Telugu']];
  LANGS.forEach(([c, n]) => { const o = document.createElement('option'); o.value = c; o.textContent = n; $('lang').appendChild(o); });
  $('lang').value = LS.get('jv_lang', 'en-IN');
  $('lang').addEventListener('change', () => { LS.set('jv_lang', $('lang').value); if (rec) { stopRec(true); setTimeout(startRec, 300); } });

  const canListen = !!(SR || (native && native.listen));
  if (!canListen) { $('btnMic').disabled = true; $('optHands').disabled = true; $('supportMsg').textContent = 'This browser cannot listen. Use Chrome or Edge, or the Android app. Typing works everywhere.'; }

  function startRec() {
    if (!canListen || busy || speaking || rec) return;
    if (native && native.listen) {
      rec = { native: true };
      window.__jarvisHeard = t => { rec = null; onHeard(t, true); };
      window.__jarvisListenEnd = () => { rec = null; $('btnMic').classList.remove('on'); if (wantListen) setTimeout(startRec, 300); else orb(''); };
      native.listen($('lang').value); $('btnMic').classList.add('on'); orb('listening'); return;
    }
    const r = new SR();
    r.lang = $('lang').value; r.interimResults = false; r.continuous = false; r.maxAlternatives = 1;
    r.onresult = ev => { const res = ev.results[ev.results.length - 1]; if (res.isFinal) onHeard(res[0].transcript, true); };
    r.onerror = ev => { if (ev.error === 'network') bubble('sys', 'Speech recognition could not reach Google\'s speech service. Check your internet, then tap the reactor again.'); else if (ev.error === 'audio-capture') bubble('sys', 'No microphone found or it is in use by another app.'); else if (ev.error === 'language-not-supported') bubble('sys', 'That listening language is not supported here. Change it in Settings.'); if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') { wantListen = false; $('optHands').checked = false; bubble('sys', 'Microphone permission was blocked. Allow it in the browser settings.'); } };
    r.onend = () => { rec = null; $('btnMic').classList.remove('on'); if (wantListen && !busy && !speaking) setTimeout(startRec, 300); else if (!busy && !speaking) orb(''); };
    rec = r; try { r.start(); $('btnMic').classList.add('on'); orb('listening'); } catch { rec = null; }
  }
  function stopRec(silent) {
    const r = rec; rec = null; $('btnMic').classList.remove('on');
    if (r && r.native) { try { native.stopListening(); } catch {} return; }
    if (r) { r.onend = null; try { r.abort(); } catch {} }
    if (!silent) orb('');
  }
  $('btnMic').addEventListener('click', () => { if (rec) { wantListen = false; stopRec(); } else { stopSpeech(); awaitingCommand = Date.now() + 10000; startRec(); } });

  const WAKE = /\b(?:hey |ok |okay )?(?:jarvis|jarvas|java is)\b[ ,.!:]*/i;
  function onHeard(raw, final) {
    const text = String(raw || '').trim(); if (!text) return;
    if ($('optHands').checked) {
      const m = text.match(WAKE);
      if (m) {
        const rest = text.slice(m.index + m[0].length).trim();
        if (rest) return ask(rest);
        awaitingCommand = Date.now() + 8000; return speak('Yes?');
      }
      if (Date.now() < awaitingCommand) { awaitingCommand = 0; return ask(text); }
      return; // hands-free ignores speech without the wake word
    }
    awaitingCommand = 0; ask(text);
  }
  $('optHands').addEventListener('change', async () => {
    wantListen = $('optHands').checked;
    if (wantListen) {
      try { if (navigator.wakeLock) wakeLock = await navigator.wakeLock.request('screen'); } catch {}
      bubble('sys', 'Hands-free on. Say "Jarvis" followed by your request. Keep this screen open.'); startRec();
    } else { stopRec(); try { wakeLock && wakeLock.release(); } catch {} }
  });

  // ---------- ask ----------
  async function ask(text) {
    if (busy) return;
    busy = true; if (rec) stopRec(true);
    bubble('me', text); orb('thinking');
    let r;
    try { r = await api('/api/chat', { method: 'POST', body: JSON.stringify({ text, history: history.slice(-10), device: DEVICE, tz: TZ }) }); }
    catch { r = { status: 0 }; }
    busy = false;
    if (r.status === 401) { bubble('sys', 'PIN no longer accepted.'); orb(''); return connect(); }
    const reply = (r.json && r.json.reply) || (r.status === 0 ? 'I cannot reach the server. Check your connection.' : 'Something went wrong.');
    history.push({ role: 'user', text }, { role: 'model', text: reply });
    const acts = (r.json && r.json.actions) || [];
    const link = acts.find(a => a.type === 'open_url');
    bubble('ai', reply, link && link.url);
    if (r.json && r.json.state) applyState(r.json.state);
    for (const a of acts) doAction(a);
    orb(''); await speak(reply);
    if (!speaking && wantListen) setTimeout(startRec, 300);
  }
  function doAction(a) {
    if (a.type === 'open_url') {
      if (native && native.openUrl) native.openUrl(a.url); else { let w = null; try { w = window.open(a.url, '_blank', 'noopener'); } catch {} if (!w) bubble('sys', 'Your browser blocked the automatic open. Tap the link above, or allow pop-ups for this site.'); }
    } else if (a.type === 'reminder' && native && native.setAlarm) {
      native.setAlarm(a.at, a.text, a.kind);
    } else if (a.type === 'cancel_reminder' && native && native.cancelAlarm) {
      native.cancelAlarm(a.id);
    } else if (a.type === 'open_app' && native && native.openApp) {
      native.openApp(a.name);
    }
  }
  $('chatForm').addEventListener('submit', e => { e.preventDefault(); const t = $('text').value.trim(); if (!t) return; $('text').value = ''; stopSpeech(); ask(t); });
  $('chips').addEventListener('click', e => { const q = e.target.dataset && e.target.dataset.q; if (q) ask(q); });

  // ---------- alarms ----------
  function beep() {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      [0, 0.5, 1.0].forEach(t => { const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = 880; o.connect(g); g.connect(ctx.destination); g.gain.setValueAtTime(0.25, ctx.currentTime + t); g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + t + 0.4); o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + 0.45); });
    } catch {}
  }
  async function fire(r) {
    if (fired.has(r.id)) return; fired.add(r.id);
    const msg = r.kind === 'timer' ? 'Timer done: ' + r.text : 'Reminder: ' + r.text;
    bubble('ai', '⏰ ' + msg); beep();
    if ($('optNotify').checked && window.Notification && Notification.permission === 'granted') { try { new Notification('Jarvis', { body: msg }); } catch {} }
    api('/api/ack', { method: 'POST', body: JSON.stringify({ id: r.id }) }).then(refresh).catch(() => {});
    setTimeout(() => speak(msg), 1400);
  }
  $('optNotify').checked = LS.get('jv_notify', '0') === '1';
  $('optNotify').addEventListener('change', async () => {
    LS.set('jv_notify', $('optNotify').checked ? '1' : '0');
    if ($('optNotify').checked && window.Notification && Notification.permission === 'default') await Notification.requestPermission();
  });
  let loops = false;
  function startLoops() {
    if (loops) return; loops = true;
    setInterval(() => { const t = Date.now() + skew; state.reminders.filter(r => r.at <= t).forEach(fire); }, 1000);
    setInterval(() => { if (!document.hidden) refresh().catch(() => {}); else refresh().catch(() => {}); }, 15000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh().catch(() => {}); });
  }

  $('optVoice').checked = LS.get('jv_speak', '1') === '1';
  $('optVoice').addEventListener('change', () => { LS.set('jv_speak', $('optVoice').checked ? '1' : '0'); if (!$('optVoice').checked) stopSpeech(); });

  if ('serviceWorker' in navigator && !native) navigator.serviceWorker.register('/sw.js').catch(() => {});
  if (pin) connect(); else $('login').classList.remove('hidden');
})();
