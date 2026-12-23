package app.fooddiary

import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import org.json.JSONObject

/** The phone's speech service. This app gets the words only, never the sound. */
class Speech(private val context: Context, private val tell: (JSONObject) -> Unit) {
    private var listening: SpeechRecognizer? = null

    fun isThere(): Boolean = SpeechRecognizer.isRecognitionAvailable(context)

    fun start(lang: String) {
        abort()
        val r = SpeechRecognizer.createSpeechRecognizer(context)
        listening = r
        r.setRecognitionListener(Ears(r))
        r.startListening(
            Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang)
                .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
                .putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1),
        )
    }

    /** Enough was said; the last words still come. */
    fun stop() { listening?.stopListening() }

    fun abort() {
        listening?.destroy()
        listening = null
    }

    private inner class Ears(private val mine: SpeechRecognizer) : RecognitionListener {
        private fun words(b: Bundle?, final: Boolean) {
            val text = b?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()
            if (listening === mine && !text.isNullOrBlank()) tell(JSONObject().put("text", text).put("final", final))
        }

        private fun end(error: String?) {
            if (listening !== mine) return
            abort()
            tell(JSONObject().put("end", true).apply { if (error != null) put("error", error) })
        }

        override fun onPartialResults(partial: Bundle?) = words(partial, false)
        override fun onResults(results: Bundle?) { words(results, true); end(null) }
        override fun onError(error: Int) = end(
            when (error) {
                SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT -> "network"
                SpeechRecognizer.ERROR_SERVER, SpeechRecognizer.ERROR_SERVER_DISCONNECTED -> "server"
                SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> "no-speech"
                SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "not-allowed"
                SpeechRecognizer.ERROR_AUDIO -> "audio-capture"
                SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED, SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE -> "language-not-supported"
                else -> "$error"
            },
        )

        override fun onReadyForSpeech(params: Bundle?) = Unit
        override fun onBeginningOfSpeech() = Unit
        override fun onRmsChanged(rmsdB: Float) = Unit
        override fun onBufferReceived(buffer: ByteArray?) = Unit
        override fun onEndOfSpeech() = Unit
        override fun onEvent(eventType: Int, params: Bundle?) = Unit
    }
}
