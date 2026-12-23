// Which days count, and how long a streak is. The part of
// web/src/engine/evaluate.ts that a watch needs.
package app.accretion.core

enum class Status { DONE, PARTIAL, MISSED, SKIPPED, PENDING, IDLE, NOT_DUE, OUTSIDE }

/** A habit's days, read once. */
internal class Days(val habit: PlanHabit, private val days: Map<Day, PlanDay>) {
    val start = parseDay(habit.startDate)
    private val archived = habit.archivedOn?.let(::parseDay)

    operator fun get(day: Day): PlanDay = days[day] ?: PlanDay()

    fun last(today: Day): Day = if (archived != null && archived < today) archived else today

    /** The share of a day's target that was reached. */
    fun credit(day: Day): Double {
        val value = this[day].value
        return when {
            habit.kind == Kind.QUIT -> if (value <= habit.target) 1.0 else 0.0
            habit.target <= 0 -> 1.0
            else -> minOf(1.0, value / habit.target)
        }
    }
}

internal val Schedule.isGoal get() = type == Every.WEEKLY || type == Every.MONTHLY

private fun Schedule.isDue(day: Day, start: Day): Boolean = day >= start && when (type) {
    Every.DAILY, Every.WEEKLY, Every.MONTHLY -> true
    Every.WEEKDAYS -> weekday(day) in days
    Every.INTERVAL -> every > 0 && (day - start) % every == 0
}

internal fun Days.statusOn(day: Day, today: Day): Status {
    if (day < start || day > last(today)) return Status.OUTSIDE
    val it = this[day]
    val reached = it.value >= habit.target
    if (habit.schedule.isGoal) {
        return if (reached) Status.DONE else if (it.rest) Status.SKIPPED else if (day == today) Status.PENDING else Status.IDLE
    }
    if (!habit.schedule.isDue(day, start)) return Status.NOT_DUE
    if (habit.kind == Kind.QUIT) {
        return if (it.value <= habit.target) Status.DONE else if (it.rest) Status.SKIPPED else Status.MISSED
    }
    return when {
        reached -> Status.DONE
        it.rest -> Status.SKIPPED
        day == today -> Status.PENDING
        it.value > 0 -> Status.PARTIAL
        else -> Status.MISSED
    }
}

/** A week or month of a goal. */
internal class Period(val start: Day, val hits: Int, val required: Int, val excused: Boolean) {
    val met get() = hits >= required
}

internal fun Days.periods(today: Day, weekStart: Int): List<Period> {
    val last = last(today)
    if (!habit.schedule.isGoal || last < start) return emptyList()
    val monthly = habit.schedule.type == Every.MONTHLY
    val required = habit.schedule.times
    val out = mutableListOf<Period>()
    var from = if (monthly) monthStart(start) else weekStartOf(start, weekStart)
    while (from <= last) {
        val next = if (monthly) nextMonthStart(from) else from + 7
        val statuses = (maxOf(from, start)..minOf(next - 1, last)).map { statusOn(it, today) }
        val hits = statuses.count { it == Status.DONE }
        val skips = statuses.count { it == Status.SKIPPED }
        val complete = next - 1 < today && next - 1 <= last
        out += Period(from, hits, required, excused = !complete || hits + skips >= required)
        from = next
    }
    return out
}

/** The streak on a day, picking up a run that began before the first day known. */
internal fun Days.streakOn(today: Day, weekStart: Int, from: Day, before: Int): Int {
    var run = before
    if (habit.schedule.isGoal) {
        for (p in periods(today, weekStart)) {
            if (p.start < from) continue
            if (p.met) run++ else if (!p.excused) run = 0
        }
        return run
    }
    for (day in maxOf(start, from)..last(today)) {
        when (statusOn(day, today)) {
            Status.DONE -> run++
            Status.MISSED, Status.PARTIAL -> run = 0
            else -> {}
        }
    }
    return run
}
