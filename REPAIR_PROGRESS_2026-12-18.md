# VĨ LƯƠNG BUSINESS – cập nhật sửa chữa

## Thay đổi thực hiện trong gói này
1. Câu chào khi nhận wake word được đổi thành: “Trợ lý AI Vĩ Lương Business xin nghe”.
2. Logo và chữ ký do người dùng cung cấp được đưa vào tài nguyên mặc định của frontend và WebView assets. Cấu hình mặc định dùng chữ ký mới; cấu hình đã lưu của người dùng không bị ghi đè bởi thay đổi này.
3. GitHub Actions cài SDK Platform 37.0 bằng package ID `platforms;android-37.0`; thư mục `platforms/android-37` là đường dẫn tương thích cho Gradle.
4. Workflow cài dependency bằng `npm install --no-package-lock`; không xóa hoặc ghi lại `bun.lock`. Đồng bộ Capacitor dùng CLI đã cài trong `node_modules`.

## Kiểm tra trong gói
- ZIP nguồn đầu vào đã qua kiểm tra CRC.
- Các file chỉnh sửa được kiểm tra lại nội dung và cú pháp cấu trúc (YAML/JSON/XML khi áp dụng).
- Chưa có kết quả chạy GitHub Actions từ repository của người dùng.
- Chưa xác minh Gradle assemble APK trong runner GitHub; cần chạy workflow sau khi đẩy ZIP lên repository.
- Chưa thể kiểm thử thiết bị thật HONOR WIN (mic, wake word nền, TTS, notification listener, cảm biến).

## Giới hạn phạm vi
Đây là một bản sửa chữa từng bước, không tuyên bố đã hoàn thành toàn bộ danh sách 44 hạng mục. Không có chức năng nào bị cố ý xóa hoặc hạ phiên bản để né lỗi build.

## Kiểm tra bổ sung sau khi chỉnh workflow
- TypeScript/TSX: dùng TypeScript compiler API có sẵn để transpile kiểm tra cú pháp 58 tệp `.ts/.tsx`; 0 lỗi cú pháp. Đây không thay thế `tsc --noEmit` kiểm tra kiểu.
- GitHub Actions YAML: parse thành công.
- Các khối shell `run:` trong workflow: `bash -n` thành công, không có lỗi cú pháp.
- Firebase JSON: parse được và có client package `com.viluong.ai.business`.
- Android Manifest: parse XML thành công.
- Gradle Wrapper JAR và Vosk model file: hiện diện.
- Chưa có quyền truy cập repository GitHub của người dùng nên không thể tự kích hoạt workflow hoặc đọc log Actions. Không có Android SDK/Gradle distribution cục bộ để xác nhận assemble APK.
