KIỂM THỬ TÍCH HỢP TV2

Chạy tại thư mục n01sport:
node tests/integration/tv2/run.cjs
Thêm --real-time để chờ đủ 15 phút thực tế trong ca hết hạn.

Đã đăng ký 155 mã, cả 155 ca có thể chạy.
Số ca sẵn sàng không đồng nghĩa số ca đã đạt. Xem report.html của từng lượt để biết kết quả MySQL.

PASS: assertion đã viết đạt. FAIL: có lỗi. BLOCKED_FEATURE: còn thiếu
chức năng/adapter, không tính là đạt. Mã thoát 2 khi chỉ còn ca bị chặn.

Mỗi lượt tạo schema test mới; không reset database đang dùng. Bộ chạy
tự mở Express trên cổng ngẫu nhiên. Cần MySQL, node_modules và cấu hình
.env hiện có của dự án. Gói không chứa mật khẩu.

Chế độ nhanh chỉ điều khiển thời gian của tiến trình test và phiên DB,
không đổi giờ máy. Timeout sandbox chưa thay thế kiểm tra cổng thật.
Không có kiểm thử JavaScript hay giao diện trình duyệt toàn tuyến.

Báo cáo được lưu theo lần chạy trong outputs/tv2-results.
Xem 15-ca-bo-sung.md và chi tiết từng ca trong report.html để biết phạm vi.
