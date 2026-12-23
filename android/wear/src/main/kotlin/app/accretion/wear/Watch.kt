// What the watch app is doing right now: the rules of core/Wrist.kt, on top of
// what the hub knows. The screen, a timer's alarm and the tile all go through here.
package app.accretion.wear

import app.accretion.common.Hub
import app.accretion.core.Feel
import app.accretion.core.Input
import app.accretion.core.Known
import app.accretion.core.Scene
import app.accretion.core.Timer
import app.accretion.core.Wrist
import app.accretion.core.openWrist
import app.accretion.core.sceneOf
import app.accretion.core.step
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

sealed interface View {
    /** Nothing has come from the phone yet. */
    data object Waiting : View

    /** The phone speaks a newer language than this app. */
    data object Outdated : View

    data class On(val wrist: Wrist, val scene: Scene) : View
}

class Watch(
    private val hub: Hub,
    private val scope: CoroutineScope = CoroutineScope(Dispatchers.Default.limitedParallelism(1)),
    /** A timer ran to its end, and its minutes are logged. */
    private val timesUp: (Timer) -> Unit = {},
) {
    private var wrist: Wrist? = null

    private val shown = MutableStateFlow(look(hub.known.value))
    val view: StateFlow<View> = shown.asStateFlow()

    private val felt = MutableSharedFlow<Feel>(extraBufferCapacity = 8, onBufferOverflow = BufferOverflow.DROP_OLDEST)
    val feels: SharedFlow<Feel> = felt.asSharedFlow()

    init {
        scope.launch { hub.known.collect { look() } }
    }

    /** Takes inputs one after the other, away from the screen's own thread. */
    fun input(input: Input) {
        scope.launch { take(input) }
    }

    @Synchronized
    fun take(input: Input) {
        var feel: Feel? = null
        var ended: Timer? = null
        hub.update { known, now ->
            val plan = known.plan
            if (plan == null || known.outdated) return@update known
            val scene = sceneOf(plan, known.logs, now)
            // The timer is kept with everything else, so that nothing can end it twice.
            val before = (wrist ?: openWrist(scene)).copy(timer = known.timer)
            val step = step(before, input, scene)
            wrist = step.wrist
            feel = step.feel
            ended = known.timer?.takeIf { it.since != null && it.isUp(now.now) }
            known.write(step.acts, now).copy(timer = step.wrist.timer)
        }
        look()
        ended?.let(timesUp)
        feel?.takeIf { ended == null }?.let(felt::tryEmit)
    }

    /** Turns to a habit, or to the one someone most likely came for. */
    @Synchronized
    fun open(habit: String? = null) {
        val known = hub.known.value
        val plan = known.plan ?: return
        val scene = sceneOf(plan, known.logs, hub.now())
        wrist = openWrist(scene, known.timer).let { w -> if (scene.faces.any { it.habit.id == habit }) w.copy(at = habit!!) else w }
        look()
    }

    @Synchronized
    private fun look() {
        shown.value = look(hub.known.value)
    }

    private fun look(known: Known): View {
        val plan = known.plan
        return when {
            known.outdated -> View.Outdated
            plan == null -> View.Waiting
            else -> {
                val scene = sceneOf(plan, known.logs, hub.now())
                // Stays where it is from here on: what a tap does must not change under a finger.
                val now = wrist ?: openWrist(scene, known.timer).also { wrist = it }
                View.On(now.copy(timer = known.timer), scene)
            }
        }
    }
}
