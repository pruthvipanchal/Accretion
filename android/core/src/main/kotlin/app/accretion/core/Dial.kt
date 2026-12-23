// The geometry of the dial. The same as web/src/lib/dial.ts: one piece of the
// ring per habit, with angles in turns, clockwise from the top.
package app.accretion.core

import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin

data class Arc(val from: Double, val to: Double, val mid: Double)

class Ring(val arcs: List<Arc>, val stroke: Double)

/** A ring of [n] pieces with round ends. Many pieces make a thinner ring, so none disappears. */
fun split(n: Int, radius: Double, stroke: Double, gap: Double): Ring {
    val around = 2 * PI * radius
    val scale = minOf(1.0, 0.7 * around / maxOf(1, n) / (stroke + gap))
    val trim = (stroke + gap) * scale / 2 / around
    return Ring(List(n) { Arc(it.toDouble() / n + trim, (it + 1.0) / n - trim, (it + 0.5) / n) }, stroke * scale)
}

/** Where a point sits on a circle around (0, 0). */
fun pointAt(turn: Double, radius: Double): Pair<Double, Double> = radius * sin(turn * 2 * PI) to -radius * cos(turn * 2 * PI)

data class Dots(val r: Double, val mids: List<Double>)

/**
 * A dot per time, spread over a habit's part of the ring. Null where they
 * would be too small to count, and an arc says it better.
 */
fun dotsOn(of: Int, arc: Arc, radius: Double, stroke: Double): Dots? {
    val around = 2 * PI * radius
    val length = (arc.to - arc.from) * around + stroke
    val r = minOf(stroke / 2, length / (2.5 * of - 0.5))
    if (r < stroke * 0.3) return null
    val reach = (length / 2 - r) / around
    return Dots(r, List(of) { arc.mid + if (of == 1) 0.0 else reach * (2.0 * it / (of - 1) - 1) })
}
