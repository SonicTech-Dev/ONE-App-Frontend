import { Linking, NativeModules, Platform } from 'react-native';

const { AppLauncher } = NativeModules;

/**
 * Third-party apps the Smart screen can hand off to.
 *
 * android.packages: tried in order (first installed one wins). Each must also be listed
 *   under <queries> in android/app/src/main/AndroidManifest.xml.
 * ios.schemes: tried in order with canOpenURL. Each must also be listed under
 *   LSApplicationQueriesSchemes in ios/ONEApp/Info.plist.
 * ios.appStoreId: used when none of the schemes open.
 */
export const EXTERNAL_APPS = {
  alexa: {
    key: 'alexa',
    name: 'Amazon Alexa',
    android: { packages: ['com.amazon.dee.app'] },
    ios: { schemes: ['alexa://'], appStoreId: '944011620' },
  },
  sonos: {
    key: 'sonos',
    name: 'Sonos',
    // com.sonos.acr2 is the current Sonos app; com.sonos.acr is the legacy S1 Controller.
    android: { packages: ['com.sonos.acr2', 'com.sonos.acr'] },
    ios: { schemes: ['sonos-2://', 'sonos://'], appStoreId: '1488977981' },
  },
};

async function findInstalledAndroidPackage(app) {
  if (!AppLauncher) return null;
  for (const pkg of app.android.packages) {
    // eslint-disable-next-line no-await-in-loop
    if (await AppLauncher.isInstalled(pkg)) return pkg;
  }
  return null;
}

async function findOpenableIosScheme(app) {
  for (const scheme of app.ios.schemes) {
    try {
      // eslint-disable-next-line no-await-in-loop
      if (await Linking.canOpenURL(scheme)) return scheme;
    } catch (_) {
      // canOpenURL rejects for schemes missing from LSApplicationQueriesSchemes; try the next one.
    }
  }
  return null;
}

/** Resolves true when the app is installed on this device. */
export async function isExternalAppInstalled(app) {
  try {
    if (Platform.OS === 'android') return !!(await findInstalledAndroidPackage(app));
    return !!(await findOpenableIosScheme(app));
  } catch (_) {
    return false;
  }
}

/**
 * Opens the app if installed, otherwise its store listing.
 * Resolves 'opened' | 'store' | 'failed'.
 */
export async function openExternalApp(app) {
  try {
    if (Platform.OS === 'android') {
      const pkg = await findInstalledAndroidPackage(app);
      if (pkg && (await AppLauncher.openApp(pkg))) return 'opened';
      const storeOpened = AppLauncher
        ? await AppLauncher.openStore(app.android.packages[0])
        : await Linking.openURL(`market://details?id=${app.android.packages[0]}`).then(() => true);
      return storeOpened ? 'store' : 'failed';
    }

    const scheme = await findOpenableIosScheme(app);
    if (scheme) {
      await Linking.openURL(scheme);
      return 'opened';
    }
    await Linking.openURL(`itms-apps://apps.apple.com/app/id${app.ios.appStoreId}`);
    return 'store';
  } catch (error) {
    console.warn(`[externalApps] Unable to open ${app.name}:`, error?.message || error);
    return 'failed';
  }
}
