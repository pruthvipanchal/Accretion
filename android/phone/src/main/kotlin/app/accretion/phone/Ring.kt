// Rings when the page's timer ends, because the page sleeps in the background.
package app.accretion.phone

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationChannelCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import app.accretion.common.notify
import app.accretion.common.openAppLater
import app.accretion.common.wakeAt

private const val CHANNEL = "timer"
private const val NOTICE = 2

object Ring {
    /** 0 takes it back. */
    fun set(context: Context, at: Long, title: String, text: String) {
        NotificationManagerCompat.from(context).cancel(NOTICE)
        context.wakeAt(at.takeIf { it > 0 }, Intent(context, RingReceiver::class.java).putExtra("title", title).putExtra("text", text))
    }
}

class RingReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        // On screen, the page says so itself.
        if ((context.applicationContext as PhoneApp).onScreen) return
        NotificationManagerCompat.from(context)
            .createNotificationChannel(NotificationChannelCompat.Builder(CHANNEL, NotificationManagerCompat.IMPORTANCE_HIGH).setName("Timer").build())
        val notice = NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(app.accretion.common.R.drawable.badge)
            .setContentTitle(intent.getStringExtra("title"))
            .setContentText(intent.getStringExtra("text"))
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setContentIntent(context.openAppLater())
            .setAutoCancel(true)
        context.notify(null, NOTICE, notice)
    }
}
