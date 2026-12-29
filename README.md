# Jarvis

A free voice assistant that works on your phone and your laptop. Talk to it, and it talks back.

- **Brain:** Google Gemini API free tier (you add your own free key).
- **Voice:** your browser's built-in speech recognition and speech synthesis (Chrome/Edge), or Android's own engines in the Android app. No paid voice service.
- **Hosting:** Render free plan. **Storage:** a file, optionally mirrored to a free Supabase table.
- **No npm dependencies.** Node.js standard library only.

## What it can do

| Say | What happens |
|---|---|
| "Remind me to call mom tomorrow at 7:30" | Saved on the server, synced to every device, spoken aloud when due |
| "Set a timer for 10 minutes" / "wake me at 6" | Timer or alarm (the Android app also uses the phone's Clock app) |
| "Add milk to my to-do list", "note that the wifi code is…" | To-dos and notes, synced |
| "Weather in Bangalore", "top news", "who was Alan Turing" | Open-Meteo, Google News headlines, Wikipedia (all free, no keys) |
| "What is 18% of 2450" | Exact calculator (no `eval`) |
| "Translate good morning to Kannada" | Answered by Gemini |
| "Open github.com", "search for …", "play Arijit Singh" | Opens the page or music search (you tap play) |
| "Set the volume to 30", "open calculator", "lock my laptop" | Laptop helper program |
| "Open WhatsApp" | Android app only |

Hands-free: tick "Hands-free" and say "Jarvis, …". It listens only while the screen/tab is open.

## Parts

| Folder | What it is |
|---|---|
| `server.js`, `lib/` | Node server: API, Gemini function calling, tools, storage, laptop command queue |
| `public/` | The web app (installable PWA) for phone and laptop |
| `helper/` | Python program for your laptop (standard library only) |
| `android/` | Android Studio project: native shell with speech, alarms, app launching |
| `supabase/schema.sql` | Optional table so data survives restarts |

## Set up (about 15 minutes, all free)

1. **Gemini key.** Sign in at https://aistudio.google.com/apikey and create an API key (no card needed).
2. **Deploy.** On Render create a Web Service from this repo (Docker, Free plan). In its **Environment** tab add:
   - `JARVIS_PIN` — a PIN you choose (you type it once per device)
   - `GEMINI_API_KEY` — the key from step 1
   - optional `GEMINI_MODEL` — model name if the default is not on your free tier
   Check `https://YOUR-SERVICE.onrender.com/health`: it should say `"pin": true, "gemini": true`.
3. **Phone and laptop.** Open the URL in Chrome, enter your PIN, then "Add to Home screen" / "Install". Allow the microphone.
4. **Laptop helper (optional).** `python helper/jarvis_helper.py --url https://YOUR-SERVICE.onrender.com` (asks for your PIN; keep it running). The green "laptop" dot appears in the app.
5. **Android app (optional).** See `android/README.md`.
6. **Keep data across restarts (optional but recommended).** Create a free Supabase project, run `supabase/schema.sql` in its SQL editor, then add `SUPABASE_URL` and `SUPABASE_SERVICE_KEY` to Render's Environment. Without this, Render's free plan erases reminders, to-dos and notes whenever it restarts.

## Honest limits

- **Free means limits.** Gemini's free tier has daily request caps that change; Jarvis tells you when you hit one and falls back to a lighter model first. The Render free plan sleeps after ~15 minutes idle and takes ~50 s to wake.
- **Phone reminders only ring while the app is open**, unless you use the Android app (which hands alarms within 24 hours to the Clock app). A web page cannot wake a phone on its own without push services.
- **Hands-free listening only works while the page is open and the screen is on.** Browsers do not allow always-on microphones in the background.
- **iPhone:** the web app works in Safari for typing and replies; Safari's speech recognition support is limited. There is no iOS app.
- **Music** opens search results; the service decides whether it autoplays. It does not log into Spotify.
- **Laptop control is deliberately small**: open a link, open a listed app, volume, media keys, lock, notify. Add apps in `helper/apps.json`. It cannot run arbitrary commands.
- Wikipedia, news and weather text is treated as data, but a language model can still be fooled by text it reads. The laptop helper's short allow-list limits what that could ever do.

## Security

- Every API call needs your PIN; 10 wrong tries lock that address out for 10 minutes. Use a PIN of 6+ digits. This protects a personal tool, it is not a multi-user login.
- Your Gemini key lives only in the server's environment variables, never in the browser or repo.
- The laptop helper connects out to your server; it opens no ports. It runs list-only commands, never a shell string.
- Anything you say goes to Google's Gemini API to be answered. On the free tier Google may use it to improve its products, so don't dictate secrets.

## Develop

```
npm test                 # server tests (fake Gemini, no network)
python3 test/e2e.py      # browser test with Playwright
python3 -m unittest discover -s helper -p "test_helper.py"
```

## Speed, background use and the voice

- Simple commands (open a site or app, volume, play/pause, timers, "what time is it") run instantly without waiting for Gemini. Everything else goes to Gemini (default model `gemini-flash-lite-latest`, then `gemini-flash-latest`; override with `GEMINI_MODEL`).
- The web app only listens while the page is open. A browser cannot listen in the background. Always-on listening would need the Android app extended with a foreground service, or a microphone listener on the laptop; neither is built yet.
- Render's free plan sleeps after inactivity, so the first request after a pause takes about 50 seconds. A free uptime pinger hitting `/health` every 5 minutes keeps it awake.
- The robotic voice is made by `espeak-ng` on the server plus a Web Audio effect in the browser (Settings → Robot strength). If the server voice is unavailable the browser's own voice is used.
