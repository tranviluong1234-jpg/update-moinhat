# VĨ LƯƠNG BUSINESS — CHANGELOG / KIỂM THỬ

Ngày đóng gói: 2026-12-20

## Phạm vi bản nguồn
Đây là bản mã nguồn hiện tại được đóng gói theo yêu cầu. Giữ nguyên package
`com.viluong.ai.business`, wake word mặc định `ok trợ lý`, và các tính năng hiện có.

## Bảo toàn âm thanh trợ lý
- Không chủ động sửa bộ TTS.
- Không sửa giọng nói trợ lý hoặc bộ đọc thông báo/đơn hàng.
- Không thay đổi âm lượng độc lập của trợ lý.
- Không thay đổi wake word `ok trợ lý`.

## Native Music Background — trạng thái
Đã có phần triển khai Native Music Playback Service, MediaSession, media notification,
bridge Capacitor và kết nối player cho các nguồn âm thanh trực tiếp được hỗ trợ.
Nguồn YouTube nhúng vẫn phụ thuộc WebView/chính sách phát nền của YouTube; chưa được
xác nhận có thể phát nền bằng Native Player.

## Widget màn hình chính — đã sửa mã nguồn, chưa kiểm thử thiết bị
- Layout gọn còn giờ + một dòng ngày dương/âm lịch, cụm icon/thời tiết/nhiệt độ + nút cập nhật, và thanh nhắc nợ/khách hàng + mic.
- Đã bỏ dòng `Âm lịch Việt Nam · offline`, dòng `Âm lịch & ngày lễ Việt Nam · AL ...`, và nhãn theme/layout `Ngang cổ điển · Classic 3D` khỏi các layout widget (kể cả layout cũ/phụ).
- Provider gọi Open-Meteo `current=temperature_2m,weather_code`, hiển thị dạng `28°C · Mây rải rác`, không cần OpenWeather API key.
- Đã thêm refresh bằng nút ↻, kiểm tra mạng đã được xác thực, giữ cache của lần lấy thành công khi mất mạng/lỗi, và lịch AlarmManager cập nhật định kỳ 6 giờ.
- Khi đang truy vấn mới hiện `Đang cập nhật...`; nếu lỗi, trạng thái này được tắt và giá trị cache được render lại.
- Kiểm tra tĩnh đã đạt: 7 widget XML parse được; IDs của các thành phần widget, manifest receiver actions và các điều kiện mã nguồn thời tiết được xác nhận.
- Chưa xác minh số °C thực tế trên HONOR, quyền vị trí thực tế, truy vấn mạng Open-Meteo hoặc cache sau khi tắt mạng trên thiết bị.

## Kiểm thử CHƯA hoàn tất — không được coi là Đạt
- Test A — phát nhạc rồi Home/chuyển tab: CHƯA KIỂM THỬ trên điện thoại HONOR thật.
- Test B — khóa màn hình 30–60 giây và điều khiển từ màn hình khóa: CHƯA KIỂM THỬ.
- Test C — gọi wake word và đọc thông báo trong khi nhạc phát: CHƯA KIỂM THỬ thực tế.
- Test D — build APK đầy đủ và thu logcat trên thiết bị: CHƯA HOÀN TẤT.
- Full TypeScript type-check/build và Gradle APK build chưa được xác nhận trong môi trường
  làm việc do thiếu dependencies/Android SDK; riêng lượt thử Gradle hiện tại không tải được distribution `gradle-9.8.2-all.zip` vì `UnknownHostException: services.gradle.org`.

## Lệnh thu log trên thiết bị
```bash
adb shell "logcat -c"
adb shell "logcat -v time '*:S' VLNativeMusic:V AiForegroundService:V AudioCoordinator:V"
```
Sau đó thử phát nhạc, chuyển tab/Home, khóa màn hình 30–60 giây, thử Pause/Play,
gọi `ok trợ lý`, thử đọc thông báo và lưu toàn bộ logcat để đối chiếu.

## Ghi chú
ZIP này là mã nguồn để tiếp tục kiểm thử/build trên GitHub Actions. Không tuyên bố
APK đã build thành công hoặc các bài A/B/C/D đã đạt khi chưa có log và thiết bị thực tế.
