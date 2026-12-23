package app.accretion.core

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.double
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import org.junit.jupiter.api.DynamicTest
import org.junit.jupiter.api.DynamicTest.dynamicTest
import org.junit.jupiter.api.TestFactory
import java.io.File
import kotlin.math.abs
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** The web app recorded these. The watch must come to the same answers, word for word. */
class FixturesTest {
    private val file = wire.parseToJsonElement(File(System.getProperty("fixtures")).readText()).jsonObject

    private operator fun JsonElement.get(key: String): JsonElement? = jsonObject[key]?.takeIf { it !is JsonNull }
    private fun JsonElement.text(key: String) = this[key]?.jsonPrimitive?.content
    private fun JsonElement.int(key: String) = this[key]?.jsonPrimitive?.int
    private fun JsonElement.double(key: String) = this[key]?.jsonPrimitive?.double
    private fun JsonElement.list(key: String) = this[key]?.jsonArray ?: JsonArray(emptyList())
    private inline fun <reified T> JsonElement.read(key: String): T = wire.decodeFromJsonElement(getValue(key))
    private fun JsonElement.getValue(key: String) = checkNotNull(this[key]) { "no $key" }
    private fun JsonElement.moment() = Moment(getValue("now").jsonPrimitive.long, text("date")!!, int("minute")!!)

    private fun near(expected: Double?, actual: Double?, what: String) =
        if (expected == null || actual == null) assertEquals(expected, actual, what) else assertTrue(abs(expected - actual) < 1e-9, "$what: expected $expected, got $actual")

    @TestFactory
    fun days(): List<DynamicTest> = file.list("days").flatMap { case ->
        case.list("expect").map { expect ->
            dynamicTest("${case.text("name")}, ${expect.text("day")}") {
                val plan = case.read<Plan>("plan")
                val logs = case.read<List<Log>>("logs").take(expect.int("read")!!)
                val day = parseDay(expect.text("day")!!)
                val faces = facesOn(plan, logs, day)

                assertEquals(expect.list("faces").map { it.text("id") }, faces.map { it.habit.id })
                for ((want, got) in expect.list("faces") zip faces) {
                    val name = got.habit.name
                    assertEquals(want.text("status"), got.status.name.lowercase(), "$name status")
                    near(want.double("value"), got.value, "$name value")
                    near(want.double("progress"), got.progress, "$name progress")
                    assertEquals(want["goal"]?.let { Goal(it.int("hits")!!, it.int("of")!!) }, got.goal, "$name goal")
                    assertEquals(want.getValue("over").jsonPrimitive.boolean, got.over, "$name over")
                    assertEquals(want.int("streak"), got.streak, "$name streak")
                    assertEquals(want.text("line"), lineOf(got), "$name line")
                }
                assertEquals(expect.int("mood"), moodOn(plan, logs, day))
                assertEquals(expect.getValue("count").let { Count(it.int("done")!!, it.int("due")!!) }, countOf(faces))
                // Each side of noon and of five o'clock, where the part of the day changes.
                assertEquals(expect.read<List<String?>>("next"), listOf(719, 720, 1019, 1020).map { nextOpen(faces, it)?.habit?.id })
            }
        }
    }

    private fun input(x: JsonElement): Input = if (x is JsonPrimitive) {
        when (x.content) {
            "tap" -> Input.Tap
            "hold" -> Input.Hold
            "back" -> Input.Back
            "undo" -> Input.TakeBack
            "tick" -> Input.Tick
            else -> error("unknown input $x")
        }
    } else {
        x.int("turn")?.let(Input::Turn) ?: x.int("choose")?.let(Input::Choose) ?: Input.Pick(x.text("pick")!!)
    }

    private fun check(want: JsonElement, got: Screen, where: String) {
        assertEquals(want.text("title"), got.title, "$where title")
        assertEquals(want.text("big"), got.big, "$where big")
        assertEquals(want.text("small"), got.small, "$where small")
        assertEquals(want.text("word"), got.word, "$where word")
        assertEquals(want.text("hint"), got.hint, "$where hint")
        assertEquals(want["options"]?.jsonArray?.map { Button(it.text("text")!!, it.getValue("focus").jsonPrimitive.boolean) }, got.options, "$where options")
        assertEquals(want["undo"] != null, got.undo, "$where undo")
        assertEquals(want.int("mood"), got.mood, "$where mood")
        assertEquals(want["allDone"] != null, got.allDone, "$where allDone")
        near(want.double("progress"), got.progress, "$where progress")
        val known = setOf("title", "big", "small", "word", "hint", "options", "undo", "mood", "allDone", "progress")
        assertTrue(known.containsAll((want as JsonObject).keys), "$where has something new: ${want.keys - known}")
    }

    @TestFactory
    fun sessions(): List<DynamicTest> = file.list("sessions").map { case ->
        dynamicTest(case.text("name")!!) {
            val start = case.getValue("start")
            var memory = Memory("w").hear(start.read("plan"))
            fun scene(moment: Moment) = sceneOf(memory.plan!!, listOf(memory.log), moment)

            var wrist = openWrist(scene(start.moment()))
            assertEquals(start.text("at"), wrist.at)
            check(start.getValue("screen"), screenOf(wrist, scene(start.moment())), "start")

            case.list("steps").forEachIndexed { i, s ->
                val where = "step $i ${s["input"]}"
                val moment = s.moment()
                if (s["plan"] != null) memory = memory.hear(s.read("plan"))
                val out = step(wrist, input(s.getValue("input")), scene(moment))
                val before = memory.last
                wrist = out.wrist
                memory = memory.write(out.acts, moment)

                assertEquals(s.text("feel"), out.feel?.name?.lowercase(), "$where feel")
                assertEquals(s.text("at"), wrist.at, "$where at")
                assertEquals(s["wrote"]?.let { wire.decodeFromJsonElement<List<LogItem>>(it) }.orEmpty(), memory.items.filter { it.n > before }, "$where wrote")
                assertEquals(s.int("waiting"), memory.items.size, "$where waiting")
                check(s.getValue("screen"), screenOf(wrist, scene(moment)), where)
            }
            assertEquals(case.getValue("log"), wire.encodeToJsonElement(Log.serializer(), memory.log).inTheSameOrder(case.getValue("log")))
            assertEquals(case.int("last"), memory.last)
        }
    }

    /** What the watch sends must read the same to the phone: 1.0 and 1 are one number in JavaScript. */
    private fun JsonElement.inTheSameOrder(like: JsonElement): JsonElement = when {
        this is JsonObject && like is JsonObject -> JsonObject(mapValues { (k, v) -> like.jsonObject[k]?.let { v.inTheSameOrder(it) } ?: v })
        this is JsonArray && like is JsonArray && size == like.size -> JsonArray(zip(like) { a, b -> a.inTheSameOrder(b) })
        this is JsonPrimitive && like is JsonPrimitive && !isString && !like.isString && content.toDouble() == like.content.toDouble() -> like
        else -> this
    }

    @TestFactory
    fun rings(): List<DynamicTest> = file.list("rings").map { case ->
        dynamicTest("${case.int("n")} pieces") {
            val stroke = case.double("stroke")!!
            val radius = case.double("radius")!!
            val ring = split(case.int("n")!!, radius, stroke, case.double("gap")!!)
            near(case.double("drawn"), ring.stroke, "stroke")
            assertEquals(case.list("arcs").size, ring.arcs.size)
            for ((want, got) in case.list("arcs") zip ring.arcs) {
                near(want.double("from"), got.from, "from")
                near(want.double("to"), got.to, "to")
                near(want.double("mid"), got.mid, "mid")
            }
            for (d in case.list("dots")) {
                val got = dotsOn(d.int("of")!!, ring.arcs[0], radius, stroke)
                near(d["on"]?.double("r"), got?.r, "dot size")
                d["on"]?.list("mids")?.forEachIndexed { i, x -> near(x.jsonPrimitive.double, got?.mids?.get(i), "dot $i") }
            }
        }
    }
}
