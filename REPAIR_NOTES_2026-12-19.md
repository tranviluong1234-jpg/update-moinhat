# Repair notes — 2026-12-19

## Scope
- Kept the existing VĨ LƯƠNG BUSINESS project and package ID.
- No new application or unrelated feature rewrite.

## KWS / AudioRecord
- Added a single-owner guard before starting Android SpeechRecognizer command capture.
- If a command recognition session is already active, a second request is rejected with `ERROR_RECOGNIZER_BUSY` rather than destroying/replacing the active session.
- Existing wait-for-AudioRecord-release logic remains in place.

## GitHub Actions
- Retained the SDK Manager package ID `platforms;android-37.0` and exposed the installed platform through the compatibility path `platforms/android-37` for Gradle `compileSdkVersion = 37`.
- Added a source ZIP packaging step and artifact upload.
- The ZIP step validates the archive with `unzip -t` and excludes generated/dependency directories.

## Verification limits
- Static source and workflow review completed.
- Local Gradle compilation could not run because this environment cannot resolve `services.gradle.org` to download the configured Gradle 9.8.2 distribution.
- No physical HONOR device was available for microphone, lock-screen, notification, media-background, or UI runtime tests.
- Therefore KWS/AudioRecord behavior is not certified as fully fixed; GitHub Actions must run successfully and device testing is still required.
