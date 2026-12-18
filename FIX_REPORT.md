# VĨ LƯƠNG BUSINESS – Gói sửa lỗi và bàn giao

## Các phần đã cập nhật

- Tối ưu luồng nhận diện câu gọi: AudioRecord thử nhiều nguồn thu tương thích hơn, giảm ngưỡng nhận diện quá cao và thêm bài kiểm tra Vosk tiếng Việt ngoại tuyến có nút Nghe thử/Dừng.
- Khi nhận diện câu gọi, Native AudioCoordinator phát câu xác nhận “Trợ lý AI Vĩ Lương Business xin nghe” trước khi mở lại phiên nghe để tránh micro nghe chồng lên TTS.
- Trợ lý chủ động: lọc thông báo công việc/khách hàng, hiện heads-up notification khi ứng dụng ở nền, có hành động Tạo đơn/Lưu lịch sử; đọc và mở phiên nghe phản hồi khi giọng nói được bật; nhận diện khả năng giao dịch trùng và yêu cầu xác nhận thay vì tự gộp.
- Bổ sung công tắc phân tích và công tắc giọng nói trong tab Lịch sử; đồng bộ cấu hình xuống Android Native, gồm giờ yên tĩnh.
- Dự báo thời tiết dùng dữ liệu theo giờ để cảnh báo khi mưa/thời tiết xấu dự kiến trong vòng khoảng 60 phút; bỏ trường địa điểm thời tiết dự phòng khỏi Cài đặt.
- Tạo đơn/Kho: mặc định trường tiền là 0, bảo hành để trống; chuẩn hóa tên và địa chỉ; kiểm tra lỗi tiền sau khi người dùng ngừng nhập; công thức phí vận chuyển theo lựa chọn Khách trả/Chủ trả; phương thức tiền mặt/chuyển khoản và lưu thông tin ngân hàng để chọn nhanh.
- Hợp nhất phần thông tin AI/Google/Firebase trong Cài đặt, bỏ trường thông tin cửa hàng bị lặp và nút kiểm tra kết nối trùng.
- Bảo vệ cấu hình API Key khi Android Secure Storage cũ trả về danh sách rỗng; phân loại rõ lỗi đăng nhập Google mã 16.
- Sửa bố cục popup, cache canvas xuất PDF/JPG, và hợp nhất hiển thị bong bóng Web/Native; thêm kéo thả vào vùng thùng rác.
- Thêm hình quả cầu VĨ LƯƠNG BUSINESS đã duyệt cho bong bóng và icon ứng dụng Android (adaptive/legacy launcher icons).
- Thêm `android/app/google-services.json` đúng package `com.viluong.ai.business`; cập nhật GitHub Actions ưu tiên file Firebase đã kèm và dùng `bun.lock`.

## Kiểm tra đã thực hiện

- TypeScript/TSX: kiểm tra cú pháp toàn bộ `src` – đạt.
- Android XML và `google-services.json`: parse hợp lệ.
- GitHub Actions YAML: parse hợp lệ.
- Java: kiểm tra cú pháp các lớp Android đã sửa; không phát hiện lỗi cú pháp.
- Chưa xác nhận build APK hoàn chỉnh tại môi trường đóng gói: Gradle Wrapper không tải được Gradle distribution do môi trường hiện tại không có kết nối tới `services.gradle.org`. GitHub Actions được cấu hình để cài Bun/Gradle và build APK trên GitHub.

## Tạo APK trên GitHub

1. Giải nén toàn bộ ZIP và đẩy toàn bộ thư mục dự án lên repository GitHub.
2. Kiểm tra file `android/app/google-services.json` có trong repository.
3. Mở tab **Actions** và chạy workflow **Build Android APK**.
4. Tải APK từ mục Artifacts của lần chạy thành công.

Package Android: `com.viluong.ai.business`.
