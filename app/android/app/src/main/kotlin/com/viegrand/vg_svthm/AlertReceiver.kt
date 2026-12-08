package com.viegrand.vg_svthm

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build

// Nhận thẳng tin đẩy FCM (kể cả khi app đang đóng): cảnh báo khẩn cấp thì bật còi NGAY, không chờ mở app.
// Các loại tin khác bỏ qua (plugin firebase_messaging vẫn xử lý như cũ).
class AlertReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val x = intent.extras ?: return
        if (x.getString("type") != "demo_alert") return
        val id = x.getString("alert_id") ?: return
        // Máy chủ cũ còn gửi kèm khối "notification" thì tiêu đề nằm ở khoá gcm.notification.*
        val title = x.getString("title") ?: x.getString("gcm.notification.title") ?: "Cảnh báo khẩn cấp"
        val body = x.getString("body") ?: x.getString("gcm.notification.body") ?: "Bấm để mở Viegrand."
        val i = Intent(context, AlertSirenService::class.java)
            .putExtra(EXTRA_ID, id).putExtra("title", title).putExtra("body", body)
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(i)
            else context.startService(i)
        } catch (e: Exception) {
            // Hệ điều hành không cho chạy dịch vụ nền: ít nhất vẫn phải hiện thông báo.
            showPlain(context, id, title, body)
        }
    }

    companion object {
        const val EXTRA_ID = "demo_alert_id"
        const val PLAIN_ID = 4302

        fun openIntent(context: Context, id: String): PendingIntent = PendingIntent.getActivity(
            context, id.hashCode(),
            Intent(context, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
                .putExtra(EXTRA_ID, id),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        @Suppress("DEPRECATION")
        fun builder(context: Context, channel: String, name: String): Notification.Builder {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
                return Notification.Builder(context).setPriority(Notification.PRIORITY_MAX)
            }
            val ch = NotificationChannel(channel, name, NotificationManager.IMPORTANCE_HIGH)
            ch.setSound(null, null) // còi do AlertSirenService tự phát
            ch.enableVibration(false)
            ch.lockscreenVisibility = Notification.VISIBILITY_PUBLIC
            context.getSystemService(NotificationManager::class.java).createNotificationChannel(ch)
            return Notification.Builder(context, channel)
        }

        // Thông báo còn lại trong khay (không kêu), để người nhận vẫn thấy sau khi còi tắt.
        fun showPlain(context: Context, id: String, title: String, body: String) {
            val n = builder(context, "viegrand_siren", "Còi khẩn cấp")
                .setSmallIcon(R.drawable.ic_stat_viegrand)
                .setContentTitle(title).setContentText(body)
                .setContentIntent(openIntent(context, id))
                .setAutoCancel(true)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .build()
            context.getSystemService(NotificationManager::class.java).notify(PLAIN_ID, n)
        }
    }
}
