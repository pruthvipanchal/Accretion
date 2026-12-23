package app.accretion.phone

import android.app.Application
import app.accretion.common.Host
import app.accretion.common.Hub
import app.accretion.common.Link
import app.accretion.common.Reminders
import app.accretion.common.Role
import app.accretion.common.WearLink

/** The watch app announces itself under this name, in its res/values/wear.xml. */
private const val WATCH = "accretion_watch"

open class PhoneApp : Application(), Host {
    /** Passes an event on to the page, while there is one. */
    @Volatile var page: ((event: String) -> Unit)? = null

    /** Whether someone is looking at it. */
    @Volatile var onScreen = false

    /** When the page last crashed, on the clock that counts from the phone's start. */
    var crashedAt = Long.MIN_VALUE / 2

    protected open fun link(): Link = WearLink(this, WATCH)
    protected open fun clock(): Long = System.currentTimeMillis()

    final override val hub by lazy {
        Hub(this, Role.PHONE, link(), Reminders(this), ::clock) { before, after ->
            if (after.logs != before.logs) page?.invoke("accretion:log")
        }
    }

    override fun onCreate() {
        super.onCreate()
        hub.start()
    }
}
