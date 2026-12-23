package app.accretion.phone

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.provider.Settings
import android.view.Gravity
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts.RequestPermission
import androidx.activity.result.contract.ActivityResultContracts.StartActivityForResult
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.edit
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import app.accretion.common.HABIT
import java.io.IOException

private const val ASKED = "asked"
private const val SOON = 30_000L

class MainActivity : ComponentActivity(), Shell {
    private val app get() = application as PhoneApp
    private val settings by lazy { getSharedPreferences("settings", MODE_PRIVATE) }
    private val bridge by lazy { Bridge(app.hub, this) }
    private lateinit var frame: FrameLayout
    internal lateinit var page: WebView

    private val ask = registerForActivityResult(RequestPermission()) { tell("accretion:reminders") }

    private var chosen: ValueCallback<Array<Uri>>? = null
    private val choose = registerForActivityResult(StartActivityForResult()) { result ->
        chosen?.onReceiveValue(result.data?.data?.takeIf { result.resultCode == RESULT_OK }?.let { arrayOf(it) })
        chosen = null
    }

    private var toSave: String? = null
    private val pickPlace = registerForActivityResult(StartActivityForResult()) { result ->
        val place = result.data?.data
        if (result.resultCode == RESULT_OK && place != null) write(place)
        toSave = null
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        page = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            // The timer's chime comes when nobody has touched the screen for a while.
            settings.mediaPlaybackRequiresUserGesture = false
            settings.allowContentAccess = false
            setBackgroundColor(Color.TRANSPARENT)
            overScrollMode = WebView.OVER_SCROLL_NEVER
            addJavascriptInterface(bridge, "AccretionAndroid")
            webViewClient = Client()
            webChromeClient = Chrome()
        }
        frame = FrameLayout(this).apply { addView(page) }
        bars(resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES)
        setContentView(frame)
        // The page gets the space between Android's own bars, and above the keyboard.
        ViewCompat.setOnApplyWindowInsetsListener(frame) { view, insets ->
            val taken = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
            view.setPadding(taken.left, taken.top, taken.right, taken.bottom)
            WindowInsetsCompat.CONSUMED
        }
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() = page.evaluateJavascript("window.accretionBack?.()") { if (it != "true") moveTaskToBack(true) }
        })

        app.page = ::tell
        app.hub.link.onPeer = bridge::findWatch
        if (savedInstanceState == null) page.loadUrl(addressFor(intent))
        else if (page.restoreState(savedInstanceState) == null) page.loadUrl(HOME)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        // Back from the launcher, the page stays as it was.
        addressFor(intent).takeIf { it != HOME }?.let(page::loadUrl)
    }

    /** Reminders open on their habit, and the icon's shortcut on a new one. */
    private fun addressFor(intent: Intent): String {
        val habit = intent.getStringExtra(HABIT)
        return when {
            habit != null -> Uri.parse(HOME).buildUpon().appendQueryParameter("habit", habit).toString()
            intent.hasExtra("add") -> "$HOME?add"
            else -> HOME
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        page.saveState(outState)
    }

    override fun onStart() {
        super.onStart()
        app.onScreen = true
        bridge.findWatch()
        // Someone may just come back from Android's settings.
        tell("accretion:reminders")
    }

    override fun onStop() {
        super.onStop()
        app.onScreen = false
    }

    override fun onDestroy() {
        app.page = null
        app.hub.link.onPeer = {}
        page.destroy()
        super.onDestroy()
    }

    override fun tell(event: String) = runOnUiThread { if (!isDestroyed) page.evaluateJavascript("window.dispatchEvent(new Event('$event'))", null) }

    override val notifications: Allowed
        get() = when {
            NotificationManagerCompat.from(this).areNotificationsEnabled() -> Allowed.YES
            Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU -> Allowed.NO
            // After one "no" Android asks once more, and then never again.
            !settings.getBoolean(ASKED, false) || shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS) -> Allowed.NOT_ASKED
            else -> Allowed.NO
        }

    override fun askForNotifications() = runOnUiThread {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return@runOnUiThread
        settings.edit { putBoolean(ASKED, true) }
        ask.launch(Manifest.permission.POST_NOTIFICATIONS)
    }

    override fun openNotificationSettings() = runOnUiThread {
        startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, packageName))
    }

    override fun ring(at: Long, title: String, text: String) = Ring.set(this, at, title, text)

    override fun save(name: String, type: String, text: String) = runOnUiThread {
        toSave = text
        open(pickPlace::launch, Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(type).putExtra(Intent.EXTRA_TITLE, name))
    }

    private fun write(place: Uri) {
        val text = toSave
        val saved = try {
            text != null && contentResolver.openOutputStream(place, "wt")?.use { it.write(text.toByteArray()) } != null
        } catch (_: IOException) {
            false
        }
        Toast.makeText(this, if (saved) "Saved" else "Couldn’t save the file. Try again.", Toast.LENGTH_SHORT).show()
    }

    override fun bars(dark: Boolean) = runOnUiThread {
        frame.setBackgroundColor(if (dark) Color.BLACK else Color.WHITE)
        WindowCompat.getInsetsController(window, window.decorView).run {
            isAppearanceLightStatusBars = !dark
            isAppearanceLightNavigationBars = !dark
        }
    }

    /** The page crashed twice in a row, so a third time won't help. It is nearly always Android's own part that shows pages. */
    private fun broken() {
        val room = (32 * resources.displayMetrics.density).toInt()
        frame.removeAllViews()
        frame.addView(TextView(this).apply {
            setText(R.string.page_broken)
            textSize = 18f
            gravity = Gravity.CENTER
            setPadding(room, room, room, room)
        })
    }

    private fun open(start: (Intent) -> Unit, intent: Intent) = try {
        start(intent)
    } catch (_: ActivityNotFoundException) {
        Toast.makeText(this, "No app on this phone can do that.", Toast.LENGTH_LONG).show()
    }

    private inner class Client : WebViewClient() {
        private val files = PageFiles(assets)

        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
            if (request.url.host == HOST) files.answer(request.url.path.orEmpty()) else null

        /** Only the app's own page gets to run in here, next to the bridge. Links go to the browser. */
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            if (request.url.host == HOST) return false
            open(::startActivity, Intent(Intent.ACTION_VIEW, request.url))
            return true
        }

        /** Android took the page's memory back. Everything is stored, so it can just start again. */
        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            val now = SystemClock.elapsedRealtime()
            if (detail.didCrash() && now - app.crashedAt < SOON) broken() else recreate()
            if (detail.didCrash()) app.crashedAt = now
            return true
        }
    }

    private inner class Chrome : WebChromeClient() {
        override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
            chosen?.onReceiveValue(null)
            chosen = callback
            open(choose::launch, params.createIntent())
            return true
        }
    }
}
