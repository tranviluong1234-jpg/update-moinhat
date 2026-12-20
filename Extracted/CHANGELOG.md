# Changelog

## 2026-12-20 — Home-screen weather / lunar widget repair
- Replaced the misleading hard-coded `offline` label with a compact solar + lunar date line: `CN, 20/12 · AL 12/11` (values are generated for the current date).
- Removed the duplicate lunar/holiday row and the visible theme/layout name from all active and legacy widget layouts; style selection remains available from the app and the time area still cycles styles.
- Added a compact refresh control beside the weather value and connected it to a real refresh broadcast.
- Switched the widget's current weather lookup to Open-Meteo (no API key required), displaying temperature in °C plus a short Vietnamese condition.
- Added validated-network detection, last-successful weather cache retention on errors/offline, and a six-hour inexact periodic refresh via AlarmManager/receiver.
- Preserved the reminder/customer-debt strip, microphone action, package identity, wake word, TTS and assistant voice code.
- Static widget XML/resource/manifest checks passed. Android Gradle compilation and on-device temperature/network/cache verification remain **NOT VERIFIED** because the Gradle distribution cannot be downloaded in this environment (DNS failure for `services.gradle.org`).


## 2026-12-20 — Native Music Background status
- Included current Native Music Playback Service / MediaSession integration work.
- Preserved assistant TTS, assistant voice, notification/order reader voice, independent assistant volume, and wake word `ok trợ lý`.
- Tests A (Home/tab switch), B (screen lock), C (wake word/TTS coexistence), and D (device logcat + completed APK build) remain **NOT TESTED / NOT VERIFIED** on a physical HONOR device.
- Direct audio URL playback is the supported Native Player path; embedded YouTube background playback is not verified.
- See `README_TEST_STATUS_2026-12-20.md` for exact test procedure and limitations.



## 2026-12-20 – Customer actions and native contact picker
- Added customer-card long-press/context-menu actions with movement cancellation and a visible overflow action button; deletion remains confirmation-gated.
- Wired customer edit and order phone fields to the Android native phone-contact picker, including READ_CONTACTS permission handling and explicit picker/permission error messages.
- Normalized selected phone numbers and enforced uppercase Vietnamese customer names plus normalized addresses when saving orders and customer edits.
- Preserved existing app ID, wake word, TTS, and voice-reading services.
- Static checks: affected TSX/TS files transpile without syntax diagnostics; AndroidManifest parses and READ_CONTACTS declaration is present. No Gradle build or physical-device picker test was run.
