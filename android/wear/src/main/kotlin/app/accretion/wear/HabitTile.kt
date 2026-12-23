// The tile: the ring, and the next habit with a button that logs it on the
// spot. Android draws tiles itself, from a description and a picture.
package app.accretion.wear

import android.graphics.Bitmap
import androidx.concurrent.futures.CallbackToFutureAdapter
import androidx.core.graphics.toColorInt
import androidx.wear.protolayout.ActionBuilders
import androidx.wear.protolayout.ActionBuilders.LaunchAction
import androidx.wear.protolayout.ActionBuilders.LoadAction
import androidx.wear.protolayout.ColorBuilders.argb
import androidx.wear.protolayout.DimensionBuilders.dp
import androidx.wear.protolayout.DimensionBuilders.expand
import androidx.wear.protolayout.DimensionBuilders.sp
import androidx.wear.protolayout.DimensionBuilders.wrap
import androidx.wear.protolayout.LayoutElementBuilders.Box
import androidx.wear.protolayout.LayoutElementBuilders.Column
import androidx.wear.protolayout.LayoutElementBuilders.FONT_WEIGHT_BOLD
import androidx.wear.protolayout.LayoutElementBuilders.FONT_WEIGHT_MEDIUM
import androidx.wear.protolayout.LayoutElementBuilders.FontStyle
import androidx.wear.protolayout.LayoutElementBuilders.Image
import androidx.wear.protolayout.LayoutElementBuilders.LayoutElement
import androidx.wear.protolayout.LayoutElementBuilders.Spacer
import androidx.wear.protolayout.LayoutElementBuilders.TEXT_OVERFLOW_ELLIPSIZE
import androidx.wear.protolayout.LayoutElementBuilders.Text
import androidx.wear.protolayout.ModifiersBuilders.Background
import androidx.wear.protolayout.ModifiersBuilders.Clickable
import androidx.wear.protolayout.ModifiersBuilders.Corner
import androidx.wear.protolayout.ModifiersBuilders.Modifiers
import androidx.wear.protolayout.ModifiersBuilders.Padding
import androidx.wear.protolayout.ModifiersBuilders.Semantics
import androidx.wear.protolayout.ResourceBuilders.ImageResource
import androidx.wear.protolayout.ResourceBuilders.InlineImageResource
import androidx.wear.protolayout.ResourceBuilders.Resources
import androidx.wear.protolayout.TimelineBuilders.Timeline
import androidx.wear.protolayout.TypeBuilders.StringProp
import androidx.wear.tiles.RequestBuilders.ResourcesRequest
import androidx.wear.tiles.RequestBuilders.TileRequest
import androidx.wear.tiles.TileBuilders.Tile
import androidx.wear.tiles.TileService
import app.accretion.common.HABIT
import app.accretion.common.INK
import app.accretion.common.drawings
import app.accretion.common.hub
import app.accretion.core.COUNT
import app.accretion.core.Known
import app.accretion.core.Screen
import app.accretion.core.Wrist
import app.accretion.core.quickReply
import app.accretion.core.sceneOf
import app.accretion.core.screenOf
import com.google.common.util.concurrent.ListenableFuture
import java.io.ByteArrayOutputStream

private const val WHITE = 0xFFFFFFFF.toInt()
private const val QUIET = 0xFFA3A6AC.toInt()
private const val RAISED = 0xFF2A2B30.toInt()

class HabitTile : TileService() {
    override fun onTileRequest(request: TileRequest) = now { tile(request.currentState.lastClickableId) }

    override fun onTileResourcesRequest(request: ResourcesRequest) = now {
        resources(request.version, request.deviceConfiguration.run { screenWidthDp * screenDensity }.toInt())
    }

    internal fun tile(tapped: String): Tile {
        logIfTapped(tapped)
        val known = hub.known.value
        return Tile.Builder()
            // The picture is asked for again whenever this changes.
            .setResourcesVersion("${known.memory.hashCode()}-${known.others.hashCode()}-${hub.now().date}")
            .setTileTimeline(Timeline.fromLayoutElement(layout(known)))
            .build()
    }

    /** The ring as a picture, for a screen that is [width] pixels wide. */
    internal fun resources(version: String, width: Int): Resources {
        val glance = glanceAt(hub.known.value, hub.now())
        val pieces = glance?.let { piecesOf(it.faces, it.next?.habit?.id) }.orEmpty()
        val pixels = width.coerceIn(192, 640)
        val png = ByteArrayOutputStream().also { RingPainter(drawings).picture(pixels, pieces).compress(Bitmap.CompressFormat.PNG, 100, it) }.toByteArray()
        val image = InlineImageResource.Builder().setData(png).setWidthPx(pixels).setHeightPx(pixels).build()
        return Resources.Builder().setVersion(version).addIdToImageMapping("ring", ImageResource.Builder().setInlineResource(image).build()).build()
    }

    /**
     * The button's id says which habit it logs and how many check-ins there
     * were when it was drawn. Android may ask for the same tile twice after one
     * tap, and by then that number has moved on.
     */
    private fun logIfTapped(id: String) {
        val (count, habit) = id.split(":", limit = 3).takeIf { it.size == 3 && it[0] == "log" }?.drop(1) ?: return
        hub.update { known, now ->
            val plan = known.plan?.takeUnless { known.outdated }
            if (plan == null || known.memory.last.toString() != count) return@update known
            val face = sceneOf(plan, known.logs, now).faces.find { it.habit.id == habit }
            known.write(listOfNotNull(face?.let(::quickReply)?.act), now)
        }
    }

    internal fun layout(known: Known): LayoutElement {
        val plan = known.plan?.takeUnless { known.outdated }
        val glance = plan?.let { glanceAt(known, hub.now()) }
        val next = glance?.next
        val middle = when {
            plan == null || glance == null ->
                column(words(if (known.outdated) "Update Accretion on this watch" else "Open Accretion on your phone", 16f, bold = true, lines = 3), button("Open", RAISED, WHITE, open(null)))
            next == null -> {
                val s = screenOf(Wrist(COUNT), sceneOf(plan, known.logs, hub.now()))
                column(words(s.word ?: (s.big + s.small), 24f, bold = true, lines = 2), words(s.hint ?: "See you tomorrow", 14f, QUIET))
            }
            else -> {
                val s = screenOf(Wrist(next.habit.id), sceneOf(plan, known.logs, hub.now()))
                val reply = quickReply(next)
                val color = next.habit.color.toColorInt()
                val click = if (reply != null) log(known, next.habit.id) else open(next.habit.id)
                column(words(next.habit.name, 15f, lines = 2), big(s), button(reply?.label ?: "Timer", color, INK, click))
            }
        }
        return Box.Builder().setWidth(expand()).setHeight(expand())
            .setModifiers(Modifiers.Builder().setClickable(open(next?.habit?.id)).build())
            .addContent(Image.Builder().setResourceId("ring").setWidth(expand()).setHeight(expand()).build())
            .addContent(middle)
            .build()
    }

    private fun column(vararg parts: LayoutElement?): LayoutElement = Column.Builder().setWidth(dp(124f)).apply {
        parts.filterNotNull().forEachIndexed { i, part ->
            if (i > 0) addContent(Spacer.Builder().setHeight(dp(if (i == parts.lastIndex) 7f else 1f)).build())
            addContent(part)
        }
    }.build()

    private fun big(s: Screen): LayoutElement? = s.big?.let { words(it + s.small.orEmpty(), if (it.length + s.small.orEmpty().length > 6) 26f else 34f, bold = true) }

    private fun words(text: String, size: Float, color: Int = WHITE, bold: Boolean = false, lines: Int = 1): LayoutElement = Text.Builder()
        .setText(text).setMaxLines(lines).setOverflow(TEXT_OVERFLOW_ELLIPSIZE)
        .setFontStyle(FontStyle.Builder().setSize(sp(size)).setColor(argb(color)).setWeight(if (bold) FONT_WEIGHT_BOLD else FONT_WEIGHT_MEDIUM).build())
        .build()

    private fun button(text: String, color: Int, ink: Int, click: Clickable): LayoutElement = Box.Builder().setWidth(wrap()).setHeight(dp(38f))
        .setModifiers(
            Modifiers.Builder().setClickable(click)
                .setBackground(Background.Builder().setColor(argb(color)).setCorner(Corner.Builder().setRadius(dp(19f)).build()).build())
                .setPadding(Padding.Builder().setStart(dp(18f)).setEnd(dp(18f)).build())
                .setSemantics(Semantics.Builder().setContentDescription(StringProp.Builder(text).build()).build())
                .build(),
        )
        .addContent(words(text, 15f, ink, bold = true))
        .build()

    private fun log(known: Known, habit: String) = Clickable.Builder().setId("log:${known.memory.last}:$habit").setOnClick(LoadAction.Builder().build()).build()

    private fun open(habit: String?): Clickable {
        val activity = ActionBuilders.AndroidActivity.Builder().setPackageName(packageName).setClassName(MainActivity::class.java.name)
        if (habit != null) activity.addKeyToExtraMapping(HABIT, ActionBuilders.stringExtra(habit))
        return Clickable.Builder().setId("open").setOnClick(LaunchAction.Builder().setAndroidActivity(activity.build()).build()).build()
    }

    private fun <T : Any> now(answer: () -> T): ListenableFuture<T> = CallbackToFutureAdapter.getFuture { it.set(answer()); "tile" }
}
