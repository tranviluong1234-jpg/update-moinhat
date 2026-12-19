# Sửa thao tác nhấn giữ thẻ khách hàng — 19/12/2026

## Hành vi mới
- Nhấn giữ khoảng 600 ms trên vùng trống/nội dung thẻ khách hàng (không phải nút/link/form) sẽ hiện bảng thao tác.
- Bảng thao tác áp dụng cho đơn hàng gần nhất của khách đó, hiển thị mã đơn để tránh nhầm.
- Có nút **Sửa đơn** dùng lại luồng sửa đơn hiện có.
- Có nút **Xóa đơn**; trước khi xóa phải bấm **Xác nhận xóa** hoặc **Hủy**.
- Xóa dùng callback `handleDeleteOrder` hiện có của ứng dụng, do đó cập nhật danh sách đơn và xóa lịch giao máy/bảo hành liên quan theo luồng sẵn có.
- Có nút **Đóng** để ẩn bảng thao tác.

## Bảo vệ thao tác thường ngày
- Không kích hoạt nhấn giữ khi bắt đầu trên nút, liên kết, input, textarea, select hoặc phần tử role=button.
- Nếu ngón tay di chuyển quá 12 px trước khi đủ thời gian giữ, hủy thao tác nhấn giữ để không cản cuộn.
- Không dùng `preventDefault` trên luồng touch/pointer; chỉ chặn menu ngữ cảnh mặc định khi nhấn giữ.

## File đã sửa
- `src/components/TabCustomers.tsx`
- `src/App.tsx`

## Kiểm tra
- Đã kiểm tra cấu trúc thay đổi và nối callback xóa đơn vào TabCustomers.
- TypeScript compiler không thể hoàn tất kiểm tra dự án do `node_modules` chưa được cài; các module React/Capacitor không có trong môi trường. Compiler cũng báo một tham chiếu `tabs` trước khai báo trong `App.tsx`; cần kiểm tra lại sau khi cài đúng dependencies.
- Chưa build APK và chưa thử thao tác trên điện thoại. Vì vậy chưa thể xác nhận runtime.
