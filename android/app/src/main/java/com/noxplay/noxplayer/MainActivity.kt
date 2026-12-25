package com.noxplay.noxplayer

import android.annotation.SuppressLint
import android.app.AlarmManager
import android.app.PendingIntent
import android.app.PictureInPictureParams
import android.content.ComponentCallbacks2
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.res.Configuration
import android.os.Build
import android.os.Bundle
import android.os.Debug
import android.os.SystemClock
import android.util.Rational
import com.facebook.infer.annotation.Assertions
import android.view.View
import android.view.ViewTreeObserver
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import com.doublesymmetry.trackplayer.module.MusicModule
import com.facebook.react.APMActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.ReactApplication
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.bridgelessEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate
import expo.modules.ReactActivityDelegateWrapper
import timber.log.Timber
import androidx.core.content.edit

interface NoxActivity {
    var loadedRN: Boolean
    var resumeOnPause: Boolean
}

class MainActivity(
  override var loadedRN: Boolean = BuildConfig.DEBUG,
  override var resumeOnPause: Boolean = false
) :
    APMActivity(), ComponentCallbacks2, NoxActivity {

    fun emit (tag: String, data: Bundle) {
        getReactContext()?.emitDeviceEvent(tag, Arguments.fromBundle(data))
    }
    private lateinit var volumeListener: APMVolumeListener
    /**
     * for react navigation;
     */
    override fun onCreate(savedInstanceState: Bundle?) {
        StartupProfile.mark("activity_onCreate_start")
        val splashScreen = installSplashScreen()
        super.onCreate(null)
        StartupProfile.markOnce("activity_onCreate_after_super")
        // First time the framework tries to draw the content view (RN root
        // view is already set by the delegate during super.onCreate).
        val profileContent: View = findViewById(android.R.id.content)
        profileContent.viewTreeObserver.addOnPreDrawListener(
            object : ViewTreeObserver.OnPreDrawListener {
                override fun onPreDraw(): Boolean {
                    StartupProfile.markOnce("first_content_predraw_attempt")
                    profileContent.viewTreeObserver.removeOnPreDrawListener(this)
                    return true
                }
            }
        )
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            // Android 12+: the system splash screen stays up until RN is ready,
            // then dismisses itself with the default platform animation.
            // First time the condition goes false is when the system is free
            // to dismiss (it polls this on the next frame). NB: in DEBUG
            // builds loadedRN defaults to true, so this fires immediately
            // and does not reflect real JS load time — profile release.
            splashScreen.setKeepOnScreenCondition {
                val keep = !loadedRN
                if (!keep) StartupProfile.markOnce("splash_system_condition_false")
                keep
            }
        } else {
            // Android 11 and below: hold the first draw so the themed launch
            // window (app icon) stays visible until RN is ready, then draw.
            val content: View = findViewById(android.R.id.content)
            content.viewTreeObserver.addOnPreDrawListener(
                object : ViewTreeObserver.OnPreDrawListener {
                    override fun onPreDraw(): Boolean {
                        return if (loadedRN) {
                            StartupProfile.markOnce("splash_system_condition_false")
                            content.viewTreeObserver.removeOnPreDrawListener(this)
                            true
                        } else {
                            false
                        }
                    }
                }
            )
        }
        volumeListener = APMVolumeListener(::emit)
        registerReceiver(volumeListener, IntentFilter("android.media.VOLUME_CHANGED_ACTION"))
        StartupProfile.markOnce("activity_onCreate_end")
    }

    @SuppressLint("VisibleForTests")
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        try {
            if (intent.action?.contains("android.media.action.MEDIA_PLAY_FROM_SEARCH") == true) {
                getReactContext()?.emitDeviceEvent("remote-play-search", Arguments.fromBundle(intent.extras ?: Bundle()))
            } else if (intent.action?.contains("android.intent.action.SEND") == true) {
                getReactContext()?.emitDeviceEvent("APMShareIntent", Arguments.fromBundle(intent.extras ?: Bundle()))
            } else {
                val launchOptions = Bundle()
                launchOptions.putString("intentData", intent.dataString)
                launchOptions.putString("intentAction", intent.action)
                launchOptions.putBundle("intentBundle", intent.extras ?: Bundle())
                getReactContext()?.emitDeviceEvent("APMNewIntent", Arguments.fromBundle(launchOptions))
            }
        } catch (e: Exception) {
            Timber.tag("APM-intent").d("failed to notify intent: $intent")
        }
    }
    /**
     * Returns the name of the main component registered from JavaScript. This is used to schedule
     * rendering of the component.
     */
    override fun getMainComponentName(): String {
        return "azusa-player-mobile"
    }

    class APMReactActivityDelegate(activity: APMActivity, componentName: String):
        DefaultReactActivityDelegate(activity, componentName) {
        private val mActivity = activity

        override fun onCreate(savedInstanceState: Bundle?) {
            StartupProfile.markOnce("delegate_onCreate_start")
            super.onCreate(savedInstanceState)
            StartupProfile.markOnce("delegate_onCreate_end")
        }

        // Creates the surface (kicks off ReactInstance init on a background
        // thread, which loads and executes the JS bundle) and sets the
        // ReactRootView as the activity content view.
        override fun loadApp(appKey: String?) {
            StartupProfile.markOnce("delegate_loadApp_start")
            super.loadApp(appKey)
            StartupProfile.markOnce("delegate_loadApp_end")
        }

        override fun onResume() {
            StartupProfile.markOnce("delegate_onResume")
            super.onResume()
        }

        override fun getLaunchOptions(): Bundle {
            val launchOptions = super.getLaunchOptions() ?: Bundle()
            launchOptions.putString("intentData", mActivity.intent.dataString)
            launchOptions.putString("intentAction", mActivity.intent.action ?: "")
            launchOptions.putStringArray(
                "intentCategories", mActivity.intent.categories?.toTypedArray() ?: emptyArray<String>())

            if (mActivity.intent.dataString == "safemode") {
                val sharedPref = mActivity.getSharedPreferences(
                    "com.noxplay.noxplayer.APMSettings", MODE_PRIVATE)
                sharedPref.edit {
                    putBoolean("safemode", true)
                }
            }
            // launchOptions.putBundle("intentBundle", mActivity.intent.extras ?: Bundle())
            return launchOptions
        }
    }

    /**
     * Returns the instance of the [ReactActivityDelegate]. Here we use a util class [ ] which allows you to easily enable Fabric and Concurrent React
     * (aka React 18) with two boolean flags.
     */
    override fun createReactActivityDelegate(): ReactActivityDelegate {
        StartupProfile.markOnce("create_react_activity_delegate")
        return ReactActivityDelegateWrapper(
            this, BuildConfig.IS_NEW_ARCHITECTURE_ENABLED, APMReactActivityDelegate(
                this,
                mainComponentName,  // If you opted-in for the New Architecture, we enable the Fabric Renderer.
            )
        )
    }

    override fun onResume() {
        StartupProfile.markOnce("activity_onResume")
        super.onResume()
    }

    override fun onStart() {
        StartupProfile.markOnce("activity_onStart")
        super.onStart()
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
            return
        }
        val params = PictureInPictureParams.Builder()
            .setAspectRatio(Rational(239, 100))
            .setSeamlessResizeEnabled(false)
            .setAutoEnterEnabled(true)
            .build()
        setPictureInPictureParams(params)
    }

    @SuppressLint("VisibleForTests")
    override fun onPictureInPictureModeChanged(
        isInPictureInPictureMode: Boolean,
        newConfig: Configuration
    ) {
        if (isInPictureInPictureMode) {
            // Hide the full-screen UI (controls, etc.) while in PiP mode.
            getReactContext()?.emitDeviceEvent("APMEnterPIP", true)
            // HACK: resume reactActivity delegate to resume screen rendering
            resumeReactFragment()
        } else {
            // Restore the full-screen UI.
            getReactContext()?.emitDeviceEvent("APMEnterPIP", false)
        }
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig)
    }

    override fun onPause() {
        super.onPause()
        if (resumeOnPause) {
            val context = getReactContext()
            val nativeModules = context?.nativeModules
            val rntpModule = (nativeModules?.filter { nativeModule -> nativeModule.name == "TrackPlayer" })?.elementAtOrNull(0)
            if (rntpModule != null && (rntpModule as MusicModule).isPlaying()) {
                resumeReactFragment()
            }
        }
    }

    private fun logAPMRAM() {
        val nativeHeapSize = Debug.getNativeHeapSize()
        val nativeHeapFreeSize = Debug.getNativeHeapFreeSize()
        val usedMemInBytes = nativeHeapSize - nativeHeapFreeSize
        val usedMemInPercentage = usedMemInBytes * 100 / nativeHeapSize
        Timber.tag("APMRAM").d("APM RAM usage: ${usedMemInBytes/1000/1000}MB ($usedMemInPercentage)")
    }

    override fun onTrimMemory(level: Int) {
        Timber.tag("APMRAMTrim").d("trim memory level $level emitted.")
        logAPMRAM()
        super.onTrimMemory(level)
    }

    override fun onLowMemory() {
        Timber.tag("APMRAMLow").d("low system memory emitted.")
        logAPMRAM()
        super.onLowMemory()
    }

    override fun onDestroy() {
        unregisterReceiver(volumeListener)
        // https://stackoverflow.com/questions/5764099/how-to-update-a-widget-if-the-related-service-gets-killed
        val am = getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val intent = Intent(this, APMWidget::class.java)
        intent.action = WIDGET_CLEAR
        am.set(
            AlarmManager.ELAPSED_REALTIME,
            SystemClock.elapsedRealtime(),
            PendingIntent.getBroadcast(this, 5424, intent, PendingIntent.FLAG_IMMUTABLE)
        )
        super.onDestroy()
    }

    @SuppressLint("VisibleForTests")
    fun getReactContext(): ReactContext? {

        if (bridgelessEnabled) {
            val reactApplication = this.application as ReactApplication
            val reactHost = reactApplication.reactHost
            Assertions.assertNotNull(reactHost, "React host is null in newArchitecture")
            return reactHost?.currentReactContext
        }
        return reactInstanceManager.currentReactContext
    }
}
