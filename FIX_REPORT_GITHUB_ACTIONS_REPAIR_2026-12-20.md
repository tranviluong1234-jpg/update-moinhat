# VĨ LƯƠNG BUSINESS — GitHub Actions & Android compile repair

Date: 2026-12-20

## Important correction to the prior package

The previously delivered source ZIP still failed `:app:compileDebugJavaWithJavac`. The GitHub Actions log supplied by the user showed unresolved methods in the *active* Android source tree. The earlier static-only checks had not compared the active `android/` source tree with the duplicate `Extracted/android/` tree. This report supersedes the earlier report and records the additional repair.

## Root cause found

The workflow builds from `android/` (`working-directory: android`). Several methods invoked by `android/app/src/main/java/com/viluong/ai/business/ViLuongBridgePlugin.java` existed only in the duplicate `Extracted/android/` copies and were missing from the source tree that Gradle actually compiles.

The missing APIs were:

- `AiForegroundService.reconcileBackgroundService(Context, String)`
- `FloatingBubbleService.setHiddenForMediaFullscreen(boolean)`
- `MainActivity.getVideoScreenBrightnessPercent()`
- `MainActivity.setVideoScreenBrightnessPercent(int)`
- `MainActivity.restoreVideoScreenBrightness()`
- `MainActivity.setImmersiveVideoMode(boolean)`

The corresponding native video orientation API was also absent from the active bridge, although it was already declared in the TypeScript Capacitor bridge.

## Changes made

1. `android/app/src/main/java/com/viluong/ai/business/AiForegroundService.java`
   - Added the background foreground-service reconciliation method used by the plugin.
   - Kept the existing active-tree audio and foreground-service implementation; did not replace the file with the duplicate copy.

2. `android/app/src/main/java/com/viluong/ai/business/FloatingBubbleService.java`
   - Added the fullscreen visibility flag and `setHiddenForMediaFullscreen` API.
   - Applied the saved visibility state when the bubble overlay is created.
   - Prevented the drag-to-hide target from appearing while media fullscreen is active.

3. `android/app/src/main/java/com/viluong/ai/business/MainActivity.java`
   - Added video fullscreen system-bar control.
   - Added video orientation control (`landscape` / automatic).
   - Added temporary window-brightness get/set/restore methods.

4. `android/app/src/main/java/com/viluong/ai/business/ViLuongBridgePlugin.java`
   - Added the `setVideoOrientation` Capacitor method already described by `src/utils/capacitorBridge.ts`.
   - Preserved the existing media-fullscreen, brightness, immersive-mode and native music bridge methods.

5. `.github/workflows/build-apk.yml`
   - Changed Android SDK Build Tools from `36.0.0` to `37.0.0`, matching the API 37 / Android 17 SDK toolchain.
   - Preserved installation of `platforms;android-37.0` and the `android-37` directory alias required by the Gradle compile SDK lookup.
   - Retained current GitHub Action major versions: checkout v7, setup-node v7, setup-java v6, cache v6, upload-artifact v7, and setup-bun v2.2.0.

## Verification performed

- Java syntax parser (JDK compiler parser): 21 Java source files parsed, 0 parser errors.
- Cross-class source-reference audit: all references from the active source tree to `AiForegroundService`, `FloatingBubbleService`, and `MainActivity` resolve to method declarations.
- Android XML parsing: 34 XML files parsed successfully.
- GitHub workflow YAML parsing: passed.
- Workflow shell-script validation: all 9 `run:` blocks passed `bash -n`.
- `package.json` / `bun.lock` dependency declarations: 31 runtime dependencies and 9 development dependencies match exactly; no missing, extra, or version-mismatched declarations.
- Native music source: accidental standalone `n` token from the earlier compiler error is absent.
- Source ZIP integrity: verified with `unzip -t` after packaging.

## What was not verified

A full Android Gradle compile or APK build was **not run successfully in this working environment**. There is no installed Android SDK or cached Gradle 9.8.2 distribution available here, and the environment cannot be relied on to download them. The Java parser checks syntax only; it is not a substitute for Android type resolution or a full Gradle build.

Therefore this repair removes the specific unresolved-method source errors shown in the user's screenshot and fixes the Build Tools/API 37 mismatch in the workflow, but it does not claim that GitHub Actions has already completed successfully or that an APK has been produced. The next definitive build result must come from running the updated workflow on GitHub Actions.

## Preserved project constraints

- Package / application ID remains `com.viluong.ai.business`.
- No new application was created.
- TTS, notification-reader voice, assistant independent volume, `AudioCoordinator`, KWS and wake word `ok trợ lý` were not intentionally modified in this repair.
- Existing native music implementation and previous service/dependency/manifest changes were retained.

## Official compatibility references checked on 2026-12-20

- Android 17 SDK setup recommends `compileSdk = 37` and Build Tools `37.x.x`: https://developer.android.com/about/versions/17/setup-sdk
- Android Gradle Plugin 9.4 requires Gradle 9.6.0 minimum; this project uses Gradle 9.8.2: https://developer.android.com/build/releases/about-agp
- GitHub Actions releases checked: https://github.com/actions/checkout/releases/latest ; https://github.com/actions/setup-node/releases/latest ; https://github.com/actions/setup-java/releases/latest ; https://github.com/actions/cache/releases/latest ; https://github.com/actions/upload-artifact/releases/latest
- Bun setup action release: https://github.com/oven-sh/setup-bun/releases/latest
