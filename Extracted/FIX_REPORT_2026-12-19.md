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

## Bổ sung KWS – lượt sửa tiếp theo (19/12/2026)

### Đã chỉnh sửa mã nguồn

- `OfflineKwsEngine.java`: bỏ các mục grammar quá ngắn chỉ gồm “trợ lý” hoặc “vĩ lương”; chỉ xác nhận câu gọi khi Vosk trả kết quả cuối của lượt nói, không kích hoạt từ transcript partial chưa ổn định.
- `OfflineKwsEngine.java`: bỏ so khớp `contains()` tùy tiện; yêu cầu câu gọi nằm ở đầu transcript theo ranh giới từ. Giữ kiểm tra loại trừ “OK trợ lý ơi” kể cả khi dùng câu gọi tùy chỉnh.
- `AiForegroundService.java`: đồng bộ nhận diện và tách phần lệnh sau các biến thể “Chào Vĩ Lương”, “Vĩ Lương ơi” và “ô ky trợ lý”.
- Giữ bộ đếm AudioRecord/Vosk và bảng chẩn đoán đã bổ sung ở lượt trước; không tạo thêm micro listener hoặc TTS engine.
- Đặt `android/gradlew` có quyền thực thi để có thể gọi wrapper trực tiếp trên Linux.

### Kiểm tra thực tế trong môi trường xử lý

- Java parser: 15 file Java, 0 lỗi cú pháp.
- Biên dịch độc lập `OfflineKwsEngine.java` bằng `javac` với stub API Android/Vosk để kiểm tra cú pháp: đạt.
- Bộ ca thử so khớp KWS: 9/9 ca đạt, gồm câu gọi hợp lệ, câu gọi nằm giữa câu, từ kết thúc bằng “...oke”, “OK trợ lý ơi”, các biến thể gọi và trường hợp chỉ nói “trợ lý”.
- Kiểm tra trực tiếp các hàm nhận diện/tách phần lệnh trong `AiForegroundService.java`: 8/8 ca đạt.
- TypeScript/TSX transpile cú pháp: 61 file, 0 lỗi cú pháp. Đây không phải type-check.
- JSON: 6 file hợp lệ; XML: 13 file hợp lệ.
- Firebase Android config hiện diện, có package `com.viluong.ai.business` và Web OAuth client. Các giá trị cấu hình được giữ nguyên.
- Các tệp mô hình Vosk bắt buộc (`am/final.mdl`, `graph/HCLr.fst`, `graph/Gr.fst`, `conf/mfcc.conf`, `ivector/global_cmvn.stats`) đều có mặt và không rỗng.

### Giới hạn chưa thể xác minh

- Không thể chạy Android Gradle compile/APK: wrapper cần tải Gradle 9.8.2 nhưng môi trường không phân giải được `services.gradle.org` (`UnknownHostException`). Android SDK cũng không được cài trong môi trường này.
- Không có `node_modules`, vì vậy chưa chạy được `bun run lint`, Vite build hoặc Capacitor sync; transpile chỉ xác nhận cú pháp, không chứng minh type-check/build thành công.
- Chưa thử nghiệm trên HONOR WIN/MagicOS thật. Vì vậy chưa thể xác nhận micro nền, độ trễ nhận câu gọi, mức tiêu hao pin hoặc tình trạng gọi nhầm ngoài thiết bị.

**Kết luận:** mã nguồn đã được chỉnh và qua các kiểm tra tĩnh/kiểm tra độc lập nêu trên; chưa có bằng chứng build APK thành công hoặc kiểm thử phần cứng, nên không ghi nhận là đã xác minh hoàn tất trên điện thoại.
