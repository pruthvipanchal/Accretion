package app.accretion.wear

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationManager
import android.content.Intent
import android.os.SystemClock
import android.view.InputDevice
import android.view.MotionEvent
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeRight
import androidx.compose.ui.test.click
import androidx.compose.ui.geometry.Offset
import androidx.core.content.getSystemService
import androidx.lifecycle.Lifecycle
import androidx.test.platform.app.InstrumentationRegistry
import app.accretion.common.HABIT
import app.accretion.core.Do
import app.accretion.core.Input
import app.accretion.core.Status
import app.accretion.core.Timer
import app.accretion.testing.at
import app.accretion.testing.samplePlan
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** The real activity: what a finger and the bezel do to it, and what it leaves in the log. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36], qualifiers = GALAXY, application = TestApp::class)
class WatchTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()

    private val app get() = compose.activity.application as TestApp
    private val known get() = app.hub.known.value
    private val at get() = (app.watch.view.value as View.On).wrist.at
    private fun id(name: String) = samplePlan.habits.first { it.name == name }.id
    private fun value(name: String) = (app.watch.view.value as View.On).scene.faces.first { it.habit.name == name }.value
    private fun status(name: String) = (app.watch.view.value as View.On).scene.faces.first { it.habit.name == name }.status

    /** Inputs are handled on another thread. */
    private fun settle(what: String, done: () -> Boolean) {
        compose.waitUntil(what, 5_000) { done() }
        compose.waitForIdle()
    }

    /** One click of the bezel. Android counts scrolling forward, which is clockwise, as negative. */
    private fun bezel(clicks: Int) = compose.runOnUiThread {
        val pointer = arrayOf(MotionEvent.PointerProperties().apply { id = 0 })
        repeat(kotlin.math.abs(clicks)) {
            val where = arrayOf(MotionEvent.PointerCoords().apply { setAxisValue(MotionEvent.AXIS_SCROLL, if (clicks > 0) -1f else 1f) })
            val now = SystemClock.uptimeMillis()
            compose.activity.dispatchGenericMotionEvent(
                MotionEvent.obtain(now, now, MotionEvent.ACTION_SCROLL, 1, pointer, where, 0, 0, 1f, 1f, 0, 0, InputDevice.SOURCE_ROTARY_ENCODER, 0),
            )
        }
    }

    private fun clickSays(what: String) = SemanticsMatcher(what) { it.config.getOrNull(SemanticsActions.OnClick)?.label == what }
    private fun tapMiddle() = compose.onRoot().performTouchInput { click(center) }
    private fun hold() = compose.onRoot().performTouchInput { longClick(center) }
    private fun turnTo(name: String) {
        app.watch.open(id(name))
        settle(name) { at == id(name) }
    }

    @Before
    fun plan() {
        app.hearPlan()
        app.watch.open()
        compose.waitForIdle()
    }

    @Test
    fun `opens on what is next, and a tap logs it`() {
        // Morning: the run is the open morning habit, but a weekly goal waits for the daily ones.
        assertEquals(id("Drink water"), at)
        compose.onNodeWithContentDescription("5/8", substring = true).assertIsDisplayed()
        tapMiddle()
        settle("a glass") { value("Drink water") == 6.0 }
        assertEquals(listOf(Do.ADD to 1.0), known.memory.items.map { it.what to it.amount })
        settle("sent") { app.air.logs.lastOrNull()?.items?.size == 1 }

        compose.onNodeWithText("Undo").performClick()
        settle("taken back") { value("Drink water") == 5.0 }
    }

    @Test
    fun `the bezel goes around the ring, one habit a click`() {
        val from = at
        bezel(1)
        settle("the next") { at == id("Coffee") }
        bezel(-1)
        settle("and back") { at == from }
        bezel(9)
        settle("all the way round") { at == from }
        assertTrue(known.memory.items.isEmpty())
    }

    @Test
    fun `a finger on the ring turns to that habit`() {
        // Seven habits: the first piece is to the right of the top.
        compose.onRoot().performTouchInput { click(Offset(center.x + 170 * 0.434f * 1f, center.y - 170 * 0.9f)) }
        settle("the first") { at == id("Meditate") }
        compose.onNodeWithText("Tap to change").assertDoesNotExist() // one description, not separate words
        compose.onNodeWithContentDescription("Tap to change", substring = true).assertIsDisplayed()
    }

    @Test
    fun `holding asks, the bezel sets a number, and swiping changes nothing`() {
        hold()
        settle("the question") { (app.watch.view.value as View.On).wrist.options != null }
        compose.onNodeWithText("Rest today").assertIsDisplayed()
        compose.onNodeWithText("Set amount").performClick()
        settle("the number") { (app.watch.view.value as View.On).wrist.value == 5.0 }
        bezel(2)
        settle("two more") { (app.watch.view.value as View.On).wrist.value == 7.0 }

        compose.onRoot().performTouchInput { swipeRight() }
        settle("left it") { (app.watch.view.value as View.On).wrist.value == null }
        assertFalse(compose.activity.isFinishing)
        assertEquals(5.0, value("Drink water"), 0.0)

        hold()
        settle("the question") { (app.watch.view.value as View.On).wrist.options != null }
        compose.onNodeWithText("Set amount").performClick()
        settle("the number") { (app.watch.view.value as View.On).wrist.value == 5.0 }
        bezel(3)
        settle("three more") { (app.watch.view.value as View.On).wrist.value == 8.0 }
        tapMiddle()
        settle("saved") { status("Drink water") == Status.DONE }
    }

    @Test
    fun `the back button leaves a question first, and then the app`() {
        hold()
        settle("the question") { (app.watch.view.value as View.On).wrist.options != null }
        compose.runOnUiThread { compose.activity.onBackPressedDispatcher.onBackPressed() }
        settle("left it") { (app.watch.view.value as View.On).wrist.options == null }
        assertFalse(compose.activity.isFinishing)
        compose.runOnUiThread { compose.activity.onBackPressedDispatcher.onBackPressed() }
        assertTrue(compose.activity.isFinishing)
    }

    @Test
    fun `swiping leaves the app`() {
        compose.onRoot().performTouchInput { swipeRight() }
        settle("gone") { compose.activity.isFinishing }
    }

    @Test
    fun `a screen reader hears every habit, and can do what a finger can`() {
        compose.onNodeWithContentDescription("Meditate. 10 of 10 min").assertIsDisplayed()
        compose.onNodeWithContentDescription("Go for a run. 1 of 3 this week").assertIsDisplayed()
        compose.onNode(clickSays("Tap to add 1 glass")).assertIsDisplayed()
    }

    @Test
    fun `opens where a reminder points, also when it is already open`() {
        val reminder = Intent().putExtra(HABIT, id("Read before bed"))
        compose.runOnUiThread { InstrumentationRegistry.getInstrumentation().callActivityOnNewIntent(compose.activity, reminder) }
        settle("the habit") { at == id("Read before bed") }
    }

    @Test
    fun `comes back to the next habit after a while, but not at once`() {
        turnTo("Coffee")
        compose.activityRule.scenario.moveToState(Lifecycle.State.CREATED)
        app.now += 20_000
        compose.activityRule.scenario.moveToState(Lifecycle.State.RESUMED)
        assertEquals(id("Coffee"), at)
        compose.activityRule.scenario.moveToState(Lifecycle.State.CREATED)
        app.now += 20 * 60_000
        compose.activityRule.scenario.moveToState(Lifecycle.State.RESUMED)
        settle("the next one") { at == id("Drink water") }
    }

    // --- timers ---------------------------------------------------------------------

    private val notices get() = shadowOf(app.getSystemService<NotificationManager>())
    private val alarms get() = shadowOf(app.getSystemService<AlarmManager>()).scheduledAlarms
    @Suppress("DEPRECATION")
    private fun timerAlarm() = alarms.find { shadowOf(it.operation).savedIntent.component?.className == TimerReceiver::class.java.name }

    @Suppress("DEPRECATION")
    @Test
    fun `a timer runs on in a closed app, rings at its end, and is logged once`() {
        notices.setNotificationsEnabled(true)
        turnTo("Practice Spanish")
        tapMiddle()
        settle("the timer") { known.timer != null }
        val ends = app.now + 15 * 60_000
        assertEquals(ends, timerAlarm()!!.triggerAtMs)
        val running = notices.activeNotifications.single().notification
        assertEquals("Practice Spanish", running.extras.getString(Notification.EXTRA_TITLE))
        assertTrue(running.flags and Notification.FLAG_ONGOING_EVENT != 0)

        compose.activityRule.scenario.moveToState(Lifecycle.State.CREATED)
        app.now = ends
        val alarm = shadowOf(timerAlarm()!!.operation).savedIntent
        TimerReceiver().onReceive(app, alarm)
        TimerReceiver().onReceive(app, alarm)
        assertNull(known.timer)
        assertEquals(listOf(Do.ADD to 15.0), known.memory.items.map { it.what to it.amount })
        val over = notices.activeNotifications.single().notification
        assertEquals("Practice Spanish: 15 min logged", over.extras.getString(Notification.EXTRA_TEXT))
        assertNull(timerAlarm())
    }

    @Test
    fun `an alarm that comes a moment early waits for the rest`() {
        turnTo("Practice Spanish")
        tapMiddle()
        settle("the timer") { known.timer != null }
        val ends = known.timer!!.endsAt!!
        app.now = ends - 400
        TimerReceiver().onReceive(app, Intent(app, TimerReceiver::class.java))
        assertEquals(ends, timerAlarm()!!.triggerAtMs)
        assertTrue(known.memory.items.isEmpty())
    }

    @Test
    fun `with the app open, a timer ends on the screen without a notification`() {
        notices.setNotificationsEnabled(true)
        turnTo("Practice Spanish")
        tapMiddle()
        settle("the timer") { known.timer != null }
        app.now = known.timer!!.endsAt!!
        app.watch.input(Input.Tick)
        settle("the end") { status("Practice Spanish") == Status.DONE }
        assertTrue(notices.activeNotifications.isEmpty())
    }

    @Test
    fun `the clock ticks no more often than it has to`() {
        val on = app.watch.view.value as View.On
        assertEquals(19_005L, untilNextTick(at("09:41") + 41_000, on))
        val timer = Timer("x", "2025-10-15", 10, since = 1_000)
        assertEquals(405L, untilNextTick(120_600, on.copy(wrist = on.wrist.copy(timer = timer))))
    }

    @Test
    fun `a crown needs a little way for each step, and starts anew when it turns back`() {
        val crown = Bezel(clicks = false)
        assertEquals(listOf(0, 0, 1, 0, 0, 1), List(6) { crown.turn(-0.2f) })
        assertEquals(0, crown.turn(0.5f))
        assertEquals(-1, crown.turn(0.2f))
        assertEquals("a fast turn", 3, Bezel(clicks = false).turn(-1.9f))
        assertEquals("one click is one habit", 1, Bezel(clicks = true).turn(-4f))
    }
}
