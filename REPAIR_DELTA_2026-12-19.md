# VĨ LƯƠNG BUSINESS – thay đổi trực tiếp trên ZIP nguồn (19/12/2026)

Đây là phần thay đổi mới được áp dụng trực tiếp trên mã nguồn trong `update-moinhat-main.zip`. Không ghi đè dữ liệu người dùng, Firebase config, API key, cookie hoặc lịch sử trình duyệt.

## Các file đã chỉnh sửa

1. `src/services/mediaPlayerStore.ts`
   - Thêm mã phiên tăng dần để bỏ qua kết quả tìm kiếm media cũ nếu người dùng đã phát lệnh mới, dừng phát hoặc chuyển sang Web.
   - Khi đổi Music ↔ Video hoặc chuyển sang media trên Web, dừng cả hai player nội bộ và làm sạch track/queue cũ; tránh thẻ phát cũ, khung hình cũ hoặc player cũ xuất hiện chồng lên phiên mới.
   - Khi chuyển sang media Web, dừng player nội bộ, tạm dừng media của WebView cũ và xóa projection MediaSession cũ.

2. `android/app/src/main/java/com/viluong/ai/business/AiForegroundService.java`
   - Bổ sung cờ điều khiển MediaSession Android và gắn PendingIntent mở ứng dụng.
   - Đặt notification media thành `CATEGORY_TRANSPORT`, hiển thị metadata trên màn hình khóa và đặt visibility công khai để Android System UI có thể trình bày media controls. Đây là tích hợp chuẩn Android; HONOR Magic Capsule vẫn phụ thuộc phiên bản MagicOS/chính sách OEM và chưa thể xác nhận nếu không có máy thật.
   - Khi người dùng bấm Đóng media, xóa cả snapshot native để `START_STICKY` không khôi phục nhầm thẻ media cũ.

3. `android/app/src/main/java/com/viluong/ai/business/EmbeddedBrowserManager.java`
   - Khi Activity vào nền, flush cookie jar hiện tại để lưu phiên đăng nhập WebView. Không xóa cookie hoặc WebStorage.
   - Khi dừng media WebView, chỉ pause audio/video, không ép `muted=true`; tránh tình trạng quay lại trang Shopee/TikTok/Web thì media bị câm vĩnh viễn.

4. `android/app/src/main/java/com/viluong/ai/business/OfflineKwsEngine.java`
   - Sửa so khớp wake word tùy chỉnh tiếng Việt: chuẩn hóa dấu của cụm từ người dùng cấu hình trước khi so với transcript đã bỏ dấu. Trước đây cụm tùy chỉnh có dấu có thể không khớp dù Vosk nhận dạng đúng.

5. `.github/workflows/build-apk.yml`
   - Giữ package ID của Android SDK Platform 37.0 là `platforms;android-37.0`; tạo đường dẫn tương thích `platforms/android-37` để Gradle dùng `compileSdkVersion = 37`.

## Kiểm tra đã chạy trong môi trường hiện tại

- TypeScript/TSX transpile cú pháp: 58 file, 0 lỗi cú pháp.
- Android XML: 13 file parse hợp lệ.
- JSON dự án: 6 file parse hợp lệ.
- GitHub Actions YAML parse hợp lệ; tất cả khối shell `run:` qua `bash -n`.
- `tsc --noEmit`: **chưa đạt** vì môi trường không có `node_modules`/`vite/client` và các dependency của dự án. Sau khi thêm stub tạm để xem tiếp, compiler báo nhiều module/type không có do thiếu dependency; không thể xem đó là kết quả type-check hợp lệ. Stub đã được xóa khỏi thư mục dự án.
- Java compile: **chưa thực hiện được** vì môi trường không có Android SDK `android.jar`; `javac` chỉ báo thiếu các package Android và không thể xác nhận biên dịch Java/Gradle. Không thấy chẩn đoán cú pháp Java trong hai file đã sửa, nhưng điều này không thay thế compile.
- APK: **chưa build được**. Gradle wrapper cần tải Gradle 9.8.2 và môi trường hiện tại không có Android SDK/không truy cập được distribution host.
- Thiết bị HONOR WIN/MagicOS: chưa có thiết bị thật để kiểm tra âm thanh nền, lock screen và Magic Capsule.

## Giới hạn cần nói rõ

- Adaptive Voice hiện có luồng AudioRecord + Vosk offline KWS và chẩn đoán khả năng SoundTrigger. Ứng dụng bên thứ ba không mặc nhiên có quyền hệ thống `CAPTURE_AUDIO_HOTWORD`/`MANAGE_SOUND_TRIGGER`; vì vậy không thể khẳng định DSP hotword phần cứng hoạt động trên HONOR nếu ROM không cấp quyền.
- Android MediaSession/notification đã được củng cố để hệ thống có thể hiển thị media controls. Việc Magic Capsule của HONOR có nhận và hiển thị app hay không vẫn do MagicOS quyết định; không có API công khai phổ quát để ép Capsule hiển thị.
- Không tuyên bố TypeScript type-check, Java compile, APK build hoặc kiểm thử thiết bị đã thành công.

## Bổ sung lượt KWS tiếp theo (19/12/2026)

- Siết bộ lọc wake word: bỏ `contains()` dễ khớp vào đuôi của từ khác; chỉ chấp nhận câu gọi ở đầu transcript theo ranh giới từ.
- Không xác nhận wake word từ Vosk partial; đợi kết quả final của lượt nói để tránh partial “OK trợ lý” bị kích hoạt trước khi người dùng nói tiếp “ơi”.
- Bỏ grammar token độc lập “trợ lý” và “vĩ lương” nhằm giảm nhầm lẫn với lời nói thông thường.
- Đồng bộ nhận diện và tách phần lệnh cho “Chào Vĩ Lương”, “Vĩ Lương ơi”, “ô ky trợ lý”; giữ ngoại lệ từ chối “OK trợ lý ơi”.
- Kiểm tra cú pháp Java 15 file (0 lỗi), biên dịch độc lập `OfflineKwsEngine.java` bằng stub, 9 ca matcher và 8 ca phương thức wake/extract đều đạt; TS/TSX 61 file không lỗi cú pháp, JSON 6 file và XML 13 file parse hợp lệ.
- Android APK vẫn chưa build được trong môi trường hiện tại: Gradle 9.8.2 không tải được do `UnknownHostException: services.gradle.org`; không có Android SDK. Chưa có kiểm thử HONOR WIN thực tế. Không coi các kiểm tra tĩnh là thay thế cho build hoặc test thiết bị.
