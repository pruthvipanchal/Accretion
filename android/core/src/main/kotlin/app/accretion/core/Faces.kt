// What a watch shows for a day, worked out from the last plan and whatever was
// logged since. The same as web/src/watch/face.ts.
package app.accretion.core

private fun faceOf(habit: PlanHabit, items: List<LogItem>, day: Day, weekStart: Int): Face {
    val days = habit.days.toMutableMap()
    for (i in items) days[i.date] = after(days[i.date] ?: PlanDay(), i, habit.target)
    val log = Days(habit, days.mapKeys { (date) -> parseDay(date) })

    val status = log.statusOn(day, day)
    val value = log[day].value
    val goal = log.periods(day, weekStart).lastOrNull()?.let { Goal(it.hits, it.required) }
    return Face(
        habit = habit,
        status = status,
        value = value,
        progress = when {
            status == Status.SKIPPED -> 0.0
            goal != null -> minOf(1.0, goal.hits.toDouble() / goal.of)
            else -> log.credit(day)
        },
        goal = goal,
        over = habit.kind == Kind.QUIT && value > habit.target,
        streak = log.streakOn(day, weekStart, parseDay(habit.from), habit.run),
    )
}

/** Every habit that has a place on the ring that day. */
fun facesOn(plan: Plan, logs: List<Log>, day: Day): List<Face> {
    val items = unread(logs, plan.seen).groupBy { it.habit }
    return plan.habits
        .map { faceOf(it, items[it.id].orEmpty(), day, plan.weekStart) }
        .filter { it.status != Status.NOT_DUE && it.status != Status.OUTSIDE }
}

fun moodOn(plan: Plan, logs: List<Log>, day: Day): Int? {
    val date = formatDay(day)
    return unread(logs, plan.seen).lastOrNull { it.what == Do.MOOD && it.date == date }?.amount?.toInt() ?: plan.moods[date]
}

data class Count(val done: Int, val due: Int)

/** The count in the middle of the ring. Weekly and monthly goals have no fixed day, so they stay out. */
fun countOf(faces: List<Face>): Count {
    val fixed = faces.filter { it.goal == null && it.status != Status.SKIPPED }
    return Count(fixed.count { it.status == Status.DONE }, fixed.size)
}

private fun partAt(minute: Int): Daypart = if (minute < 12 * 60) Daypart.MORNING else if (minute < 17 * 60) Daypart.AFTERNOON else Daypart.EVENING

/**
 * The habit someone most likely wants next: still open, and for this part of
 * the day. Then the ones for any time, those left from earlier, those for
 * later, and last the goals that don't have to be today.
 */
fun nextOpen(faces: List<Face>, minute: Int): Face? {
    val now = partAt(minute)
    val order = listOf(now, null) + Daypart.entries.filter { it < now } + Daypart.entries.filter { it > now }
    return faces
        .filter { it.status == Status.PENDING && !(it.goal != null && it.goal.hits >= it.goal.of) }
        .minByOrNull { (if (it.goal != null) order.size else 0) + order.indexOf(it.habit.daypart) }
}
