import type { ConfigContext, ExpoConfig } from '@expo/config';
// Native launch color mirrors ink.bg; Expo evaluates this file before bundling app code.
const splash = { backgroundColor: '#000000' };

type ExpoPlugins = NonNullable<ExpoConfig['plugins']>;

export default ({ config }: ConfigContext): ExpoConfig => {
  const nativePlugins: ExpoPlugins =
    process.env.EXPO_PLATFORM === 'native'
      ? [['expo-dev-client', { launchMode: 'most-recent' }]]
      : [];

  return {
    ...config,
    name: 'MOHSEN SCOUT',
    icon: './public/icons/scout-1024.png',
    backgroundColor: splash.backgroundColor,
    slug: 'mohsenscout-standalone',
    version: process.env.BILT_APP_VERSION ?? '1.0.10',
    orientation: 'portrait',
    userInterfaceStyle: 'dark',
    scheme: 'mohsenscoutstandalone',
    runtimeVersion: {
      policy: 'appVersion',
    },
    assetBundlePatterns: ['**/*'],
    ios: {
      deploymentTarget: '16.4',
      infoPlist: {
        ITSAppUsesNonExemptEncryption: false,
      },
      privacyManifests: {
        NSPrivacyAccessedAPITypes: [
          {
            NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryUserDefaults',
            NSPrivacyAccessedAPITypeReasons: ['CA92.1'],
          },
          {
            NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryFileTimestamp',
            NSPrivacyAccessedAPITypeReasons: ['C617.1', '0A2A.1'],
          },
          {
            NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategorySystemBootTime',
            NSPrivacyAccessedAPITypeReasons: ['35F9.1'],
          },
          {
            NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryDiskSpace',
            NSPrivacyAccessedAPITypeReasons: ['E174.1'],
          },
        ],
      },
      supportsTablet: true,
      bundleIdentifier: process.env.BILT_IOS_BUNDLE_ID ?? 'me.bilt.mohsenscout.standalone',
    },
    android: {
      package: process.env.BILT_ANDROID_PACKAGE ?? 'me.bilt.mohsenscout.standalone',
      versionCode: 11,
      blockedPermissions: [
        'android.permission.READ_EXTERNAL_STORAGE',
        'android.permission.READ_MEDIA_IMAGES',
        'android.permission.READ_MEDIA_VIDEO',
        'android.permission.READ_MEDIA_AUDIO',
        'android.permission.READ_MEDIA_VISUAL_USER_SELECTED',
      ],
      icon: './public/icons/scout-1024.png',
      adaptiveIcon: {
        foregroundImage: './public/icons/scout-foreground.png',
        backgroundColor: '#060911',
        monochromeImage: './public/icons/scout-monochrome.png',
      },
    },
    web: {
      bundler: 'metro',
      // 'single' = SPA export: one index.html + client routing, so edge serving
      // needs only a single 404→index.html fallback rule.
      output: 'single',
      favicon: './public/icons/scout-512.png',
    },
    extra: {
      appStoreAppId: process.env.BILT_APP_STORE_APP_ID,
    },
    plugins: [
      './plugins/with-scout-python',
      'expo-router',
      ['expo-splash-screen', { ...splash, dark: splash }],
      ['expo-status-bar', { style: 'light' }],
      'expo-secure-store',
      'expo-sqlite',
      'expo-image',
      '@biltme/notifications-expo',
      [
        'expo-media-library',
        {
          photosPermission:
            'Allow MOHSEN SCOUT to access your photo library when saving space photos.',
          savePhotosPermission:
            'Allow MOHSEN SCOUT to save high-resolution space photos to your device.',
          granularPermissions: [],
        },
      ],
      [
        'expo-build-properties',
        {
          android: {
            // react-native-maps pins WorkManager 2.9.1, whose Room 2.5 database constructor R8 strips; Chaquopy uses JNI/reflection for the embedded Python runtime.
            extraProguardRules: [
              '-keep class * extends androidx.room.RoomDatabase { <init>(); }',
              '-keep class com.chaquo.python.** { *; }',
              '-dontwarn com.chaquo.python.**',
            ].join('\n'),
          },
        },
      ],
      ...nativePlugins,
    ],
    experiments: {
      typedRoutes: true,
      reactCompiler: true,
    },
  };
};
