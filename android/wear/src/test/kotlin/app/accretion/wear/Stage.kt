package app.accretion.wear

import android.content.Context
import android.content.pm.PackageManager
import app.accretion.testing.FakeLink
import app.accretion.testing.at
import app.accretion.testing.samplePlan
import org.robolectric.Shadows.shadowOf

/** Robolectric's description of a Galaxy Watch8 Classic: 438 pixels across, at two to a dp. */
const val GALAXY = "w219dp-h219dp-round-xhdpi"

/** The real app, with the test's own clock and nobody on the other end of the link. */
class TestApp : WatchApp() {
    val air = FakeLink()
    @Volatile var now = at("09:41")

    override fun link() = air
    override fun clock() = now

    override fun attachBaseContext(base: Context) {
        super.attachBaseContext(base)
        shadowOf(base.packageManager).setSystemFeature(PackageManager.FEATURE_WATCH, true)
        // Its bezel clicks.
        shadowOf(base.packageManager).setSystemFeature("android.hardware.rotaryencoder.lowres", true)
    }

    fun hearPlan() = hub.update { known, _ -> known.hear(samplePlan) }
}
