// The ring on a watch face, in whatever shape the face has room for.
package app.accretion.wear

import android.graphics.drawable.Icon
import androidx.wear.watchface.complications.data.ComplicationData
import androidx.wear.watchface.complications.data.ComplicationText
import androidx.wear.watchface.complications.data.ComplicationType
import androidx.wear.watchface.complications.data.LongTextComplicationData
import androidx.wear.watchface.complications.data.MonochromaticImage
import androidx.wear.watchface.complications.data.NoDataComplicationData
import androidx.wear.watchface.complications.data.PlainComplicationText
import androidx.wear.watchface.complications.data.RangedValueComplicationData
import androidx.wear.watchface.complications.data.ShortTextComplicationData
import androidx.wear.watchface.complications.data.SmallImage
import androidx.wear.watchface.complications.data.SmallImageComplicationData
import androidx.wear.watchface.complications.data.SmallImageType
import androidx.wear.watchface.complications.datasource.ComplicationDataSourceService
import androidx.wear.watchface.complications.datasource.ComplicationRequest
import app.accretion.common.drawings
import app.accretion.common.hub
import app.accretion.common.openAppLater
import app.accretion.core.Count
import app.accretion.core.Kind
import app.accretion.core.Measure
import app.accretion.core.Every
import app.accretion.core.Face
import app.accretion.core.PlanHabit
import app.accretion.core.Schedule
import app.accretion.core.Status
import app.accretion.core.lineOf

private fun text(s: String): ComplicationText = PlainComplicationText.Builder(s).build()

class FaceData : ComplicationDataSourceService() {
    override fun onComplicationRequest(request: ComplicationRequest, listener: ComplicationRequestListener) {
        listener.onComplicationData(glanceAt(hub.known.value, hub.now())?.let { data(request.complicationType, it) } ?: NoDataComplicationData())
    }

    /** What the list of complications shows before one is chosen. */
    override fun getPreviewData(type: ComplicationType): ComplicationData? = data(type, sample)

    internal fun data(type: ComplicationType, glance: Glance): ComplicationData? {
        val (done, due) = glance.count
        val count = "$done/$due"
        val spoken = text(if (glance.done) "All habits done" else "$done of $due habits done")
        val badge = MonochromaticImage.Builder(Icon.createWithResource(this, app.accretion.common.R.drawable.badge)).build()
        val open = openAppLater(glance.next?.habit?.id)
        return when (type) {
            ComplicationType.RANGED_VALUE ->
                RangedValueComplicationData.Builder(done.toFloat(), 0f, maxOf(1, due).toFloat(), spoken).setText(text(count)).setMonochromaticImage(badge).setTapAction(open).build()
            ComplicationType.SHORT_TEXT -> ShortTextComplicationData.Builder(text(count), spoken).setMonochromaticImage(badge).setTapAction(open).build()
            ComplicationType.LONG_TEXT -> {
                val next = glance.next
                LongTextComplicationData.Builder(text(next?.habit?.name ?: "All done"), spoken)
                    .setTitle(text(if (next != null) lineOf(next) else "$count habits")).setMonochromaticImage(badge).setTapAction(open).build()
            }
            ComplicationType.SMALL_IMAGE -> {
                // Icons would be too small to see here.
                val ring = RingPainter(drawings).picture(192, piecesOf(glance.faces, icons = false))
                SmallImageComplicationData.Builder(SmallImage.Builder(Icon.createWithBitmap(ring), SmallImageType.PHOTO).build(), spoken).setTapAction(open).build()
            }
            else -> null
        }
    }

    private companion object {
        val sample = Glance(
            listOf("#5c9dff" to 1.0, "#a48afb" to 1.0, "#ff934a" to 1.0, "#3fd07c" to 0.6, "#f670c7" to 0.0).mapIndexed { i, (color, progress) ->
                val habit = PlanHabit("$i", "Read", color = color, kind = Kind.BUILD, measure = Measure.CHECK, target = 1.0, step = 1.0, fine = 1.0, schedule = Schedule(Every.DAILY), startDate = "2025-01-01", from = "2025-01-01", run = 0)
                Face(habit, if (progress == 1.0) Status.DONE else Status.PENDING, progress, progress, over = false, streak = 0)
            },
            next = null,
            count = Count(3, 5),
        )
    }
}
