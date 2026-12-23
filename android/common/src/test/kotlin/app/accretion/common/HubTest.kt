package app.accretion.common

import android.app.AlarmManager
import android.app.Application
import android.app.Notification
import android.app.NotificationManager
import android.content.ComponentName
import android.content.Context
import android.content.ContextWrapper
import android.content.Intent
import android.content.IntentFilter
import android.os.Looper
import androidx.core.content.getSystemService
import androidx.test.core.app.ApplicationProvider.getApplicationContext
import app.accretion.core.Act
import app.accretion.core.Do
import app.accretion.core.Log
import app.accretion.core.Plan
import app.accretion.core.PlanDay
import app.accretion.core.VERSION
import app.accretion.core.facesOn
import app.accretion.core.parseDay
import app.accretion.core.wire
import app.accretion.testing.FakeLink
import app.accretion.testing.at
import app.accretion.testing.samplePlan
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.io.File

class TestApp : Application(), Host {
    val air = FakeLink()
    @Volatile var now = at("07:00")
    var changes = 0
    override val hub by lazy { Hub(this, Role.PHONE, air, Reminders(this), { now }) { _, _ -> changes++ } }
}

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36], application = TestApp::class)
class HubTest {
    private val app = getApplicationContext<TestApp>()
    private val hub get() = app.hub
    private val notices get() = shadowOf(app.getSystemService<NotificationManager>())
    private val alarms get() = shadowOf(app.getSystemService<AlarmManager>())
    private val nextAlarm get() = alarms.peekNextScheduledAlarm()?.triggerAtMs

    private val meditate = habit("Meditate")
    private fun habit(name: String) = samplePlan.habits.first { it.name == name }

    /** Meditate isn't done yet, and has reminders. */
    private fun plan(vararg times: String, name: String = "Meditate") = samplePlan.copy(
        made = app.now,
        habits = samplePlan.habits.map { if (it.name == name) it.copy(reminders = times.asList(), days = emptyMap()) else it.copy(reminders = emptyList()) },
    )

    private fun hear(plan: Plan) = hub.update { known, _ -> known.hear(plan) }

    /** What Android does when the time of the next alarm comes. */
    private fun sleepUntil(time: String) {
        app.now = at(time)
        check(nextAlarm!! <= app.now) { "nothing would wake the app by $time" }
        AlarmReceiver().onReceive(app, Intent(app, AlarmReceiver::class.java))
    }

    private fun shown(): List<Notification> = notices.activeNotifications.map { it.notification }
    private fun titles() = shown().map { it.extras.getString(Notification.EXTRA_TITLE) }

    private fun pressButton() {
        shadowOf(Looper.getMainLooper()).idle()
        app.sendBroadcast(shadowOf(shown().single().actions.single().actionIntent).savedIntent)
        shadowOf(Looper.getMainLooper()).idle()
    }

    @Before
    fun installLikeAnApp() {
        notices.setNotificationsEnabled(true)
        // This module has no screen of its own for a notification to open.
        val main = ComponentName(app, "Main")
        shadowOf(app.packageManager).addActivityIfNotPresent(main)
        shadowOf(app.packageManager).addIntentFilterForActivity(main, IntentFilter(Intent.ACTION_MAIN).apply { addCategory(Intent.CATEGORY_LAUNCHER) })
    }

    @Test
    fun `reminds at the minute, with a button that logs`() {
        hear(plan("07:15", "20:00"))
        assertEquals(at("07:15"), nextAlarm)
        assertTrue(shown().isEmpty())

        sleepUntil("07:15")
        assertEquals(listOf("🧘 Meditate"), titles())
        val notice = shown().single()
        assertEquals("Still open today. Even a small step adds up.", notice.extras.getString(Notification.EXTRA_TEXT))
        assertEquals("Done", notice.actions.single().title)
        assertNotNull(notice.getLargeIcon())
        assertEquals("the next one is already waiting", at("20:00"), nextAlarm)

        pressButton()
        assertTrue("it goes when it is done", shown().isEmpty())
        val item = hub.known.value.memory.items.single()
        assertEquals(Triple(Do.REACH, meditate.id, "2025-10-15"), Triple(item.what, item.habit, item.date))
        assertEquals("nothing more to say today", at("2025-10-16T07:15"), nextAlarm)
    }

    @Test
    fun `a count adds one step, and the reminder comes again while it is open`() {
        hear(plan("09:00", "10:00", name = "Drink water"))
        sleepUntil("09:00")
        assertEquals("Add 1 glass", shown().single().actions.single().title)
        pressButton()
        assertTrue(shown().isEmpty())
        sleepUntil("10:00")
        assertEquals(1, shown().size)
        val day = parseDay("2025-10-15")
        assertEquals(1.0, facesOn(hub.known.value.plan!!, hub.known.value.logs, day).first { it.habit.name == "Drink water" }.value, 0.0)
    }

    @Test
    fun `the button of last night's reminder still counts for last night`() {
        app.now = at("23:30")
        hear(plan("23:50"))
        sleepUntil("23:50")
        app.now = at("2025-10-16T00:05")
        pressButton()
        assertEquals("2025-10-15", hub.known.value.memory.items.single().date)
    }

    @Test
    fun `a reminder goes when the habit gets done elsewhere`() {
        hear(plan("07:15"))
        sleepUntil("07:15")
        assertEquals(1, shown().size)
        val watch = Log(VERSION, "watch-1", hub.known.value.memory.write(listOf(Act(Do.REACH, meditate.id)), hub.now()).items)
        hub.update { known, _ -> known.hear(watch) }
        assertTrue(shown().isEmpty())
    }

    @Test
    fun `a time that has just passed doesn't ring at once`() {
        hear(plan("20:00"))
        app.now = at("09:00")
        hear(plan("08:30", "20:00"))
        assertTrue(shown().isEmpty())
        assertEquals(at("20:00"), nextAlarm)
    }

    @Test
    fun `what came up while the phone was off is caught up on, if it isn't old`() {
        hear(plan("07:15", "12:00"))
        app.now = at("08:00")
        AlarmReceiver().onReceive(app, Intent(Intent.ACTION_BOOT_COMPLETED))
        assertEquals(1, shown().size)
        shown().size.let { app.getSystemService<NotificationManager>()!!.cancelAll() }
        app.now = at("15:00")
        AlarmReceiver().onReceive(app, Intent(Intent.ACTION_BOOT_COMPLETED))
        assertTrue(shown().isEmpty())
    }

    @Test
    fun `turned off, nothing rings`() {
        hear(plan("07:15"))
        hub.reminders.on = false
        hub.wake()
        assertNull(nextAlarm)
        app.now = at("07:20")
        hub.wake()
        assertTrue(shown().isEmpty())
        hub.reminders.on = true
        hub.wake()
        assertTrue("not the ones from while it was off", shown().isEmpty())
        assertEquals(at("2025-10-16T07:15"), nextAlarm)
    }

    @Test
    fun `the link always gets the newest, and only what is new`() = runBlocking {
        hear(plan())
        hub.write(Act(Do.REACH, meditate.id))
        hub.write(Act(Do.CLEAR, meditate.id))
        hub.send()
        assertEquals(listOf(1, 2), app.air.logs.last().items.map { it.n })
        val puts = app.air.logs.size to app.air.plans.size
        hub.wake()
        hub.send()
        assertEquals("nothing new, nothing sent", puts, app.air.logs.size to app.air.plans.size)
    }

    @Test
    fun `what didn't get through is sent again`() = runBlocking {
        app.air.works = false
        hub.write(Act(Do.REACH, meditate.id))
        hub.send()
        assertTrue(app.air.logs.isEmpty())
        app.air.works = true
        hub.send()
        assertEquals(1, app.air.logs.last().items.size)
    }

    @Test
    fun `what arrived while the app was away is taken in at the start`() = runBlocking {
        app.air.waiting = listOf({ it.hear(plan("20:00")) }, { it.hear(Log(VERSION, "watch-1", emptyList())) })
        hub.catchUp()
        assertNotNull(hub.known.value.plan)
        assertEquals(setOf("watch-1"), hub.known.value.others.keys)
        assertEquals(at("20:00"), nextAlarm)
    }

    @Test
    fun `documents survive the way, and nonsense is left alone`() {
        val plan = plan("07:15")
        val text = wire.encodeToString(Plan.serializer(), plan)
        assertTrue("small enough for the Data Layer", pack(text).size < 4_000)
        val known = hub.known.value
        assertEquals(plan, hear("/accretion/plan", pack(text))!!(known).plan)
        assertNull(hear("/accretion/plan", pack("{\"v\":")))
        assertNull(hear("/accretion/plan", text.toByteArray()))
        assertNull(hear("/accretion/plan", null))
        assertNull(hear("/accretion/other", pack(text)))
    }

    /** Two devices with their own files, and a radio between them that a test can switch off. */
    private inner class Device(role: Role) : ContextWrapper(app) {
        private val files = File(app.cacheDir, role.name).apply { deleteRecursively(); mkdirs() }
        val air = FakeLink()
        val hub = Hub(this, role, air, Reminders(this), { app.now })
        override fun getNoBackupFilesDir() = files
        override fun getApplicationContext(): Context = app
        fun value(name: String) = facesOn(hub.known.value.plan!!, hub.known.value.logs, parseDay("2025-10-15")).first { it.habit.name == name }.value
    }

    @Test
    fun `two devices that lose each other agree again, and count nothing twice`() = runBlocking {
        val phone = Device(Role.PHONE)
        val watch = Device(Role.WATCH)
        val water = habit("Drink water").id
        fun meet() = runBlocking {
            phone.hub.send()
            watch.hub.send()
            // Everything there is, in any order, and more than once.
            repeat(2) {
                watch.air.logs.lastOrNull()?.let { log -> phone.hub.update { k, _ -> k.hear(log) } }
                phone.air.plans.lastOrNull()?.let { plan -> watch.hub.update { k, _ -> k.hear(plan) } }
                phone.air.logs.lastOrNull()?.let { log -> watch.hub.update { k, _ -> k.hear(log) } }
            }
        }
        phone.hub.update { k, _ -> k.hear(samplePlan) }
        meet()
        assertEquals(5.0, watch.value("Drink water"), 0.0)

        // Out of reach: two glasses on the watch, one from the phone's notification.
        watch.hub.write(Act(Do.ADD, water, 1.0))
        watch.hub.write(Act(Do.ADD, water, 1.0))
        phone.hub.write(Act(Do.ADD, water, 1.0))
        assertEquals(7.0 to 6.0, watch.value("Drink water") to phone.value("Drink water"))
        meet()
        assertEquals(8.0 to 8.0, watch.value("Drink water") to phone.value("Drink water"))

        // The phone's app writes them down, and says so in its next plan.
        val names = listOf(phone, watch).associate { it.hub.known.value.memory.device to it.hub.known.value.memory.last }
        assertTrue(names.keys.map { it.substringBefore('-') } == listOf("phone", "watch"))
        val confirmed = samplePlan.copy(
            made = 2,
            seen = names,
            habits = samplePlan.habits.map { if (it.id == water) it.copy(days = it.days + ("2025-10-15" to PlanDay(8.0))) else it },
        )
        phone.hub.update { k, _ -> k.hear(confirmed) }
        meet()
        assertEquals(8.0 to 8.0, watch.value("Drink water") to phone.value("Drink water"))
        assertTrue("confirmed check-ins are let go", watch.hub.known.value.memory.items.isEmpty() && phone.hub.known.value.memory.items.isEmpty())
        meet()
        assertTrue(watch.air.logs.last().items.isEmpty())
    }
}
