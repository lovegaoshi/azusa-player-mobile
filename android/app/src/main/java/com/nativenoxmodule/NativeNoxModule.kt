package com.nativenoxmodule

import android.app.ActivityManager
import android.app.ApplicationExitInfo
import android.app.UiModeManager
import android.content.ContentUris
import android.content.Context
import android.content.Context.UI_MODE_SERVICE
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Build
import android.os.Debug
import android.provider.MediaStore
import android.provider.Settings
import androidx.appcompat.app.AppCompatDelegate
import androidx.core.content.FileProvider
import androidx.core.net.toUri
import androidx.core.view.WindowInsetsControllerCompat
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.UiThreadUtil
import com.facebook.react.bridge.WritableArray
import com.facebook.react.bridge.WritableMap
import com.facebook.react.bridge.WritableNativeArray
import com.facebook.react.bridge.WritableNativeMap
import com.nativenoxmodule.dsp.AudioDispatcherFactory
import com.nativenoxmodule.dsp.BUFFER_OVERLAP
import com.nativenoxmodule.dsp.BUFFER_SIZE
import com.nativenoxmodule.dsp.SAMPLE_RATE
import com.nativenoxmodule.dsp.beatEnergy
import com.nativenoxmodule.dsp.beatRoot
import com.noxplay.noxplayer.BuildConfig
import com.noxplay.noxplayer.MainActivity
import com.noxplay.noxplayer.StartupProfile
import com.noxplay.noxplayer.potoken.PoTokenProvider
import com.noxplay.noxplayer.potoken.PoTokenResult
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import timber.log.Timber
import java.io.File

class NativeNoxModule(reactContext: ReactApplicationContext) : NativeNoxModuleSpec(reactContext) {

    override fun getName() = NAME
    private val poTokenProvider = PoTokenProvider(reactContext)

    init {
        // Native modules are constructed during ReactInstance init, before
        // the JS bundle executes — a useful mid-gap marker.
        StartupProfile.markOnce("native_nox_module_constructed")
    }

    private fun getActivity(): MainActivity? {
        return reactApplicationContext.currentActivity as MainActivity?
    }

    private fun beatDispatcher(filePath: String) = AudioDispatcherFactory.fromPipe(
        reactApplicationContext,
        filePath.toUri(), 0.0, 0.0, SAMPLE_RATE, BUFFER_SIZE, BUFFER_OVERLAP
    )

    override fun calcBeatsFromFile(filePath: String, promise: Promise) {
        val dispatcher = beatDispatcher(filePath)
        CoroutineScope(Dispatchers.Default).launch {
            try {
                promise.resolve(Arguments.fromList(beatRoot(dispatcher)))
            } catch (e: Exception) {
                promise.reject(e)
            }
        }
        return
    }

    private val artworkWriteLock = Any()

    override fun getEmbeddedArtwork(filePath: String, destPath: String, promise: Promise) {
        // IO dispatcher: concurrent calls extract in parallel, one
        // MediaMetadataRetriever instance per call.
        CoroutineScope(Dispatchers.IO).launch {
            try {
                val dest = File(destPath)
                if (dest.exists() && dest.length() > 0) {
                    promise.resolve(destPath)
                    return@launch
                }
                val mmr = MediaMetadataRetriever()
                val bytes = try {
                    mmr.setDataSource(filePath.removePrefix("file://"))
                    mmr.embeddedPicture
                } catch (e: Exception) {
                    Timber.tag("NoxFileUtil").d("no embedded picture in $filePath: $e")
                    null
                } finally {
                    mmr.release()
                }
                if (bytes == null) {
                    promise.resolve(null)
                    return@launch
                }
                // parallel calls for the same song must not write dest concurrently
                synchronized(artworkWriteLock) {
                    if (!dest.exists() || dest.length() == 0L) {
                        dest.parentFile?.mkdirs()
                        dest.writeBytes(bytes)
                    }
                }
                promise.resolve(destPath)
            } catch (e: Exception) {
                promise.reject(e)
            }
        }
        return
    }

    override fun calcBeatEnergyFromFile(filePath: String, promise: Promise) {
        val dispatcher = beatDispatcher(filePath)
        CoroutineScope(Dispatchers.Default).launch {
            try {
                val result = beatEnergy(dispatcher)
                val map = Arguments.createMap()
                map.putArray("beats", Arguments.fromList(result.beats))
                map.putArray("energies", Arguments.fromList(result.energies))
                promise.resolve(map)
            } catch (e: Exception) {
                promise.reject(e)
            }
        }
        return
    }

    private fun buildPOTMap(potResults: PoTokenResult?): WritableMap? {

        if (potResults == null) return null
        val results = WritableNativeMap()
        results.putString("visitorData", potResults.visitorData)
        results.putString("playerRequestPoToken", potResults.playerRequestPoToken)
        results.putString("streamingDataPoToken", potResults.streamingDataPoToken)
        return results
    }

    override fun getPOToken(videoId: String): WritableMap? {
        return buildPOTMap(poTokenProvider.getPOToken(videoId))
    }

    override fun getPOTokenVisitor(videoId: String, visitorData: String?): WritableMap? {
        return buildPOTMap(poTokenProvider.getPOToken(videoId, visitorData))
    }

    private fun listMediaDirNative(relativeDir: String, subdir: Boolean, selection: String? = null): WritableArray {
        val results = WritableNativeArray()
        try {
            val query = reactApplicationContext.contentResolver.query(
                MediaStore.Audio.Media.EXTERNAL_CONTENT_URI,
                arrayOf(
                    MediaStore.Audio.Media._ID,
                    MediaStore.Audio.Media.RELATIVE_PATH,
                    MediaStore.Audio.Media.DISPLAY_NAME,
                    MediaStore.Audio.Media.DATA,
                    MediaStore.Audio.Media.TITLE,
                    MediaStore.Audio.Media.ALBUM,
                    MediaStore.Audio.Media.ARTIST,
                    MediaStore.Audio.Media.BITRATE,
                    MediaStore.Audio.Media.DURATION,
                ), selection,null, null)
            query?.use { cursor ->
                val pathColumn = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.RELATIVE_PATH)
                while (cursor.moveToNext()) {
                    val mediaPath = cursor.getString(pathColumn)
                    if (mediaPath == relativeDir || (subdir && mediaPath.startsWith(relativeDir))) {
                        val mediaItem = Arguments.createMap()
                        mediaItem.putString("URI",
                            "content:/" + ContentUris.appendId(
                                Uri.Builder().path(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI.path),
                                cursor.getLong(cursor.getColumnIndexOrThrow(MediaStore.Audio.Media._ID))).build().toString())
                        mediaItem.putString("relativePath",mediaPath)
                        mediaItem.putString("fileName",
                            cursor.getString(cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.DISPLAY_NAME))
                        )
                        mediaItem.putString("realPath",
                            cursor.getString(cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.DATA))
                        )
                        mediaItem.putString("title",
                            cursor.getString(cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.TITLE))
                        )
                        mediaItem.putString("album",
                            cursor.getString(cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.ALBUM))
                        )
                        mediaItem.putString("artist",
                            cursor.getString(cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.ARTIST))
                        )
                        mediaItem.putInt("duration",
                            cursor.getInt(cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.DURATION))
                        )
                        mediaItem.putInt("bitrate",
                            cursor.getInt(cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.BITRATE))
                        )
                        results.pushMap(mediaItem)
                    }
                }
            }
        } catch (e: Exception) {
            Timber.tag("NoxFileUtil").e(e.toString())
        }
        return results
    }

    override fun getUri(uri: String, promise: Promise) {
        CoroutineScope(Dispatchers.Default).launch {
            val isDev = if (BuildConfig.DEBUG) "dev." else ""
            try {
                promise.resolve(FileProvider.getUriForFile(reactApplicationContext,
                    "${BuildConfig.APPLICATION_ID}.${isDev}provider", File(uri)
                ).toString())
            } catch (e: Exception) {
                promise.reject(e)
            }
        }
    }

    override fun listMediaDir(relativeDir: String, subdir: Boolean, promise: Promise) {
        CoroutineScope(Dispatchers.Default).launch {
            try {
                promise.resolve(listMediaDirNative(relativeDir, subdir))
            } catch (e: Exception) {
                promise.reject(e)
            }
        }

    }

    override fun listMediaFileByFName(filename: String, relativeDir: String, promise: Promise) {
        CoroutineScope(Dispatchers.Default).launch {
            try {
                promise.resolve(listMediaDirNative(relativeDir, true,
                    "${MediaStore.Audio.Media.DISPLAY_NAME} IN ('$filename')"))
            } catch (e: Exception) {
                promise.reject(e)
            }
        }
    }

    override fun listMediaFileByID(id: String, promise: Promise) {
        CoroutineScope(Dispatchers.Default).launch {
            try {
                promise.resolve( listMediaDirNative("", true,
                    "${MediaStore.Audio.Media._ID} = $id"))
            } catch (e: Exception) {
                promise.reject(e)
            }
        }
    }

    override fun getStartupMarks(promise: Promise) {
        try {
            val results = WritableNativeArray()
            for (mark in StartupProfile.getMarks()) {
                val map = WritableNativeMap()
                map.putString("event", mark.event)
                map.putDouble("relMs", mark.relMs.toDouble())
                map.putDouble("elapsedMs", mark.elapsedMs.toDouble())
                map.putDouble("wallMs", mark.wallMs.toDouble())
                results.pushMap(map)
            }
            promise.resolve(results)
        } catch (e: Exception) {
            promise.reject(e)
        }
    }

    override fun loadRN() {
        // The JS call that flips loadedRN and lets the system splash dismiss.
        StartupProfile.markOnce("splash_loadRN_called_from_js")
        val activity = getActivity()
        activity?.loadedRN = true
    }

    override fun setresumeOnPause(resumeOnPause: Boolean) {
        val activity = getActivity()
        activity?.resumeOnPause = resumeOnPause
    }

    override fun isRNLoaded(): Boolean {
        val activity = getActivity()
        Timber.tag("APM").d("probing if RN is loaded: ${activity?.loadedRN}")
        return activity?.loadedRN ?: true
    }

    override fun getLastExitCode(): Double {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                val activity = getActivity()
                val am = activity?.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
                return am.getHistoricalProcessExitReasons(
                    BuildConfig.APPLICATION_ID,0,0
                )[0].reason.toDouble()
            }
        } catch (e: Exception) {
            Timber.tag("APMLastExitCode").d(e)
        }
        return 0.0
    }

    override fun getLastExitReason(): Boolean {
        try {
            val activity = getActivity()
            val am = activity?.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                val reason = am.getHistoricalProcessExitReasons(
                    BuildConfig.APPLICATION_ID,0,0
                )[0].reason
                return reason in intArrayOf(
                    ApplicationExitInfo.REASON_USER_REQUESTED,
                    ApplicationExitInfo.REASON_USER_STOPPED,
                    ApplicationExitInfo.REASON_EXIT_SELF,
                    ApplicationExitInfo.REASON_PERMISSION_CHANGE,
                    ApplicationExitInfo.REASON_PACKAGE_UPDATED,
                    ApplicationExitInfo.REASON_EXCESSIVE_RESOURCE_USAGE,
                    ApplicationExitInfo.REASON_LOW_MEMORY,
                    ApplicationExitInfo.REASON_SIGNALED,
                    ApplicationExitInfo.REASON_OTHER,
                    ApplicationExitInfo.REASON_PACKAGE_STATE_CHANGE,
                )
            }
        } catch (_: Exception) {
        }
        return true
    }

    override fun isGestureNavigationMode(): Boolean {
        val context = reactApplicationContext
        return Settings.Secure.getInt(context.contentResolver, "navigation_mode", 0) == 2
    }

    override fun selfDestruct() {
        val activity = getActivity()
        Timber.tag("NoxModule").w("self destructing!!!")
        activity?.finish()
        android.os.Process.killProcess(android.os.Process.myPid())
    }

    override fun setDarkTheme(mode: Double) {
        UiThreadUtil.runOnUiThread {
            val activity = getActivity()
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val ui = activity?.getSystemService(UI_MODE_SERVICE) as UiModeManager?
                ui?.setApplicationNightMode(mode.toInt())
            } else {
                AppCompatDelegate.setDefaultNightMode(mode.toInt())
            }
            // https://github.com/Expensify/App/blob/eeac78afc8062b23a7b532d3370a4917efbbef53/android/app/src/main/java/com/expensify/chat/navbar/NavBarManagerModule.kt#L17
            activity?.window?.let {
                WindowInsetsControllerCompat(it, it.decorView).let { controller ->
                    when (mode) {
                        1.0 -> {
                            controller.isAppearanceLightStatusBars = true
                            controller.isAppearanceLightNavigationBars = true
                        }
                        else -> {
                            controller.isAppearanceLightStatusBars = false
                            controller.isAppearanceLightNavigationBars = false
                        }
                    }
                }
            }

        }
    }

    override fun getRAMUsage(): Double {
        try {
            val memoryInfo = Debug.MemoryInfo()
            Debug.getMemoryInfo(memoryInfo)
            return memoryInfo.totalPss / 1000.0
        } catch (_: Exception) {
            return 0.0
        }
    }

    companion object {
        const val NAME = "NativeNoxModule"
    }
}