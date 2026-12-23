// What both apps are built on: everything a device knows, kept in one file,
// the link to the other device, and the reminders that follow from them.
package app.accretion.common

import android.content.Context
import app.accretion.core.Act
import app.accretion.core.Keeper
import app.accretion.core.Known
import app.accretion.core.Log
import app.accretion.core.Moment
import app.accretion.core.Plan
import app.accretion.core.Reminder
import app.accretion.core.moment
import app.accretion.core.stamp
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.io.File
import java.util.UUID

/** The application object of either app. */
interface Host {
    val hub: Hub
}

val Context.hub: Hub get() = (applicationContext as Host).hub

enum class Role { PHONE, WATCH }

class Hub(
    context: Context,
    private val role: Role,
    val link: Link,
    val reminders: Reminders,
    private val clock: () -> Long = System::currentTimeMillis,
    /** Tells the rest of the app: the page, the tile, the watch face. */
    private val changed: (before: Known, after: Known) -> Unit = { _, _ -> },
) {
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    // Not in a backup: a second device with the same number would lose check-ins.
    private val keeper = Keeper(File(context.noBackupFilesDir, "known.json")) {
        "${role.name.lowercase()}-${UUID.randomUUID().toString().take(8)}"
    }
    val known: StateFlow<Known> get() = keeper.known

    fun now(): Moment = moment(clock())

    /** The one way anything changes, whoever it comes from. */
    fun update(change: (Known, Moment) -> Known) = apply(change, fresh = false)

    /** Looks at the clock again: a reminder is due, or the day, the time zone or the app is new. */
    fun wake() = apply({ known, _ -> known }, fresh = true)

    private fun apply(change: (Known, Moment) -> Known, fresh: Boolean): Known {
        val now = now()
        lateinit var before: Known
        var due = emptyList<Reminder>()
        val after = keeper.update { old ->
            before = old
            // Whatever came up until now goes by what was known until now, so a
            // reminder set for a time that has just passed doesn't ring.
            due = reminders.due(old, now)
            change(old, now).copy(reminded = now.stamp)
        }
        val news = after.copy(reminded = before.reminded) != before
        if (news || fresh || due.isNotEmpty()) reminders.refresh(after, now, due)
        if (news || fresh) changed(before, after)
        if (news) scope.launch { send() }
        return after
    }

    fun write(vararg acts: Act) = update { known, now -> known.write(acts.asList(), now) }

    private val sending = Mutex()
    private var sentLog: Log? = null
    private var sentPlan: Plan? = null

    /** Hands over whatever the link doesn't have yet: always the newest, however many calls there are. */
    suspend fun send() = sending.withLock {
        val log = known.value.memory.log
        val plan = known.value.plan.takeIf { role == Role.PHONE }
        if (log != sentLog && link.put(log)) sentLog = log
        if (plan != null && plan != sentPlan && link.put(plan)) sentPlan = plan
    }

    /** Takes in what arrived while the app wasn't there to hear it. */
    suspend fun catchUp() {
        val news = link.read()
        apply({ known, _ -> news.fold(known) { k, hear -> hear(k) } }, fresh = true)
        send()
    }

    fun start() {
        scope.launch { catchUp() }
    }
}
