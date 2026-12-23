// Reminders as Android shows them: an alarm for the next one, and a
// notification with one button. When and what is decided in core/Reminders.kt.
package app.accretion.common

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationChannelCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.edit
import androidx.core.content.getSystemService
import androidx.core.graphics.toColorInt
import app.accretion.core.Act
import app.accretion.core.Do
import app.accretion.core.Known
import app.accretion.core.Moment
import app.accretion.core.Reminder
import app.accretion.core.dueReminders
import app.accretion.core.nextReminder
import app.accretion.core.openToday
import app.accretion.core.parseDay
import app.accretion.core.toInstant
import app.accretion.core.stamp
import kotlinx.coroutines.launch

private const val CHANNEL = "reminders"
private const val NOTICE = 1

/** Which habit a notification, a tile or a watch face wants the app to open on. */
const val HABIT = "habit"

private const val FLAGS = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE

/** Opens the app, on a habit if there is one. */
fun Context.openApp(habit: String? = null): Intent =
    packageManager.getLaunchIntentForPackage(packageName)!!
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        // Android tells two of these apart by their address, not by what else is in them.
        .apply { if (habit != null) setData(Uri.fromParts("accretion", habit, null)).putExtra(HABIT, habit) }

fun Context.openAppLater(habit: String? = null): PendingIntent = PendingIntent.getActivity(this, 0, openApp(habit), FLAGS)

/** Wakes a receiver at a time, to the minute where Android allows that. Null takes it back. */
fun Context.wakeAt(at: Long?, receiver: Intent) {
    val alarms = getSystemService<AlarmManager>()!!
    val intent = PendingIntent.getBroadcast(this, 0, receiver, FLAGS)
    when {
        at == null -> alarms.cancel(intent)
        Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarms.canScheduleExactAlarms() ->
            alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, intent)
        else -> alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, intent)
    }
}

/** Shows a notification, or nothing where that isn't allowed. */
fun Context.notify(tag: String?, id: Int, notice: NotificationCompat.Builder) {
    val manager = NotificationManagerCompat.from(this)
    try {
        if (manager.areNotificationsEnabled()) manager.notify(tag, id, notice.build())
    } catch (_: SecurityException) {
        // Taken away in this very moment.
    }
}

class Reminders(private val context: Context) {
    private val settings = context.getSharedPreferences("settings", Context.MODE_PRIVATE)
    private val manager = NotificationManagerCompat.from(context)

    /** The switch in the app. Android has one of its own. */
    var on: Boolean
        get() = settings.getBoolean("reminders", true)
        set(value) = settings.edit { putBoolean("reminders", value) }

    internal fun due(known: Known, now: Moment): List<Reminder> {
        val plan = known.plan ?: return emptyList()
        return if (on) dueReminders(plan, known.logs, known.reminded, now.stamp) else emptyList()
    }

    /** Shows what came up, takes away what is done, and waits for the next one. */
    internal fun refresh(known: Known, now: Moment, due: List<Reminder>) {
        val plan = known.plan
        val open = if (plan != null && on) openToday(plan, known.logs, parseDay(now.date)) else emptySet()
        manager.activeNotifications.filter { it.id == NOTICE && it.tag !in open }.forEach { manager.cancel(it.tag, it.id) }
        due.filter { it.habit in open }.forEach { show(it, known, now) }
        val next = if (plan != null && on) nextReminder(plan, known.logs, now.stamp)?.toInstant() else null
        context.wakeAt(next, Intent(context, AlarmReceiver::class.java))
    }

    private fun show(reminder: Reminder, known: Known, now: Moment) {
        val habit = known.plan!!.habits.first { it.id == reminder.habit }
        manager.createNotificationChannel(
            NotificationChannelCompat.Builder(CHANNEL, NotificationManagerCompat.IMPORTANCE_HIGH).setName(context.getString(R.string.reminders)).build(),
        )
        val notice = NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.badge)
            .setLargeIcon(context.drawings.disc(habit, 48))
            .setColor(habit.color.toColorInt())
            .setContentTitle(reminder.title)
            .setContentText(reminder.text)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setContentIntent(context.openAppLater(habit.id))
            .setAutoCancel(true)
            // Tomorrow has its own.
            .setTimeoutAfter((24 * 60 - now.minute) * 60_000L)
            // Swiped away on the watch, it goes from the phone as well.
            .extend(NotificationCompat.WearableExtender().setDismissalId("reminder-${habit.id}"))
        reminder.reply?.let { notice.addAction(0, it.label, PendingIntent.getBroadcast(context, 0, ReplyReceiver.intent(context, it.act), FLAGS)) }
        context.notify(habit.id, NOTICE, notice)
    }

    internal fun dismiss(habit: String) = manager.cancel(habit, NOTICE)
}

/** Time for a reminder, or a new day, clock, time zone or version of the app. */
class AlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        context.hub.wake()
    }
}

/** The button on a reminder. */
class ReplyReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val act = act(intent) ?: return
        val hub = context.hub
        hub.write(act)
        act.habit?.let(hub.reminders::dismiss)
        // Android may stop the app right after this, so it waits for the link.
        val done = goAsync()
        hub.scope.launch {
            try {
                hub.send()
            } finally {
                done.finish()
            }
        }
    }

    companion object {
        fun intent(context: Context, act: Act): Intent = Intent(context, ReplyReceiver::class.java)
            .setData(Uri.fromParts("accretion", "${act.habit}/${act.date}", null))
            .putExtra("do", act.what.name)
            .putExtra("habit", act.habit)
            .putExtra("amount", act.amount ?: Double.NaN)
            .putExtra("date", act.date)

        private fun act(intent: Intent): Act? {
            val what = Do.entries.find { it.name == intent.getStringExtra("do") } ?: return null
            return Act(what, intent.getStringExtra("habit"), intent.getDoubleExtra("amount", Double.NaN).takeUnless(Double::isNaN), intent.getStringExtra("date"))
        }
    }
}
