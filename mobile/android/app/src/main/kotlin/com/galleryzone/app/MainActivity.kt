package com.galleryzone.app

import android.app.NotificationChannel
import android.app.NotificationManager
import android.os.Build
import android.os.Bundle
import io.flutter.embedding.android.FlutterActivity

class MainActivity : FlutterActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        preferFastestRefreshRate()
        createUpdatesChannel()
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
