package app.accretion.wear

import android.graphics.Bitmap
import android.graphics.BitmapShader
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Shader
import android.view.View as AndroidView
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.runtime.mutableStateOf
import androidx.core.graphics.createBitmap
import app.accretion.core.Act
import app.accretion.core.Do
import app.accretion.core.Input
import app.accretion.core.MOOD
import app.accretion.core.Plan
import app.accretion.core.Wrist
import app.accretion.core.moment
import app.accretion.core.openWrist
import app.accretion.core.Memory
import app.accretion.core.sceneOf
import app.accretion.core.step
import app.accretion.testing.at
import app.accretion.testing.samplePlan
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.io.File

/** Draws every state of the screen into build/pictures, to be looked at and for the README. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36], qualifiers = GALAXY, application = TestApp::class)
class PicturesTest {
    @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()

    private var plan: Plan = samplePlan
    private var memory = Memory("watch-test")
    private var now = at("09:41")
    private lateinit var wrist: Wrist
    private val shown = mutableStateOf<View>(View.Waiting)

    private fun scene() = sceneOf(plan, listOf(memory.log), moment(now))

    private fun habit(name: String) = plan.habits.first { it.name == name }.id

    private fun press(vararg inputs: Input) {
        for (input in inputs) {
            val step = step(wrist, input, scene())
            wrist = step.wrist
            memory = memory.write(step.acts, moment(now))
        }
    }

    private fun picture(name: String) {
        if (::wrist.isInitialized) shown.value = View.On(wrist, scene())
        compose.mainClock.advanceTimeBy(1000)
        compose.waitForIdle()
        val view = compose.activity.findViewById<AndroidView>(android.R.id.content)
        val square = createBitmap(view.width, view.height)
        compose.runOnUiThread { view.draw(Canvas(square)) }
        val round = createBitmap(square.width, square.height)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { shader = BitmapShader(square, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP) }
        Canvas(round).drawCircle(square.width / 2f, square.height / 2f, square.width / 2f, paint)
        File("build/pictures").apply { mkdirs() }.resolve("$name.png").outputStream().use { round.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test
    fun screens() {
        compose.setContent { WatchScreen(shown.value, {}, {}) { "%d:%02d".format(it / 60, it % 60) } }
        picture("waiting")
        shown.value = View.Outdated
        picture("outdated")

        wrist = openWrist(scene())
        picture("open")
        press(Input.Back)
        picture("count")
        press(Input.Pick(habit("Drink water")))
        picture("water")
        press(Input.Tap)
        picture("water-tapped")
        now += 6000
        press(Input.Tick, Input.Hold)
        picture("water-held")
        press(Input.Tap)
        picture("water-setting")
        press(Input.Turn(2))
        picture("water-turned")
        press(Input.Tap, Input.Pick(habit("Meditate")))
        picture("meditate-done")
        press(Input.Pick(habit("Practice Spanish")), Input.Tap)
        now += 4 * 60_000 + 28_000
        press(Input.Tick)
        picture("timer")
        press(Input.Tap)
        picture("timer-paused")
        press(Input.Turn(1), Input.Tap)
        press(Input.Pick(habit("Go for a run")))
        picture("run")
        press(Input.Pick(habit("No phone in bed")))
        picture("no-phone")
        press(Input.Tap)
        picture("no-phone-asked")
        press(Input.Back, Input.Pick(habit("Read before bed")), Input.Hold, Input.Turn(1), Input.Tap)
        picture("rest")
        press(Input.Back, Input.Turn(-1))
        check(wrist.at == MOOD)
        picture("mood")
        press(Input.Tap, Input.Turn(1))
        picture("mood-setting")
        press(Input.Tap)
        picture("mood-set")
        memory = memory.write(plan.habits.filter { it.schedule.times == 0 && it.target > 0 && it.name != "Coffee" }.flatMap { listOf(Act(Do.REST, it.id, 0.0), Act(Do.REACH, it.id)) }, moment(now))
        press(Input.Back)
        picture("all-done")
        plan = samplePlan.copy(habits = emptyList())
        press(Input.Back)
        picture("free")
    }

    @Test
    fun crowded() {
        plan = samplePlan.copy(habits = (0..2).flatMap { round -> samplePlan.habits.map { it.copy(id = "${it.id}-$round") } }.take(18))
        wrist = openWrist(scene())
        shown.value = View.On(wrist, scene())
        compose.setContent { WatchScreen(shown.value, {}, {}) { "9:41" } }
        picture("eighteen")
    }

    /** Someone who set their watch to the largest text. */
    @Test
    fun `large text`() {
        RuntimeEnvironment.setFontScale(1.3f)
        plan = samplePlan.copy(habits = samplePlan.habits.map { if (it.name == "Drink water") it.copy(name = "Drink a big glass of water", unit = listOf("cup", "cups")) else it })
        wrist = openWrist(scene())
        shown.value = View.On(wrist, scene())
        compose.setContent { WatchScreen(shown.value, {}, {}) { "9:41" } }
        picture("large-water")
        press(Input.Tap)
        picture("large-tapped")
        now += 6000
        press(Input.Tick, Input.Hold)
        picture("large-held")
        press(Input.Back, Input.Pick(MOOD))
        picture("large-mood")
    }
}
