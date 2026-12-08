package com.viegrand.vg_svthm

import android.app.Notification
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.MediaPlayer
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.VibrationEffect
import android.os.Vibrator

// Còi cảnh báo khẩn cấp: tự phát lặp trên luồng BÁO THỨC (không phụ thuộc âm thông báo của máy), rung,
// tạm kéo âm lượng báo thức lên tối đa. Dừng khi có người nhận, rời màn đỏ, bấm "Tắt còi", hoặc sau 3 phút.
class AlertSirenService : Service() {
    private var player: MediaPlayer? = null
    private var oldVolume: Int? = null
    private val handler = Handler(Looper.getMainLooper())
    private var id = ""
    private var title = ""
    private var body = ""

    private val timeout = Runnable { silence() }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent == null || intent.action == ACTION_STOP) {
            silence()
            return START_NOT_STICKY
        }
        id = intent.getStringExtra(AlertReceiver.EXTRA_ID) ?: ""
        title = intent.getStringExtra("title") ?: ""
        body = intent.getStringExtra("body") ?: ""
        val stop = PendingIntent.getService(
            this, 1, Intent(this, AlertSirenService::class.java).setAction(ACTION_STOP),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val open = AlertReceiver.openIntent(this, id)
        @Suppress("DEPRECATION")
        val n = AlertReceiver.builder(this, "viegrand_siren", "Còi khẩn cấp")
            .setSmallIcon(R.drawable.ic_stat_viegrand)
            .setContentTitle(title).setContentText(body)
            .setCategory(Notification.CATEGORY_ALARM)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setContentIntent(open)
            .setFullScreenIntent(open, true)
            .addAction(Notification.Action.Builder(0, "Tắt còi", stop).build())
            .addAction(Notification.Action.Builder(0, "Mở cảnh báo", open).build())
            .build()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTE_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
        } else {
            startForeground(NOTE_ID, n)
        }
        startSound()
        handler.removeCallbacks(timeout)
        handler.postDelayed(timeout, MAX_MS)
        return START_NOT_STICKY
    }

    private fun startSound() {
        if (player != null) return
        try {
            val am = getSystemService(Context.AUDIO_SERVICE) as AudioManager
            val before = am.getStreamVolume(AudioManager.STREAM_ALARM)
            am.setStreamVolume(AudioManager.STREAM_ALARM, am.getStreamMaxVolume(AudioManager.STREAM_ALARM), 0)
            oldVolume = before
        } catch (_: Exception) {
        }
        try {
            val p = MediaPlayer()
            p.setAudioAttributes(
                AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ALARM)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build()
            )
            resources.openRawResourceFd(R.raw.alert_siren).use { p.setDataSource(it.fileDescriptor, it.startOffset, it.length) }
            p.isLooping = true
            p.setWakeMode(applicationContext, PowerManager.PARTIAL_WAKE_LOCK)
            p.prepare()
            p.start()
            player = p
        } catch (_: Exception) {
        }
        val pattern = longArrayOf(0, 600, 300)
        @Suppress("DEPRECATION")
        val v = getSystemService(Context.VIBRATOR_SERVICE) as Vibrator
        @Suppress("DEPRECATION")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            v.vibrate(
                VibrationEffect.createWaveform(pattern, 0),
                AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).build()
            )
        } else v.vibrate(pattern, 0)
    }

    // Tắt còi nhưng để lại thông báo trong khay.
    private fun silence() {
        if (id.isNotEmpty()) AlertReceiver.showPlain(this, id, title, body)
        stopSelf()
    }

    override fun onDestroy() {
        handler.removeCallbacks(timeout)
        player?.release()
        player = null
        @Suppress("DEPRECATION")
        (getSystemService(Context.VIBRATOR_SERVICE) as Vibrator).cancel()
        oldVolume?.let {
            try {
                (getSystemService(Context.AUDIO_SERVICE) as AudioManager).setStreamVolume(AudioManager.STREAM_ALARM, it, 0)
            } catch (_: Exception) {
            }
        }
        oldVolume = null
        super.onDestroy()
    }

    companion object {
        const val ACTION_STOP = "com.viegrand.vg_svthm.STOP_SIREN"
        private const val NOTE_ID = 4301
        private const val MAX_MS = 180_000L
    }
}
