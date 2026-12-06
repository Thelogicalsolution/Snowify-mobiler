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
    fun read(lineCount: Int, maxChars: Int, timeoutMs: Long): String {
        val collected = java.util.Collections.synchronizedList(ArrayList<String>())
        var process: Process? = null
        try {
            process = ProcessBuilder(
                "logcat", "-d", "-v", "threadtime", "-b", "main,system,crash", "-t", lineCount.toString()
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
        var text = all.joinToString("\n")
        if (text.length > maxChars) text = text.substring(text.length - maxChars)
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