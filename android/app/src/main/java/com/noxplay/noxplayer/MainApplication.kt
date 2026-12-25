package com.noxplay.noxplayer

import android.app.Application
import android.content.res.Configuration
import android.util.Log
import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactNativeApplicationEntryPoint.loadReactNative
import com.facebook.react.ReactHost
import com.facebook.react.ReactInstanceEventListener
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.ReactContext
import com.facebook.react.common.ReleaseLevel
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint
import com.otahotupdate.OtaHotUpdate
import com.nativenoxmodule.NativeNoxModulePackage
import com.nativenoxmodule.NativeWidgetModulePackage
import expo.modules.ApplicationLifecycleDispatcher
import expo.modules.ExpoReactHostFactory

class MainApplication : Application(), ReactApplication {

    fun getJSBundleFile(): String {
        StartupProfile.markOnce("js_bundle_file_resolve_start")
        val sharedPref = this@MainApplication.getSharedPreferences(
            "com.noxplay.noxplayer.APMSettings", MODE_PRIVATE)
        val result = if (sharedPref.getBoolean("safemode", false)) {
            Log.d("APM", "launching in safe mode")
            with (sharedPref.edit()) {
                putBoolean("safemode", false)
                apply()
            }
            "assets://index.android.bundle"
        } else {
            OtaHotUpdate.bundleJS(this@MainApplication)
        }
        StartupProfile.markOnce("js_bundle_file_resolved")
        return result
    }

    override val reactHost: ReactHost by lazy {
        StartupProfile.markOnce("react_host_init_start")
        val packages = PackageList(this).packages.apply {
            // Packages that cannot be autolinked yet can be added manually here, for example:
            // add(MyReactNativePackage())
            add(NativeNoxModulePackage())
            add(NativeWidgetModulePackage())
        }
        StartupProfile.markOnce("react_packages_constructed")
        val host = ExpoReactHostFactory.getDefaultReactHost(
            context = applicationContext,
            packageList = packages,
            jsBundleFilePath = getJSBundleFile(),
            jsMainModulePath = ".expo/.virtual-metro-entry"
        )
        StartupProfile.markOnce("react_host_init_end")
        // Fires on the UI thread once the ReactInstance is initialized (all
        // native modules registered, JS bundle loaded) — i.e. at the far end
        // of the native->JS gap this profilers maps. Registered here, before
        // the surface that triggers instance init is created in loadApp.
        host.addReactInstanceEventListener(
            object : ReactInstanceEventListener {
                override fun onReactContextInitialized(context: ReactContext) {
                    StartupProfile.markOnce("react_context_initialized")
                }
            }
        )
        host
    }

    override fun onCreate() {
        // Earliest app code that runs on cold start; sets the timeline origin.
        StartupProfile.mark("app_onCreate_start")
        super.onCreate()
        try {
//          DefaultNewArchitectureEntryPoint.releaseLevel = ReleaseLevel.valueOf(BuildConfig.REACT_NATIVE_RELEASE_LEVEL.uppercase())
        } catch (e: IllegalArgumentException) {
          DefaultNewArchitectureEntryPoint.releaseLevel = ReleaseLevel.STABLE
        }
        DefaultNewArchitectureEntryPoint.releaseLevel = ReleaseLevel.STABLE

        StartupProfile.mark("app_onCreate_before_loadReactNative")
        loadReactNative(this)
        StartupProfile.mark("app_onCreate_after_loadReactNative")
        ApplicationLifecycleDispatcher.onApplicationCreate(this)
        StartupProfile.mark("app_onCreate_end")
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        ApplicationLifecycleDispatcher.onConfigurationChanged(this, newConfig)
    }
}
