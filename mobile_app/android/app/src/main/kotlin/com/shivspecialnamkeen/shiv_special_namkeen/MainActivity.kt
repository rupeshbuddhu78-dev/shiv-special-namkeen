package com.shivspecialnamkeen.shiv_special_namkeen

import io.flutter.embedding.android.FlutterActivity

import android.app.NotificationChannel
import android.app.NotificationManager
import android.os.Build
import android.os.Bundle

class MainActivity : FlutterActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            getSystemService(NotificationManager::class.java)?.createNotificationChannel(
                NotificationChannel("order_updates", "Orders and payments", NotificationManager.IMPORTANCE_HIGH)
            )
        }
        super.onCreate(savedInstanceState)
    }
}
