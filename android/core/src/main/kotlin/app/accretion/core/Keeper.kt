package app.accretion.core

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.SerializationException
import kotlinx.serialization.Serializable
import java.io.File
import java.io.FileOutputStream
import java.nio.file.Files
import java.nio.file.StandardCopyOption.ATOMIC_MOVE
import java.nio.file.StandardCopyOption.REPLACE_EXISTING

/** Everything a device needs to work by itself. */
@Serializable
data class Known(
    val memory: Memory,
    /** The other devices' logs, by device. */
    val others: Map<String, Log> = emptyMap(),
    val timer: Timer? = null,
    /** How far reminders have been dealt with. */
    val reminded: Stamp = 0,
) {
    val plan get() = memory.plan
    val logs get() = others.values + memory.log

    /** A plan or another device's log from a newer app, which this one could misread. */
    val outdated get() = (plan?.v ?: VERSION) > VERSION

    fun write(acts: List<Act>, moment: Moment) = if (acts.isEmpty()) this else copy(memory = memory.write(acts, moment))

    /**
     * A plan can arrive just after a newer one, and then has nothing to add.
     * One that is much older means that the phone's clock was set back.
     */
    fun hear(plan: Plan): Known {
        val late = (memory.plan?.made ?: 0) - plan.made
        return if (late in 1..60_000) this else copy(memory = memory.hear(plan))
    }

    fun hear(log: Log) = if (log.device == memory.device) this else copy(others = others + (log.device to log))
}

/**
 * Keeps what a device knows in one file, and is the only way to change it, so
 * the app, a tile and an alarm can't undo each other's work.
 */
class Keeper(private val file: File, private val newDevice: () -> String) {
    private val state = MutableStateFlow(load())
    val known: StateFlow<Known> = state.asStateFlow()

    /** Changes what is known. It is on disk before this returns. */
    @Synchronized
    fun update(change: (Known) -> Known): Known {
        val next = change(state.value)
        if (next != state.value) {
            save(next)
            state.value = next
        }
        return next
    }

    private fun load(): Known {
        val text = try {
            if (file.exists()) file.readText() else null
        } catch (_: java.io.IOException) {
            null
        }
        val old = try {
            text?.let { wire.decodeFromString<Known>(it) }
        } catch (_: SerializationException) {
            null
        }
        // The phone knows devices by their number, so a new one is kept right away.
        return old ?: Known(Memory(newDevice())).also(::save)
    }

    private fun save(known: Known) {
        file.absoluteFile.parentFile?.mkdirs()
        val next = File("${file.path}.new")
        FileOutputStream(next).use {
            it.write(wire.encodeToString(Known.serializer(), known).toByteArray())
            it.fd.sync()
        }
        Files.move(next.toPath(), file.toPath(), ATOMIC_MOVE, REPLACE_EXISTING)
    }
}
