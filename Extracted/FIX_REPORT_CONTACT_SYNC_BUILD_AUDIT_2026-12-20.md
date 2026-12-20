# VĨ LƯƠNG BUSINESS — Contact Sync & Build Audit (2026-12-20)

## Scope
Audited the current source tree after adding Android contact upsert, manual batch sync, customer-card actions, and native phone picker. Preserved `applicationId`/namespace `com.viluong.ai.business`, the existing wake phrase `ok trợ lý`, and TTS/assistant voice implementation.

## Conflict found and corrected
- **Potential data-loss conflict:** native contact upsert previously matched any phone number in the phone book and could replace the name/address of an unrelated personal contact. This was unsafe.
- Corrected matching: a supplied `androidContactId` is accepted only if that RawContact has the `VĨ LƯƠNG BUSINESS` note marker; fallback phone matching is restricted to contacts carrying that marker. Unrelated personal contacts are left untouched; if no app-owned contact matches, a new app contact is created.
- Corrected order-created/updated customer linkage: after successful native upsert, the returned RawContact ID is now saved back to the matching in-app customer even when the customer record was newly created during order save.

## Checks performed
- TypeScript/TSX syntax transpilation: 5 changed/relevant files passed (`App.tsx`, `TabCustomers.tsx`, `TabOrders.tsx`, `capacitorBridge.ts`, `types/app.ts`). This is syntax transpilation only, not a full typecheck.
- AndroidManifest.xml: XML parse passed.
- GitHub Actions workflow YAML: parsed successfully.
- All shell `run:` blocks in `.github/workflows/build-apk.yml`: `bash -n` passed.
- Application identity checked: namespace/applicationId remain `com.viluong.ai.business`; `versionCode=2` unchanged.
- Existing wake phrase implementation still contains `ok trợ lý`.
- Contact permission declarations include READ_CONTACTS and WRITE_CONTACTS.

## Build / Actions status — NOT VERIFIED AS SUCCESSFUL
- Full TypeScript check could not run because this workspace has no `node_modules`; global `tsc` reports missing `vite/client` type definitions.
- Vite production build could not run because dependencies (including Vite) are not installed in this workspace.
- Gradle compile/build was attempted via `bash android/gradlew :app:compileDebugJavaWithJavac --no-daemon`; it stopped before compilation because the environment cannot resolve/download `services.gradle.org` (`UnknownHostException`). No APK was produced here.
- GitHub Actions workflow syntax and shell scripts are valid. However, the workflow's Firebase preparation step **requires** either committed `android/app/google-services.json`, secret `GOOGLE_SERVICES_JSON_BASE64`, or secret `GOOGLE_SERVICES_JSON`. If none is available, Actions intentionally fails before Gradle build. Firebase config must match `com.viluong.ai.business` and include a Web OAuth client.
- Release APK build is conditional on all signing secrets (`ANDROID_KEYSTORE_BASE64`, passwords, alias, and `EXPECTED_SIGNING_CERT_SHA256`). Without them, Actions builds/uploads a debug APK only; debug signing is not guaranteed to install over an existing release. This is an explicit workflow behavior, not a source-code compile error.

## Remaining device verification
- Test READ_CONTACTS/WRITE_CONTACTS permission grant and denial on HONOR.
- Verify create/update/batch sync and confirm unrelated phone-book contacts are never modified.
- Verify picker behavior and native Contacts Provider behavior on the target ROM.
- Run GitHub Actions with valid Firebase config; inspect actual Gradle output and generated APK artifacts.

## Export
This archive contains source only. No APK build success is claimed.
