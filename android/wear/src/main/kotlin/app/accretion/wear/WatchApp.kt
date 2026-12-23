package app.accretion.wear

import android.app.Application
import app.accretion.common.Host
import app.accretion.common.Hub
import app.accretion.common.Link
import app.accretion.common.Reminders
import app.accretion.common.Role
import app.accretion.common.WearLink

/** The phone app announces itself under this name, in its res/values/wear.xml. */
private const val PHONE = "accretion_phone"

open class WatchApp : Application(), Host {
    /** Whether the wearer is looking at the app. */
    @Volatile var onScreen = false

    protected open fun link(): Link = WearLink(this, PHONE)
    protected open fun clock(): Long = System.currentTimeMillis()
    private val timers by lazy { Timers(this) }

    final override val hub by lazy {
        Hub(this, Role.WATCH, link(), Reminders(this), ::clock) { before, after ->
            if (before.timer != after.timer) timers.refresh(after)
            Glances.refresh(this)
        }
    }

    val watch by lazy {
        Watch(hub) { timer -> if (onScreen) Haptics(this).timesUp() else timers.ring(timer, hub.known.value) }
    }

    override fun onCreate() {
        super.onCreate()
        hub.start()
    }
}
