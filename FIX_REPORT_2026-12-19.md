# VĨ LƯƠNG BUSINESS – FIX REPORT (2026-12-19)

## Đã chỉnh sửa

- Kho hàng: nhấn giữ thẻ máy để mở đúng 2 thao tác Sửa máy / Xóa máy; sửa nạp lại dữ liệu hiện có vào form và cập nhật đúng ID; xóa có hộp thoại xác nhận. Giữ thao tác tạo đơn nhanh.
- Khách hàng: nhấn giữ thẻ khách để mở đúng 2 thao tác Sửa / Xóa; form sửa tên, số điện thoại, địa chỉ; xóa hồ sơ có xác nhận và giữ nguyên đơn hàng lịch sử.
- Tab Web trên APK: WebView native quan sát vuốt ngang nhưng không consume touch; bỏ qua điểm chạm tương tác và vùng cuộn ngang của trang; gửi sự kiện chuyển tab về React.
- Media: khi bắt đầu nội dung Media mới, giải phóng queue/track của kênh cũ trước khi dựng kênh mới; với truy vấn mua sắm/bản đồ, ẩn khung phát nhạc trong tab Web nhưng không dừng nhạc nền.
- Vuốt/120Hz: rút ngắn animation tab, dùng compositor transform và reduced-motion fallback; Android yêu cầu display mode cao nhất trên 60Hz nhưng không vượt 120Hz. Hệ điều hành có thể bỏ qua yêu cầu và tự fallback.
- Trợ lý thông báo chủ động: sau khi đọc xong prompt mới kích hoạt nghe; giới hạn phiên nghe tối đa 10 giây; hết thời gian giữ sự kiện ở trạng thái chờ xử lý; banner trong ứng dụng chỉ còn Có / Không; Có mở form đơn đã điền dữ liệu trích xuất, không tự lưu; Không ghi nhận từ chối.
- WebView/Shopee: bật rõ ràng tải ảnh mạng, giữ JavaScript, DOM storage, cache mặc định, cookies và third-party cookies hiện có; không nới lỏng kiểm tra SSL.

## Kiểm tra đã thực hiện

- TypeScript/TSX: chạy `transpileModule` kiểm tra cú pháp trên các file TSX/TS đã sửa – không có lỗi cú pháp.
- ZIP: `unzip -t` – không có lỗi dữ liệu nén.

## Giới hạn kiểm thử

- Không thể chạy đầy đủ `npm install`/Vite build vì môi trường không có `node_modules` và không truy cập được npm registry.
- Không thể chạy Android Gradle compile vì Gradle wrapper cần tải Gradle 9.8.2 nhưng môi trường không có mạng.
- Chưa chạy APK trên thiết bị HONOR thực tế; 120Hz là yêu cầu ưu tiên, không thể ép MagicOS phải chấp nhận.
- Bong bóng thông báo kinh doanh hiện được hiển thị trong giao diện ứng dụng. Overlay có nút Có/Không trên mọi ứng dụng Android cần một giao diện native riêng trong FloatingBubbleService; phần overlay native đó chưa được triển khai trong bản này.
- Vuốt chuyển tab từ WebView native trong APK đã có cầu sự kiện; iframe cross-origin trong chế độ preview trình duyệt không thể chuyển touch event sang trang cha do giới hạn bảo mật của trình duyệt.
