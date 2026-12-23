// How a phone and a watch stay in step. The same as web/src/watch/protocol.ts,
// where it is explained; spec/fixtures/watch.json holds both to it.
package app.accretion.core

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/** A watch app that is older than the plan it gets asks for an update instead of guessing. */
const val VERSION = 1

/** For both documents, on both sides. A newer phone may add fields. */
val wire = Json {
    ignoreUnknownKeys = true
    explicitNulls = false
}

@Serializable
enum class Kind { @SerialName("build") BUILD, @SerialName("quit") QUIT }

@Serializable
enum class Measure { @SerialName("check") CHECK, @SerialName("count") COUNT, @SerialName("duration") DURATION }

@Serializable
enum class Daypart { @SerialName("morning") MORNING, @SerialName("afternoon") AFTERNOON, @SerialName("evening") EVENING }

@Serializable
enum class Every { @SerialName("daily") DAILY, @SerialName("weekdays") WEEKDAYS, @SerialName("interval") INTERVAL, @SerialName("weekly") WEEKLY, @SerialName("monthly") MONTHLY }

@Serializable
data class Schedule(
    val type: Every,
    /** 0 = Sunday … 6 = Saturday. */
    val days: List<Int> = emptyList(),
    val every: Int = 0,
    val times: Int = 0,
)

@Serializable
data class PlanDay(val value: Double = 0.0, val rest: Boolean = false)

@Serializable
data class PlanHabit(
    val id: String,
    val name: String,
    /** The line icon to draw, by its Lucide name. A habit without one is drawn as its emoji. */
    val icon: String? = null,
    val emoji: String? = null,
    /** The habit's colour on black, #rrggbb. */
    val color: String,
    val kind: Kind,
    val measure: Measure,
    val target: Double,
    /** What the amount counts, after 1 and after any other number: glass, glasses. */
    val unit: List<String>? = null,
    /** What one tap adds, and what one click of the bezel changes. */
    val step: Double,
    val fine: Double,
    val schedule: Schedule,
    val daypart: Daypart? = null,
    val startDate: String,
    val archivedOn: String? = null,
    /** "HH:MM" */
    val reminders: List<String> = emptyList(),
    /** The first day in [days]: far enough back to cover a goal's whole week or month. */
    val from: String,
    /** How long the streak was when that day began. */
    val run: Int,
    val days: Map<String, PlanDay> = emptyMap(),
)

@Serializable
data class Plan(
    val v: Int,
    /** When it was made, in milliseconds. */
    val made: Long,
    val weekStart: Int,
    /** In the order of the ring. */
    val habits: List<PlanHabit>,
    /** Recent days' moods, 1 to 5. */
    val moods: Map<String, Int> = emptyMap(),
    /** The last number read from each device's log. */
    val seen: Map<String, Int> = emptyMap(),
)

/** A point in time as the wearer sees it. */
data class Moment(
    /** Milliseconds. */
    val now: Long,
    val date: String,
    /** Minutes since midnight. */
    val minute: Int,
)

@Serializable
enum class Do { @SerialName("add") ADD, @SerialName("reach") REACH, @SerialName("clear") CLEAR, @SerialName("rest") REST, @SerialName("mood") MOOD }

/** One thing someone did on a device. */
data class Act(
    /**
     * ADD: an amount more, or less when negative.
     * REACH: at least an amount; without one, whatever the target is.
     * CLEAR: nothing done after all.
     * REST: 1 makes it a rest day, 0 ends that.
     * MOOD: how the day feels, 1 to 5.
     */
    val what: Do,
    val habit: String? = null,
    val amount: Double? = null,
    /** The day it counts for, when that isn't the day it is logged on. */
    val date: String? = null,
)

/** An act with when it happened. Numbers count up from 1 on each device. */
@Serializable
data class LogItem(
    val n: Int,
    /** Milliseconds, only to put two devices' logs in order. */
    val at: Long,
    /** The day it counts for, and the minute of that day it was logged. */
    val date: String,
    val minute: Int,
    @SerialName("do") val what: Do,
    val habit: String? = null,
    val amount: Double? = null,
)

@Serializable
data class Log(
    val v: Int,
    /** Made up when the app is installed, so a reinstalled watch starts afresh. */
    val device: String,
    val items: List<LogItem>,
)

/** The check-ins a plan doesn't include yet, oldest first. */
fun unread(logs: List<Log>, seen: Map<String, Int>): List<LogItem> =
    logs.flatMap { log -> log.items.filter { it.n > (seen[log.device] ?: 0) } }.sortedWith(compareBy({ it.at }, { it.n }))

/** What a check-in does to a day. The phone's database does the same in web/src/db/repo.ts. */
fun after(day: PlanDay, item: LogItem, target: Double): PlanDay {
    val amount = item.amount ?: target
    return when (item.what) {
        Do.ADD -> if (amount > 0) PlanDay(day.value + amount) else day.copy(value = maxOf(0.0, day.value + amount))
        Do.REACH -> if (day.value < amount) PlanDay(amount) else day
        Do.CLEAR -> PlanDay()
        Do.REST -> if (amount != 0.0) day.copy(rest = true) else PlanDay(day.value)
        Do.MOOD -> day
    }
}

/** A habit on one day, as a watch works it out. */
data class Face(
    val habit: PlanHabit,
    val status: Status,
    val value: Double,
    /** How much of its piece of the ring is filled, 0 to 1. */
    val progress: Double,
    /** For "3 times a week" goals: how often it was done this week or month. */
    val goal: Goal? = null,
    /** A limit that was passed. */
    val over: Boolean,
    val streak: Int,
)

data class Goal(val hits: Int, val of: Int)
