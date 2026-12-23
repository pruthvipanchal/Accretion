package app.accretion.core

import org.junit.jupiter.api.io.TempDir
import java.io.File
import java.time.ZoneId
import kotlin.concurrent.thread
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

private const val WEDNESDAY = "2026-12-23"

private fun habit(id: String, more: PlanHabit.() -> PlanHabit = { this }) = PlanHabit(
    id = id, name = id, emoji = "🧘", color = "#ffffff", kind = Kind.BUILD, measure = Measure.CHECK, target = 1.0, step = 1.0, fine = 1.0,
    schedule = Schedule(Every.DAILY), startDate = "2026-12-01", from = "2026-12-01", run = 0,
).more()

private fun plan(vararg habits: PlanHabit, made: Long = 1, seen: Map<String, Int> = emptyMap()) = Plan(VERSION, made, 1, habits.toList(), seen = seen)

private fun at(date: String, time: String): Stamp = time.split(":").map(String::toInt).let { (h, m) -> stampOf(parseDay(date), h * 60 + m) }

private fun show(stamp: Stamp?) = stamp?.let { "${formatDay(it.day())} ${it.minute() / 60}:${(it.minute() % 60).toString().padStart(2, '0')}" }

class FormatTest {
    @Test
    fun `amounts have one decimal at most, and separators`() =
        assertEquals(listOf("0", "0.1", "0.5", "2.5", "2.3", "8", "1,000", "10,000", "1,234,567.9"), listOf(0.0, 0.05, 0.46, 2.5, 2.25, 8.0, 999.96, 10_000.0, 1_234_567.89).map(::amount))

    @Test
    fun `a clock counts the second that has begun`() =
        assertEquals(listOf("0:00", "0:01", "0:59", "1:00", "10:00", "59:59", "1:00:00", "6:00:00"), listOf(0L, 1, 59_000, 59_001, 600_000, 3_599_000, 3_599_001, 21_600_000).map(::clock))
}

class DatesTest {
    @Test
    fun `a moment is what the wall shows`() {
        val now = 1_798_016_400_000 // 2026-12-23 09:00 UTC
        assertEquals(Moment(now, WEDNESDAY, 9 * 60), moment(now, ZoneId.of("UTC")))
        assertEquals(Moment(now, WEDNESDAY, 14 * 60 + 30), moment(now, ZoneId.of("Asia/Kolkata")))
        assertEquals(Moment(now, WEDNESDAY, 1 * 60), moment(now, ZoneId.of("America/Los_Angeles")))
        assertEquals(Moment(now, WEDNESDAY, 22 * 60), moment(now, ZoneId.of("Pacific/Auckland")))
    }

    @Test
    fun `a time on the wall and back, when the clocks change too`() {
        for (zone in listOf("UTC", "Asia/Kolkata", "America/New_York", "Pacific/Auckland").map(ZoneId::of)) {
            for (date in listOf(WEDNESDAY, "2026-03-08", "2026-11-01", "2027-02-28")) {
                val stamp = at(date, "7:15")
                assertEquals(stamp, moment(stamp.toInstant(zone), zone).stamp)
            }
        }
        // 02:30 doesn't exist on that night. The reminder comes an hour later, not never.
        val gap = moment(at("2026-03-08", "2:30").toInstant(ZoneId.of("America/New_York")), ZoneId.of("America/New_York"))
        assertEquals("2026-03-08 3:30", show(gap.stamp))
    }
}

class RemindersTest {
    private val morning = habit("Meditate") { copy(reminders = listOf("07:15", "21:00"), measure = Measure.DURATION, target = 10.0, unit = listOf("min", "min")) }
    private val water = habit("Water") { copy(reminders = listOf("12:00"), measure = Measure.COUNT, target = 8.0, unit = listOf("glass", "glasses"), emoji = "💧") }
    private val phone = habit("No phone") { copy(reminders = listOf("22:00"), kind = Kind.QUIT, target = 0.0) }

    private fun log(vararg acts: Act) = listOf(Memory("w").write(acts.toList(), Moment(1, WEDNESDAY, 500)).log)

    @Test
    fun `finds the next time, today or later`() {
        val plan = plan(morning, water)
        assertEquals("$WEDNESDAY 7:15", show(nextReminder(plan, emptyList(), at(WEDNESDAY, "6:00"))))
        assertEquals("$WEDNESDAY 12:00", show(nextReminder(plan, emptyList(), at(WEDNESDAY, "7:15"))))
        assertEquals("2026-12-24 7:15", show(nextReminder(plan, emptyList(), at(WEDNESDAY, "21:00"))))
        assertNull(nextReminder(plan(habit("Floss")), emptyList(), at(WEDNESDAY, "6:00")))
    }

    @Test
    fun `lets a watch sleep through the ones it won't show`() {
        val done = log(Act(Do.REACH, "Meditate"))
        assertEquals("$WEDNESDAY 12:00", show(nextReminder(plan(morning, water), done, at(WEDNESDAY, "6:00"))))
        assertEquals("2026-12-24 7:15", show(nextReminder(plan(morning), done, at(WEDNESDAY, "6:00"))))
    }

    @Test
    fun `keeps to the habit's days`() {
        val fridays = habit("Gym") { copy(schedule = Schedule(Every.WEEKDAYS, days = listOf(5)), reminders = listOf("18:00")) }
        assertEquals("2026-12-25 18:00", show(nextReminder(plan(fridays), emptyList(), at(WEDNESDAY, "19:00"))))
        assertEquals("2027-01-01 18:00", show(nextReminder(plan(fridays), emptyList(), at("2026-12-25", "18:00"))))
        assertNull(nextReminder(plan(fridays.copy(archivedOn = "2026-12-20")), emptyList(), at(WEDNESDAY, "19:00")))
        assertEquals("2027-01-02 9:00", show(nextReminder(plan(habit("Later") { copy(startDate = "2027-01-02", reminders = listOf("09:00")) }), emptyList(), at("2026-12-30", "9:00"))))
    }

    @Test
    fun `says what the server would say`() {
        fun texts(plan: Plan, time: String, logs: List<Log> = emptyList()) = dueReminders(plan, logs, at(WEDNESDAY, time) - 1, at(WEDNESDAY, time)).map { listOf(it.title, it.text, it.reply?.label) }
        val all = plan(morning, water, phone, habit("Floss") { copy(reminders = listOf("22:00"), emoji = null) })
        assertEquals(listOf(listOf("🧘 Meditate", "Still open today. Even a small step adds up.", "Done")), texts(all, "7:15"))
        assertEquals(listOf(listOf("💧 Water", "Still open today. Even a small step adds up.", "Add 1 glass")), texts(all, "12:00"))
        assertEquals(listOf(listOf("🧘 No phone", "Still going strong today. One moment at a time.", null), listOf("Floss", "Still open today. A two-minute version counts.", "Done")), texts(all, "22:00"))
        assertEquals(emptyList(), texts(all, "12:01"))
        assertEquals(listOf("Floss"), texts(all, "22:00", log(Act(Do.ADD, "No phone", 1.0))).map { it[0] })
        assertEquals(emptyList(), texts(all, "7:15", log(Act(Do.REST, "Meditate", 1.0))))
    }

    @Test
    fun `leaves a goal alone once its week is done`() {
        val run = habit("Run") { copy(schedule = Schedule(Every.WEEKLY, times = 2), reminders = listOf("07:00"), days = mapOf("2026-12-21" to PlanDay(1.0))) }
        assertEquals(1, dueReminders(plan(run), emptyList(), at(WEDNESDAY, "6:59"), at(WEDNESDAY, "7:00")).size)
        val met = run.copy(days = run.days + ("2026-12-22" to PlanDay(1.0)))
        assertEquals(0, dueReminders(plan(met), emptyList(), at(WEDNESDAY, "6:59"), at(WEDNESDAY, "7:00")).size)
        assertEquals("2026-12-28 7:00", show(nextReminder(plan(met), emptyList(), at(WEDNESDAY, "6:59"))))
    }

    @Test
    fun `a device that was off catches up, but not on old news`() {
        val plan = plan(habit("Stretch") { copy(reminders = listOf("07:00", "08:00", "08:30")) })
        fun due(since: Stamp, now: Stamp) = dueReminders(plan, emptyList(), since, now).map { show(it.at) }
        assertEquals(listOf("$WEDNESDAY 8:30"), due(at(WEDNESDAY, "6:00"), at(WEDNESDAY, "9:00")))
        assertEquals(emptyList(), due(at(WEDNESDAY, "6:00"), at(WEDNESDAY, "11:00")))
        assertEquals(emptyList(), due(at(WEDNESDAY, "8:30"), at(WEDNESDAY, "8:40")))
        assertEquals(emptyList(), due(0, at(WEDNESDAY, "6:59")))
    }

    @Test
    fun `yesterday's reminder is over at midnight`() {
        val plan = plan(habit("Stretch") { copy(reminders = listOf("23:50")) })
        assertEquals(1, dueReminders(plan, emptyList(), at(WEDNESDAY, "23:49"), at(WEDNESDAY, "23:59")).size)
        assertEquals(0, dueReminders(plan, emptyList(), at(WEDNESDAY, "23:49"), at("2026-12-24", "0:01")).size)
    }

    @Test
    fun `the button logs for the day it was shown`() {
        val reply = dueReminders(plan(water), emptyList(), at(WEDNESDAY, "11:59"), at(WEDNESDAY, "12:00")).single().reply!!
        assertEquals(Act(Do.ADD, "Water", 1.0, WEDNESDAY), reply.act)
        val late = Memory("w").write(listOf(reply.act), Moment(2, "2026-12-24", 5)).items.single()
        assertEquals(WEDNESDAY to 1439, late.date to late.minute)
    }
}

class KeeperTest {
    @TempDir lateinit var dir: File
    private var made = 0
    private fun open() = Keeper(File(dir, "a/known.json")) { "w${++made}" }
    private val moment = Moment(1, WEDNESDAY, 600)

    @Test
    fun `what was logged is still there after a restart`() {
        val first = open()
        first.update { it.hear(plan(habit("Floss"))).write(listOf(Act(Do.REACH, "Floss")), moment).copy(timer = Timer("Floss", WEDNESDAY, 5, since = 7)) }
        val again = open()
        assertEquals(first.known.value, again.known.value)
        assertEquals("w1", again.known.value.memory.device)
        assertEquals(1, again.known.value.memory.items.size)
    }

    @Test
    fun `a new device keeps its name even if nothing happens`() = assertEquals(open().known.value.memory.device, open().known.value.memory.device)

    @Test
    fun `starts afresh under a new name when its file is unreadable`() {
        open()
        File(dir, "a/known.json").writeText("""{"memory":{"device":"w1","la""")
        val fresh = open().known.value.memory
        assertEquals("w2", fresh.device)
        assertEquals("w2", open().known.value.memory.device)
    }

    @Test
    fun `a write that was cut short leaves the last good one`() {
        open().update { it.write(listOf(Act(Do.MOOD, amount = 4.0)), moment) }
        File(dir, "a/known.json.new").writeText("""{"mem""")
        assertEquals(1, open().known.value.memory.last)
    }

    @Test
    fun `two at once both count`() {
        val keeper = open()
        List(8) { thread { repeat(25) { keeper.update { it.write(listOf(Act(Do.ADD, "Water", 1.0)), moment) } } } }.forEach(Thread::join)
        assertEquals((1..200).toList(), keeper.known.value.memory.items.map { it.n })
        assertEquals(200, open().known.value.memory.last)
    }

    @Test
    fun `an older plan that arrives late changes nothing`() {
        val new = open().update { it.hear(plan(habit("Floss"), made = 100_000)) }
        assertEquals(new, new.hear(plan(made = 99_999)))
        assertNotEquals(new, new.hear(plan(made = 100_000)))
    }

    @Test
    fun `a phone whose clock was set back is still listened to`() {
        val ahead = open().update { it.hear(plan(habit("Floss"), made = 90_000_000)) }
        assertEquals(listOf("Read"), ahead.hear(plan(habit("Read"), made = 3_600_000)).plan!!.habits.map { it.id })
    }

    @Test
    fun `lets go of what a plan confirms, and never uses a number twice`() {
        var known = open().known.value.write(List(3) { Act(Do.ADD, "Water", 1.0) }, moment)
        known = known.hear(plan(seen = mapOf("w1" to 2)))
        assertEquals(listOf(3), known.memory.items.map { it.n })
        known = known.hear(plan(seen = mapOf("w1" to 3), made = 2)).write(listOf(Act(Do.CLEAR, "Water")), moment)
        assertEquals(listOf(4), known.memory.items.map { it.n })
        // Its file was restored from an old copy: the phone has read further than it remembers.
        assertEquals(10, Memory("w1", last = 4).hear(plan(seen = mapOf("w1" to 9))).write(listOf(Act(Do.CLEAR, "Water")), moment).last)
    }

    @Test
    fun `reads other devices' logs beside its own`() {
        val phone = Memory("phone").write(listOf(Act(Do.ADD, "Water", 2.0)), moment).log
        val known = open().known.value.hear(plan(habit("Water") { copy(measure = Measure.COUNT, target = 8.0) })).write(listOf(Act(Do.ADD, "Water", 1.0)), moment).hear(phone)
        assertEquals(3.0, facesOn(known.plan!!, known.logs, parseDay(WEDNESDAY)).single().value)
        assertEquals(known, known.hear(known.memory.log))
    }

    @Test
    fun `knows when it is too old for the phone's app`() {
        val newer = """{"v":2,"made":1,"weekStart":1,"habits":[],"moods":{},"seen":{},"something":{"new":true}}"""
        assertTrue(open().known.value.hear(wire.decodeFromString<Plan>(newer)).outdated)
    }
}
