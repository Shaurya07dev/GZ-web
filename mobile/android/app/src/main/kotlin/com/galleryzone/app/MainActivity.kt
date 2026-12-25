package com.galleryzone.app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import android.os.Build
import android.os.Bundle
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

class MainActivity : FlutterActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        preferFastestRefreshRate()
        createUpdatesChannel()
    }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "galleryzone/push").setMethodCallHandler { call, result ->
            if (call.method == "show") {
                showBanner(call.argument<String>("id")!!, call.argument<String>("title")!!, call.argument<String>("body")!!)
                result.success(null)
            } else {
                result.notImplemented()
            }
        }
    }

    /**
     * A push that arrived while the app is open, which Android leaves to the app to show. The tap carries
     * Firebase's own message id, so firebase_messaging reports it as opened like any other push.
     */
    private fun showBanner(messageId: String, title: String, body: String) {
        val id = messageId.hashCode()
        val open = Intent(this, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            .putExtra("google.message_id", messageId)
        val tap = PendingIntent.getActivity(this, id, open, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        @Suppress("DEPRECATION") // Android 7 has no channels: sound, vibration and importance are set here instead.
        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(this, "updates")
        } else {
            Notification.Builder(this).setDefaults(Notification.DEFAULT_ALL).setPriority(Notification.PRIORITY_HIGH)
        }
        builder.setSmallIcon(R.drawable.ic_launcher_monochrome)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(Notification.BigTextStyle().bigText(body))
            .setContentIntent(tap)
            .setAutoCancel(true)
        getSystemService(NotificationManager::class.java).notify(id, builder.build())
    }

    /** Where every push goes (backend mail/push.ts names it). High importance, so it shows at the top of the
     *  screen with the phone's own sound. Silent mode and Do Not Disturb still win. */
    private fun createUpdatesChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val channel = NotificationChannel("updates", "Orders and account updates", NotificationManager.IMPORTANCE_HIGH)
        // Off unless asked for, and Android ignores changes once the channel exists on a phone.
        channel.enableVibration(true)
        getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
    }

    /**
     * Many 90/120 Hz phones (OnePlus, Xiaomi, Realme, iQOO...) hold an app at 60 Hz unless it asks
     * for more, so scrolling and every animation run at half the panel's rate. Ask for the fastest
     * mode at the current resolution; the system can still step it down (battery saver, heat).
     */
    private fun preferFastestRefreshRate() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return
        @Suppress("DEPRECATION")
        val display = (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) display else windowManager.defaultDisplay)
            ?: return
        val current = display.mode
        val fastest = display.supportedModes
            .filter { it.physicalWidth == current.physicalWidth && it.physicalHeight == current.physicalHeight }
            .maxByOrNull { it.refreshRate } ?: return
        window.attributes = window.attributes.apply { preferredDisplayModeId = fastest.modeId }
    }
}
