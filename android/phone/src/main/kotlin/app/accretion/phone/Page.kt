// The web app inside the phone app, from the phone app's own files.
package app.accretion.phone

import android.content.res.AssetManager
import android.webkit.WebResourceResponse
import java.io.FileNotFoundException

/** The address the page believes it is at. Nothing on the internet answers there, and the server knows it. */
const val HOST = "appassets.androidplatform.net"
const val HOME = "https://$HOST/"

private val TYPES = mapOf(
    "html" to "text/html", "js" to "text/javascript", "css" to "text/css", "json" to "application/json", "webmanifest" to "application/manifest+json",
    "svg" to "image/svg+xml", "png" to "image/png", "ico" to "image/x-icon", "woff2" to "font/woff2",
)

/** Answers for the page's own address: a file, or the app itself for the addresses it makes up, like /habits. */
class PageFiles(private val assets: AssetManager) {
    fun answer(path: String): WebResourceResponse {
        val file = path.trimStart('/').ifEmpty { "index.html" }
        val name = if ('.' in file.substringAfterLast('/')) file else "index.html"
        return try {
            val type = TYPES[name.substringAfterLast('.')] ?: "application/octet-stream"
            WebResourceResponse(type, "utf-8".takeIf { type.startsWith("text") || type.startsWith("application") }, assets.open("page/$name"))
        } catch (_: FileNotFoundException) {
            WebResourceResponse("text/plain", "utf-8", 404, "Not Found", emptyMap(), "".byteInputStream())
        }
    }
}
