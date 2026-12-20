# VĨ LƯƠNG BUSINESS – Static UI, media lifecycle and APK pipeline audit

Date: 2026-12-20

## Scope

Static review of all TypeScript/TSX source files, native Android manifest/services, Gradle configuration, Firebase Android config and GitHub Actions workflow. This does not replace device interaction tests or a completed GitHub Actions run.

## Media playback patch

Files changed in this pass:
- `src/services/mediaPlayerStore.ts`
- `android/app/src/main/java/com/viluong/ai/business/AiForegroundService.java`

Findings and fixes:
1. The media-session projection used to clear the Android session when the music player UI was set to `closed`, even if a track still existed. UI visibility is not playback lifetime. The session now remains published while a music/video track exists and is cleared only when both media queues are empty (explicit Stop / no active track).
2. A race existed when JavaScript published a media snapshot just before `AiForegroundService` was created: the service was started, but its first `onStartCommand` did not republish the pending snapshot. `onStartCommand` now calls `syncMediaSessionOnMain()` after foreground startup when `mediaActive` is true.
3. The notification's fourth action is labelled `Dừng` and maps to the existing close/stop action. Play/Pause/Next/Stop remain media-only controls.
4. The manifest already declares `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_MEDIA_PLAYBACK`, and service type `mediaPlayback|microphone`; no permission downgrade was made.

Isolation: no edits were made to TTS, assistant speech, notification/order reader voice, assistant volume settings, wake-word parsing, AudioRecord, or AudioCoordinator. The existing `AudioTaskManager` media ducking/interruption logic is untouched.

Limitations: this native MediaSession controls the existing in-app media element; it does not bypass YouTube's background playback restrictions or DRM. Actual background playback must still be tested on the target HONOR/MagicOS device with an AAC/MP3 source supported for in-app playback.

## Static button / overlay audit

- Parsed 64 `.ts` / `.tsx` source files using the TypeScript parser: 0 syntax diagnostics.
- Scanned 559 native JSX `<button>` elements: 0 candidates missing a click/submit/pointer handler or explicit disabled state; no `role="button"` elements were found without handlers.
- Found 15 source components registering Android Back modal handlers and 9 React Portal call sites.
- Parsed 34 Android XML files: 0 XML parse errors.
- Checked manifest permissions: 0 duplicate permission names.

This is a static structural audit. It cannot prove that every action succeeds at runtime, that dynamic/custom icon controls have correct hit targets, or that every overlay behaves correctly under all device sizes. Those require device/UI automation tests.

## Android identity and pipeline

- `applicationId` / namespace: `com.viluong.ai.business` (unchanged).
- `minSdkVersion=26`, `compileSdkVersion=37`, `targetSdkVersion=37` (not downgraded).
- Java 21; Android Gradle Plugin 9.4.1; Gradle wrapper 9.8.2.
- Firebase Android JSON exists, contains package `com.viluong.ai.business`, and contains OAuth client type 3.
- GitHub Actions workflow parses successfully. It installs Android SDK Platform `android-37.0`, Build Tools 36.0.0, runs frozen Bun install, TypeScript check, Vite build, Capacitor sync, Gradle `clean assembleDebug`, and conditionally builds signed Release only when signing secrets and expected certificate SHA-256 are configured. It uploads APK and package artifacts.
- The workflow's SDK 37.0 package name is retained because the supplied SDK package listing / existing fix report identifies `platforms;android-37.0`; it exposes the installed platform at `platforms/android-37` for AGP compileSdk lookup.
- Debug APK is the fallback if the existing release keystore is not configured. It is not guaranteed to install over a release-signed app. No keystore is included in the source archive.

## Verification not completed

- Full `tsc --noEmit` could not run because `node_modules` is absent (`vite/client` types unavailable).
- Dependency installation could not run because the environment cannot resolve `registry.npmjs.org` (DNS `EAI_AGAIN`).
- Android SDK is not installed in this runtime and Gradle wrapper download requires network access. No APK was built here.
- GitHub Actions cannot be triggered from this local workspace. A green Actions run remains required to prove the remote APK artifact build.
- No physical-device tests were run for button touch handling, modal Back behavior, MagicOS background playback, notification controls, or install-over signing.

## Preserved previously implemented fixes

Static spot checks confirm the working tree still contains the earlier requested changes: inventory delete confirmation and 1/2-column layout; inventory/order forms hidden by default with explicit add/create actions; native Zalo Intent and external-browser fallback; OpenStreetMap standard tiles and CSS markers; food-only OSM amenity filtering; Metallic Cobalt and Slate Glass Blue themes; Web login/OAuth external-browser routing; diagnostics portal/player z-index separation; and the earlier overview, widget and form/modal updates.
