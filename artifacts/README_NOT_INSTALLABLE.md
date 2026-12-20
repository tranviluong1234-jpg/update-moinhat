# PRE-BUILD AUDIT ONLY — NOT AN APK INSTALLER

This archive contains the audited VĨ LƯƠNG BUSINESS source tree, audit matrix, release workflow changes, and patch. It intentionally does not contain an APK because the Android build could not be completed in the current environment and the existing app signing keystore is not present.

Do not install this archive. To create an upgrade-safe APK, configure the existing signing keystore in GitHub Actions using the secrets listed in PREBUILD_AUDIT_2026-12-20.md, run the workflow, and download `viluong-business-apk-package.zip` only after the workflow reports a matching certificate fingerprint.
