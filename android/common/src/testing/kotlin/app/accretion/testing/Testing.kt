// What the tests of all three Android modules share.
package app.accretion.testing

import app.accretion.common.Link
import app.accretion.common.Peer
import app.accretion.core.Known
import app.accretion.core.Log
import app.accretion.core.Plan
import app.accretion.core.wire
import java.io.File
import java.time.LocalDateTime
import java.time.ZoneId

/** The sample's habits on Wednesday, 15 October 2025: 3 of 6 done, 5 of 8 glasses. */
val samplePlan: Plan by lazy { wire.decodeFromString(File(System.getProperty("plan")!!).readText()) }

fun at(time: String): Long = LocalDateTime.parse(if ('T' in time) time else "2025-10-15T$time").atZone(ZoneId.systemDefault()).toInstant().toEpochMilli()

/** A link that keeps what it is given, and has nothing to say unless a test puts it there. */
class FakeLink : Link {
    val plans = mutableListOf<Plan>()
    val logs = mutableListOf<Log>()
    var waiting: List<(Known) -> Known> = emptyList()
    var other = Peer()
    /** Whether the service is there to take anything. */
    var works = true
    override var onPeer: () -> Unit = {}

    override suspend fun put(plan: Plan) = works.also { if (it) synchronized(this) { plans += plan } }
    override suspend fun put(log: Log) = works.also { if (it) synchronized(this) { logs += log } }
    override suspend fun read() = waiting
    override suspend fun peer() = other

    fun meet(peer: Peer) {
        other = peer
        onPeer()
    }
}
