package com.snowifymobile

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.uimanager.ViewManager
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

// Reads the app's own lines from the phone's system log (logcat).
object LogcatReader {
    // Errors are always kept; lower levels only for these tags.
    private val KEEP_TAGS = setOf(
        "ReactNativeJS",
        "ReactNative",
        "AndroidRuntime",
        "System.err",
        "DEBUG",
        "libc",
        "m.snowifymobile",
    )

    // Warnings from these tags are startup noise.
    private val NOISE_TAGS = setOf(
        "unknown:ViewManagerPropertyUpdater",
        "unknown:BridgelessReact",
    )

    private fun keep(line: String): Boolean {
        val parts = line.split(' ').filter { it.isNotEmpty() }
        if (parts.size < 6) return true
        val priority = parts[4]
        val tag = parts[5].removeSuffix(":")
        if (priority == "E" || priority == "F") return true
        if (priority == "W") {
            if (tag in NOISE_TAGS) return false
            if (line.contains("Access denied finding property")) return false
            return true
        }
        return tag in KEEP_TAGS
    }

    fun read(lineCount: Int, maxChars: Int, timeoutMs: Long): String {
        val rawCount = (lineCount * 6).coerceAtMost(2000)
        val collected = java.util.Collections.synchronizedList(ArrayList<String>())
        var process: Process? = null
        var timedOut = false
        try {
            process = ProcessBuilder(
                "logcat", "-d", "-v", "threadtime", "-b", "main,system,crash", "-t", rawCount.toString()
            ).redirectErrorStream(true).start()
            val stream = process.inputStream
            val reader = Thread {
                try {
                    stream.bufferedReader().use { r ->
                        var line = r.readLine()
                        while (line != null) {
                            collected.add(line)
                            line = r.readLine()
                        }
                    }
                } catch (e: Exception) {
                    // stopped by destroy() or the stream closed
                }
            }
            reader.start()
            reader.join(timeoutMs)
            timedOut = reader.isAlive
        } catch (e: Exception) {
            collected.add("(could not start logcat: ${e.message})")
        } finally {
            try {
                process?.destroy()
            } catch (e: Exception) {
                // ignore
            }
        }
        val all = synchronized(collected) { ArrayList(collected) }
        if (all.isEmpty()) {
            return "(logcat returned nothing; this phone may not let apps read the system log)"
        }
        val kept = all.filter { keep(it) }
        val shown = if (kept.size > lineCount) kept.subList(kept.size - lineCount, kept.size) else kept
        var body = shown.joinToString("\n")
        if (body.length > maxChars) body = body.substring(body.length - maxChars)
        var text = "(errors, warnings and key tags only: ${shown.size} lines kept out of the last ${all.size})\n" + body
        if (timedOut) text += "\n(reading the log timed out; the newest lines may be missing)"
        return text
    }
}

class SnowifyLogsModule(reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    override fun getName(): String {
        return "SnowifyLogs"
    }

    @ReactMethod
    fun getLogcat(lines: Int, promise: Promise) {
        CoroutineScope(Dispatchers.IO).launch {
            try {
                promise.resolve(LogcatReader.read(lines, 24000, 3000L))
            } catch (e: Exception) {
                promise.reject("LOGCAT_ERROR", e.message, e)
            }
        }
    }
}

class SnowifyLogsPackage : ReactPackage {
    override fun createNativeModules(
        reactContext: ReactApplicationContext
    ): List<NativeModule> {
        return listOf(SnowifyLogsModule(reactContext))
    }

    override fun createViewManagers(
        reactContext: ReactApplicationContext
    ): List<ViewManager<*, *>> {
        return emptyList()
    }
}