# VĨ LƯƠNG BUSINESS – Native Music Background Repair

Date: 2026-12-20
Scope: music/media playback only. No new app, package identity unchanged (`com.viluong.ai.business`). No changes to wake-word default (`ok trợ lý`), TTS engine, assistant speech, notification/order reading voice, assistant independent volume, `AudioCoordinator`, `AiForegroundService` microphone/wake logic, or `NotificationReaderService`.

## Implementation

- Added `android/app/src/main/java/com/viluong/ai/business/NativeMusicPlaybackService.java`.
  - Owns eligible direct HTTPS music streams with Android `MediaPlayer`, independently of React/WebView lifecycle.
  - Runs as a `mediaPlayback` foreground service, returns `START_STICKY`, persists queue/index/position/volume, and does not stop on `onTaskRemoved`.
  - Exposes `MediaSessionCompat` callbacks for Play/Pause/Next/Previous/Stop and a MediaStyle notification with the same controls.
  - Holds a `PARTIAL_WAKE_LOCK` only while native audio is actively playing; releases it on pause, completion, failure or explicit stop.
  - Emits logcat under tag `VLNativeMusic`.
- `android/app/src/main/AndroidManifest.xml`: declares the service with `foregroundServiceType="mediaPlayback"`, `exported="false"`, `stopWithTask="false"`.
- Existing permissions verified: `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_MEDIA_PLAYBACK`, `WAKE_LOCK`.
- `android/app/build.gradle`: adds `androidx.media:media:1.7.0` for `MediaSessionCompat`.
- `android/app/src/main/java/com/viluong/ai/business/ViLuongBridgePlugin.java`: adds bridge methods to start/control/read the native music service and forwards native state to JS.
- `src/utils/capacitorBridge.ts`: adds typed bridge functions and the `nativeMusicState` event.
- `src/services/mediaPlayerStore.ts`: treats native direct streams as owned by the dedicated media service and avoids mirroring that session through the assistant keep-alive service.
- `src/components/LiquidMediaPlayer.tsx`: Android tracks with a direct HTTPS `audioPreviewUrl` use the native service. React cleanup intentionally leaves that native session running. Existing interruption controller routes TTS/assistant interruption pause/resume commands to the *music service*; TTS implementation and volume controls are untouched.

## Important media-source limit

The native service can play a real, direct HTTPS audio stream supplied as `audioPreviewUrl`. In the current source catalog this is currently the Apple/iTunes AAC preview (typically a short preview clip). YouTube tracks still use the existing YouTube iframe/WebView path because a `youtubeVideoId` is not a direct audio stream URL. This change does not extract or bypass YouTube playback restrictions, so YouTube tracks are not guaranteed to continue after WebView backgrounding/lock screen. A licensed provider that supplies authorized direct stream URLs is required for full native-background coverage of those tracks.

## Static verification

- TypeScript/TSX syntax transpile: 64 files, 0 syntax diagnostics.
- Java parser syntax-only check: `NativeMusicPlaybackService.java` and `ViLuongBridgePlugin.java`, 0 syntax errors. This is not a full Android compile.
- Android XML parser: 34 XML files, 0 parse errors.
- Manifest service declaration and the three required foreground/media/WakeLock permissions: PASS.
- Static lifecycle checks: no `visibilitychange`, `pagehide`, `appStateChange`, `onPause`, or `onStop` pause/stop hooks in `LiquidMediaPlayer.tsx` / `mediaPlayerStore.ts`; `MainActivity.onPause()` does not call the native music service; native service uses `START_STICKY` and does not stop on `onTaskRemoved`.
- Full TypeScript check blocked: `node_modules` is absent; `tsc --noEmit` exits with TS2688 because `vite/client` type definitions are unavailable.
- Full Gradle/Android build blocked: no Android SDK (`ANDROID_HOME`/`ANDROID_SDK_ROOT` unset), no `adb`, and no installed Gradle 9.8.2 distribution. Gradle wrapper cannot obtain the distribution when network/DNS is unavailable.

## Required device test matrix – NOT RUN

A: Play direct native track → Home → switch to Inventory/Settings. Playback/notification status on HONOR: NOT VERIFIED (no connected HONOR device/ADB).

B: Lock screen for 30–60 seconds, then use lock-screen Pause/Play. MagicOS kill behavior and lock-screen action response: NOT VERIFIED.

C: While native direct track plays, invoke `ok trợ lý` and notification/order reading. Actual wake-word/TTS behavior and music resume: NOT VERIFIED. Source review confirms this patch did not modify the TTS, wake-word, notification-reader or assistant-volume implementation.

D: Manifest/service/permissions/static source checks: PASS. Android APK compilation and logcat runtime review: NOT RUN (SDK/Gradle/device unavailable).

For device log collection:

```bash
adb logcat -c
adb logcat -v time -s VLNativeMusic AiForegroundService AudioCoordinator
```

Expected native service markers include `onCreate`, `onStartCommand`, `PLAYING`, `PAUSED`, `PARTIAL_WAKE_LOCK released`, `onTaskRemoved`, and `onDestroy`.

## Files changed in this repair

- `android/app/src/main/java/com/viluong/ai/business/NativeMusicPlaybackService.java` (new)
- `android/app/src/main/java/com/viluong/ai/business/ViLuongBridgePlugin.java`
- `android/app/src/main/AndroidManifest.xml`
- `android/app/build.gradle`
- `src/utils/capacitorBridge.ts`
- `src/services/mediaPlayerStore.ts`
- `src/components/LiquidMediaPlayer.tsx`

No ZIP/APK has been exported from this repair because the user's required real-device tests A/B/C and Android build/logcat test D have not been completed.


## Re-audit correction – 2026-12-20

The earlier syntax-only verification statement did not catch a standalone `n` token at line 257 of `NativeMusicPlaybackService.java`. That token caused the GitHub Actions compiler error `<identifier> expected`. It has now been removed. The re-audit found no remaining Java parser syntax diagnostics in that file, but a full Android Java compile is still required because this workspace has no Android SDK or resolved AndroidX dependencies.
