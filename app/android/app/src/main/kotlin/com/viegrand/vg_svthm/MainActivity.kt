package com.viegrand.vg_svthm

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.media.AudioAttributes
import android.view.WindowManager
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

class MainActivity : FlutterActivity() {
    // Số đang chờ người dùng cho phép quyền gọi lần đầu.
    private var pendingCall: String? = null
    // Cảnh báo khẩn cấp được mở từ thông báo/còi, chờ Dart lấy.
    private var pendingAlert: String? = null
    private var alertChannel: MethodChannel? = null

    private fun takeAlert(i: Intent?): String? {
        val id = i?.getStringExtra(AlertReceiver.EXTRA_ID) ?: return null
        i.removeExtra(AlertReceiver.EXTRA_ID)
        setAlertScreen(true) // hiện ngay trên màn hình khoá
        return id
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        val id = takeAlert(intent) ?: return
        val ch = alertChannel
        if (ch != null) ch.invokeMethod("open", id) else pendingAlert = id
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        takeAlert(intent)?.let { pendingAlert = it }
        // Kênh thông báo mức cao để tin nhắn hiện nổi lên màn hình và có âm báo.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val ch = NotificationChannel("viegrand_default", "Tin nhắn và cập nhật", NotificationManager.IMPORTANCE_HIGH)
            ch.description = "Thông báo tin nhắn mới và bản cập nhật Viegrand"
            val nm = getSystemService(NotificationManager::class.java)
            nm.createNotificationChannel(ch)
            // Kênh cảnh báo khẩn cấp: mức cao nhất, còi dài ~24 giây trên luồng "báo thức", rung kiểu báo động,
            // hiện cả trên màn hình khoá. (Kênh đã tạo thì Android không đổi âm được, nên đặt id riêng.)
            val alarm = NotificationChannel(ALERT_CHANNEL, "Cảnh báo khẩn cấp", NotificationManager.IMPORTANCE_HIGH)
            alarm.description = "Còi và rung khi có cảnh báo nguy hiểm từ camera"
            alarm.setSound(
                Uri.parse("android.resource://" + packageName + "/" + R.raw.alert_siren),
                AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ALARM)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build()
            )
            alarm.enableVibration(true)
            alarm.vibrationPattern = longArrayOf(0, 600, 300, 600, 300, 600, 300, 600)
            alarm.lockscreenVisibility = android.app.Notification.VISIBILITY_PUBLIC
            nm.createNotificationChannel(alarm)
        }
    }

    // Màn cảnh báo đỏ: giữ màn hình sáng, hiện trên màn hình khoá và bật màn hình khi đang mở màn này.
    private fun setAlertScreen(on: Boolean) {
        if (on) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(on)
            setTurnScreenOn(on)
        }
    }

    // Gọi thẳng (Vy): chỉ app Dart gọi kênh này, và CHỈ với số của người liên hệ trong thẻ y tế hoặc 115, sau đếm ngược có nút Huỷ.
    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        val alert = MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "vg.alert")
        alertChannel = alert
        alert.setMethodCallHandler { call, result ->
            when (call.method) {
                "screen" -> {
                    setAlertScreen(call.argument<Boolean>("on") == true)
                    result.success(null)
                }
                // Màn đỏ điều khiển còi: bật (hoặc giữ) khi cảnh báo còn mở, tắt khi đã có người nhận hoặc rời màn.
                "siren" -> {
                    val i = Intent(this, AlertSirenService::class.java)
                    if (call.argument<Boolean>("on") == true) {
                        i.putExtra(AlertReceiver.EXTRA_ID, call.argument<String>("id") ?: "")
                            .putExtra("title", "Cảnh báo khẩn cấp")
                            .putExtra("body", "Bấm \"Tôi đã nhận\" để tắt còi.")
                        try {
                            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) startForegroundService(i) else startService(i)
                        } catch (_: Exception) {
                        }
                    } else {
                        stopService(i)
                    }
                    getSystemService(NotificationManager::class.java).cancel(AlertReceiver.PLAIN_ID)
                    result.success(null)
                }
                "pending" -> {
                    // configureFlutterEngine chạy trong super.onCreate nên đọc cả intent lúc khởi động.
                    result.success(pendingAlert ?: takeAlert(intent))
                    pendingAlert = null
                }
                else -> result.notImplemented()
            }
        }
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "vg.call").setMethodCallHandler { call, result ->
            when (call.method) {
                "call" -> {
                    // Chỉ giữ chữ số và dấu + (chặn ký tự điều khiển như * và #).
                    val number = (call.argument<String>("number") ?: "").filter { it.isDigit() || it == '+' }
                    if (number.length < 3 || number.length > 16) {
                        result.error("bad_number", "Số điện thoại không hợp lệ", null)
                    } else if (!packageManager.hasSystemFeature(PackageManager.FEATURE_TELEPHONY)) {
                        result.success("no_telephony")
                    } else if (checkSelfPermission(Manifest.permission.CALL_PHONE) == PackageManager.PERMISSION_GRANTED) {
                        startCall(number, Intent.ACTION_CALL)
                        result.success("calling")
                    } else {
                        pendingCall = number
                        requestPermissions(arrayOf(Manifest.permission.CALL_PHONE), CALL_REQUEST)
                        result.success("asking")
                    }
                }
                else -> result.notImplemented()
            }
        }
    }

    private fun startCall(number: String, action: String) {
        val i = Intent(action, Uri.parse("tel:" + Uri.encode(number)))
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        startActivity(i)
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode != CALL_REQUEST) return
        val n = pendingCall ?: return
        pendingCall = null
        // Cho phép thì gọi luôn; từ chối thì mở bàn phím gọi có số điền sẵn.
        val ok = grantResults.isNotEmpty() && grantResults[0] == PackageManager.PERMISSION_GRANTED
        startCall(n, if (ok) Intent.ACTION_CALL else Intent.ACTION_DIAL)
    }

    companion object {
        private const val CALL_REQUEST = 7
        private const val ALERT_CHANNEL = "viegrand_alert"
    }
}
