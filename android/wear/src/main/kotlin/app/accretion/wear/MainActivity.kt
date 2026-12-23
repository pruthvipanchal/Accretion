package app.accretion.wear

import android.Manifest
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.text.format.DateFormat
import android.view.InputDevice
import android.view.MotionEvent
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts.RequestPermission
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.core.content.edit
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import app.accretion.common.HABIT
import app.accretion.core.Input
import kotlinx.coroutines.delay
import java.time.LocalTime
import java.time.format.DateTimeFormatter
import kotlin.math.sign

/** After this long the app opens on the next habit again, not where it was left. */
private const val AWAY_MS = 60_000L

class MainActivity : ComponentActivity() {
    private val app get() = application as WatchApp
    private val bezel by lazy { Bezel(packageManager.hasSystemFeature("android.hardware.rotaryencoder.lowres")) }
    private val ask = registerForActivityResult(RequestPermission()) {}
    private var leftAt = 0L

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (savedInstanceState == null) app.watch.open(intent.getStringExtra(HABIT))
        val haptics = Haptics(this)
        setContent {
            val view by app.watch.view.collectAsStateWithLifecycle()
            WatchScreen(view, app.watch::input, ::finish, ::timeOf)

            val on = view as? View.On
            LaunchedEffect(on?.wrist?.timer, on?.wrist?.undo) {
                repeatOnLifecycle(Lifecycle.State.STARTED) {
                    while (true) {
                        app.watch.input(Input.Tick)
                        delay(untilNextTick(app.hub.now().now, on))
                    }
                }
            }
            LaunchedEffect(Unit) { app.watch.feels.collect(haptics::feel) }
            LaunchedEffect(on != null && (on.wrist.timer != null || on.scene.faces.any { it.habit.reminders.isNotEmpty() })) {
                if (on != null) askForNotifications(on)
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        app.watch.open(intent.getStringExtra(HABIT))
        leftAt = 0
    }

    override fun onStart() {
        super.onStart()
        app.onScreen = true
        if (leftAt > 0 && app.hub.now().now - leftAt > AWAY_MS) app.watch.open()
    }

    override fun onStop() {
        super.onStop()
        app.onScreen = false
        leftAt = app.hub.now().now
    }

    /** The bezel, before anything else can miss it for want of focus. */
    override fun dispatchGenericMotionEvent(event: MotionEvent): Boolean {
        if (event.action != MotionEvent.ACTION_SCROLL || !event.isFromSource(InputDevice.SOURCE_ROTARY_ENCODER)) return super.dispatchGenericMotionEvent(event)
        val by = bezel.turn(event.getAxisValue(MotionEvent.AXIS_SCROLL))
        if (by != 0) app.watch.input(Input.Turn(by))
        return true
    }

    private fun timeOf(minute: Int): String =
        LocalTime.of(minute / 60, minute % 60).format(DateTimeFormatter.ofPattern(if (DateFormat.is24HourFormat(this)) "H:mm" else "h:mm a"))

    /** Once, and only when there is something to notify about: a habit with a reminder, or a timer. */
    private fun askForNotifications(on: View.On) {
        val wanted = on.wrist.timer != null || on.scene.faces.any { it.habit.reminders.isNotEmpty() }
        val settings = getSharedPreferences("settings", MODE_PRIVATE)
        if (!wanted || Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || settings.getBoolean("asked", false)) return
        settings.edit { putBoolean("asked", true) }
        ask.launch(Manifest.permission.POST_NOTIFICATIONS)
    }
}

/** Until the timer shows another second, Undo runs out, or the clock another minute. */
internal fun untilNextTick(now: Long, on: View.On?): Long {
    val timer = on?.wrist?.timer
    val second = timer?.endsAt?.let { end -> Math.floorMod(end - now, 1000L).let { if (it == 0L) 1000L else it } }
    val undo = on?.wrist?.undo?.let { it.until - now }?.takeIf { it > 0 }
    return listOfNotNull(second, undo, 60_000 - now % 60_000).min() + 5
}

/** Turns what the bezel or a crown reports into steps. Clockwise is forward. */
class Bezel(private val clicks: Boolean) {
    private var carry = 0f

    fun turn(scroll: Float): Int {
        val by = -scroll
        // A bezel that clicks reports each click, whatever size it says it was.
        if (clicks) return by.sign.toInt()
        // A crown reports many small movements.
        if (by.sign != carry.sign) carry = 0f
        carry += by
        val steps = (carry / CROWN_STEP).toInt()
        carry -= steps * CROWN_STEP
        return steps
    }

    private companion object {
        const val CROWN_STEP = 0.6f
    }
}
