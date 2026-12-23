// How the watch app behaves: what a click of the bezel, a tap or a long press
// does, and what the screen says. No drawing here. The same as
// web/src/watch/wrist.ts, which the sample's watch runs.
//
//   turn   the next habit around the ring, or the number being set
//   tap    the one thing this habit needs: log it, start its timer, save
//   hold   what is needed less often: another amount, a rest day
package app.accretion.core

import kotlinx.serialization.Serializable
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min

private const val MINUTE = 60_000L

/** How long a check-in can be taken back with one tap. */
const val UNDO_MS = 5000L
private const val LONGEST = 360.0

@Serializable
data class Timer(
    val habit: String,
    /** The day its minutes count for: the one it was started on. */
    val date: String,
    val minutes: Int,
    /** Milliseconds from before the last pause. */
    val spent: Long = 0,
    /** When the current stretch began. Null while paused. */
    val since: Long? = null,
) {
    val length get() = minutes * MINUTE
    fun elapsed(now: Long) = min(length, spent + if (since == null) 0 else max(0, now - since))
    fun isUp(now: Long) = elapsed(now) >= length

    /** When it ends, if nobody pauses it. */
    val endsAt get() = since?.let { it + length - spent }

    /** Whole minutes to log. Under half a minute was a false start. */
    internal fun toLog(now: Long) = floor(elapsed(now).toDouble() / MINUTE + 0.5).toInt()
}

enum class Choice { SET, REST, SAVE, RESUME, DROP, SLIP, CANCEL }

data class Option(val id: Choice, val text: String)

data class Undo(val habit: String, val acts: List<Act>, val until: Long)

data class Wrist(
    /** What the ring is turned to: a habit's id, or the count before the first one, or the mood after the last. */
    val at: String,
    val timer: Timer? = null,
    val undo: Undo? = null,
    /** A number being set with the bezel: this habit's amount, or the mood. */
    val value: Double? = null,
    /** Buttons to choose from, and the one the bezel has reached. */
    val options: List<Option>? = null,
    val focus: Int = 0,
) {
    /** Without the number or the buttons that were up. */
    internal fun still() = Wrist(at, timer, undo)

    /** A number is being set or a question is up, so going back leaves only that. */
    val busy get() = options != null || value != null
}

const val COUNT = "count"
const val MOOD = "mood"

sealed interface Input {
    data class Turn(val by: Int) : Input
    data class Pick(val habit: String) : Input
    data class Choose(val index: Int) : Input
    data object Tap : Input
    data object Hold : Input
    data object Back : Input
    data object TakeBack : Input
    data object Tick : Input
}

/** What the wrist should feel: a click, a check-in, a habit completed, or that nothing is there. */
enum class Feel { TICK, LOG, FULL, NO }

data class Scene(val faces: List<Face>, val mood: Int?, val moment: Moment) {
    val now get() = moment.now
    internal fun face(id: String) = faces.find { it.habit.id == id }
}

/** The scene for a moment, from what a device knows. */
fun sceneOf(plan: Plan, logs: List<Log>, moment: Moment): Scene {
    val day = parseDay(moment.date)
    return Scene(facesOn(plan, logs, day), moodOn(plan, logs, day), moment)
}

data class Step(val wrist: Wrist, val acts: List<Act> = emptyList(), val feel: Feel? = null)

/** Opens on the habit someone most likely came for. */
fun openWrist(scene: Scene, timer: Timer? = null) =
    Wrist(at = timer?.habit ?: nextOpen(scene.faces, scene.moment.minute)?.habit?.id ?: COUNT, timer = timer)

private val PlanHabit.isPlain get() = measure == Measure.CHECK

internal fun PlanHabit.unit(n: Double) = unit?.getOrNull(if (n == 1.0) 0 else 1).orEmpty()

/** The last tap lands on the target instead of jumping past it. */
fun stepOf(f: Face): Double {
    val left = f.habit.target - f.value
    return if (f.habit.kind == Kind.BUILD && left > 0) min(f.habit.step, max(left, 0.1)) else f.habit.step
}

private enum class Tap { DONE, CLEAR, WAKE, ADD, TIMER, SET, ASK }

private fun tapOf(f: Face): Tap {
    val habit = f.habit
    return when {
        f.status == Status.SKIPPED -> Tap.WAKE
        // Nothing to log on a good day, so a stray tap can't record a slip.
        habit.kind == Kind.QUIT && habit.target == 0.0 -> if (f.value > 0) Tap.CLEAR else Tap.ASK
        habit.isPlain || f.goal != null -> if (f.status == Status.DONE) Tap.CLEAR else Tap.DONE
        habit.kind == Kind.QUIT -> Tap.ADD
        f.status == Status.DONE -> Tap.SET
        habit.measure == Measure.DURATION -> Tap.TIMER
        else -> Tap.ADD
    }
}

/** What a long press offers. */
private fun optionsOf(f: Face): List<Option> = buildList {
    if (!f.habit.isPlain && f.goal == null && f.habit.target > 0) add(Option(Choice.SET, "Set amount"))
    if (f.habit.kind == Kind.BUILD && f.status != Status.DONE && f.status != Status.SKIPPED) add(Option(Choice.REST, "Rest today"))
}

/** Takes the timer away and puts its minutes in the log. */
private fun finish(w: Wrist, scene: Scene): Step {
    val timer = w.timer
    val wrist = w.copy(timer = null, undo = null)
    val minutes = timer?.toLog(scene.now) ?: 0
    if (timer == null || minutes == 0) return Step(wrist)
    fun act(amount: Int) = Act(Do.ADD, timer.habit, amount.toDouble(), timer.date.takeIf { it != scene.moment.date })
    val face = scene.face(timer.habit)
    return Step(
        wrist.copy(undo = Undo(timer.habit, listOf(act(-minutes)), scene.now + UNDO_MS)),
        listOf(act(minutes)),
        if (face != null && face.value + minutes >= face.habit.target) Feel.FULL else Feel.LOG,
    )
}

/** Logs an amount, and remembers how to take it back. */
private fun add(w: Wrist, f: Face, by: Double, now: Long): Step {
    val wrist = w.still().copy(undo = null)
    if (by == 0.0) return Step(wrist)
    val habit = f.habit.id
    val reached = f.habit.kind == Kind.BUILD && f.value < f.habit.target && f.value + by >= f.habit.target
    return Step(
        wrist.copy(undo = Undo(habit, listOf(Act(Do.ADD, habit, -by)), now + UNDO_MS)),
        listOf(Act(Do.ADD, habit, by)),
        if (reached) Feel.FULL else Feel.LOG,
    )
}

private fun tap(w: Wrist, scene: Scene): Step {
    val now = scene.now
    if (w.at == COUNT) {
        val next = nextOpen(scene.faces, scene.moment.minute) ?: return Step(w)
        return Step(w.still().copy(at = next.habit.id), feel = Feel.TICK)
    }
    if (w.at == MOOD) {
        val mood = w.value?.toInt() ?: return Step(w.still().copy(value = (scene.mood ?: 4).toDouble()), feel = Feel.TICK)
        return Step(w.still(), if (mood == scene.mood) emptyList() else listOf(Act(Do.MOOD, amount = mood.toDouble())), Feel.LOG)
    }
    val f = scene.face(w.at) ?: return Step(w)
    val habit = f.habit.id
    if (w.value != null) return add(w, f, floor((w.value - f.value) * 1000 + 0.5) / 1000, now)
    if (w.timer?.habit == habit) {
        // Pausing, or coming back to a paused timer, asks what to do with it.
        val timer = w.timer.copy(spent = w.timer.elapsed(now), since = null)
        val minutes = timer.toLog(now)
        val stop = if (minutes > 0) Option(Choice.SAVE, "Save $minutes min") else Option(Choice.DROP, "Stop")
        return Step(w.still().copy(timer = timer, options = listOf(Option(Choice.RESUME, "Go on"), stop)), feel = Feel.TICK)
    }
    return when (tapOf(f)) {
        Tap.DONE -> Step(w.still(), listOf(Act(Do.REACH, habit)), Feel.FULL)
        Tap.CLEAR -> Step(w.still(), listOf(Act(Do.CLEAR, habit)), Feel.LOG)
        Tap.WAKE -> Step(w.still(), listOf(Act(Do.REST, habit, 0.0)), Feel.LOG)
        Tap.ADD -> add(w, f, stepOf(f), now)
        Tap.SET -> Step(w.still().copy(value = f.value), feel = Feel.TICK)
        Tap.ASK -> Step(w.still().copy(options = listOf(Option(Choice.CANCEL, "Still on track"), Option(Choice.SLIP, "Log a slip"))), feel = Feel.TICK)
        Tap.TIMER -> {
            // One timer at a time: another one that is under way gets logged first.
            val before = finish(w, scene)
            val minutes = min(LONGEST, max(1.0, floor(f.habit.target - f.value + 0.5))).toInt()
            Step(Wrist(habit, Timer(habit, scene.moment.date, minutes, since = now)), before.acts, Feel.LOG)
        }
    }
}

private fun choose(w: Wrist, index: Int, scene: Scene): Step {
    val f = scene.face(w.at)
    val option = w.options?.getOrNull(index)
    if (f == null || option == null) return Step(w.still())
    val habit = f.habit.id
    return when (option.id) {
        Choice.SET -> Step(w.still().copy(value = f.value), feel = Feel.TICK)
        Choice.REST -> Step(w.still(), listOf(Act(Do.REST, habit, 1.0)), Feel.LOG)
        Choice.SLIP -> Step(w.still(), listOf(Act(Do.ADD, habit, 1.0)), Feel.LOG)
        Choice.SAVE -> finish(w.still(), scene)
        Choice.RESUME -> Step(Wrist(w.at, w.timer?.copy(since = scene.now)), feel = Feel.TICK)
        Choice.DROP -> Step(Wrist(w.at), feel = Feel.TICK)
        Choice.CANCEL -> Step(w.still(), feel = Feel.TICK)
    }
}

private fun turn(w: Wrist, by: Int, scene: Scene): Step {
    if (w.options != null) {
        val focus = (w.focus + by).coerceIn(0, w.options.lastIndex)
        return Step(w.copy(focus = focus), feel = if (focus == w.focus) Feel.NO else Feel.TICK)
    }
    if (w.value != null) {
        val fine = scene.face(w.at)?.habit?.fine
        val to = if (fine != null) {
            // From an odd amount the first click goes to the next round one.
            val from = if (by > 0) floor(w.value / fine + 1e-9) else ceil(w.value / fine - 1e-9)
            max(0.0, from * fine + by * fine)
        } else {
            (w.value + by).coerceIn(1.0, 5.0)
        }
        return Step(w.copy(value = to), feel = if (to == w.value) Feel.NO else Feel.TICK)
    }
    val places = listOf(COUNT) + scene.faces.map { it.habit.id } + MOOD
    val from = max(0, places.indexOf(w.at))
    return Step(w.still().copy(at = places[(from + by).mod(places.size)], undo = null), feel = Feel.TICK)
}

/** One thing the wearer did (or a moment passing), and what comes of it. */
fun step(w: Wrist, input: Input, scene: Scene): Step {
    val now = scene.now
    if (w.timer?.since != null && w.timer.isUp(now)) {
        // Time is up: show it, unless a number is just being set somewhere else.
        // Whatever was pressed in that same moment gives way.
        return finish(if (w.busy) w else w.still().copy(at = w.timer.habit), scene)
    }
    return when (input) {
        is Input.Turn -> if (input.by == 0) Step(w) else turn(w, input.by, scene)
        is Input.Choose -> choose(w, input.index, scene)
        is Input.Pick -> when {
            w.busy -> Step(w)
            input.habit == w.at || scene.face(input.habit) == null -> Step(w.still().copy(at = COUNT, undo = null), feel = Feel.TICK)
            else -> Step(w.still().copy(at = input.habit, undo = null), feel = Feel.TICK)
        }
        Input.Tap -> if (w.options != null) choose(w, w.focus, scene) else tap(w, scene)
        Input.Hold -> {
            val f = scene.face(w.at)
            // In the middle of something there is nothing to choose from, so it was a slow tap.
            if (f == null || w.busy || w.timer?.habit == w.at) return step(w, Input.Tap, scene)
            val options = optionsOf(f)
            if (options.isEmpty()) Step(w, feel = Feel.NO) else Step(w.still().copy(options = options), feel = Feel.TICK)
        }
        Input.Back -> Step(if (w.busy) w.still() else w.still().copy(at = COUNT))
        Input.TakeBack -> if (w.undo == null) Step(w) else Step(Wrist(w.undo.habit, w.timer), w.undo.acts, Feel.LOG)
        Input.Tick -> Step(if (w.undo != null && now >= w.undo.until) w.copy(undo = null) else w)
    }
}

data class Button(val text: String, val focus: Boolean)

/** What the middle of the watch says. */
data class Screen(
    val title: String? = null,
    /** A number, and what it is out of: "5" and "/8". */
    val big: String? = null,
    val small: String? = null,
    /** Instead of a number. */
    val word: String? = null,
    val hint: String? = null,
    val options: List<Button>? = null,
    val undo: Boolean = false,
    /** A mood to draw, 1 to 5, or 0 for one not rated yet. */
    val mood: Int? = null,
    /** The day is done. */
    val allDone: Boolean = false,
    /** How much of the chosen piece to draw, while its number is being set or its timer runs. */
    val progress: Double? = null,
)

val MOOD_WORDS = listOf("", "Rough", "Low", "Okay", "Good", "Great")

/** "Tap to add 1 glass", or just the number where the unit wouldn't fit. */
private fun addHint(f: Face): String {
    val by = stepOf(f)
    val much = "Tap to add ${amount(by)}"
    val full = "$much ${f.habit.unit(by)}"
    return if (full.length <= 19) full else much
}

fun screenOf(w: Wrist, scene: Scene): Screen {
    val now = scene.now
    if (w.at == MOOD) {
        val setting = w.value?.toInt()
        val mood = scene.mood ?: 0
        return when {
            setting != null -> Screen("Turn to choose", mood = setting, word = MOOD_WORDS[setting], hint = "Tap to save")
            mood > 0 -> Screen("Today", mood = mood, word = MOOD_WORDS[mood], hint = "Tap to change")
            else -> Screen("How is today going?", mood = 0, hint = "Tap to rate")
        }
    }
    val f = scene.face(w.at)
    if (f == null) {
        val (done, due) = countOf(scene.faces)
        return when {
            scene.faces.isEmpty() -> Screen(word = "Free day", hint = "Nothing due")
            due == 0 -> Screen(word = "Free day", hint = "Only weekly goals")
            done == due -> Screen(word = "All done", allDone = true)
            else -> Screen(big = "$done", small = "/$due", hint = "done today")
        }
    }

    val habit = f.habit
    val title = habit.name
    val buttons = w.options?.mapIndexed { i, o -> Button(o.text, i == w.focus) }
    if (w.timer?.habit == habit.id) {
        val spent = w.timer.elapsed(now)
        val left = Screen(title, big = clock(w.timer.length - spent), progress = spent.toDouble() / w.timer.length)
        return if (buttons != null) left.copy(title = "Paused", options = buttons)
        else left.copy(hint = if (w.timer.since == null) "Paused. Tap to go on" else "Tap to pause")
    }
    if (buttons != null) return Screen(title, options = buttons)
    val of = "/${amount(habit.target)}"
    if (w.value != null) {
        val progress = if (habit.kind == Kind.QUIT) (if (w.value > habit.target) 0.0 else 1.0) else min(1.0, w.value / habit.target)
        return Screen("Turn to change", amount(w.value), of, hint = "Tap to save", progress = progress)
    }

    val act = tapOf(f)
    return when {
        act == Tap.WAKE -> Screen(title, word = "Rest day", hint = "Tap to end it")
        act == Tap.ASK -> Screen(title, word = "On track", hint = "Tap if you slipped")
        f.goal != null -> Screen(title, "${f.goal.hits}", "/${f.goal.of}", hint = if (act == Tap.CLEAR) "Tap to undo" else "Tap when done")
        act == Tap.CLEAR -> Screen(title, word = if (f.over) "Slipped" else "Done", hint = "Tap to undo")
        act == Tap.DONE -> Screen(title, word = "Not done", hint = "Tap when done")
        else -> Screen(
            title, amount(f.value), of,
            hint = if (act == Tap.ADD) addHint(f) else if (act == Tap.TIMER) "Tap to start" else "Tap to change",
            undo = w.undo != null && w.undo.habit == habit.id && now < w.undo.until,
        )
    }
}

/** One line for a tile, a notification or a screen reader: "5 of 8 glasses". */
fun lineOf(f: Face): String {
    val habit = f.habit
    return when {
        f.status == Status.SKIPPED -> "Rest day"
        f.goal != null -> "${f.goal.hits} of ${f.goal.of} this ${if (habit.schedule.type == Every.MONTHLY) "month" else "week"}"
        !habit.isPlain && habit.target > 0 -> "${amount(f.value)} of ${amount(habit.target)} ${habit.unit(habit.target)}"
        habit.kind == Kind.QUIT -> if (f.over) "Slipped" else "On track"
        else -> if (f.status == Status.DONE) "Done" else "Not done yet"
    }
}
