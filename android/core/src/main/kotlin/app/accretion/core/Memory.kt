// What a device remembers: the last plan it got, and the check-ins the phone's
// app hasn't confirmed. The same as web/src/watch/memory.ts.
package app.accretion.core

import kotlinx.serialization.Serializable

@Serializable
data class Memory(
    val device: String,
    val plan: Plan? = null,
    val items: List<LogItem> = emptyList(),
    /** The number of the last check-in. Never goes back, even when the log empties. */
    val last: Int = 0,
) {
    val log get() = Log(VERSION, device, items)

    fun write(acts: List<Act>, moment: Moment): Memory {
        val more = acts.mapIndexed { i, act ->
            val date = act.date ?: moment.date
            // Minutes that ran past midnight belong to the end of the day before.
            LogItem(last + i + 1, moment.now, date, if (date == moment.date) moment.minute else 24 * 60 - 1, act.what, act.habit, act.amount)
        }
        return copy(items = items + more, last = last + more.size)
    }

    /** Takes in a plan, and lets go of the check-ins it confirms. */
    fun hear(plan: Plan): Memory {
        val seen = plan.seen[device] ?: 0
        return copy(plan = plan, items = items.filter { it.n > seen }, last = maxOf(last, seen))
    }
}
