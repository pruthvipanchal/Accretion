// The watch app's one screen: the ring, and in its middle the one thing you
// turned to. What it says and does comes from core/Wrist.kt. The sizes are
// those of the web app's Wristwatch.tsx.
package app.accretion.wear

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Canvas
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.asComposePath
import androidx.compose.ui.graphics.drawscope.CanvasDrawScope
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Fill
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.isTraversalGroup
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.onLongClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.traversalIndex
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.LineBreak
import androidx.compose.ui.text.style.LineHeightStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import androidx.core.graphics.toColorInt
import androidx.wear.compose.foundation.BasicSwipeToDismissBox
import app.accretion.common.drawings
import app.accretion.core.COUNT
import app.accretion.core.Face
import app.accretion.core.Input
import app.accretion.core.MOOD
import app.accretion.core.Screen
import app.accretion.core.lineOf
import app.accretion.core.pointAt
import app.accretion.core.screenOf
import app.accretion.core.step
import kotlin.math.roundToInt

private val Sofia = FontFamily(Font(R.font.sofia_sans_semibold, FontWeight.SemiBold), Font(R.font.sofia_sans_extrabold, FontWeight.ExtraBold))
private val Quiet = Color(0xFFA3A6AC)
private val Raised = Color(0xFF2A2B30)
private val Ink = Color(0xFF0B0B0D)
private val MoodPink = Color(0xFFF37FC4)
private val Settle = CubicBezierEasing(0.2f, 0.8f, 0.2f, 1f)

/** What one of the ring's units comes to on this watch. */
private val LocalUnit = compositionLocalOf { 1.dp }
private val Number.u: Dp @Composable get() = LocalUnit.current * toFloat()

/** Text in units. It grows with the wearer's font size, as far as the ring has room. */
private val Number.text: TextUnit
    @Composable get() = with(LocalDensity.current) { (LocalUnit.current * toFloat() * fontScale.coerceIn(0.9f, 1.12f)).toSp() }

@Composable
fun WatchScreen(view: View, onInput: (Input) -> Unit, onLeave: () -> Unit, time: (minute: Int) -> String) {
    val busy = view is View.On && view.wrist.busy
    BackHandler(busy) { onInput(Input.Back) }
    BasicSwipeToDismissBox(onDismissed = { if (busy) onInput(Input.Back) else onLeave() }) { behind ->
        BoxWithConstraints(Modifier.fillMaxSize().background(Color.Black)) {
            CompositionLocalProvider(LocalUnit provides minOf(maxWidth, maxHeight) / BOX) {
                when {
                    // Under a question or a number is the habit it is about, and under that the watch face.
                    behind -> if (busy) Dial(view.copy(wrist = step(view.wrist, Input.Back, view.scene).wrist), {}, time)
                    view is View.On -> Dial(view, onInput, time)
                    view == View.Outdated -> Notice("Update Accretion on this watch", "Your phone has a newer version")
                    else -> Notice("Open Accretion on your phone", "Your habits come over by themselves")
                }
            }
        }
    }
}

@Composable
private fun Notice(title: String, text: String) {
    Column(Modifier.fillMaxSize().padding(horizontal = 26.u), Arrangement.spacedBy(5.u, Alignment.CenterVertically), Alignment.CenterHorizontally) {
        Image(painterResource(app.accretion.common.R.drawable.logo), null, Modifier.size(56.u))
        Words(title, 17, FontWeight.ExtraBold, lines = 3)
        Words(text, 13.5, color = Quiet, lines = 3)
    }
}

@Composable
private fun Dial(view: View.On, onInput: (Input) -> Unit, time: (Int) -> String) {
    val (wrist, scene) = view
    val screen = screenOf(wrist, scene)
    val chosen = scene.faces.find { it.habit.id == wrist.at }
    val color = chosen?.let { Color(it.habit.color.toColorInt()) }
    val pieces = piecesOf(scene.faces, wrist.at, screen.progress, icons = screen.options == null, undo = screen.undo)
    val free = screen.progress == null && screen.options == null

    Box(Modifier.fillMaxSize().touch(if (free && !wrist.busy) pieces else emptyList(), wrist.at, active = screen.options == null, onInput)) {
        Ring(pieces)
        if (free) scene.faces.forEachIndexed { i, face -> Spoken(face, pieces[i].mid, face == chosen, onInput) }
        key(wrist.at) { Middle(screen, chosen, color ?: Quiet, if (wrist.at == COUNT) time(scene.moment.minute) else null, wrist.at == MOOD, onInput) }
        screen.options?.let { options ->
            Column(Modifier.align(Alignment.TopCenter).padding(top = (BOX * 0.41f).u), Arrangement.spacedBy(5.u)) {
                options.forEachIndexed { i, option ->
                    Pill(option.text, 130, 39, 15, if (option.focus) color ?: MoodPink else Raised, if (option.focus) Ink else Color.White) { onInput(Input.Choose(i)) }
                }
            }
        }
        if (screen.undo) {
            // Small to look at, but not to hit.
            Box(Modifier.align(Alignment.BottomCenter).padding(bottom = 14.u).clickable(null, null) { onInput(Input.TakeBack) }.padding(horizontal = 14.u, vertical = 11.u)) {
                Pill("Undo", 62, 27, 13, Raised, Color.White)
            }
        }
    }
}

/** A tap on the ring turns to that habit, and one in the middle is about the chosen one. */
@Composable
private fun Modifier.touch(pieces: List<Piece>, at: String, active: Boolean, onInput: (Input) -> Unit): Modifier {
    val unit = with(LocalDensity.current) { LocalUnit.current.toPx() }
    val now by rememberUpdatedState(Triple(pieces, at, active))
    val send by rememberUpdatedState(onInput)
    return pointerInput(unit) {
        fun hit(at: Offset) = pieceAt(now.first, (at.x - size.width / 2) / unit, (at.y - size.height / 2) / unit)
        detectTapGestures(
            onTap = { where -> if (now.third) send(hit(where)?.let { Input.Pick(it.habit.id) } ?: Input.Tap) },
            onLongPress = { where ->
                val piece = hit(where)
                if (now.third) {
                    if (piece != null && piece.habit.id != now.second) send(Input.Pick(piece.habit.id))
                    send(Input.Hold)
                }
            },
        )
    }
}

@Composable
private fun Ring(target: List<Piece>) {
    val context = LocalContext.current
    val painter = remember { RingPainter(context.drawings) }
    var from by remember { mutableStateOf(target) }
    var to by remember { mutableStateOf(target) }
    val way = remember { Animatable(1f) }
    LaunchedEffect(target) {
        if (target == to) return@LaunchedEffect
        // A timer's ring moves a little every second, which needs no animation.
        val small = target.size == to.size && target.zip(to).all { (a, b) -> a == b.copy(fill = a.fill) && kotlin.math.abs(a.fill - b.fill) < 0.02f }
        from = if (small) target else between(from, to, way.value)
        to = target
        way.snapTo(if (small) 1f else 0f)
        way.animateTo(1f, tween(360, easing = Settle))
    }
    Canvas(Modifier.fillMaxSize()) { painter.draw(drawContext.canvas.nativeCanvas, size.minDimension, between(from, to, way.value)) }
}

/** The icons are drawings, so a screen reader gets places of its own. */
@Composable
private fun BoxScope.Spoken(face: Face, mid: Float, chosen: Boolean, onInput: (Input) -> Unit) {
    val (x, y) = pointAt(mid.toDouble(), 78.0)
    Box(
        Modifier.align(Alignment.Center).offset(x.u, y.u).size(34.u).semantics {
            contentDescription = "${face.habit.name}. ${lineOf(face)}"
            role = Role.Button
            selected = chosen
            onClick("Turn to it") { onInput(Input.Pick(face.habit.id)); true }
        },
    )
}

@Composable
private fun BoxScope.Middle(s: Screen, face: Face?, color: Color, time: String?, mood: Boolean, onInput: (Input) -> Unit) {
    val appear = remember { Animatable(0f) }
    LaunchedEffect(Unit) { appear.animateTo(1f, tween(140)) }
    val asking = s.options != null
    val spoken = listOfNotNull(s.title ?: time, s.word ?: (s.big.orEmpty() + s.small.orEmpty()).ifEmpty { null }, face?.takeIf { s.progress == null && !asking }?.let(::lineOf), s.hint).joinToString(". ")
    Column(
        Modifier
            .align(if (asking) Alignment.TopCenter else Alignment.Center)
            .then(if (asking) Modifier.padding(top = (BOX * 0.14f).u).height((BOX * 0.25f).u) else Modifier.padding(bottom = if (s.undo) 14.u else 0.u))
            .width(136.u)
            .graphicsLayer { alpha = appear.value }
            .semantics { isTraversalGroup = true; traversalIndex = -1f }
            .clearAndSetSemantics {
                contentDescription = spoken
                if (!asking) {
                    role = Role.Button
                    onClick(s.hint) { onInput(Input.Tap); true }
                    if (face != null) onLongClick("More") { onInput(Input.Hold); true }
                }
            },
        Arrangement.spacedBy(3.u, Alignment.CenterVertically),
        Alignment.CenterHorizontally,
    ) {
        (s.title ?: time)?.let { Words(it, 14.5, lines = 2, modifier = Modifier.width(112.u)) }
        s.mood?.let { MoodFace(it) }
        if (s.allDone) Check()
        s.big?.let { big ->
            val text = buildAnnotatedString {
                append(big)
                s.small?.let { withStyle(SpanStyle(Quiet, 0.52.em, FontWeight.SemiBold, letterSpacing = (-0.02).em)) { append(it) } }
            }
            val size = if (asking) 27 else if (text.length > 6) 31 else 45
            BasicText(text, style = style(size, FontWeight.ExtraBold, if (s.progress != null) color else Color.White, 0.92f, -0.04f), maxLines = 1)
        }
        s.word?.let { Words(it, 24, FontWeight.ExtraBold, height = 1.05f, spacing = -0.02f) }
        s.hint?.let {
            // Between the icons there is room for this much, also with large text.
            val fits = TextAutoSize.StepBased(10.u.let { size -> with(LocalDensity.current) { size.toSp() } }, 13.5.text, 0.25.sp)
            Words(it, 13.5, color = if (mood) MoodPink.takeIf { s.mood != 0 } ?: Quiet else color, modifier = Modifier.widthIn(max = 106.u), fits = fits)
        }
    }
}

@Composable
private fun style(size: Number, weight: FontWeight, color: Color, height: Float = 1.15f, spacing: Float = 0f) = TextStyle(
    color = color,
    fontSize = size.text,
    fontWeight = weight,
    fontFamily = Sofia,
    fontFeatureSettings = "tnum",
    letterSpacing = spacing.em,
    lineHeight = height.em,
    // As in CSS. Otherwise a line is never lower than the font asks for, which is a lot.
    lineHeightStyle = LineHeightStyle(LineHeightStyle.Alignment.Center, LineHeightStyle.Trim.Both, LineHeightStyle.Mode.Tight),
    textAlign = TextAlign.Center,
    lineBreak = LineBreak.Heading,
)

@Composable
private fun Words(
    text: String, size: Number, weight: FontWeight = FontWeight.SemiBold, color: Color = Color.White, height: Float = 1.15f, spacing: Float = 0f,
    lines: Int = 1, modifier: Modifier = Modifier, fits: TextAutoSize? = null,
) = BasicText(text, modifier, style(size, weight, color, height, spacing), maxLines = lines, overflow = TextOverflow.Ellipsis, autoSize = fits)

@Composable
private fun Pill(text: String, width: Int, height: Int, size: Int, color: Color, ink: Color, onClick: (() -> Unit)? = null) = Box(
    Modifier.size(width.u, height.u).clip(CircleShape).background(color).then(if (onClick != null) Modifier.clickable(role = Role.Button, onClick = onClick) else Modifier),
    Alignment.Center,
) { Words(text, size, color = ink) }

/** Drawn once and kept as a picture: a graphics chip may leave the edges of small paths jagged. */
@Composable
private fun Drawing(side: Int, modifier: Modifier = Modifier, draw: DrawScope.() -> Unit) = Spacer(
    modifier.size(side.u).drawWithCache {
        val picture = ImageBitmap(size.width.roundToInt(), size.height.roundToInt())
        CanvasDrawScope().draw(this, layoutDirection, Canvas(picture), size, draw)
        onDrawBehind { drawImage(picture) }
    },
)

/** The same five faces as in the web app. One that isn't rated yet is an outline. */
@Composable
private fun MoodFace(mood: Int) {
    val drawings = LocalContext.current.drawings
    val mouth = remember(mood) { drawings.path("mood-${if (mood == 0) 4 else mood}").asComposePath() }
    val rated = mood > 0
    val ink = if (rated) Color(0xFF2B0A1D) else Color.White
    Drawing(50) {
        scale(size.minDimension / 32, Offset.Zero) {
            if (rated) drawCircle(MoodPink, 14.95f, Offset(16f, 16f)) else drawCircle(Color(0xFF5E6066), 14.2f, Offset(16f, 16f), style = Stroke(1.5f))
            drawCircle(ink, 1.75f, Offset(11.4f, 13.2f))
            drawCircle(ink, 1.75f, Offset(20.6f, 13.2f))
            if (mood == 5) drawPath(mouth, ink, style = Fill)
            drawPath(mouth, ink, style = Stroke(2.1f, cap = StrokeCap.Round, join = StrokeJoin.Round))
        }
    }
}

@Composable
private fun Check() {
    val pop = remember { Animatable(0.6f) }
    LaunchedEffect(Unit) { pop.animateTo(1f, tween(420, easing = Settle)) }
    Drawing(56, Modifier.graphicsLayer { scaleX = pop.value; scaleY = pop.value }) {
        val path = androidx.compose.ui.graphics.Path().apply { moveTo(20f, 6f); lineTo(9f, 17f); lineTo(4f, 12f) }
        scale(size.minDimension / 24, Offset.Zero) { drawPath(path, Color.White, style = Stroke(3.2f, cap = StrokeCap.Round, join = StrokeJoin.Round)) }
    }
}
