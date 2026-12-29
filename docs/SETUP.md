# Jarvis setup guide

This guide gets Jarvis running on a phone and a laptop using only free services.

## 1. Deploy the server

Create a free Web Service on Render from this repository using the Docker runtime and the Free plan. Render builds the image from the included Dockerfile, which also installs the espeak-ng speech engine used for the robotic voice.

## 2. Add your settings in Render

Open the service, go to Environment, and add:

- `JARVIS_PIN`: a code you choose. Use letters and numbers, not just digits.
- `GEMINI_API_KEY`: a free key from aistudio.google.com/apikey.

Optional, to keep reminders and notes across restarts: `SUPABASE_URL` and `SUPABASE_SERVICE_KEY` with the table from `supabase/schema.sql`.

Never put these values in the repository. Save the settings and let Render redeploy.

## 3. Check that it is alive

Open `/health` on your Render address. It should report that the PIN and Gemini are configured.

## 4. Use it on your phone

Open the Render address in Chrome, enter your code, and choose Add to Home screen. Tap the glowing reactor to talk.

## 5. Use it on your laptop

Open the same address in Chrome or Edge. To let Jarvis open apps and change volume on the laptop, run the helper:

`python helper/jarvis_helper.py --url https://YOUR-SERVICE.onrender.com`

The helper asks for the same PIN when it starts and never saves it. It only runs a fixed list of safe actions.

## Good to know

- The free Render plan sleeps when idle, so the first request after a pause can take about 50 seconds.
- Jarvis only listens while its page is open.
- Simple commands such as opening sites, volume and timers run instantly. Everything else goes to Gemini and is subject to the free daily limits.
