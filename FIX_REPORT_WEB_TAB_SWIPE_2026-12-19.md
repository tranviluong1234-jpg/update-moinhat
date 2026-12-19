# Báo cáo sửa lỗi vuốt tab Web — 19/12/2026

## Nguyên nhân xác định từ mã nguồn
- Vùng nội dung Web đang dùng Android native `WebView` được dock/đặt nổi bên trên WebView của Capacitor.
- Gesture handlers `onTouchStart/onTouchMove/onTouchEnd` trong `src/App.tsx` chỉ nhận touch của DOM `<main>`. Khi native WebView hiển thị, touch được native WebView nhận trước nên handler của React không nhận được.
- Handler DOM hiện có loại trừ `iframe`, vì vậy các trang hiển thị qua iframe cũng không thể truyền touch lên handler cha.

## Thay đổi
1. `EmbeddedBrowserManager.java`
   - Bổ sung theo dõi vuốt ngang ở tầng native WebView.
   - Chỉ phát sự kiện đổi tab khi vuốt ngang đủ ngưỡng, không bắt gesture ở mép màn hình.
   - Không consume touch event; vẫn chuyển nguyên luồng touch cho WebView để cuộn dọc, bấm link, nhập liệu và thao tác trang.
   - Tiêm page-level touch guard: không đổi tab nếu touch bắt đầu trên link/nút/form/media/iframe hoặc vùng cuộn ngang của website.
   - Touch trong iframe (bao gồm iframe khác origin) mặc định không bị lấy làm gesture đổi tab.

2. `capacitorBridge.ts`
   - Bổ sung event `tab_swipe` và trường `direction`.

3. `AssistantMiniBrowser.tsx`
   - Chuyển sự kiện vuốt từ native WebView thành custom event nội bộ.

4. `App.tsx`
   - Nhận custom event và chuyển tab liền trước/liền sau khi đang ở tab Web.

## Kiểm tra
- Đã rà lại thay đổi và cân bằng dấu ngoặc ở các file TypeScript/TSX.
- Chưa thể chạy TypeScript compiler hoặc Android Gradle build trong môi trường này do thiếu `node_modules` và Android SDK/Gradle distribution.
- Chưa kiểm thử thao tác thực tế trên thiết bị HONOR. Cần kiểm tra APK trên máy: vuốt ngang vùng trống trang Web, cuộn dọc, bấm link, thao tác form, carousel ngang và nội dung iframe.
- Vì vậy đây là bản mã nguồn đã chỉnh sửa, chưa xác nhận runtime trên thiết bị.
