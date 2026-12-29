package app.jarvis

import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Bundle
import android.provider.AlarmClock
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import org.json.JSONObject
import java.util.Calendar
import java.util.Locale

/**
 * Shows the Jarvis web app full screen and adds what a browser cannot do:
 * Android speech recognition and text-to-speech, system alarms/timers, and opening other apps.
 * The web app talks to it through the `JarvisNative` object (see public/app.js).
 */
class MainActivity : AppCompatActivity() {

    private lateinit var web: WebView
    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private var recognizer: SpeechRecognizer? = null

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        web = WebView(this)
        setContentView(web)

        ActivityCompat.requestPermissions(this, arrayOf(Manifest.permission.RECORD_AUDIO), 1)

        tts = TextToSpeech(this) { status ->
            ttsReady = status == TextToSpeech.SUCCESS
            if (ttsReady) {
                tts?.language = Locale.getDefault()
                tts?.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                    override fun onStart(id: String?) {}
                    override fun onDone(id: String?) { js("window.__jarvisSpoke && window.__jarvisSpoke()") }
                    @Deprecated("Deprecated in Java")
                    override fun onError(id: String?) { js("window.__jarvisSpoke && window.__jarvisSpoke()") }
                })
            }
        }

        val s = web.settings
        s.javaScriptEnabled = true
        s.domStorageEnabled = true            // keeps your PIN between launches
        s.mediaPlaybackRequiresUserGesture = false
        s.userAgentString = s.userAgentString + " JarvisAndroid"

        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val target = request.url
                val home = Uri.parse(BuildConfig.JARVIS_URL)
                if (target.host == home.host) return false
                openExternal(target.toString())
                return true
            }
        }
        web.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(request: PermissionRequest) {
                // Only our own server may use the microphone
                val ok = request.origin.host == Uri.parse(BuildConfig.JARVIS_URL).host
                runOnUiThread { if (ok) request.grant(request.resources) else request.deny() }
            }
        }
        web.addJavascriptInterface(Bridge(), "JarvisNative")
        web.loadUrl(BuildConfig.JARVIS_URL)
    }

    private fun js(code: String) { runOnUiThread { web.evaluateJavascript(code, null) } }

    private fun openExternal(url: String) {
        if (!(url.startsWith("http://") || url.startsWith("https://"))) return
        try { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
        catch (e: Exception) { toast("No app can open that link") }
    }

    private fun toast(msg: String) = runOnUiThread { Toast.makeText(this, msg, Toast.LENGTH_SHORT).show() }

    /** Methods here are called from JavaScript, on a background thread. */
    inner class Bridge {
        @JavascriptInterface
        fun speak(text: String) {
            runOnUiThread {
                if (!ttsReady) { js("window.__jarvisSpoke && window.__jarvisSpoke()"); return@runOnUiThread }
                tts?.speak(text, TextToSpeech.QUEUE_FLUSH, null, "jarvis")
            }
        }

        @JavascriptInterface
        fun listen(lang: String) {
            runOnUiThread {
                if (ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                    toast("Allow the microphone for Jarvis, then try again")
                    js("window.__jarvisListenEnd && window.__jarvisListenEnd()")
                    return@runOnUiThread
                }
                if (!SpeechRecognizer.isRecognitionAvailable(this@MainActivity)) {
                    toast("This phone has no speech recognition service")
                    js("window.__jarvisListenEnd && window.__jarvisListenEnd()")
                    return@runOnUiThread
                }
                recognizer?.destroy()
                val r = SpeechRecognizer.createSpeechRecognizer(this@MainActivity)
                recognizer = r
                r.setRecognitionListener(object : RecognitionListener {
                    override fun onResults(results: android.os.Bundle) {
                        val text = results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty()
                        if (text.isBlank()) js("window.__jarvisListenEnd && window.__jarvisListenEnd()")
                        else js("window.__jarvisHeard && window.__jarvisHeard(" + JSONObject.quote(text) + ")")
                    }
                    override fun onError(error: Int) { js("window.__jarvisListenEnd && window.__jarvisListenEnd()") }
                    override fun onReadyForSpeech(p: android.os.Bundle?) {}
                    override fun onBeginningOfSpeech() {}
                    override fun onRmsChanged(rms: Float) {}
                    override fun onBufferReceived(b: ByteArray?) {}
                    override fun onEndOfSpeech() {}
                    override fun onPartialResults(p: android.os.Bundle?) {}
                    override fun onEvent(t: Int, p: android.os.Bundle?) {}
                })
                val i = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                    .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                    .putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang)
                    .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, false)
                r.startListening(i)
            }
        }

        @JavascriptInterface
        fun stopListening() { runOnUiThread { recognizer?.cancel() } }

        /** Uses the phone's own Clock app, so alarms ring even when Jarvis is closed. */
        @JavascriptInterface
        fun setAlarm(atMs: Double, text: String, kind: String) {
            runOnUiThread {
                val delta = atMs.toLong() - System.currentTimeMillis()
                try {
                    if (kind == "timer") {
                        val secs = (delta / 1000).toInt().coerceAtLeast(1)
                        startActivity(Intent(AlarmClock.ACTION_SET_TIMER)
                            .putExtra(AlarmClock.EXTRA_LENGTH, secs)
                            .putExtra(AlarmClock.EXTRA_MESSAGE, text)
                            .putExtra(AlarmClock.EXTRA_SKIP_UI, true))
                    } else if (delta in 1..(24 * 3600 * 1000L)) {
                        // The Clock app can only set "next occurrence of HH:MM", so we only use it within 24 hours.
                        val c = Calendar.getInstance().apply { timeInMillis = atMs.toLong() }
                        startActivity(Intent(AlarmClock.ACTION_SET_ALARM)
                            .putExtra(AlarmClock.EXTRA_HOUR, c.get(Calendar.HOUR_OF_DAY))
                            .putExtra(AlarmClock.EXTRA_MINUTES, c.get(Calendar.MINUTE))
                            .putExtra(AlarmClock.EXTRA_MESSAGE, text)
                            .putExtra(AlarmClock.EXTRA_SKIP_UI, true))
                    } else {
                        toast("Reminder saved. It will speak when Jarvis is open (phone alarms only cover the next 24 hours).")
                    }
                } catch (e: Exception) { toast("Could not reach the Clock app") }
            }
        }

        @JavascriptInterface
        fun cancelAlarm(id: String) { toast("Open your Clock app to remove the alarm") }

        @JavascriptInterface
        fun openUrl(url: String) { runOnUiThread { openExternal(url) } }

        @JavascriptInterface
        fun openApp(name: String) {
            runOnUiThread {
                val pm = packageManager
                val launcher = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
                val want = name.trim().lowercase()
                val match = pm.queryIntentActivities(launcher, 0).firstOrNull {
                    it.loadLabel(pm).toString().lowercase() == want
                } ?: pm.queryIntentActivities(launcher, 0).firstOrNull {
                    it.loadLabel(pm).toString().lowercase().contains(want)
                }
                val intent = match?.activityInfo?.packageName?.let { pm.getLaunchIntentForPackage(it) }
                if (intent != null) startActivity(intent) else toast("I couldn't find an app called $name")
            }
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        if (web.canGoBack()) web.goBack() else super.onBackPressed()
    }

    override fun onDestroy() {
        recognizer?.destroy()
        tts?.shutdown()
        super.onDestroy()
    }
}
