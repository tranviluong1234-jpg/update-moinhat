# VĨ LƯƠNG BUSINESS – Pre-build audit (2026-12-20)

## Scope and confidence

Reviewed the current source tree, Android manifest/resources, Gradle configuration, GitHub Actions workflow, Firebase Android config, and key TypeScript/Java entry points. TypeScript syntax was transpiled for 65 `.ts/.tsx` files (0 syntax diagnostics); 30 Android XML files parsed; manifest permissions were checked for duplicates (30 unique, no duplicate permission names); declared Android components were checked against source files. This is a static audit, not a successful Android build or on-device test.

## Release blockers

1. No release keystore (`.jks`/`.keystore`) is present in the source tree or working directory. The certificate used by the currently installed APK is unknown. A new release APK cannot be promised to install over the installed app without that same signing identity.
2. The source baseline used `versionCode 1`. It is now set to 2 while keeping `applicationId` and `versionName` unchanged. Confirm the installed APK's actual versionCode is below 2 before updating.
3. Android SDK Platform API 37 is installed with SDK Manager package ID `platforms;android-37.0`; the workflow exposes it at `platforms/android-37` for Gradle `compileSdkVersion = 37`. The earlier note that `platforms;android-37` was the package ID was incorrect.
4. The active root workflow builds and uploads a Debug APK, then packages and uploads a source ZIP. It does not currently build a signed Release APK or a combined APK + SHA-256 + release-notes bundle.
5. Local build could not run: Gradle wrapper download failed with `UnknownHostException: services.gradle.org`; `node_modules` is absent and Bun is unavailable in this environment. No APK was produced here.

## Identity and build configuration

- `namespace`: `com.viluong.ai.business` (unchanged)
- `applicationId`: `com.viluong.ai.business` (unchanged)
- `versionName`: `1.0.0` (unchanged)
- `versionCode`: 2 (incremented from source baseline 1)
- `minSdk`: 26; `targetSdk`: 37; `compileSdk`: 37
- Java source/target: 21; GitHub Actions JDK: 21; Node: 24
- Gradle wrapper: 9.8.2; Android Gradle Plugin: 9.4.1
- Firebase Android config exists and contains project `viluongbusiness-40c7f`, Android package `com.viluong.ai.business`, and OAuth client type 3.
- Manifest has 30 distinct declared permission names; no duplicate permission names were found. Foreground service, microphone, media playback, notification, overlay, and wake-lock declarations are present.
- No release signing key or built APK was found in this workspace.

## Feature audit matrix

| Feature / files | Status | Findings / action |
|---|---|---|
| Overview / `src/components/TabOverview.tsx`, `src/App.tsx` | OK – static | Components and app state wiring exist; runtime not tested. |
| Orders / `src/components/TabOrders.tsx` | OK – static | Order editor, money formatting, customer/address normalization and callbacks present; runtime not tested. |
| Customers dynamic categories / `TabCustomers.tsx`, `classificationStore.ts` | OK – static | Keyword-based inference, manual category override (`categoryManual`) and rerun logic exist. |
| Inventory edit + dynamic categories / `TabInventory.tsx`, `classificationStore.ts` | OK – static | Pencil edit handler and keyword/manual category override exist. |
| Local command router before API / `TabAssistant.tsx`, `localCommandRouter.ts` | OK – static | Router call is before AI/API-key branch; alarm/timer, settings, volume/ringer, notification, navigation and media command types exist. Device-specific outcomes need testing. |
| Assistant background / `AiForegroundService.java`, `AudioCoordinator.java`, `FloatingBubbleService.java` | Needs device test | Foreground service, wake lock/audio focus, wake audio and sensor code exist. MagicOS background policy and lock-screen wake reliability cannot be proven statically. |
| Pocket vs shake lockout / `App.tsx`, `FloatingAssistantBubble.tsx` | Needs device test | Both controls/state paths exist; sensor timing and cross-lockout require real-device test. |
| Quick Settings two tiles / manifest, `QuickAssistantTileService.java`, `NotificationReaderTileService.java`, `AiForegroundService.java`, `NotificationReaderService.java`, `ViLuongBridgePlugin.java` | OK – static | Both tile services registered; separate native keys and event sync code exist. Android tile placement/state and actual service isolation require device test. |
| Web map fallback / `TabWeb.tsx`, `publicWebLookup.ts` | OK – static | Leaflet uses standard OpenStreetMap tiles, CSS divIcon markers, food amenity filtering and 10km radius filtering. Network/WebView behavior requires device test. |
| Web page summary + TTS / `AssistantMiniBrowser.tsx`, `ViLuongBridgePlugin.java`, `tts.ts` | OK – static | Text extraction, summary controls and speech functions are present; cross-origin pages may prevent iframe extraction and should use native extraction. |
| Media capsule / `LiquidMediaPlayer.tsx`, `mediaPlayerStore.ts`, `AiForegroundService.java` | Partial – static patch | MediaSession now remains active when UI is hidden and republishes pending state after FGS startup; target-device background audio and transport controls still require test. |
| Fullscreen / gestures / downloads / `TabWeb.tsx`, `EmbeddedBrowserManager.java`, `MainActivity.java` | Partial | Native custom-view fullscreen, error handling, DownloadManager and gesture handlers exist. Actual Android fullscreen, gesture smoothness, cookie-protected downloads and DRM rejection require device test. |
| Video quality / `TabWeb.tsx`, `mediaQuality.ts` | Partial | YouTube IFrame quality requests and preferences exist. HLS/DASH variant parsing/track locking is not implemented; YouTube may ignore quality requests. |
| Audio quality / `LiquidMediaPlayer.tsx`, `mediaQuality.ts` | Partial | Preference UI and honest source-limit messaging exist; source bitrate cannot be forced where only one audio URL is supplied. |
| Five weather/calendar widget styles / `WeatherCalendarWidgetProvider.java`, five XML layouts, `WeatherCalendarWidgetPicker.tsx` | Partial | One provider maps to five layouts and selector. Preview values are illustrative; Android widget uses static weather glyphs, not animated 3D weather scenes. |
| Widget lunar calendar / `VietnameseLunarCalendar.java` | OK – static | Offline UTC+7 astronomical algorithm and VN holiday labels exist. Validate leap-month boundaries against trusted calendar samples on device. |
| Widget weather/GPS/cache / `WeatherCalendarWidgetProvider.java`, `WidgetSecretStore.java` | Partial | App-owned OpenWeather key and preferences cache; network provider + last-known location with short timeout. No fused provider; weather is not guaranteed to refresh continuously. |
| Widget unlock reminders / `WidgetActionReceiver.java`, `App.tsx` | Partial | Unlock receiver refreshes widget with 5s debounce; app syncs top debt/delivery reminder when app data changes. Unlock alone does not recompute business data. |
| Widget microphone / `WidgetActionReceiver.java` | Needs device test | Calls existing `FloatingBubbleService.startWakeSession`; background-start restrictions on Android/MagicOS remain. |
| Notifications / `NotificationReaderService.java`, `TabNotifications.tsx` | OK – static | Listener, app filters and independent reader flag exist; permission and TTS behavior need device test. |
| History / `TabHistory.tsx` | OK – static | History tab exists; runtime/data retention not tested. |
| Settings 5 sticky sections/search/diagnostics / `TabSettings.tsx` | Partial | Sticky section navigation, search and one-tap diagnostics exist. Navigation scrolls to anchors; it is not five mutually exclusive content panels. |
| JSON/CSV backup / `TabSettings.tsx`, `GoogleDriveSyncPanel.tsx` | OK – static | JSON export/import and CSV export code exists; round-trip restore and Drive permissions need test. |
| TTS volume independent from media / `tts.ts`, `audioTaskManager.ts`, `App.tsx` | OK – static | Separate assistant-volume and media-volume stores/APIs are present. Verify with concurrent playback. |
| Vietnamese money with dot separators / `format.ts` | OK – static | `toLocaleString('vi-VN')` used for VND and money input. |
| Customer names/address capitalization / `format.ts`, `TabOrders.tsx` | Partial | Person names uppercased and address title-cased on order form blur/prefill; verify all customer create/edit entry points use the same normalizers. |
| No temporary media in Gallery / media download/browser code | Partial | Explicit downloads target Downloads/ViLuongAI; no evidence of temp-to-Gallery flow in inspected paths. Verify all export/print/media paths on device. |

## Changes made in this pre-build pass

- `android/app/build.gradle`: incremented `versionCode` to 2, kept `versionName` and `applicationId`; added optional release signing configuration driven only by environment secrets.
- `.github/workflows/build-apk.yml`: corrected SDK Platform package ID; added guarded release signing, expected certificate SHA-256 verification, APK ZIP packaging, APK checksum, and artifact upload. Debug APK remains available but is explicitly marked not guaranteed to install over an existing differently signed app.

## Required GitHub repository secrets for upgrade-safe release

- `ANDROID_KEYSTORE_BASE64`: base64 of the existing app signing keystore.
- `ANDROID_KEYSTORE_PASSWORD`
- `ANDROID_KEY_ALIAS`
- `ANDROID_KEY_PASSWORD`
- `EXPECTED_SIGNING_CERT_SHA256`: SHA-256 fingerprint of the certificate used by the currently installed app.

Also ensure the installed APK versionCode is lower than 2. If it is 2 or higher, set a larger VERSION_CODE in the workflow/Gradle invocation before building.

## Build status

Not built locally. `./android/gradlew --version` failed because this environment could not resolve `services.gradle.org`. `node_modules` is absent. The workflow must be run on GitHub Actions after secrets are configured. Do not install the debug artifact over a release-signed app unless its signing certificate is known to match.
