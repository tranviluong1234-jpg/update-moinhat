# Báo cáo đồng bộ danh bạ Android — 20/12/2026

## Phần đã cập nhật
- `android/app/src/main/AndroidManifest.xml`: khai báo `WRITE_CONTACTS` (giữ `READ_CONTACTS`).
- `android/app/src/main/java/com/viluong/ai/business/ViLuongBridgePlugin.java`: thêm `upsertBusinessContact`, xin quyền đọc/ghi, thêm/cập nhật RawContact và các dòng StructuredName, Phone TYPE_MOBILE, StructuredPostal TYPE_WORK, Note nhận diện `VĨ LƯƠNG BUSINESS`. Ưu tiên `androidContactId`; nếu không có thì đối chiếu SĐT chuẩn hóa để tránh tạo trùng.
- `src/utils/capacitorBridge.ts`: thêm API gọi native upsert; giữ nguyên API `pickContactPhone`.
- `src/types/app.ts`: thêm trường tùy chọn `androidContactId` cho khách hàng để cập nhật đúng liên hệ khi sửa.
- `src/App.tsx`: chuẩn hóa tên/SĐT/địa chỉ khi lưu khách; tự đồng bộ sau sửa khách, tạo đơn có khách và cập nhật đơn; thêm đồng bộ hàng loạt theo lô 20 khách và lưu lại RawContact ID.
- `src/components/TabCustomers.tsx`: thêm nút `Đồng bộ danh bạ`, hiển thị số thêm/cập nhật/lỗi/bỏ qua.

## Hành vi quyền
- Nếu quyền bị từ chối, khách/đơn vẫn được lưu nội bộ; trả thông báo rõ trạng thái đồng bộ.
- Picker danh bạ cũ vẫn dùng `pickContactPhone` và quyền READ_CONTACTS, không bị thay thế.

## Kiểm tra
- TypeScript transpile syntax: `src/App.tsx`, `TabCustomers.tsx`, `capacitorBridge.ts`, `types/app.ts` đều không có diagnostic cú pháp.
- AndroidManifest XML parse: đạt.
- Chưa chạy Gradle/Android build hoặc thử thao tác danh bạ trên thiết bị thật; chưa thể xác nhận hành vi runtime.
- Không sửa TTS, giọng đọc, KWS hoặc wake word.
