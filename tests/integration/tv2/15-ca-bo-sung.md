# Kịch bản bổ sung cho 15 ca TV2

Tất cả 15 kịch bản bên dưới dùng mã hiện hành của dự án.

| Mã | Chuẩn bị và thao tác | Kiểm tra kết quả | Điều kiện chạy |
|---|---|---|---|
| CANCEL-011 | Tạo booking bằng HTTP, ghi created_at/expires_at; kiểm tra ngay trước và sau 900.000 ms; chạy job thu hồi | Trước hạn chiếm giờ; sau hạn giải phóng giờ, job chuyển EXPIRED | Chạy nhanh với đồng hồ kiểm soát; `--real-time` chờ đủ 15 phút thật |
| INT-002 | HLV đã đăng nhập; đổi trạng thái tài khoản sang LOCKED để dựng tình huống; dùng lại cookie cũ xem/tạo/huỷ booking | Trigger thu hồi phiên; các HTTP thao tác chuyển tới đăng nhập; booking cũ không đổi | Chạy được; chưa kiểm tra màn quản trị khoá tài khoản |
| INT-004 | Owner đổi phường bằng HTTP; tìm cùng sân theo phường mới và cũ; khôi phục | Xuất hiện ở phường mới, biến mất ở phường cũ | Chạy được |
| INT-005 | Dùng sân riêng có booking xác nhận 16:00; Manager đổi giờ thành 06:00–20:00 qua HTTP; xem API lịch và thử đặt 04:00; khôi phục | Lịch đóng ngoài giờ; backend trả 409; booking trong giờ không mất | Chạy được; chưa kiểm tra JavaScript trình duyệt |
| INT-010 | Thử TV2_PENDING trước duyệt; Owner duyệt qua chức năng thật; thử lại | Trước duyệt bị từ chối; sau duyệt còn đủ điều kiện thì giá còn 88.000đ | Đã nối HTTP; kiểm tra thêm sai quyền và duyệt lặp |
| INT-011 | Bắt đầu từ fixture CHECKED_IN; Staff báo sự cố, Manager chặn/đề xuất, Owner duyệt/hoàn qua HTTP | CANCELLED, có lịch sử và thời điểm huỷ, hoàn đúng 100% khoản đã thu | Chạy được cho luồng TV2; chưa kiểm tra check-in thật của TV3 hoặc trường stopped_at riêng |
| INT-012 | Booking có trả tiền và sử dụng mã; kiểm soát thời gian đang chơi; check-in và dừng sớm qua HTTP | COMPLETED, giữ nguyên tiền trọn khung, không refund, mã vẫn USED và stopped_at đúng giờ thực tế | Đã nối chức năng; kiểm tra thêm dừng lặp và khách không có quyền thao tác lễ tân |
| INT-013 | Lễ tân được phân công tra booking cùng và khác cơ sở | Cùng cơ sở xem được; khác cơ sở không lộ booking; khách bị từ chối | Đã nối màn tra và kiểm tra cả truy cập bằng ID khác cơ sở |
| INT-014 | Ghi số liệu báo cáo cùng cơ sở/kỳ thu; duyệt huỷ để tạo refund PENDING; đọc lại báo cáo thật | Doanh thu chưa bị trừ; mục đang chờ hoàn tăng đúng khoản duyệt | Đã nối báo cáo thật, kèm kiểm tra quyền xem |
| INT-015 | Đọc báo cáo trước/sau callback hoàn SUCCEEDED; gửi lại callback | Trừ đúng khoản thực hoàn một lần; pending giảm; callback lặp không nhân bản | Đã nối báo cáo thật |
| INT-019 | Chặn sân có giờ mở dự kiến; đưa đồng hồ phiên test qua mốc đó; Manager xác nhận mở lại | Qua dự kiến vẫn BLOCKED; sau mở, booking đã trả tiền vẫn BOOKED và chỉ giờ trống mới AVAILABLE | Chạy được với đồng hồ kiểm soát |
| INT-021 | Ba booking đã trả tiền riêng; đặt đồng hồ phiên DB và JS tại mốc start_at−12h, lệch −1/0/+1 ms; thử huỷ | Trước và đúng mốc được huỷ; sau mốc bị từ chối và vẫn CONFIRMED | Chạy được nếu MySQL hỗ trợ đồng hồ phiên; kiểm tra khả năng này trước khi dùng |
| INT-022 | Booking/payment chờ; hai kết nối chạy callback và expire job cạnh tranh sau hạn, có khoá sân làm điểm đồng bộ | Booking EXPIRED, khoản thu LATE_SUCCESS, giờ AVAILABLE, một payment event; không xác nhận lại | Chạy được; deadlock có thể được thử lại tối đa hai lần |
| INT-024 | Dựng timeout nhận callback tại ranh giới service sandbox; mở lại QR/tạo yêu cầu nhiều lần; sau đó giao callback thành công | Chờ kết quả vẫn PENDING, không kéo dài expires_at, không thêm giao dịch; callback phục hồi xác nhận đúng booking | Chạy được ở phạm vi service sandbox; không xác nhận timeout mạng của cổng thật |
| INT-025 | Manager lưu ghi chú booking cùng cơ sở; thử ghi khác cơ sở và bằng khách | Lưu đúng nội dung, từ chối sai quyền, không ghi đè bởi khách | Dùng form và route của màn quản lý booking |

## Kết nối chức năng

Controller, model, route và view nằm trong src/. Các thay đổi schema nằm trong database/.

Các adapter approvePromotion, stopEarly, receptionLookup, revenue và saveNote đều gọi route HTTP của ứng dụng.

| Adapter | Đầu vào | Trách nhiệm và kết quả trả về |
|---|---|---|
| approvePromotion | owner, manifest | Gọi route duyệt TV2_PENDING thật, kiểm tra HTTP; test tự kiểm tra giá trước/sau |
| stopEarly | staff, bookingId | Gọi chức năng dừng sớm thật bằng nhân viên có phân công lễ tân; kiểm tra HTTP thành công; test tự kiểm tra DB |
| receptionLookup | staff, code | Tra bằng route thật. Trả `{found:true, bookingId}` khi xem được; `{found:false}` khi bị từ chối/không tìm thấy |
| revenue | owner, facilityId, period | Đọc chỉ tiêu doanh thu ròng từ báo cáo ứng dụng theo cơ sở và kỳ thu/hoàn truyền vào. Trả `{net: số VND, source: đường dẫn báo cáo}`. Không tính một công thức SQL riêng để thay cho báo cáo |
| saveNote | actor, bookingId, note | Gọi route ghi chú thật, trả `{status: mã HTTP}`; test kiểm tra nội dung và quyền trong DB |

Các `owner`, `manager`, `staff` và `actor` là hàm yêu cầu HTTP đã đăng nhập:

```js
await owner('/duong-dan-thuc-te', 303, { /* trường form thực tế */ });
const response = await actor('/duong-dan-thuc-te', null, fields);
// response có status, text và location. null nghĩa là adapter tự kiểm tra status.
```

Không đoán đường dẫn hoặc tên trường. Cần lấy chúng từ router/controller đã được triển khai. Nhân viên phải có phân công lễ tân của cơ sở để kiểm tra INT-012/013 đúng phạm vi.

## Chạy

```powershell
node .\tests/integration/tv2\run.cjs "D:\Code\WEB\n01sport"
# Hoặc chờ hết hạn thật, mất thêm khoảng 15 phút:
node .\tests/integration/tv2\run.cjs "D:\Code\WEB\n01sport" --real-time
```

Mỗi lần chạy tạo schema test mới. Chế độ nhanh chỉ điều khiển đồng hồ của tiến trình test và các kết nối MySQL của bộ test; không thay giờ Windows hay giờ MySQL toàn cục. Nếu DB không hỗ trợ đồng hồ phiên, ca liên quan phải báo lỗi kiểm tra khả năng, không được báo PASS.

Tham khảo cơ chế đồng hồ phiên MySQL: https://dev.mysql.com/doc/refman/8.0/en/server-system-variables.html#sysvar_timestamp . Bộ test kiểm tra lại UTC_TIMESTAMP của kết nối khớp mốc cần thiết trước khi chạy assertion thời gian.

Mã thoát 0: không có ca lỗi/bị chặn. Mã 1: có FAIL. Mã 2: không có FAIL nhưng còn BLOCKED_FEATURE. Mã 2 không phải lỗi kết nối; mở report.html để xem chức năng còn thiếu.
