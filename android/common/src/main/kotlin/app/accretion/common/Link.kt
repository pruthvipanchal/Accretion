// The way between phone and watch: Android's Wearable Data Layer. Each side
// keeps its document there under a path of its own, and the system brings the
// newest version to the other side whenever the two meet, over Bluetooth or
// Wi-Fi. What the documents mean is explained in web/src/watch/protocol.ts.
package app.accretion.common

import android.content.Context
import android.net.Uri
import android.util.Log as Trace
import app.accretion.core.Known
import app.accretion.core.Log
import app.accretion.core.Plan
import app.accretion.core.wire
import com.google.android.gms.tasks.Tasks
import com.google.android.gms.wearable.CapabilityClient
import com.google.android.gms.wearable.DataClient
import com.google.android.gms.wearable.DataEvent
import com.google.android.gms.wearable.DataEventBuffer
import com.google.android.gms.wearable.DataItem
import com.google.android.gms.wearable.PutDataRequest
import com.google.android.gms.wearable.Wearable
import com.google.android.gms.wearable.WearableListenerService
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runInterruptible
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.SerializationException
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.util.zip.GZIPInputStream
import java.util.zip.GZIPOutputStream

private const val ROOT = "/accretion"
private const val PLAN = "$ROOT/plan"
private const val LOG = "$ROOT/log/"
private const val TAG = "Accretion"

/** What a device sees of the other one. */
data class Peer(
    /** Whether it has the app. */
    val installed: Boolean = false,
    /** Whether it is in reach right now. */
    val connected: Boolean = false,
    val name: String? = null,
)

/** Carries documents between the devices. Tests have one without Google's services. */
interface Link {
    /** False when it didn't get through, so that it is tried again. */
    suspend fun put(plan: Plan): Boolean
    suspend fun put(log: Log): Boolean

    /** Everything that is there, as a way to change what is known. */
    suspend fun read(): List<(Known) -> Known>
    suspend fun peer(): Peer

    /** Called when the other device comes, goes, or gets the app. */
    var onPeer: () -> Unit
}

/** Plans and logs are repetitive, and a document may only take 100 KB. */
internal fun pack(json: String): ByteArray =
    ByteArrayOutputStream().also { out -> GZIPOutputStream(out).use { it.write(json.toByteArray()) } }.toByteArray()

internal fun unpack(bytes: ByteArray): String = GZIPInputStream(bytes.inputStream()).use { it.readBytes().decodeToString() }

/** What a document adds to what is known. Null for one this version can't read. */
internal fun hear(path: String, bytes: ByteArray?): ((Known) -> Known)? = try {
    when {
        bytes == null -> null
        path == PLAN -> wire.decodeFromString<Plan>(unpack(bytes)).let { plan -> { it.hear(plan) } }
        path.startsWith(LOG) -> wire.decodeFromString<Log>(unpack(bytes)).let { log -> { it.hear(log) } }
        else -> null
    }
} catch (e: SerializationException) {
    null.also { Trace.w(TAG, "Unreadable: $path", e) }
} catch (e: IOException) {
    null.also { Trace.w(TAG, "Unreadable: $path", e) }
}

class WearLink(context: Context, private val otherApp: String) : Link {
    private val data = Wearable.getDataClient(context)
    private val capabilities = Wearable.getCapabilityClient(context)
    private val nodes = Wearable.getNodeClient(context)

    override suspend fun put(plan: Plan) = put(PLAN, wire.encodeToString(Plan.serializer(), plan))
    override suspend fun put(log: Log) = put(LOG + log.device, wire.encodeToString(Log.serializer(), log))

    // Urgent: without it, the system may wait for half an hour to save power.
    private suspend fun put(path: String, json: String): Boolean =
        ask { Tasks.await(data.putDataItem(PutDataRequest.create(path).setData(pack(json)).setUrgent())) } != null

    override suspend fun read(): List<(Known) -> Known> = ask {
        val items = Tasks.await(data.getDataItems(Uri.parse("wear:$ROOT"), DataClient.FILTER_PREFIX))
        try {
            items.mapNotNull(::hear)
        } finally {
            items.release()
        }
    }.orEmpty()

    override suspend fun peer(): Peer = ask {
        val with = Tasks.await(capabilities.getCapability(otherApp, CapabilityClient.FILTER_ALL)).nodes
        val near = Tasks.await(nodes.connectedNodes)
        val it = with.firstOrNull { app -> near.any { app.id == it.id } } ?: with.firstOrNull() ?: near.firstOrNull()
        Peer(with.isNotEmpty(), near.any { near -> near.id == it?.id }, it?.displayName)
    } ?: Peer()

    override var onPeer: () -> Unit = {}

    init {
        capabilities.addListener({ onPeer() }, otherApp)
    }

    /**
     * A phone without a watch often has no such service, and one with a watch can
     * be in the middle of updating it. The app works without, and tries again
     * with the next change, so nothing that goes wrong here may stop it.
     */
    private suspend fun <T> ask(question: () -> T): T? = try {
        withTimeoutOrNull(8_000) { runInterruptible(Dispatchers.IO, question) }
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        null.also { Trace.i(TAG, "No link: ${e.cause ?: e}") }
    }
}

internal fun hear(item: DataItem) = hear(item.uri.path.orEmpty(), item.data)

class LinkService : WearableListenerService() {
    override fun onDataChanged(events: DataEventBuffer) {
        val news = events.filter { it.type == DataEvent.TYPE_CHANGED }.mapNotNull { hear(it.dataItem) }
        if (news.isNotEmpty()) hub.update { known, _ -> news.fold(known) { k, hear -> hear(k) } }
    }
}
