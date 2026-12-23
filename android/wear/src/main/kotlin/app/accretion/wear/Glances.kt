// What shows without opening the app: the tile and the watch face. Both ask
// for their content themselves, and here is where they are told that it is time.
package app.accretion.wear

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import androidx.core.content.getSystemService
import androidx.wear.tiles.TileService
import androidx.wear.watchface.complications.datasource.ComplicationDataSourceUpdateRequester
import app.accretion.common.hub
import app.accretion.core.Count
import app.accretion.core.Face
import app.accretion.core.Known
import app.accretion.core.Moment
import app.accretion.core.countOf
import app.accretion.core.facesOn
import app.accretion.core.nextOpen
import app.accretion.core.parseDay
import app.accretion.core.stamp
import app.accretion.core.stampOf
import app.accretion.core.toInstant

/** The day at a glance: the ring, the count, and what to do next. */
class Glance(val faces: List<Face>, val next: Face?, val count: Count) {
    val done get() = count.due > 0 && count.done == count.due
}

/** Null until the phone has sent something, or when it can't be read. */
fun glanceAt(known: Known, now: Moment): Glance? {
    val plan = known.plan?.takeUnless { known.outdated } ?: return null
    val faces = facesOn(plan, known.logs, parseDay(now.date))
    return Glance(faces, nextOpen(faces, now.minute), countOf(faces))
}

object Glances {
    fun refresh(context: Context) {
        TileService.getUpdater(context).requestUpdate(HabitTile::class.java)
        ComplicationDataSourceUpdateRequester.create(context, ComponentName(context, FaceData::class.java)).requestUpdateAll()

        // What comes next depends on the part of the day, and a new day starts empty.
        // Nobody looks at a sleeping watch, so this doesn't wake it.
        val alarms = context.getSystemService<AlarmManager>()!!
        val intent = PendingIntent.getBroadcast(context, 0, Intent(context, GlanceReceiver::class.java), PendingIntent.FLAG_IMMUTABLE)
        alarms.set(AlarmManager.RTC, nextChange(context.hub.now()).toInstant(), intent)
    }

    /** Noon, five, or midnight, like the parts of the day in core/Faces.kt. */
    internal fun nextChange(now: Moment) = stampOf(parseDay(now.date), listOf(12 * 60, 17 * 60, 24 * 60).first { it > now.minute }).also { check(it > now.stamp) }
}

class GlanceReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) = Glances.refresh(context)
}
