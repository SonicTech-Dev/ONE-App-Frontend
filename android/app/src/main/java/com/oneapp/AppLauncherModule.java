package com.oneapp;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;

import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;

/**
 * Opens other installed apps (Alexa, Sonos, ...) by package name, with a Play Store fallback.
 * React Native's Linking cannot launch an app by package, so this tiny module fills that gap.
 * Every package queried here must also be listed under <queries> in AndroidManifest.xml,
 * otherwise Android 11+ hides it and isInstalled() always returns false.
 */
public class AppLauncherModule extends ReactContextBaseJavaModule {

    AppLauncherModule(ReactApplicationContext context) {
        super(context);
    }

    @Override
    public String getName() {
        return "AppLauncher";
    }

    @ReactMethod
    public void isInstalled(String packageName, Promise promise) {
        try {
            getReactApplicationContext().getPackageManager().getPackageInfo(packageName, 0);
            promise.resolve(true);
        } catch (PackageManager.NameNotFoundException e) {
            promise.resolve(false);
        }
    }

    @ReactMethod
    public void openApp(String packageName, Promise promise) {
        Intent intent = getReactApplicationContext()
                .getPackageManager()
                .getLaunchIntentForPackage(packageName);
        if (intent == null) {
            promise.resolve(false);
            return;
        }
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            getReactApplicationContext().startActivity(intent);
            promise.resolve(true);
        } catch (ActivityNotFoundException e) {
            promise.resolve(false);
        }
    }

    @ReactMethod
    public void openStore(String packageName, Promise promise) {
        Intent market = new Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=" + packageName));
        market.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            getReactApplicationContext().startActivity(market);
            promise.resolve(true);
            return;
        } catch (ActivityNotFoundException ignored) {
            // No Play Store on this device: fall back to the web listing.
        }
        Intent web = new Intent(
                Intent.ACTION_VIEW,
                Uri.parse("https://play.google.com/store/apps/details?id=" + packageName));
        web.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            getReactApplicationContext().startActivity(web);
            promise.resolve(true);
        } catch (ActivityNotFoundException e) {
            promise.resolve(false);
        }
    }
}
