# Fix report – Customer actions and contact picker (2026-12-20)

## Customer card actions
- `src/components/TabCustomers.tsx`
- Long press is triggered after 600 ms; pointer movement greater than 10 px cancels it.
- `onContextMenu` also opens the action panel.
- A visible `…` button opens the same action panel for devices/WebViews that suppress long-press context menus.
- Edit and delete actions are real buttons. Delete requires confirmation and calls the existing `onDeleteCustomer` callback.

## Phone contact picker
- `src/components/TabCustomers.tsx`: customer edit phone button calls the native picker.
- `src/components/TabOrders.tsx`: order phone button calls the native picker; selected phone is normalized and filled into the phone field.
- `src/utils/capacitorBridge.ts`: typed bridge wrapper for `pickContactPhone`.
- `android/app/src/main/java/com/viluong/ai/business/ViLuongBridgePlugin.java`: requests READ_CONTACTS if needed, launches Android `ACTION_PICK` for `ContactsContract.CommonDataKinds.Phone`, reads selected display name and phone, and returns clear cancellation/permission/no-picker errors.
- `android/app/src/main/AndroidManifest.xml`: declares `READ_CONTACTS`.
- `src/utils/format.ts`: Vietnamese name and address normalizers are used when saving.
- `src/components/TabOrders.tsx`: order payload now enforces uppercase customer name, normalized phone and normalized address at save time.

## Verification
- TypeScript transpile syntax: `TabCustomers.tsx`, `TabOrders.tsx`, `capacitorBridge.ts`, `format.ts` – passed.
- Static assertions for long-press threshold/cancel, context menu, visible fallback button, delete confirmation, native picker calls, permission callback, and order save normalization – passed.
- `AndroidManifest.xml` XML parse and READ_CONTACTS declaration – passed.
- Not verified: full Gradle build, actual permission prompt, picker result on HONOR/MagicOS, and end-to-end deletion on a physical device.

No changes to package/application ID, wake word `ok trợ lý`, TTS, or assistant voice-reading code.
