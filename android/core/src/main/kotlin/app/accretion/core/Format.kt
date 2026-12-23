package app.accretion.core

import java.math.BigDecimal
import java.math.RoundingMode
import java.text.DecimalFormat
import java.text.DecimalFormatSymbols
import java.util.Locale

/** At most one decimal, with separators: 8, 2.5, 10,000. */
fun amount(n: Double): String =
    DecimalFormat("#,##0.#", DecimalFormatSymbols(Locale.US)).format(BigDecimal.valueOf(n).setScale(1, RoundingMode.HALF_UP))

private fun two(n: Long) = n.toString().padStart(2, '0')

/** What is left on a timer: 9:59, or 1:05:00. */
fun clock(ms: Long): String {
    val s = maxOf(0L, Math.ceilDiv(ms, 1000L))
    return if (s >= 3600) "${s / 3600}:${two(s % 3600 / 60)}:${two(s % 60)}" else "${s / 60}:${two(s % 60)}"
}
