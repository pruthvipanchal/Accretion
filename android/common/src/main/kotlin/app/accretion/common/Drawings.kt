// The line icons and mood faces of the web app, from the file its tests write.
package app.accretion.common

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Typeface
import androidx.core.graphics.PathParser
import androidx.core.graphics.createBitmap
import androidx.core.graphics.toColorInt
import app.accretion.core.PlanHabit
import app.accretion.core.wire
import kotlin.math.roundToInt

/** Icons are drawn on a grid this wide, with lines two units thick. */
private const val GRID = 24f

/** Text and icons on a habit's colour. */
const val INK = 0xFF0B0B0D.toInt()

class Drawings internal constructor(context: Context) {
    private val paths: Map<String, Path> =
        wire.decodeFromString<Map<String, String>>(context.resources.openRawResource(R.raw.icons).use { it.readBytes().decodeToString() })
            .mapValues { (_, d) -> PathParser.createPathFromPathData(d) }

    private val line = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
        strokeJoin = Paint.Join.ROUND
    }
    private val glyph = Paint(Paint.ANTI_ALIAS_FLAG).apply { textAlign = Paint.Align.CENTER }
    private val scaled = Path()
    private val matrix = Matrix()

    /** A path of the file by its name, for faces and other drawings that need their own paint. */
    fun path(name: String): Path = paths.getValue(name)

    /** A habit's icon around a point. An emoji without one is shown as it is, and no emoji at all as an initial. */
    @Synchronized
    fun icon(canvas: Canvas, habit: PlanHabit, x: Float, y: Float, size: Float, color: Int) {
        val path = paths[habit.icon]
        if (path != null) {
            matrix.setScale(size / GRID, size / GRID)
            matrix.postTranslate(x - size / 2, y - size / 2)
            path.transform(matrix, scaled)
            line.color = color
            line.strokeWidth = size / GRID * 2
            canvas.drawPath(scaled, line)
            return
        }
        val emoji = habit.emoji?.ifEmpty { null }
        val text = emoji ?: habit.name.take(habit.name.offsetByCodePoints(0, minOf(1, habit.name.codePointCount(0, habit.name.length)))).uppercase()
        glyph.color = color
        glyph.typeface = if (emoji == null) Typeface.DEFAULT_BOLD else Typeface.DEFAULT
        glyph.textSize = size * 0.88f
        canvas.drawText(text, x, y - (glyph.ascent() + glyph.descent()) / 2, glyph)
    }

    /** The icon on a disc in the habit's colour, for a notification. */
    fun disc(habit: PlanHabit, dp: Int): Bitmap {
        val size = (dp * density).roundToInt()
        val bitmap = createBitmap(size, size)
        val canvas = Canvas(bitmap)
        val half = size / 2f
        canvas.drawCircle(half, half, half, Paint(Paint.ANTI_ALIAS_FLAG).apply { color = habit.color.toColorInt() })
        icon(canvas, habit, half, half, size * 0.54f, INK)
        return bitmap
    }

    private val density = context.resources.displayMetrics.density

    companion object {
        @Volatile private var one: Drawings? = null

        fun of(context: Context): Drawings = one ?: synchronized(this) { one ?: Drawings(context.applicationContext).also { one = it } }
    }
}

val Context.drawings: Drawings get() = Drawings.of(this)
