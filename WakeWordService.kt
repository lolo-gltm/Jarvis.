package com.lologamer.jarvisnext.voice

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.content.pm.ServiceInfo
import android.Manifest
import android.content.pm.PackageManager
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.lologamer.jarvisnext.MainActivity
import com.lologamer.jarvisnext.R
import java.util.Locale

/**
 * Escucha explícita mientras el usuario la mantenga activa. Usa el motor de
 * reconocimiento de Android, no un modelo wake-word offline dedicado.
 * El micrófono permanece indicado por una notificación persistente.
 */
class WakeWordService : Service(), RecognitionListener {
    companion object {
        const val ACTION_START = "com.lologamer.jarvisnext.WAKE_START"
        const val ACTION_DICTATE = "com.lologamer.jarvisnext.WAKE_DICTATE"
        const val ACTION_STOP = "com.lologamer.jarvisnext.WAKE_STOP"
        const val ACTION_RESULT = "com.lologamer.jarvisnext.WAKE_RESULT"
        const val EXTRA_TRANSCRIPT = "transcript"
        const val EXTRA_MODE = "mode"
        const val MODE_WAKE = "wake"
        const val MODE_DICTATION = "dictation"
        private const val CHANNEL_ID = "jarvis_keyword_listener"
        private const val NOTIFICATION_ID = 7301
    }

    private val handler = Handler(Looper.getMainLooper())
    private var recognizer: SpeechRecognizer? = null
    private var running = false
    private var retryMs = 900L
    private var armedUntil = 0L
    private var dictationMode = false
    private val stopAfterLimit = Runnable {
        stopListeningAndSelf(if (dictationMode) "El dictado se pausó por tiempo de espera." else "La escucha se pausó al alcanzar el límite de 5 minutos. Podés volver a activarla.")
    }

    override fun onCreate() {
        super.onCreate()
        createChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // Nunca reiniciar automáticamente un micrófono después de que Android mate el proceso.
        // La escucha solo debe comenzar con una acción explícita iniciada por el usuario.
        when (intent?.action) {
            ACTION_STOP -> { stopListeningAndSelf(); return START_NOT_STICKY }
            ACTION_DICTATE -> startListeningIfAllowed(dictation = true)
            ACTION_START -> startListeningIfAllowed(dictation = false)
            else -> {
                stopListeningAndSelf("La escucha requiere que la inicies manualmente.")
                return START_NOT_STICKY
            }
        }
        return START_NOT_STICKY
    }

    private fun startListeningIfAllowed(dictation: Boolean) {
        // Reemplaza de forma limpia una sesión previa si el usuario cambia de dictado a palabra clave.
        handler.removeCallbacksAndMessages(null)
        try { recognizer?.cancel(); recognizer?.destroy() } catch (_: Throwable) {}
        recognizer = null
        dictationMode = dictation
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            stopSelf(); return
        }
        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            publishStatus(false, "El reconocimiento de voz de Android no está disponible.")
            stopSelf(); return
        }
        running = true
        val notification = buildNotification(if (dictationMode) "Esperando tu dictado. Tocá para volver a la app o detener el micrófono." else "Escuchando “Hola JARVIS”. Tocá para volver a la app o detener la escucha.")
        try {
            if (Build.VERSION.SDK_INT >= 29) {
                startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
            } else {
                startForeground(NOTIFICATION_ID, notification)
            }
        } catch (securityError: SecurityException) {
            running = false
            publishStatus(false, "Android no autorizó el servicio de micrófono. Revisá los permisos de la aplicación.")
            stopSelf()
            return
        } catch (startError: IllegalStateException) {
            running = false
            publishStatus(false, "Android bloqueó el inicio del servicio. Abrí JARVIS y volvé a intentarlo.")
            stopSelf()
            return
        }
        val localAvailable = Build.VERSION.SDK_INT >= 31 && SpeechRecognizer.isOnDeviceRecognitionAvailable(this)
        val voiceRoute = if (localAvailable) "Se prioriza reconocimiento local." else "Este dispositivo no informa reconocimiento local; el servicio de voz de Android podría enviar audio a su proveedor."
        publishStatus(true, if (dictationMode) "Micrófono activado para un dictado. Hablá ahora. $voiceRoute" else "Escucha activada por 5 minutos. $voiceRoute Podés detenerla desde la notificación.")
        handler.postDelayed(stopAfterLimit, if (dictationMode) 60 * 1000L else 5 * 60 * 1000L)
        startRecognition()
    }

    private fun startRecognition() {
        if (!running) return
        try {
            recognizer?.destroy()
            recognizer = (if (Build.VERSION.SDK_INT >= 31 && SpeechRecognizer.isOnDeviceRecognitionAvailable(this)) {
                SpeechRecognizer.createOnDeviceSpeechRecognizer(applicationContext)
            } else {
                SpeechRecognizer.createSpeechRecognizer(applicationContext)
            }).also { it.setRecognitionListener(this) }
            val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                putExtra(RecognizerIntent.EXTRA_LANGUAGE, "es-AR")
                putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, "es-AR")
                putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
                putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 3)
                putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, false)
                putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, packageName)
                putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 900L)
                putExtra(RecognizerIntent.EXTRA_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 650L)
            }
            recognizer?.startListening(intent)
        } catch (_: Throwable) {
            scheduleRestart()
        }
    }

    private fun scheduleRestart() {
        if (!running) return
        handler.removeCallbacks(restartRecognition)
        handler.postDelayed(restartRecognition, retryMs)
        retryMs = (retryMs * 1.5).toLong().coerceAtMost(6500L)
    }

    private val restartRecognition = Runnable { startRecognition() }

    private fun onTranscript(text: String) {
        val cleaned = text.trim()
        if (cleaned.isEmpty()) return
        if (dictationMode) {
            storeAndBroadcast(cleaned, MODE_DICTATION)
            stopListeningAndSelf("Dictado recibido.")
            return
        }
        val norm = cleaned.lowercase(Locale.ROOT).replace("á", "a").replace("é", "e").replace("í", "i").replace("ó", "o").replace("ú", "u")
        val hasWake = Regex("\\b(jarvis|yarvis)\\b").containsMatchIn(norm)
        val isArmed = SystemClock.elapsedRealtime() <= armedUntil
        if (hasWake) {
            val match = Regex("\\b(jarvis|yarvis)\\b", RegexOption.IGNORE_CASE).find(norm)
            val hasCommandAfterWake = match != null && norm.substring(match.range.last + 1).trim().isNotEmpty()
            armedUntil = if (hasCommandAfterWake) 0L else SystemClock.elapsedRealtime() + 8000L
            storeAndBroadcast(cleaned, MODE_WAKE)
            updateNotification(if (hasCommandAfterWake) "Palabra clave y orden detectadas." else "Palabra clave detectada. Esperando una orden.")
        } else if (isArmed) {
            armedUntil = 0L
            storeAndBroadcast("JARVIS, $cleaned", MODE_WAKE)
            updateNotification("Orden recibida. Escuchando nuevamente.")
        }
    }

    private fun storeAndBroadcast(transcript: String, mode: String) {
        getSharedPreferences("jarvis_wake_events", MODE_PRIVATE).edit()
            .putString("pending_transcript", transcript)
            .putString("pending_mode", mode)
            .putLong("pending_at", System.currentTimeMillis())
            .apply()
        sendBroadcast(Intent(ACTION_RESULT).setPackage(packageName)
            .putExtra(EXTRA_TRANSCRIPT, transcript)
            .putExtra(EXTRA_MODE, mode))
    }

    private fun createChannel() {
        if (Build.VERSION.SDK_INT >= 26) {
            val manager = getSystemService(NotificationManager::class.java)
            manager.createNotificationChannel(NotificationChannel(CHANNEL_ID, "Escucha por palabra clave", NotificationManager.IMPORTANCE_LOW).apply {
                description = "Indica que LOLO JARVIS está usando el micrófono por pedido del usuario."
            })
        }
    }

    private fun buildNotification(text: String): Notification {
        val open = PendingIntent.getActivity(this, 7302, Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val stop = PendingIntent.getService(this, 7303, Intent(this, WakeWordService::class.java).setAction(ACTION_STOP), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setContentTitle(if (dictationMode) "LOLO JARVIS está usando el micrófono" else "LOLO JARVIS está escuchando")
            .setContentText(text)
            .setContentIntent(open)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .addAction(android.R.drawable.ic_media_pause, "Detener", stop)
            .build()
    }

    private fun updateNotification(text: String) {
        getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID, buildNotification(text))
    }

    private fun publishStatus(active: Boolean, message: String) {
        sendBroadcast(Intent("com.lologamer.jarvisnext.WAKE_STATUS").setPackage(packageName)
            .putExtra("active", active).putExtra("message", message)
            .putExtra(EXTRA_MODE, if (dictationMode) MODE_DICTATION else MODE_WAKE))
    }

    override fun onReadyForSpeech(params: android.os.Bundle?) { retryMs = 900L }
    override fun onBeginningOfSpeech() {}
    override fun onRmsChanged(rmsdB: Float) {}
    override fun onBufferReceived(buffer: ByteArray?) {}
    override fun onEndOfSpeech() {}
    override fun onError(error: Int) {
        if (!running) return
        if (error == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS || error == SpeechRecognizer.ERROR_CLIENT) {
            stopListeningAndSelf("La escucha se detuvo. Revisá el permiso de micrófono o reiniciá la función.")
        } else scheduleRestart()
    }
    override fun onResults(results: android.os.Bundle?) {
        val text = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty()
        if (text.isNotBlank()) onTranscript(text)
        if (!running || dictationMode) return
        retryMs = 900L
        scheduleRestart()
    }
    override fun onPartialResults(partialResults: android.os.Bundle?) {}
    override fun onEvent(eventType: Int, params: android.os.Bundle?) {}

    private fun stopListeningAndSelf(reason: String? = null) {
        val wasDictation = dictationMode
        running = false
        handler.removeCallbacksAndMessages(null)
        try { recognizer?.cancel(); recognizer?.destroy() } catch (_: Throwable) {}
        recognizer = null
        publishStatus(false, reason ?: if (wasDictation) "Dictado detenido." else "Escucha por palabra clave desactivada.")
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    override fun onDestroy() {
        running = false
        handler.removeCallbacksAndMessages(null)
        try { recognizer?.cancel(); recognizer?.destroy() } catch (_: Throwable) {}
        recognizer = null
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null
}
