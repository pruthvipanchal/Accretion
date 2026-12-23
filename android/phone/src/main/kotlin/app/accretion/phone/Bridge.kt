// What the page can ask of Android. The other end is web/src/native/android.ts.
package app.accretion.phone

import android.webkit.JavascriptInterface
import app.accretion.common.Hub
import app.accretion.common.Peer
import app.accretion.core.Log
import app.accretion.core.Plan
import app.accretion.core.wire
import kotlinx.coroutines.launch
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/** What needs a window: questions, files, and the bars around the page. */
interface Shell {
    /** Whether Android would still ask the question about notifications, or already said no for good. */
    val notifications: Allowed
    fun askForNotifications()
    fun openNotificationSettings()
    fun save(name: String, type: String, text: String)
    fun bars(dark: Boolean)
    fun ring(at: Long, title: String, text: String)
    fun tell(event: String)
}

enum class Allowed { YES, NOT_ASKED, NO }

/** The page calls these on a thread of its own. */
class Bridge(private val hub: Hub, private val shell: Shell) {
    @Volatile private var peer = Peer()

    /** Looks for the watch, and tells the page if something about it changed. */
    fun findWatch() {
        hub.scope.launch {
            val found = hub.link.peer()
            if (found == peer) return@launch
            peer = found
            shell.tell("accretion:watch")
        }
    }

    @JavascriptInterface
    fun send(plan: String) {
        val next = wire.decodeFromString<Plan>(plan)
        hub.update { known, _ -> known.hear(next) }
        // The first reminder is the moment when the question makes sense.
        val reminds = next.habits.any { it.archivedOn == null && it.reminders.isNotEmpty() }
        if (reminds && hub.reminders.on && shell.notifications == Allowed.NOT_ASKED) shell.askForNotifications()
    }

    @JavascriptInterface
    fun logs(): String = wire.encodeToString(ListSerializer(Log.serializer()), hub.known.value.logs)

    @JavascriptInterface
    fun watch(): String = buildJsonObject {
        put("installed", peer.installed)
        put("connected", peer.connected)
        peer.name?.let { put("name", it) }
    }.toString()

    @JavascriptInterface
    fun reminders(): String = when {
        !hub.reminders.on -> "off"
        shell.notifications == Allowed.YES -> "on"
        shell.notifications == Allowed.NOT_ASKED -> "off"
        else -> "blocked"
    }

    @JavascriptInterface
    fun remind(on: Boolean) {
        hub.reminders.on = on
        hub.wake()
        when {
            !on || shell.notifications == Allowed.YES -> shell.tell("accretion:reminders")
            shell.notifications == Allowed.NOT_ASKED -> shell.askForNotifications()
            else -> shell.openNotificationSettings()
        }
    }

    @JavascriptInterface
    fun ring(at: Double, title: String, text: String) = shell.ring(at.toLong(), title, text)

    @JavascriptInterface
    fun save(name: String, type: String, text: String) = shell.save(name, type, text)

    @JavascriptInterface
    fun bars(dark: Boolean) = shell.bars(dark)
}
