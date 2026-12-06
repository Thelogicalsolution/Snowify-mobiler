package com.snowifymobile

import android.app.ActivityManager
import android.app.ApplicationExitInfo
import android.content.Context
import android.os.Build
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

// Writes crash reports to a file so the app can show them on the next start.
object CrashLog {
    private const val PENDING_FILE = "crash_pending.txt"
    private const val SEEN_FILE = "crash_exit_seen.txt"
    private const val MAX_FILE_CHARS = 80000
    private const val MAX_TRACE_CHARS = 8000

    fun install(context: Context) {
        val app = context.applicationContext
        val previous = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, error ->
            try {
                var trace = error.stackTraceToString()
                if (trace.length > MAX_TRACE_CHARS) trace = trace.substring(0, MAX_TRACE_CHARS)
                var phoneLog = ""
                try {
                    phoneLog = LogcatReader.read(250, 24000, 1500L)
                } catch (t: Throwable) {
                    phoneLog = "(could not read logcat)"
                }
                append(
                    app,
                    "Java exception",
                    "${error.javaClass.name}: ${error.message}",
                    thread.name,
                    System.currentTimeMillis(),
                    trace + "\n--- Phone log (logcat, this app's lines) ---\n" + phoneLog,
                )
            } catch (t: Throwable) {
                // never let the crash log cause a second crash
            }
            previous?.uncaughtException(thread, error)
        }
        try {
            checkExitReasons(app)
        } catch (t: Throwable) {
            // this is only extra information
        }
    }

    private fun append(
        ctx: Context,
        type: String,
        summary: String,
        thread: String,
        timeMillis: Long,
        details: String,
    ) {
        val time = SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US).format(Date(timeMillis))
        val block = StringBuilder()
        block.append("=== CRASH REPORT ===\n")
        block.append("Summary: ").append(summary.replace('\n', ' ')).append('\n')
        block.append("Type: ").append(type).append('\n')
        block.append("Time: ").append(time).append('\n')
        block.append("Thread: ").append(thread).append('\n')
        block.append(
            "Device: ${Build.MANUFACTURER} ${Build.MODEL}, Android ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT})\n\n"
        )
        block.append(details).append("\n\n")
        val file = File(ctx.filesDir, PENDING_FILE)
        var old = ""
        try {
            if (file.exists()) old = file.readText()
        } catch (e: Exception) {
            // start a fresh file
        }
        var all = old + block.toString()
        if (all.length > MAX_FILE_CHARS) all = all.substring(all.length - MAX_FILE_CHARS)
        file.writeText(all)
    }

    // Android 11+ keeps a short history of why the app's processes ended.
    private fun checkExitReasons(ctx: Context) {
        if (Build.VERSION.SDK_INT < 30) return
        val am = ctx.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
        val exits = am.getHistoricalProcessExitReasons(ctx.packageName, 0, 8)
        val seenFile = File(ctx.filesDir, SEEN_FILE)
        val firstRun = !seenFile.exists()
        val lastSeen = try {
            seenFile.readText().trim().toLong()
        } catch (e: Exception) {
            0L
        }
        var newest = lastSeen
        for (info in exits.sortedBy { it.timestamp }) {
            if (info.timestamp > newest) newest = info.timestamp
            if (firstRun || info.timestamp <= lastSeen) continue
            val importance = info.importance
            val worthReporting = when (info.reason) {
                ApplicationExitInfo.REASON_CRASH_NATIVE,
                ApplicationExitInfo.REASON_ANR,
                ApplicationExitInfo.REASON_INITIALIZATION_FAILURE,
                ApplicationExitInfo.REASON_EXCESSIVE_RESOURCE_USAGE -> true
                ApplicationExitInfo.REASON_SIGNALED,
                ApplicationExitInfo.REASON_LOW_MEMORY ->
                    importance <= ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND_SERVICE
                else -> false
            }
            if (!worthReporting) continue
            val name = reasonName(info.reason)
            val details =
                "Android exit reason: $name\n" +
                    "Description: ${info.description ?: "none"}\n" +
                    "Exit status or signal: ${info.status}\n" +
                    "Process importance when it ended: $importance (100 = foreground, 125 = foreground service, 400+ = cached)\n" +
                    hintFor(info.reason)
            append(ctx, "Android process exit", "Android reports: $name", "-", info.timestamp, details)
        }
        if (firstRun || newest > lastSeen) seenFile.writeText(newest.toString())
    }

    private fun reasonName(reason: Int): String = when (reason) {
        ApplicationExitInfo.REASON_CRASH_NATIVE -> "native crash"
        ApplicationExitInfo.REASON_ANR -> "app not responding (ANR)"
        ApplicationExitInfo.REASON_INITIALIZATION_FAILURE -> "failed to start"
        ApplicationExitInfo.REASON_EXCESSIVE_RESOURCE_USAGE -> "excessive resource usage"
        ApplicationExitInfo.REASON_SIGNALED -> "killed by a signal"
        ApplicationExitInfo.REASON_LOW_MEMORY -> "killed for low memory"
        else -> "reason code $reason"
    }

    private fun hintFor(reason: Int): String = when (reason) {
        ApplicationExitInfo.REASON_SIGNALED,
        ApplicationExitInfo.REASON_LOW_MEMORY ->
            "The system ended the app while it was in use or running playback/downloads. " +
                "Phone makers' battery managers can do this (Xiaomi/HyperOS in particular). " +
                "Check Battery > No restrictions and Autostart for Snowify."
        ApplicationExitInfo.REASON_ANR -> "The app stopped responding for too long."
        ApplicationExitInfo.REASON_CRASH_NATIVE -> "A native library crashed, so there is no Java stack trace."
        else -> ""
    }
}