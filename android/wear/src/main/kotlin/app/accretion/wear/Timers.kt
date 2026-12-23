// A running timer outside the app: a sign on the watch face that leads back to
// it, and an alarm at its end. The timer itself is kept with everything else.
package app.accretion.wear

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.SystemClock
import androidx.core.app.NotificationChannelCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.wear.ongoing.OngoingActivity
import androidx.wear.ongoing.Status
import app.accretion.common.hub
import app.accretion.common.notify
import app.accretion.common.openAppLater
import app.accretion.common.wakeAt
import app.accretion.core.Input
import app.accretion.core.Known
import app.accretion.core.Timer

private const val RUNNING = "timer"
private const val ENDED = "timer-ended"
private const val RUNNING_ID = 2
private const val ENDED_ID = 3

class Timers(private val context: Context) {
    private val manager = NotificationManagerCompat.from(context)

    private fun channel(id: String, name: String, importance: Int, change: NotificationChannelCompat.Builder.() -> Unit = {}) =
        manager.createNotificationChannel(NotificationChannelCompat.Builder(id, importance).setName(name).apply(change).build())

    private fun nameOf(timer: Timer, known: Known) = known.plan?.habits?.find { it.id == timer.habit }?.name ?: "Timer"

    fun refresh(known: Known) {
        val timer = known.timer
        context.wakeAt(timer?.endsAt, Intent(context, TimerReceiver::class.java))
        if (timer == null) return manager.cancel(RUNNING_ID)
        manager.cancel(ENDED_ID)

        channel(RUNNING, "Running timer", NotificationManagerCompat.IMPORTANCE_LOW)
        val open = context.openAppLater(timer.habit)
        val ends = timer.endsAt
        val notice = NotificationCompat.Builder(context, RUNNING)
            .setSmallIcon(app.accretion.common.R.drawable.badge)
            .setContentTitle(nameOf(timer, known))
            .setContentText(if (ends == null) "Paused" else "Timer running")
            .setCategory(NotificationCompat.CATEGORY_STOPWATCH)
            .setContentIntent(open)
            .setOngoing(true)
            .setLocalOnly(true)
        if (ends != null) notice.setWhen(ends).setUsesChronometer(true).setChronometerCountDown(true)

        val status = Status.Builder()
        if (ends == null) status.addTemplate("Paused")
        else status.addTemplate("#left#").addPart("left", Status.TimerPart(ends - context.hub.now().now + SystemClock.elapsedRealtime()))
        OngoingActivity.Builder(context, RUNNING_ID, notice)
            .setStaticIcon(app.accretion.common.R.drawable.badge)
            .setTouchIntent(open)
            .setStatus(status.build())
            .build()
            .apply(context)
        context.notify(null, RUNNING_ID, notice)
    }

    /** Time is up and nobody is looking: the notification's channel does the buzzing. */
    fun ring(timer: Timer, known: Known) {
        channel(ENDED, "Time’s up", NotificationManagerCompat.IMPORTANCE_HIGH) { setVibrationEnabled(true).setVibrationPattern(TIMES_UP) }
        val notice = NotificationCompat.Builder(context, ENDED)
            .setSmallIcon(app.accretion.common.R.drawable.badge)
            .setContentTitle("Time’s up")
            .setContentText("${nameOf(timer, known)}: ${timer.minutes} min logged")
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setContentIntent(context.openAppLater(timer.habit))
            .setAutoCancel(true)
            .setLocalOnly(true)
        context.notify(null, ENDED_ID, notice)
    }
}

/** Ends the timer on time while the app sleeps. */
class TimerReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val app = context.applicationContext as WatchApp
        app.watch.take(Input.Tick)
        // Android rounds alarms, so this one may have come a moment early.
        val timer = context.hub.known.value.timer
        if (timer?.since != null) context.wakeAt(timer.endsAt, intent)
    }
}
