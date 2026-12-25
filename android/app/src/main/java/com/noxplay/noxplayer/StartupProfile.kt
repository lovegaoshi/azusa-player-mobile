package com.noxplay.noxplayer

import android.os.SystemClock
import android.util.Log

/** One recorded cold-start bench mark. [relMs] is relative to the first mark. */
data class StartupMark(
    val event: String,
    val relMs: Long,
    val elapsedMs: Long,
    val wallMs: Long
)

/**
 * Cold-start timeline markers, native side. Marks are kept in memory here
 * (process-wide, so MainApplication marks recorded before any Activity exists
 * are retained) and mirrored to logcat. JS reads them via
 * NativeNoxModule.getStartupMarks().
 *
 * Every log line is `+<ms>ms <event>` relative to the first mark
 * (MainApplication.onCreate), plus monotonic elapsedRealtime and wall clock
 * so native lines can be merged with the JS-side [APM_STARTUP] lines.
 * Uses android.util.Log directly: no Timber tree is planted in this app, so
 * Timber calls would be dropped. Read with: adb logcat -s APM_STARTUP:I
 */
object StartupProfile {
    @Volatile private var originMs = -1L
    private val seen = mutableSetOf<String>()
    private val storedMarks = mutableListOf<StartupMark>()

    @Synchronized
    private fun origin(): Long {
        if (originMs < 0L) originMs = SystemClock.elapsedRealtime()
        return originMs
    }

    fun mark(event: String) {
        val now = SystemClock.elapsedRealtime()
        val relMs = now - origin()
        val wallMs = System.currentTimeMillis()
        synchronized(storedMarks) {
            storedMarks.add(StartupMark(event, relMs, now, wallMs))
        }
        Log.i(
            TAG,
            "[APM_STARTUP] +${relMs}ms $event elapsed=$now wall=$wallMs"
        )
    }

    fun markOnce(event: String) {
        synchronized(seen) {
            if (!seen.add(event)) return
        }
        mark(event)
    }

    /** Snapshot of all marks recorded so far, in recording order. */
    fun getMarks(): List<StartupMark> = synchronized(storedMarks) {
        storedMarks.toList()
    }

    const val TAG = "APM_STARTUP"
}
