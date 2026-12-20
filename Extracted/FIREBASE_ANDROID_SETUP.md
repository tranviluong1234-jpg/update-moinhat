# Cấu hình đăng nhập Google và Google Drive cho VĨ LƯƠNG BUSINESS

## Trạng thái trong source

- Android package: `com.viluong.ai.business`.
- Capacitor: 9.x.
- Firebase Authentication plugin: 9.x (đồng bộ major với Capacitor 9).
- Google provider đã khai báo trong `capacitor.config.ts`.
- `rgcfaIncludeGoogle = true` đã có trong `android/variables.gradle`.
- Quyền Drive được yêu cầu bằng OAuth scope `https://www.googleapis.com/auth/drive.file`.
- JSON backup gồm `orders`, `customers`, `inventory` và các thiết lập/dữ liệu liên quan.

## Việc bắt buộc làm trong Firebase Console

1. Mở Firebase project đang dùng cho VĨ LƯƠNG BUSINESS: `viluongbusiness-40c7f`.
2. Trong Project settings > Your apps, thêm hoặc chọn Android app có package chính xác `com.viluong.ai.business`.
3. Lấy SHA-1 và SHA-256 của chứng thư ký APK. Chạy trong thư mục `android`:

   ```bash
   ./gradlew signingReport
   ```

   Thêm cả SHA-1 và SHA-256 của cấu hình debug/release tương ứng vào Android app trong Firebase Console. Nếu phát hành qua Google Play, thêm cả chứng thư Play App Signing.

4. Vào Authentication > Sign-in method (hoặc Sign-in providers), bật Google và lưu cấu hình.
5. Trong Google Cloud Console của cùng project, vào APIs & Services > Library, bật **Google Drive API**. Nếu ứng dụng ở chế độ Testing, vào OAuth consent screen và thêm đúng Gmail sẽ đăng nhập vào danh sách Test users.
6. Tải lại file `google-services.json` của Android app nói trên.
7. Đặt file vào đúng đường dẫn:

   `android/app/google-services.json`

   File phải có client Android cho `com.viluong.ai.business` và OAuth client loại `3` (Web client), được Google Services plugin sinh thành `default_web_client_id`.

## Đồng bộ và build

```bash
# Nếu dùng Bun (dự án có bun.lock):
bun install

# Hoặc dùng npm:
npm install --legacy-peer-deps

npx cap sync android
cd android
./gradlew clean assembleDebug
```

Không tự tạo hoặc sửa tay `google-services.json`, `default_web_client_id`, SHA-1 hay OAuth client ID. Phải tải file thật từ Firebase Console.

## GitHub Actions

Nếu build trên GitHub Actions, lưu nội dung file JSON vào repository secret `GOOGLE_SERVICES_JSON_BASE64` (Base64 của toàn bộ file) hoặc `GOOGLE_SERVICES_JSON` (nội dung JSON nguyên bản). Workflow sẽ dừng sớm nếu thiếu file, sai package hoặc thiếu Web OAuth client để tránh phát hành APK có nút Google nhưng không đăng nhập được.

## Luồng sao lưu

Sau khi đăng nhập và cấp quyền Drive, ứng dụng tạo/ghi đè file JSON trong `ViLuongBUSINESS/Backup`. Bản JSON chứa đầy đủ danh sách khách hàng và đơn hàng. Đây là cơ chế sao lưu/khôi phục theo snapshot JSON, không phải cơ chế gộp dữ liệu trực tiếp theo thời gian thực giữa nhiều thiết bị. Khi token hết hạn hoặc Drive trả 401, ứng dụng xóa token cũ khỏi phiên cục bộ và yêu cầu đăng nhập lại; sao lưu cục bộ vẫn được giữ nguyên.
