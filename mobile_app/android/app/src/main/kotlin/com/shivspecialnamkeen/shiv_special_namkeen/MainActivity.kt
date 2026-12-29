package com.shivspecialnamkeen.shiv_special_namkeen

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

class MainActivity : FlutterActivity() {
    private val channelId = "order_updates"
    private val alertExtra = "shiv_alert"
    private var alerts: MethodChannel? = null
    private val manager: NotificationManager?
        get() = getSystemService(NotificationManager::class.java)

    override fun onCreate(savedInstanceState: Bundle?) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            manager?.createNotificationChannel(
                NotificationChannel(channelId, "Orders and payments", NotificationManager.IMPORTANCE_HIGH)
            )
        }
        super.onCreate(savedInstanceState)
    }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        alerts = MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "shiv/alerts").also {
            it.setMethodCallHandler { call, result ->
                try {
                    when (call.method) {
                        "enabled" -> result.success(alertsEnabled())
                        "settings" -> {
                            openAlertSettings()
                            result.success(true)
                        }
                        "show" -> result.success(
                            showAlert(call.argument<String>("title") ?: "", call.argument<String>("body") ?: "")
                        )
                        else -> result.notImplemented()
                    }
                } catch (error: Exception) {
                    result.error("alerts", error.message, null)
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        if (intent.getBooleanExtra(alertExtra, false)) alerts?.invokeMethod("opened", null)
    }

    private fun alertsEnabled(): Boolean {
        val service = manager ?: return false
        if (!service.areNotificationsEnabled()) return false
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.O ||
            service.getNotificationChannel(channelId)?.importance != NotificationManager.IMPORTANCE_NONE
    }

    private fun openAlertSettings() {
        val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
        } else {
            Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null))
        }
        startActivity(intent)
    }

    // Firebase does not show an alert while the app is open, so the app does.
    private fun showAlert(title: String, body: String): Boolean {
        if (!alertsEnabled()) return false
        val id = (System.currentTimeMillis() % Int.MAX_VALUE).toInt()
        val open = PendingIntent.getActivity(
            this,
            id,
            Intent(this, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
                .putExtra(alertExtra, true),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        @Suppress("DEPRECATION")
        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(this, channelId)
        } else {
            Notification.Builder(this).setPriority(Notification.PRIORITY_HIGH)
        }
        manager?.notify(
            id,
            builder
                .setSmallIcon(R.drawable.ic_stat_notification)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(Notification.BigTextStyle().bigText(body))
                .setContentIntent(open)
                .setAutoCancel(true)
                .build()
        )
        return true
    }
}
