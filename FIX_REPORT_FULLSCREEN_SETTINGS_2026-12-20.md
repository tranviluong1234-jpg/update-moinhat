# VĨ LƯƠNG BUSINESS – Fullscreen Video & Settings Header Patch

Date: 2026-12-20

## Scope

This patch addresses only the two user-reported UI issues:
1. Fullscreen video player had black/blank space and clipped/unresponsive top controls.
2. Settings chips and quick-search strip sat too far below the Android safe-area and showed redundant spacing above.

No new app was created. Package/application ID remains `com.viluong.ai.business`.

## Source changes

### Fullscreen video

- `src/components/TabWeb.tsx`
  - Renders the existing player section through a stable React Portal host. The host is created once and moved between its inline placeholder and `document.body`; the YouTube iframe/player subtree retains the same portal container and is not torn down solely to enter fullscreen.
  - Uses a comment placeholder to restore the portal host to its exact inline DOM position when fullscreen closes.
  - Fullscreen section uses fixed `inset: 0`, `100vw`, `100dvh`, black background, `overflow: hidden`, and a dedicated high z-index outside app containers that use clipping/transforms/backdrop filters.
  - Retains the existing YouTube player host and video track while fullscreen teardown is occurring.
  - Keeps fullscreen toolbar controls inside the React Portal so their normal React handlers remain active. Toolbar scrolls horizontally, uses `touch-action: pan-x`, `pointer-events: auto`, safe-area top padding, and a z-index above the video gesture surface.
  - Fill/fit, orientation, download, minimize, close, and quality controls each have direct handlers.
  - Uses a layout-phase fullscreen reset when the Web tab is left or the video track stops.
- `src/utils/capacitorBridge.ts`, `android/app/src/main/java/com/viluong/ai/business/MainActivity.java`, and `ViLuongBridgePlugin.java`
  - Expose `setVideoOrientation` so the fullscreen orientation button can request landscape and restore automatic orientation.
  - Existing `setImmersiveVideoMode` hides/shows Android status and navigation bars. Existing media-fullscreen bridge hides the floating assistant bubble while video fullscreen is active.
- `src/index.css`
  - Locks body scroll while the body-level fullscreen surface is active and makes the app root non-interactive beneath the opaque fullscreen surface.

### Settings header

- `src/components/TabSettings.tsx`
  - Places the chip/search glass card inside a sticky wrapper pinned at `top: 0`; safe-area padding is on a transparent outer wrapper so the white glass card begins immediately below the system safe-area rather than leaving an extra blank/bordered band above it.
  - Keeps horizontal chip scrolling, search input, and all section handlers intact.
- `src/App.tsx`
  - Removes the duplicate top padding from the Settings main scroll container; the Settings header wrapper now owns safe-area spacing. Other tabs retain their existing spacing.

## Native WebView fullscreen callback audit

`EmbeddedBrowserManager` already implements `WebChromeClient.onShowCustomView()` and `onHideCustomView()`. It attaches the native custom view to a black full-window container, hides but does not destroy the embedded WebView, and restores it on exit. No changes were made to those callbacks.

## Verification completed

- TypeScript/TSX syntax transpile: 64 files, 0 syntax diagnostics.
- Android XML parse: 34 files, all parsed successfully.
- Static checks confirm the stable React Portal host, fullscreen fixed sizing, toolbar control handlers, native orientation bridge, and safe-area-only Settings header wrapper.

## Verification not possible in this environment

- Full `tsc --noEmit` is blocked because `node_modules` is absent and `vite/client` cannot be resolved.
- `npm install` could not complete because the package registry connection timed out.
- No Android SDK, Gradle 9.8.2 distribution, emulator, or connected HONOR device is available in this environment. Therefore no APK build, live touch test, fullscreen visual test, rotation test, or direct safe-area screenshot test can be truthfully marked as passed.

## Explicit non-changes

- No TTS, assistant voice, notification/order reader voice, or independent assistant volume code changed.
- Default wake word remains `ok trợ lý`.
- Existing app identity, tabs, media features, saved orders, and prior fixes are retained.
