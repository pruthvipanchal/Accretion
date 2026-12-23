// Reminders a device works out by itself, so they come without a server and
// with the phone at home. The words are those of backend/internal/reminders.
package app.accretion.core

/** The one button on a reminder: "Done", or "Add 1 glass". Where there is little room, "+1 glass". */
data class Reply(val label: String, val act: Act, val brief: String = label)

data class Reminder(val habit: String, val at: Stamp, val title: String, val text: String, val reply: Reply?)

/** A reminder that is later than this isn't worth a buzz any more. */
private const val STALE = 120

private fun PlanHabit.reminderMinutes(): List<Int> =
    reminders.mapNotNull { time -> time.split(":").mapNotNull(String::toIntOrNull).takeIf { it.size == 2 }?.let { (h, m) -> h * 60 + m } }

/** What to say, or null when there is no need to. */
private fun textFor(f: Face): String? = when {
    f.goal != null && f.goal.hits >= f.goal.of -> null
    f.habit.kind == Kind.QUIT && f.status == Status.DONE -> "Still going strong today. One moment at a time."
    f.habit.kind == Kind.BUILD && f.status == Status.PENDING ->
        if (f.habit.measure == Measure.CHECK) "Still open today. A two-minute version counts." else "Still open today. Even a small step adds up."
    else -> null
}

private fun replyFor(f: Face, date: String?): Reply? {
    val habit = f.habit
    if (habit.kind == Kind.QUIT) return null
    if (habit.measure != Measure.COUNT || f.goal != null) return Reply("Done", Act(Do.REACH, habit.id, date = date))
    val by = stepOf(f)
    val what = "${amount(by)} ${habit.unit(by)}".trim()
    return Reply("Add $what", Act(Do.ADD, habit.id, by, date), brief = "+$what")
}

/** What a tile's button logs on the spot. Null for what needs the app, like a timer. */
fun quickReply(f: Face): Reply? = if (f.habit.measure == Measure.DURATION && f.goal == null) null else replyFor(f, null)

/** The next time any habit has something to say, within a week. */
fun nextReminder(plan: Plan, logs: List<Log>, after: Stamp): Stamp? = (after.day()..after.day() + 7).firstNotNullOfOrNull { day ->
    facesOn(plan, logs, day).filter { textFor(it) != null }.flatMap { it.habit.reminderMinutes() }.map { stampOf(day, it) }.filter { it > after }.minOrNull()
}

/** The habits a reminder still makes sense for. */
fun openToday(plan: Plan, logs: List<Log>, day: Day): Set<String> = facesOn(plan, logs, day).filter { textFor(it) != null }.mapTo(mutableSetOf()) { it.habit.id }

/** The reminders that came up after [since] and up to [now], for habits that still need one. */
fun dueReminders(plan: Plan, logs: List<Log>, since: Stamp, now: Stamp): List<Reminder> {
    val from = maxOf(since, now - STALE)
    return (from.day()..now.day()).flatMap { day ->
        facesOn(plan, logs, day).mapNotNull { f ->
            // Of two that were missed, only the last.
            val at = f.habit.reminderMinutes().map { stampOf(day, it) }.filter { it in from + 1..now }.maxOrNull()
            // Yesterday can't be done any more, so its last reminder has nothing left to say.
            val text = textFor(f).takeIf { day == now.day() }
            if (at == null || text == null) null
            else Reminder(f.habit.id, at, listOfNotNull(f.habit.emoji?.ifEmpty { null }, f.habit.name).joinToString(" "), text, replyFor(f, formatDay(day)))
        }
    }
}
