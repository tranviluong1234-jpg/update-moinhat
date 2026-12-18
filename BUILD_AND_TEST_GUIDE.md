## 0. Cập nhật sửa lỗi Native SpeechRecognizer (18/12/2026)

Đã chỉnh trực tiếp trên mã nguồn dự án hiện tại, không thay package Android, phiên bản Capacitor/Gradle, cấu hình Firebase/API, model KWS, Native TTS hoặc các dịch vụ nền.

### Các file đã chỉnh
- `src/utils/capacitorBridge.ts`
  - APK Android tiếp tục đi qua `createUnifiedSpeechRecCtor()` để dùng Native `ViLuongBridge`; Web Preview/trình duyệt vẫn dùng Web Speech API.
  - Gắn `sessionId` cho thao tác dừng; một callback dừng đến trễ từ phiên cũ không được phép hủy phiên nghe mới.
  - Kiểm tra `sessionId` của sự kiện kết thúc phiên; tránh callback `nativeSpeechEnd` cũ làm tắt trạng thái phiên mới.
  - Không ghi nhận cùng một lỗi hai lần từ cả `nativeSpeechState` và `nativeSpeechError`.
- `android/app/src/main/java/com/viluong/ai/business/ViLuongBridgePlugin.java`
  - Gắn `sessionId` và timestamp vào `nativeSpeechEnd`.
  - `stopNativeSpeechRecognition` nhận `sessionId` tùy chọn; nếu phiên yêu cầu dừng không còn là phiên hiện tại thì bỏ qua an toàn.
  - Truyền cùng `sessionId` xuống AudioCoordinator để thống nhất dấu vết chẩn đoán.
- `android/app/src/main/java/com/viluong/ai/business/AudioCoordinator.java`
  - Các bước log chẩn đoán mic dùng cùng `sessionId` với Native Bridge thay vì `sid=0` ở các bước khởi đầu.
  - Giữ nguyên một `SpeechRecognizer`, thao tác trên Main thread, `vi-VN`, partial results, watchdog và cơ chế điều phối TTS/audio hiện có.

### Những phần đã kiểm tra tĩnh
- Đã kiểm tra cú pháp TypeScript/TSX bằng TypeScript transpiler: không có lỗi cú pháp.
- Đã phân tích cú pháp 15 file Java: không có lỗi cú pháp Java.
- `AndroidManifest.xml` hợp lệ XML; đã có quyền `RECORD_AUDIO` và intent query cho `android.speech.RecognitionService`.
- Không chỉnh hệ thống đánh thức nền/KWS, NotificationReader, FloatingBubbleService, AiForegroundService, Native TTS, dữ liệu kinh doanh hoặc API key.

### Lưu ý trước khi cài APK
Mã nguồn TypeScript đã được sửa nhưng thư mục WebView assets trong `android/app/src/main/assets/public/` là bản build đóng gói sẵn có trong ZIP đầu vào. Vì vậy cần chạy lại `npm install` (hoặc trình quản lý package tương thích với `bun.lock`), `npm run build` và `npx cap copy android` trước khi build APK để đưa thay đổi TypeScript mới vào APK.

**Giới hạn xác minh trong môi trường hiện tại:** không có `node_modules`, Android SDK hoặc Gradle distribution đã cache. Việc cài dependency bị timeout; do đó chưa thể xác minh TypeScript type-check đầy đủ, Vite production build, Gradle compile hay chạy thử micro trên HONOR WIN. Không tuyên bố APK đã build thành công.

---

# Hướng dẫn Build APK & Kiểm thử Thực tế trên HONOR WIN — VĨ LƯƠNG Ai BUSINESS

## 1. Tóm tắt các phần đã triển khai & kiểm tra trên Source Code
- **Package Android giữ nguyên**: `com.viluong.ai.business` (không đổi Gradle/Capacitor/Java/API key/Firebase/Google Drive).
- **Sửa lỗi Trợ lý không nói phản hồi khi mở nhạc / thực thi lệnh** (`src/components/TabAssistant.tsx`):
  - Xóa điều kiện bỏ qua TTS (`outcome.status !== 'playing_in_app'` và `!musicPlaybackStarted`) để khi người dùng nói *"OK trợ lý, mở bài Thấm Thoát"* hoặc lệnh nhạc/phim/AI, trợ lý luôn xác nhận tự nhiên bằng Native TTS (`AudioCoordinator`), tự động ducking âm lượng nhạc xuống 20% rồi phục hồi khi nói xong, không nói đè/lặp.
- **Đồng bộ Bật/Tắt Trợ lý chạy nền 2 chiều & Trạng thái trung thực** (`AiForegroundService.java`, `ViLuongBridgePlugin.java`, `MainActivity.java`, `capacitorBridge.ts`, `App.tsx`, `TabSettings.tsx`, `TabAssistant.tsx`):
  - Thêm công tắc Bật/Tắt Trợ lý chạy nền đồng bộ ở cả **Tab Cài đặt** và **Tab Trợ lý**, lắng nghe sự kiện `assistantBackgroundStateChanged` khi app quay lại foreground hoặc từ Quick Settings.
  - Hiển thị trạng thái thực tế (`Đang chờ câu gọi`, `Thiếu quyền Micro`, `Lỗi AudioRecord`, `Nghỉ trong túi`, `Mic nền đang tắt`), tuyệt đối không báo giả *"Đang chờ OK trợ lý"* khi thiếu quyền `RECORD_AUDIO` hoặc `AudioRecord` lỗi.
- **Tách độc lập 100% với `NotificationReaderService`**:
  - Khi tắt Trợ lý chạy nền, `AiForegroundService` dừng ngay vòng lặp `AudioRecord`/KWS và hạ Foreground Service khỏi `microphone` (giữ `mediaPlayback` nếu đang đọc thông báo/phát nhạc hoặc tự dừng nếu không dùng). Luồng đọc thông báo Zalo / Messenger / SMS / Ngân hàng và lịch sử thông báo giữ nguyên độc lập.
- **Ô Quick Settings Android 2 chiều** (`QuickAssistantTileService.java`):
  - Bấm từ thanh trạng thái Android bật <-> tắt thực sự `AiForegroundService.setBackgroundAssistantEnabled(...)`, cập nhật `Tile.STATE_ACTIVE` / `STATE_INACTIVE` / `STATE_UNAVAILABLE`, đồng bộ về WebView khi quay lại app. Khi tắt từ Quick Settings không tự mở `MainActivity`.
- **Adaptive Hybrid Voice Engine + Local KWS Tiếng Việt ngoại tuyến**:
  - Thêm `AdaptiveVoiceDiagnosticProbe.java` kiểm tra thực tế `SoundTriggerManager`, quyền đặc quyền (`CAPTURE_AUDIO_HOTWORD`, `MANAGE_SOUND_TRIGGER`, `BIND_HOTWORD_DETECTION_SERVICE`), `ROLE_ASSISTANT`, `VoiceInteractionService`, và khả năng mở `AudioRecord`.
  - Tích hợp `OfflineKwsEngine.java` (`com.alphacephei:vosk-android:0.3.70@aar` + `net.java.dev.jna:jna:5.13.0@aar`) cùng model `vosk-model-small-vn-0.4` đặt sẵn tại `android/app/src/main/assets/kws-vi/`.
  - Chỉ sử dụng `AudioRecord` + Local KWS (`Pre-VAD` hangover 2.8 giây), đóng/giải phóng `AudioRecord` trước khi chuyển sang `SpeechRecognizer` (tránh tranh chấp mic giữa 2 engine).
  - Thêm mục **Chẩn đoán Adaptive Hybrid Voice Engine** trong **Tab Cài đặt** và hộp thoại Chẩn đoán hệ thống.

> **Lưu ý minh bạch về môi trường build của gói đã sửa**: Môi trường có JDK 21 nhưng không có `node_modules`, Android SDK hoặc Gradle distribution đã cache; thao tác cài dependency bị timeout. Vì vậy các bước type-check đầy đủ, Vite production build, Capacitor sync và Gradle assembleDebug chưa được xác minh trong phiên sửa này. Không có máy HONOR WIN thật để kiểm thử mic phần cứng.

---

## 2. Các bước Build APK trên máy tính (Android Studio hoặc Terminal)

1. Giải nén file `vi-luong-ai-business-complete.zip` ra một thư mục sạch (ví dụ `C:\Projects\ViLuongBusiness` hoặc `~/Projects/ViLuongBusiness`).
2. Nếu chỉnh sửa thêm code Web/React:
   ```bash
   npm install
   npm run build
   npx cap copy android
   ```
   *(Nếu không sửa code Web, thư mục `android/app/src/main/assets/public/` trong ZIP đã được đồng bộ sẵn bản build mới nhất.)*
3. Mở thư mục `android/` trong **Android Studio** (hoặc chạy bằng Gradle):
   - Trong Android Studio: chờ Gradle Sync tải `com.alphacephei:vosk-android:0.3.70` và `net.java.dev.jna:jna:5.13.0` từ Maven Central.
   - Kiểm tra xem `android/app/src/main/assets/kws-vi/` có đủ 4 thư mục `am/`, `conf/`, `graph/`, `ivector/` và file `kws-version.txt`.
   - Chọn **Build > Build Bundle(s) / APK(s) > Build APK(s)** hoặc chạy dòng lệnh:
     ```bash
     cd android
     ./gradlew assembleDebug
     ```
4. Cài đặt file `android/app/build/outputs/apk/debug/app-debug.apk` lên điện thoại **HONOR WIN** qua ADB hoặc chép trực tiếp.

---

## 3. Danh sách Kiểm thử Thực tế trên điện thoại HONOR WIN

1. **Cấp quyền ban đầu & HONOR MagicOS Chạy ngầm**:
   - Cấp quyền Micro (`RECORD_AUDIO`), Quyền truy cập Thông báo (`NotificationListener`), Bong bóng nổi, và đặt **Khởi chạy thủ công (Manual Launch)** trong Trình quản lý pin HONOR MagicOS.
2. **Kiểm tra Trợ lý phản hồi bằng giọng nói khi mở nhạc**:
   - Gọi *"OK trợ lý, mở bài Thấm Thoát"* (hoặc bấm Mic nói *"Mở bài Thấm Thoát"*).
   - Xác nhận trợ lý nói câu xác nhận tự nhiên qua loa điện thoại, nhạc nền mở trong app và tự giảm âm lượng nhẹ khi trợ lý đang nói, sau đó tự nâng lại bình thường.
3. **Kiểm tra Bật/Tắt Trợ lý chạy nền đồng bộ (Tab Cài đặt <-> Tab Trợ lý)**:
   - Tắt công tắc **Trợ lý chạy nền** ở **Tab Cài đặt** -> kiểm tra **Tab Trợ lý** chuyển ngay sang *"Mic chạy nền đang tắt"*.
   - Thử thu hồi quyền Micro trong Cài đặt Android -> quay lại app -> kiểm tra trạng thái hiển thị *"Thiếu quyền Micro"* (không báo giả đang chờ câu gọi).
4. **Kiểm tra Độc lập hoàn toàn với Đọc thông báo**:
   - Khi công tắc **Trợ lý chạy nền** đang **TẮT**, gửi thử tin nhắn Zalo hoặc thông báo biến động số dư ngân hàng từ máy khác.
   - Xác nhận ứng dụng **vẫn đọc to thông báo và ghi nhật ký bình thường**, không bị ảnh hưởng khi tắt mic nền.
5. **Kiểm tra Quick Settings Tile 2 chiều**:
   - Kéo thanh Quick Settings Android xuống, bấm **Sửa**, kéo ô **OK Trợ lý AI** lên.
   - Bấm ô khi đang BẬT -> ô đổi trạng thái OFF (`Mic nền đang tắt`), **không** tự bật app lên, giữ nguyên thông báo đọc Zalo/Ngân hàng. Mở app -> cả Tab Cài đặt và Tab Trợ lý đều đồng bộ OFF.
   - Bấm ô khi đang TẮT -> ô đổi trạng thái ON (`Đang chờ câu gọi`).
6. **Kiểm tra Adaptive Hybrid Voice Engine trên HONOR WIN**:
   - Mở **Tab Cài đặt -> Chẩn đoán Adaptive Hybrid Voice Engine** -> bấm **Kiểm tra lại phần cứng thoại**.
   - Ghi nhận thực tế xem HONOR WIN có cấp quyền `CAPTURE_AUDIO_HOTWORD` / `SoundTrigger` cho APK bên thứ ba hay không (thông thường Android 14+ sẽ giữ quyền SoundTrigger cho trợ lý hệ thống và app tự động chạy ở chế độ `SOFTWARE_KWS` dùng `vosk-model-small-vn-0.4` ngoại tuyến).


## Google Sign-In / Google Drive (bắt buộc cấu hình Android)

Dự án chạy Capacitor 9 nên plugin `@capacitor-firebase/authentication` đã được nâng lên nhánh 9.x tương thích. Trước khi build APK Android, cần đặt file Firebase Android thật tại `android/app/google-services.json` cho package `com.viluong.ai.business`, có OAuth Web client (`client_type=3`). Xem `FIREBASE_ANDROID_SETUP.md` để lấy SHA-1/SHA-256, bật Google provider và cấu hình GitHub Actions secrets. Build Android sẽ dừng rõ ràng nếu file cấu hình thiếu/sai thay vì tạo APK có đăng nhập Google bị hỏng.
