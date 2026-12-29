# Jarvis for Android

A thin native shell around the Jarvis web app. It adds Android speech recognition, text-to-speech,
alarms and timers through the phone's Clock app, and opening other apps by name.

Not compiled or run on a phone by the author (no Android SDK in the build environment): treat as a first draft and
tell me the first error you hit.

## Build

1. Install Android Studio (free).
2. File > Open > this `android` folder. Let it sync (it creates the Gradle wrapper for you).
3. Open `gradle.properties` and set `jarvisUrl` to your server, for example `https://my-jarvis.onrender.com`.
4. Plug in your phone (USB debugging on) and press Run, or Build > Build APK(s).
5. Install the APK from `app/build/outputs/apk/debug/`.

Android only lets you install an APK from outside the Play Store after you allow "install unknown apps" for the app you open it from.
