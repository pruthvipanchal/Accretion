package app.accretion.wear

import android.app.AlarmManager
import androidx.core.content.getSystemService
import androidx.test.core.app.ApplicationProvider.getApplicationContext
import androidx.wear.protolayout.ActionBuilders.LaunchAction
import androidx.wear.protolayout.ActionBuilders.LoadAction
import androidx.wear.protolayout.LayoutElementBuilders.Box
import androidx.wear.protolayout.LayoutElementBuilders.Column
import androidx.wear.protolayout.LayoutElementBuilders.LayoutElement
import androidx.wear.protolayout.LayoutElementBuilders.SpanText
import androidx.wear.protolayout.LayoutElementBuilders.Spannable
import androidx.wear.protolayout.LayoutElementBuilders.Text
import androidx.wear.protolayout.ModifiersBuilders.Clickable
import androidx.wear.watchface.complications.data.ComplicationType
import androidx.wear.watchface.complications.data.LongTextComplicationData
import androidx.wear.watchface.complications.data.RangedValueComplicationData
import androidx.wear.watchface.complications.data.ShortTextComplicationData
import androidx.wear.watchface.complications.data.SmallImageComplicationData
import app.accretion.core.Act
import app.accretion.core.Do
import app.accretion.core.stamp
import app.accretion.core.stampOf
import app.accretion.core.parseDay
import app.accretion.testing.at
import app.accretion.testing.samplePlan
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** The tile and the watch face. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36], qualifiers = GALAXY, application = TestApp::class)
class GlancesTest {
    private val app = getApplicationContext<TestApp>()
    private val tile by lazy { Robolectric.setupService(HabitTile::class.java) }

    /** The tile after a tap on something, or as it first shows: its version and what is on it. */
    private fun ask(tapped: String = ""): Pair<String, LayoutElement> =
        tile.tile(tapped).let { it.resourcesVersion to it.tileTimeline!!.timelineEntries.single().layout!!.root!! }

    private fun parts(e: LayoutElement): List<LayoutElement> = listOf(e) + when (e) {
        is Box -> e.contents.flatMap(::parts)
        is Column -> e.contents.flatMap(::parts)
        else -> emptyList()
    }

    private fun texts(e: LayoutElement) = parts(e).mapNotNull { part ->
        when (part) {
            is Text -> part.text!!.value
            is Spannable -> part.spans.joinToString("") { (it as SpanText).text!!.value }
            else -> null
        }
    }
    private fun button(e: LayoutElement): Clickable = parts(e).filterIsInstance<Box>().last().modifiers!!.clickable!!

    @Test
    fun `the tile shows the next habit, and its button logs it once`() {
        app.hearPlan()
        val (version, layout) = ask()
        assertEquals(listOf("Drink water", "5/8", "+1 glass"), texts(layout))
        val button = button(layout)
        assertTrue(button.onClick is LoadAction)
        assertEquals("said in full", "Add 1 glass", parts(layout).filterIsInstance<Box>().last().modifiers!!.semantics!!.contentDescription!!.value)

        val (next, after) = ask(button.id)
        assertEquals(listOf("Drink water", "6/8", "+1 glass"), texts(after))
        assertTrue("a new picture", next != version)
        assertEquals("asked again after the same tap", listOf("Drink water", "6/8", "+1 glass"), texts(ask(button.id).second))
        assertEquals(1, app.hub.known.value.memory.items.size)
        assertEquals(listOf("Drink water", "7/8", "+1 glass"), texts(ask(button(after).id).second))
    }

    @Test
    fun `what needs the app opens it`() {
        app.hearPlan()
        app.now = at("14:00")
        val (_, layout) = ask()
        assertEquals(listOf("Practice Spanish", "0/15", "Timer"), texts(layout))
        val open = button(layout).onClick as LaunchAction
        assertEquals(MainActivity::class.java.name, open.androidActivity!!.className)
    }

    @Test
    fun `it has words for the first start, and for a day that is done`() {
        assertEquals(listOf("Open Accretion on your phone", "Open"), texts(ask().second))
        app.hearPlan()
        app.hub.write(*samplePlan.habits.map { Act(Do.REACH, it.id) }.toTypedArray())
        val done = texts(ask().second)
        assertEquals("All done", done.first())
    }

    @Test
    fun `its picture is a real one, as big as the screen`() {
        app.hearPlan()
        val resources = tile.resources("7", 438)
        assertEquals("7", resources.version)
        val image = resources.idToImageMapping.getValue("ring").inlineResource!!
        val png = image.data
        assertArrayEquals(byteArrayOf(0x89.toByte(), 'P'.code.toByte(), 'N'.code.toByte(), 'G'.code.toByte()), png.copyOf(4))
        assertEquals(438 to 438, image.widthPx to image.heightPx)
        assertTrue("small enough to hand over", png.size < 200_000)
        java.io.File("build/pictures").apply { mkdirs() }.resolve("tile-ring.png").writeBytes(png)
    }

    @Test
    fun `the watch face gets every shape it can ask for`() {
        val service = Robolectric.setupService(FaceData::class.java)
        app.hearPlan()
        val glance = glanceAt(app.hub.known.value, app.hub.now())!!
        val range = service.data(ComplicationType.RANGED_VALUE, glance) as RangedValueComplicationData
        assertEquals(Triple(0f, 3f, 6f), Triple(range.min, range.value, range.max))
        assertNotNull(service.data(ComplicationType.SHORT_TEXT, glance) as ShortTextComplicationData)
        assertNotNull(service.data(ComplicationType.LONG_TEXT, glance) as LongTextComplicationData)
        assertNotNull(service.data(ComplicationType.SMALL_IMAGE, glance) as SmallImageComplicationData)
        for (type in listOf(ComplicationType.RANGED_VALUE, ComplicationType.SHORT_TEXT, ComplicationType.LONG_TEXT, ComplicationType.SMALL_IMAGE)) {
            assertEquals(type, service.getPreviewData(type)!!.type)
        }
    }

    @Test
    fun `a day without habits is no reason to stop`() {
        app.hub.update { known, _ -> known.hear(samplePlan.copy(habits = emptyList())) }
        val service = Robolectric.setupService(FaceData::class.java)
        val glance = glanceAt(app.hub.known.value, app.hub.now())!!
        assertEquals(1f, (service.data(ComplicationType.RANGED_VALUE, glance) as RangedValueComplicationData).max)
        assertEquals("Free day", texts(ask().second).first())
    }

    @Suppress("DEPRECATION")
    @Test
    fun `they are drawn anew when another part of the day begins`() {
        val day = parseDay("2025-10-15")
        assertEquals(stampOf(day, 12 * 60), Glances.nextChange(app.hub.now()))
        app.now = at("12:00")
        assertEquals(stampOf(day, 17 * 60), Glances.nextChange(app.hub.now()))
        app.now = at("23:59")
        assertEquals(stampOf(day + 1, 0), Glances.nextChange(app.hub.now()))
        assertTrue(app.hub.now().stamp < stampOf(day + 1, 0))
        app.hearPlan()
        val alarm = shadowOf(app.getSystemService<AlarmManager>()).scheduledAlarms.single { shadowOf(it.operation).savedIntent.component?.className == GlanceReceiver::class.java.name }
        assertEquals(at("2025-10-16T00:00") to AlarmManager.RTC, alarm.triggerAtMs to alarm.type)
    }
}
