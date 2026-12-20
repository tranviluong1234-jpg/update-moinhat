# Báo cáo vá lỗi TypeScript/GitHub Actions – 20/12/2026

## Lỗi đọc từ log GitHub Actions

1. `src/App.tsx(4152,42)`: `Icon3D` nhận `size` trong tập `28 | 32 | 34 | 36 | 48`, nhưng được truyền `30`.
2. `src/components/AssistantMiniBrowser.tsx(1085,23)`: `activeTab.pageUrl` có kiểu `string | null`, trong khi `isGoogleOAuthUrl` nhận `string`.
3. `src/components/TabOverview.tsx(61,35)`: `Icon3D` nhận `size` trong tập `28 | 32 | 34 | 36 | 48`, nhưng được truyền `40`.
4. `src/services/mediaPlayerStore.ts`: `currentTrack` có thể là `null` tại lúc đồng bộ MediaSession; các truy cập `id`, `title`, `artist` chưa được bảo vệ.

## Bản vá

- `src/App.tsx`: đổi icon khách hàng từ `size={30}` thành `size={28}`.
- `src/components/TabOverview.tsx`: đổi icon tổng quan từ `size={40}` thành `size={36}`.
- `src/components/AssistantMiniBrowser.tsx`: truyền chuỗi an toàn `activeTab?.pageUrl ?? ''` vào `isGoogleOAuthUrl`.
- `src/services/mediaPlayerStore.ts`: ưu tiên channel đang có track, fallback sang channel còn track; thêm null guard trước khi tạo key/metadata gửi sang Native MediaSession. Không thay đổi API lệnh phát nhạc hoặc luồng TTS.

## Kiểm tra

- Quét tất cả `Icon3D` trong `src/**/*.tsx`: không còn literal size nằm ngoài tập được khai báo.
- Đọc lại các vị trí TS2322/TS2345/TS18047 trong log: đã sửa đúng nguyên nhân.
- `tsc --noEmit` tại môi trường làm việc chưa chạy hết do không có `node_modules` và thiếu `vite/client`.
- Đã thử cài dependencies nhưng registry không phản hồi trong thời gian chạy; cần chạy lại GitHub Actions để xác nhận full type-check/build.
- Không thay đổi `compileSdk`, `targetSdk`, `minSdk`, package name, wake word mặc định, TTS, giọng nói trợ lý hoặc bộ đọc thông báo.

## File đã vá trong lượt này

- `src/App.tsx`
- `src/components/AssistantMiniBrowser.tsx`
- `src/components/TabOverview.tsx`
- `src/services/mediaPlayerStore.ts`
