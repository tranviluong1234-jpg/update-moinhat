# Fix report – Android SDK Platform 37 CI failure

Date: 2026-12-20

## Reported failure
GitHub Actions stopped in the `Install Android SDK Platform 37` step with exit code 1. The SDK package listing in the supplied screenshot contains `platforms;android-37.0` (Android SDK Platform 37.0), but does not list `platforms;android-37`.

## Change made
- Updated `.github/workflows/build-apk.yml` to request the package ID `platforms;android-37.0`.
- Updated the terminal error message to report the exact package ID.
- Retained the workflow's API 37 platform-directory compatibility step: it locates the installed `android-37.0` platform and exposes it at `platforms/android-37` for the project's `compileSdkVersion = 37` configuration.
- Did not change `applicationId`, Firebase/API configuration, Capacitor plugins, or microphone/audio/TTS code.

## Verification performed
- Workflow YAML parses successfully.
- SDK installation step was run against a mock `sdkmanager` that provides the package shown in the screenshot; it requested `platforms;android-37.0`, found `android.jar`, and completed successfully.
- TypeScript syntax transpilation passed for `src/components/TabInventory.tsx` and `src/types/app.ts`.
- ZIP integrity is checked with `unzip -t` after packaging.

## Not verified
- The real GitHub Actions workflow was not run from the user's GitHub repository.
- A real Android APK was not built in this environment. A successful mock SDK-step test is not proof of a successful remote Gradle build.
