package app.accretion.phone

import android.Manifest
import android.app.Activity
import android.app.AlarmManager
import android.app.NotificationManager
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import android.view.ViewGroup
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.widget.TextView
import androidx.core.content.getSystemService
import androidx.test.core.app.ApplicationProvider.getApplicationContext
import app.accretion.common.HABIT
import app.accretion.common.Peer
import app.accretion.core.Do
import app.accretion.core.Log
import app.accretion.core.LogItem
import app.accretion.core.Plan
import app.accretion.core.wire
import app.accretion.testing.FakeLink
import app.accretion.testing.at
import app.accretion.testing.samplePlan
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.android.controller.ActivityController
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowLooper
import org.robolectric.shadows.ShadowToast
import java.io.ByteArrayOutputStream

class TestPhone : PhoneApp() {
    val air = FakeLink()
    var now = at("09:41")

    override fun link() = air
    override fun clock() = now
}

/** The real activity with a stand-in for the page. The page's own side is tested in web/src/native. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36], application = TestPhone::class)
class PhoneTest {
    private val app = getApplicationContext<TestPhone>()
    private val notices = shadowOf(app.getSystemService<NotificationManager>())
    private lateinit var controller: ActivityController<MainActivity>
    private val activity get() = controller.get()
    private val web get() = shadowOf(activity.page)
    private val bridge get() = web.getJavascriptInterface("AccretionAndroid") as Bridge
    private val known get() = app.hub.known.value

    private fun open(intent: Intent = Intent(Intent.ACTION_MAIN)) {
        controller = Robolectric.buildActivity(MainActivity::class.java, intent).setup()
    }

    private fun send(plan: Plan) = bridge.send(wire.encodeToString(Plan.serializer(), plan))

    /** The link and the page are told on other threads. */
    private fun settle(what: String, done: () -> Boolean) {
        val until = System.currentTimeMillis() + 5_000
        while (!done()) {
            check(System.currentTimeMillis() < until) { "waited in vain for $what" }
            Thread.sleep(5)
            ShadowLooper.idleMainLooper()
        }
    }

    private fun told(event: String) = settle(event) { web.lastEvaluatedJavascript?.contains("'$event'") == true }

    /** The time of the alarm that a receiver waits for. */
    @Suppress("DEPRECATION")
    private fun alarm(receiver: String) = shadowOf(app.getSystemService<AlarmManager>()).scheduledAlarms
        .find { shadowOf(it.operation).savedIntent.component?.className?.endsWith(receiver) == true }

    @Before
    fun start() {
        notices.setNotificationsEnabled(true)
        open()
    }

    @Test
    fun `the page gets its files, and itself for the addresses it makes up`() {
        val files = PageFiles(app.assets)
        val home = files.answer("/")
        assertEquals("text/html", home.mimeType)
        val html = home.data.readBytes().decodeToString()
        assertArrayEquals(html.toByteArray(), files.answer("/habits/0199").data.readBytes())
        val script = Regex("""src="(/assets/[^"]+\.js)"""").find(html)!!.groupValues[1]
        assertEquals("text/javascript", files.answer(script).mimeType)
        assertTrue(files.answer(script).data.readBytes().size > 100_000)
        assertEquals(404, files.answer("/assets/none.js").statusCode)
        assertEquals("nothing from outside of it", 404, files.answer("/../AndroidManifest.xml").statusCode)
    }

    @Test
    fun `a plan goes to the watch, and sets the reminders`() {
        send(samplePlan)
        assertEquals(samplePlan, known.plan)
        settle("the watch") { app.air.plans == listOf(samplePlan) }
        assertEquals(at("21:30"), alarm("AlarmReceiver")!!.triggerAtMs)
        bridge.remind(false)
        assertNull(alarm("AlarmReceiver"))
        assertEquals("off", bridge.reminders())
        bridge.remind(true)
        assertEquals("on", bridge.reminders())
        told("accretion:reminders")
        assertEquals(at("21:30"), alarm("AlarmReceiver")!!.triggerAtMs)
    }

    @Test
    fun `a check-in on the watch reaches the page`() {
        send(samplePlan)
        val water = samplePlan.habits.first { it.name == "Drink water" }.id
        val log = Log(1, "watch-1", listOf(LogItem(1, at("10:00"), "2025-10-15", 600, Do.ADD, water, 1.0)))
        app.hub.update { known, _ -> known.hear(log) }
        told("accretion:log")
        assertTrue(bridge.logs(), log in wire.decodeFromString<List<Log>>(bridge.logs()))
    }

    @Test
    fun `the page hears of the watch`() {
        assertEquals("""{"installed":false,"connected":false}""", bridge.watch())
        app.air.meet(Peer(installed = true, connected = true, name = "Galaxy Watch8 Classic"))
        told("accretion:watch")
        assertEquals("""{"installed":true,"connected":true,"name":"Galaxy Watch8 Classic"}""", bridge.watch())
    }

    @Test
    fun `it asks about notifications when there is something to remind of`() {
        notices.setNotificationsEnabled(false)
        send(samplePlan.copy(habits = samplePlan.habits.map { it.copy(reminders = emptyList()) }))
        assertNull(shadowOf(activity).lastRequestedPermission)
        assertEquals("off", bridge.reminders())
        send(samplePlan)
        assertArrayEquals(arrayOf(Manifest.permission.POST_NOTIFICATIONS), shadowOf(activity).lastRequestedPermission.requestedPermissions)

        // Android won't ask again after a no. The switch then opens its settings.
        assertEquals("blocked", bridge.reminders())
        bridge.remind(true)
        ShadowLooper.idleMainLooper()
        val settings = generateSequence { shadowOf(activity).nextStartedActivity }.single { it.action == Settings.ACTION_APP_NOTIFICATION_SETTINGS }
        assertEquals(app.packageName, settings.getStringExtra(Settings.EXTRA_APP_PACKAGE))
    }

    @Test
    fun `the timer rings only when nobody is looking`() {
        val ends = at("10:06")
        bridge.ring(ends.toDouble(), "Time’s up", "Practice Spanish: 25 min")
        val alarm = alarm("RingReceiver")!!
        assertEquals(ends, alarm.triggerAtMs)
        @Suppress("DEPRECATION")
        val intent = shadowOf(alarm.operation).savedIntent
        RingReceiver().onReceive(app, intent)
        assertTrue(notices.activeNotifications.isEmpty())

        controller.pause().stop()
        RingReceiver().onReceive(app, intent)
        assertEquals("Practice Spanish: 25 min", notices.activeNotifications.single().notification.extras.getString("android.text"))

        bridge.ring(0.0, "", "")
        assertNull(alarm("RingReceiver"))
        assertTrue(notices.activeNotifications.isEmpty())
    }

    @Test
    fun `a backup goes where someone wants it`() {
        bridge.save("accretion-2025-10-15.json", "application/json", """{"habits":"ä"}""")
        val asked = shadowOf(activity).nextStartedActivityForResult.intent
        assertEquals(Intent.ACTION_CREATE_DOCUMENT, asked.action)
        assertEquals("application/json", asked.type)
        assertEquals("accretion-2025-10-15.json", asked.getStringExtra(Intent.EXTRA_TITLE))

        val place = Uri.parse("content://files/1")
        val written = ByteArrayOutputStream()
        shadowOf(app.contentResolver).registerOutputStream(place, written)
        shadowOf(activity).receiveResult(asked, Activity.RESULT_OK, Intent().setData(place))
        assertEquals("""{"habits":"ä"}""", written.toByteArray().decodeToString())
        assertEquals("Saved", ShadowToast.getTextOfLatestToast())
    }

    @Test
    fun `and comes back from there`() {
        val answers = mutableListOf<List<Uri>?>()
        fun choose() = web.webChromeClient!!.onShowFileChooser(activity.page, ValueCallback { answers += it?.toList() }, object : WebChromeClient.FileChooserParams() {
            override fun getMode() = MODE_OPEN
            override fun getAcceptTypes() = arrayOf("application/json")
            override fun isCaptureEnabled() = false
            override fun getTitle() = null
            override fun getFilenameHint() = null
            override fun createIntent() = Intent(Intent.ACTION_GET_CONTENT).setType("application/json")
        })
        fun answer(result: Int, data: Intent?) = shadowOf(activity).receiveResult(shadowOf(activity).nextStartedActivityForResult.intent, result, data)
        assertTrue(choose())
        answer(Activity.RESULT_CANCELED, null)
        // Without an answer, the page could never ask again.
        assertEquals(listOf(null), answers)
        assertTrue(choose())
        answer(Activity.RESULT_OK, Intent().setData(Uri.parse("content://files/1")))
        assertEquals(listOf(null, listOf(Uri.parse("content://files/1"))), answers)
    }

    @Test
    fun `links go to the browser, and only the page itself runs in here`() {
        val client = web.webViewClient!!
        assertFalse(client.shouldOverrideUrlLoading(activity.page, request("${HOME}insights")))
        assertTrue(client.shouldOverrideUrlLoading(activity.page, request("https://github.com/pruthvipanchal/Accretion")))
        assertEquals("https://github.com/pruthvipanchal/Accretion", shadowOf(activity).nextStartedActivity.dataString)
        assertNull("the server answers for itself", client.shouldInterceptRequest(activity.page, request("https://example.org/v1/sync")))
        assertEquals("text/html", client.shouldInterceptRequest(activity.page, request(HOME))!!.mimeType)
    }

    @Test
    fun `back goes to the page first`() {
        activity.onBackPressedDispatcher.onBackPressed()
        assertTrue(web.lastEvaluatedJavascript.contains("accretionBack"))
        web.lastEvaluatedJavascriptCallback.onReceiveValue("true")
        assertFalse(shadowOf(activity).isTaskMovedToBack)
        activity.onBackPressedDispatcher.onBackPressed()
        web.lastEvaluatedJavascriptCallback.onReceiveValue("false")
        assertTrue(shadowOf(activity).isTaskMovedToBack)
    }

    @Test
    fun `a reminder opens its habit, and the launcher leaves the page as it was`() {
        assertEquals(HOME, web.lastLoadedUrl)
        controller.newIntent(Intent().putExtra(HABIT, "0199-a"))
        assertEquals("$HOME?habit=0199-a", web.lastLoadedUrl)
        controller.newIntent(Intent(Intent.ACTION_MAIN))
        assertEquals("$HOME?habit=0199-a", web.lastLoadedUrl)
        controller.destroy()
        open(Intent().putExtra("add", true))
        assertEquals("$HOME?add", web.lastLoadedUrl)
    }

    @Test
    fun `a page that crashes starts again, and the second time in a row says what to do`() {
        fun startsAgain(crashed: Boolean): Boolean {
            val before = activity
            @Suppress("DEPRECATION")
            web.webViewClient!!.onRenderProcessGone(before.page, object : RenderProcessGoneDetail() {
                override fun didCrash() = crashed
                override fun rendererPriorityAtExit() = 0
            })
            ShadowLooper.idleMainLooper()
            return activity !== before
        }
        assertTrue("Android took its memory", startsAgain(crashed = false))
        assertTrue("the first time", startsAgain(crashed = true))
        assertFalse("again, right away", startsAgain(crashed = true))
        val frame = activity.findViewById<ViewGroup>(android.R.id.content).getChildAt(0) as ViewGroup
        assertEquals(app.getString(R.string.page_broken), (frame.getChildAt(0) as TextView).text)
    }

    private fun request(url: String) = object : WebResourceRequest {
        override fun getUrl(): Uri = Uri.parse(url)
        override fun isForMainFrame() = true
        override fun isRedirect() = false
        override fun hasGesture() = true
        override fun getMethod() = "GET"
        override fun getRequestHeaders() = emptyMap<String, String>()
    }
}
