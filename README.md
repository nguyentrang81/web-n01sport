# N01SPORT

## Bàn giao TV2 cho TV1 và TV3

| Thành viên | Điểm tích hợp cần kiểm tra |
|---|---|
| TV1 | TV2 dùng phiên đăng nhập và vai trò sẵn có. Khách đặt sân từ `/san`; lễ tân báo sự cố ở `/quan-ly/su-co`, quản lý thao tác theo phạm vi cơ sở và chủ hệ thống duyệt hủy/hoàn tiền. Để thử đặt sân, cơ sở cần có sân đang hoạt động, lịch mở cửa và bảng giá đã duyệt cho khung giờ chọn. |
| TV3 | Dùng mã booking để đối chiếu giữa lịch đặt, giao dịch và biên nhận. Lễ tân check-in, hoàn tất hoặc dừng sớm tại `/le-tan/lich-dat`. Quản lý xem lịch và ghi chú tại `/quan-ly/lich-dat`, xem doanh thu tại `/quan-ly/doanh-thu`. QR và hoàn tiền trong luồng demo dùng cổng mô phỏng. |

Khi ghép nhánh, đi cùng mã trong `src/`, tài nguyên giao diện trong `public/`, thay đổi SQL trong `database/` và bộ kiểm thử trong `tests/`. Bản cài mới dùng `database/install.sql`. Với database đã có, đối chiếu schema trước khi áp dụng các migration còn thiếu trong `database/migrations/16_*`, `17_*` và `18_*` theo thứ tự. Cập nhật quyền từ `database/app_role.sql` nếu backend dùng role MySQL của dự án. Xem [hướng dẫn database](database/README.md) để cấu hình kết nối và cấp quyền.


## Kiểm tra phần TV2 trên máy Windows

Mở PowerShell tại thư mục dự án. MySQL cần đang chạy và thông tin đăng nhập phải khớp với cấu hình kết nối của web.

```powershell
npm install
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
# Cập nhật DB_HOST, DB_PORT, DB_USER và DB_PASSWORD trong .env theo máy
powershell -ExecutionPolicy Bypass -File .\database\tests\run.ps1 -SeedDemo
$env:DB_NAME = 'n01sport_test_<ma_in_o_dong_Test_database>'
$env:PORT = '3102'
npm run dev
```

Thay giá trị `DB_NAME` bằng tên database thử mà lệnh trước đó in ra. Mở [Tìm sân](http://localhost:3102/san) rồi đăng nhập bằng một trong bốn tài khoản mẫu. Mật khẩu chung là `Password123!`.

| Tài khoản | Màn hình để thử |
|---|---|
| `customer@n01sport.vn` | [Tìm sân](http://localhost:3102/san) và [Lịch đặt của tôi](http://localhost:3102/tai-khoan/lich-dat) |
| `staff@n01sport.vn` | [Báo sự cố](http://localhost:3102/quan-ly/su-co) |
| `manager@n01sport.vn` | [Chặn sân và đề xuất hủy](http://localhost:3102/quan-ly/su-co) |
| `owner@n01sport.vn` | [Duyệt hủy, thanh toán và hoàn tiền thử](http://localhost:3102/chu-he-thong/hoan-tien) |

1. Chọn phường **Hòa Cường**, sân **Cầu lông Thảm Yonex 01** và một ngày cách hôm nay ít nhất hai ngày. Khung **16:30–17:30** có giá **110.000đ**. Áp mã `DANANG20` thì còn **88.000đ**.
2. Giữ sân và tạo QR. Đăng nhập Chủ hệ thống ở trình duyệt khác hoặc cửa sổ ẩn danh, tìm theo mã booking và chọn **Mô phỏng thu thành công**. Tải lại lịch đặt của khách để thấy **Đã xác nhận** và biên nhận. QR dùng trong cổng mô phỏng của dự án.
3. Dùng tài khoản Nhân viên báo sự cố trên sân đó. Dùng tài khoản Quản lý chọn **Chặn sân ngay**, rồi gửi đề xuất hủy cho booking. Chủ hệ thống duyệt hủy để booking chuyển **Đã hủy** và khoản **88.000đ** chuyển **Đang xử lý**. Bấm **Mô phỏng hoàn thành công** để thấy **Đã hoàn tiền**.
4. Thử nhanh các nhánh khác trên sân đang mở. Mã `TV2FREE100` xác nhận lịch **0đ** ngay. Tự hủy một booking được phép trước giờ chơi ít nhất **12 giờ** để kiểm tra giải phóng khung giờ. Chọn **Mô phỏng thu thất bại** để kiểm tra việc tạo lại QR trong thời gian giữ sân.

Để chạy kiểm thử tự động, tạo một database thử mới bằng lệnh trên, đặt `DB_NAME` theo tên mới và chạy `node --test database/tests/tv2.test.js`. Bài kiểm thử tạo booking và giao dịch mẫu, nên dùng database riêng với database đang mở để thử tay.

Chạy toàn bộ kiểm thử tích hợp TV2 từ thư mục dự án bằng `node tests/integration/tv2/run.cjs`. Bộ chạy dựng schema kiểm thử riêng và lưu báo cáo vào `outputs/tv2-results/`.
