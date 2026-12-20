# VĨ LƯƠNG BUSINESS – Android pre-release notes

## Identity
- applicationId / namespace: `com.viluong.ai.business` (unchanged)
- versionName: `1.0.0` (unchanged)
- versionCode: `2` (incremented from source baseline 1)

## Pre-build changes
- `android/app/build.gradle`: versionCode increment; optional release signing configuration via GitHub secrets.
- `.github/workflows/build-apk.yml`: correct SDK Platform 37 package ID; debug + conditional signed release builds; release certificate SHA-256 gate; APK ZIP, checksum and artifact uploads.

## Important install-over condition
The release APK is upgrade-safe only when it is signed by the same certificate as the installed app and its versionCode is higher. This source archive contains no keystore, and the current installed APK certificate is not available for comparison. Configure the existing signing key and `EXPECTED_SIGNING_CERT_SHA256` GitHub secrets. If these are missing, Actions only creates a debug APK and labels it NOT guaranteed for install-over.

## Audit
See `PREBUILD_AUDIT_2026-12-20.md` for the feature-by-feature status matrix, known partial implementations and test checklist.
