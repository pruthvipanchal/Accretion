// The ring as a watch draws it: one piece per habit, in the habit's colour.
// The app, the tile and the watch face all use this. Everything is measured in
// units of which a Galaxy Watch8 Classic is 219 across, like in the web app's
// Wristwatch.tsx, and angles are in turns, clockwise from the top.
package app.accretion.wear

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import androidx.core.graphics.ColorUtils
import androidx.core.graphics.createBitmap
import androidx.core.graphics.toColorInt
import app.accretion.common.Drawings
import app.accretion.common.INK
import app.accretion.core.Dots
import app.accretion.core.Face
import app.accretion.core.PlanHabit
import app.accretion.core.Status
import app.accretion.core.countOf
import app.accretion.core.dotsOn
import app.accretion.core.pointAt
import app.accretion.core.split
import kotlin.math.abs

const val BOX = 219f
private const val RADIUS = 100f
private const val STROKE = 10f
private const val GAP = 5f
private const val ICONS = 78f

/** One habit's part of the ring at one moment of an animation. */
data class Piece(
    val habit: PlanHabit,
    val from: Float,
    val to: Float,
    val mid: Float,
    val width: Float,
    /** How much of it is filled, 0 to 1. */
    val fill: Float,
    val alpha: Float,
    /** The icon next to it, and the disc behind the icon of the chosen one. */
    val icon: Float,
    val disc: Float,
    val iconSize: Float,
    val rest: Boolean,
    val dots: Dots?,
    val hits: Int,
)

/** The whole ring for a moment. [progress] shows the chosen piece alone, as the whole ring. */
fun piecesOf(faces: List<Face>, chosen: String? = null, progress: Double? = null, icons: Boolean = true, undo: Boolean = false): List<Piece> {
    val n = faces.size
    val ring = split(n, RADIUS.toDouble(), STROKE.toDouble(), GAP.toDouble())
    val stroke = ring.stroke.toFloat()
    val picked = chosen.takeIf { id -> faces.any { it.habit.id == id } }
    val alone = progress != null && picked != null
    val (done, due) = countOf(faces)
    val closed = due in 1..done && picked == null

    val rests = faces.map { it.status == Status.SKIPPED }
    val dots = faces.mapIndexed { i, f -> f.goal?.takeUnless { rests[i] }?.let { dotsOn(it.of, ring.arcs[i], RADIUS.toDouble(), ring.stroke) } }
    // Finished pieces grow together, but not into a weekly goal that is still open, or a rest day.
    val solid = faces.mapIndexed { i, f -> !rests[i] && (dots[i] == null || f.goal!!.hits >= f.goal!!.of) }
    fun joins(i: Int) = closed && solid[i] && solid[(i + 1) % n]

    return faces.mapIndexed { i, f ->
        val arc = ring.arcs[i]
        val mine = f.habit.id == picked
        val whole = alone && mine
        val low = undo && abs(arc.mid - 0.5) < 0.09 // where Undo appears
        Piece(
            habit = f.habit,
            from = if (whole) 0f else if (joins((i - 1 + n) % n)) i.toFloat() / n else arc.from.toFloat(),
            to = if (whole) 1f else if (joins(i)) (i + 1f) / n else arc.to.toFloat(),
            mid = arc.mid.toFloat(),
            width = if (whole) STROKE else if (mine) stroke * 1.28f else stroke,
            fill = (if (whole) progress!! else f.progress).toFloat().coerceIn(0f, 1f),
            alpha = if (alone && !mine) 0f else 1f,
            icon = if (alone || !icons || low) 0f else if (mine) 1f else 0.75f,
            disc = if (mine) 1f else 0f,
            iconSize = if (n > 14) 12f else 15f,
            rest = rests[i] && !whole,
            dots = dots[i].takeUnless { whole },
            hits = f.goal?.hits ?: 0,
        )
    }
}

private fun mix(a: Float, b: Float, t: Float) = a + (b - a) * t

/** The ring on its way from one moment to the next. A habit that is new fades in. */
fun between(a: List<Piece>, b: List<Piece>, t: Float): List<Piece> {
    if (t >= 1f) return b
    val old = a.associateBy { it.habit.id }
    return b.map { to ->
        val from = old[to.habit.id] ?: to.copy(alpha = 0f, icon = 0f)
        to.copy(
            from = mix(from.from, to.from, t),
            to = mix(from.to, to.to, t),
            mid = mix(from.mid, to.mid, t),
            width = mix(from.width, to.width, t),
            fill = mix(from.fill, to.fill, t),
            alpha = mix(from.alpha, to.alpha, t),
            icon = mix(from.icon, to.icon, t),
            disc = mix(from.disc, to.disc, t),
        )
    }
}

/** The colour of what is still open: the habit's own, almost dark. */
private fun track(color: Int) = ColorUtils.blendARGB(0xFF000000.toInt(), color, 0.27f)

private fun faded(color: Int, alpha: Float) = ColorUtils.setAlphaComponent(color, (alpha * 255).toInt().coerceIn(0, 255))

class RingPainter(private val drawings: Drawings) {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { strokeCap = Paint.Cap.ROUND }

    /** Draws the ring in the middle of a square that is [size] pixels wide. */
    fun draw(canvas: Canvas, size: Float, pieces: List<Piece>) {
        val unit = size / BOX
        canvas.save()
        canvas.translate(size / 2, size / 2)
        canvas.scale(unit, unit)
        if (pieces.isEmpty()) line(canvas, 0f, 1f, STROKE, 0xFF1C1C20.toInt())
        for (p in pieces) piece(canvas, p)
        for (p in pieces) disc(canvas, p)
        canvas.restore()
        for (p in pieces) {
            if (p.icon == 0f) continue
            val (x, y) = pointAt(p.mid.toDouble(), ICONS.toDouble())
            val color = faded(ColorUtils.blendARGB(p.habit.color.toColorInt(), INK, p.disc), p.icon)
            drawings.icon(canvas, p.habit, size / 2 + x.toFloat() * unit, size / 2 + y.toFloat() * unit, p.iconSize * unit, color)
        }
    }

    private fun line(canvas: Canvas, from: Float, to: Float, width: Float, color: Int) {
        paint.style = Paint.Style.STROKE
        paint.strokeWidth = width
        paint.color = color
        if (to - from >= 1f) canvas.drawCircle(0f, 0f, RADIUS, paint)
        else canvas.drawArc(-RADIUS, -RADIUS, RADIUS, RADIUS, from * 360 - 90, maxOf(0.01f, (to - from) * 360), false, paint)
    }

    private fun piece(canvas: Canvas, p: Piece) {
        if (p.alpha == 0f) return
        val color = p.habit.color.toColorInt()
        val dots = p.dots
        when {
            p.rest -> line(canvas, p.from, p.to, p.width / 6, faded(track(color), p.alpha))
            dots != null -> dots.mids.forEachIndexed { i, turn ->
                val (x, y) = pointAt(turn, RADIUS.toDouble())
                paint.style = Paint.Style.FILL
                paint.color = faded(if (i < p.hits) color else track(color), p.alpha)
                canvas.drawCircle(x.toFloat(), y.toFloat(), dots.r.toFloat() * (1 + 0.2f * p.disc), paint)
            }
            else -> {
                line(canvas, p.from, p.to, p.width, faded(track(color), p.alpha))
                if (p.fill > 0) line(canvas, p.from, mix(p.from, p.to, p.fill), p.width, faded(color, p.alpha))
            }
        }
    }

    private fun disc(canvas: Canvas, p: Piece) {
        if (p.disc * p.icon == 0f) return
        val (x, y) = pointAt(p.mid.toDouble(), ICONS.toDouble())
        paint.style = Paint.Style.FILL
        paint.color = faded(p.habit.color.toColorInt(), p.disc * p.icon)
        canvas.drawCircle(x.toFloat(), y.toFloat(), 12.5f, paint)
    }

    /** The ring as a picture, for places that can't draw it themselves. */
    fun picture(pixels: Int, pieces: List<Piece>): Bitmap = createBitmap(pixels, pixels).also { draw(Canvas(it), pixels.toFloat(), pieces) }
}

/** Which piece of the ring, or its icon, is at a point measured from the middle, in units. Null inside of them. */
fun pieceAt(pieces: List<Piece>, x: Float, y: Float): Piece? {
    if (pieces.isEmpty() || x * x + y * y < 62 * 62) return null
    val turn = (Math.toDegrees(kotlin.math.atan2(x, -y).toDouble()).toFloat() / 360 + 1) % 1
    return pieces[(turn * pieces.size).toInt().coerceAtMost(pieces.lastIndex)]
}
