# Hướng dẫn làm việc nhóm bằng Git & GitHub — Dự án N01SPORT

Tài liệu này giúp cả 3 thành viên làm việc đồng bộ trên cùng 1 repository (`nguyentrang81/web-n01sport`), giữ lịch sử commit rõ ràng và hạn chế tối đa xung đột code (merge conflict).

---

## 1. Cấu trúc nhánh của nhóm

| Nhánh | Chủ sở hữu | Vai trò |
|---|---|---|
| `main` | Cả nhóm (Nhóm trưởng duyệt PR) | Bản chuẩn ổn định, luôn chạy được. **Không push trực tiếp vào `main`.** |
| `Thanh` | Thành viên 1 (TV1) | Phát triển các phân hệ của TV1 |
| `tv2-trang` | Thành viên 2 (TV2) | Phát triển các phân hệ của TV2 |
| `TV3_Truong` | Thành viên 3 (TV3) | Phát triển các phân hệ của TV3 |

---

## 2. Phân vùng thư mục & file phụ trách

Để tránh sửa trùng cùng một file, mỗi thành viên tập trung chỉnh sửa trong phạm vi phân hệ của mình:

- **TV1 (`Thanh`) — Tài khoản, Sân công khai & Quản trị**:
  - `src/controllers/auth.controller.js`, `account.controller.js`, `court.controller.js`, `admin.controller.js`
  - `src/routes/auth.routes.js`, `public.routes.js`, `admin.routes.js`
  - `src/views/auth/`, `src/views/public/`, `src/views/admin/`
- **TV2 (`tv2-trang`) — Đặt sân, Lịch trống, Hoàn tiền & Sự cố sân**:
  - `src/services/availability.service.js`, `booking.service.js`, `payment.service.js`
  - `src/controllers/booking.controller.js`, `payment.controller.js`, `refund.controller.js`, `incident.controller.js`
  - `src/views/customer/bookings/`, `src/views/management/incidents/`, `src/views/owner/`
- **TV3 (`TV3_Truong`) — Lễ tân, F&B, Nhân sự, Khuyến mãi, Thông báo, Doanh thu & VietQR/SePay**:
  - `src/controllers/reception.controller.js`, `sale.controller.js`, `employee.controller.js`, `promotion.controller.js`, `notification.controller.js`, `report.controller.js`
  - `src/services/sepay.service.js`, `src/integrations/payments/vietqr.js`
  - `src/views/reception/`, `src/views/management/employees/`, `src/views/management/promotions/`, `src/views/management/reports/`

> **Lưu ý:** Với các file dùng chung (`src/app.js`, `src/views/partials/header.ejs`, `public/css/style.css`, `database/`), hãy nhắn trước trong nhóm để tránh 2 người sửa cùng lúc.

---

## 3. Cài đặt lần đầu trên máy cá nhân

```cmd
git clone https://github.com/nguyentrang81/web-n01sport.git
cd web-n01sport
npm install
```

Tạo file `.env` cục bộ từ `.env.example` (điền thông tin MySQL trên máy mình):

```cmd
copy .env.example .env
```

Nạp database MySQL 8.0 (nếu chạy local):

```cmd
"C:\Program Files\MySQL\MySQL Server 8.0\bin\mysql.exe" -h 127.0.0.1 -P 3306 -u root -p --default-character-set=utf8mb4 < database\install.sql
"C:\Program Files\MySQL\MySQL Server 8.0\bin\mysql.exe" -h 127.0.0.1 -P 3306 -u root -p --default-character-set=utf8mb4 < database\seeds\002_full_roles_demo.sql
```

---

## 4. Quy trình 5 bước mỗi lần làm việc

### Bước 1: Chuyển sang đúng nhánh của mình
```cmd
git checkout Thanh        :: TV1
git checkout tv2-trang    :: TV2
git checkout TV3_Truong   :: TV3
```

### Bước 2: Cập nhật code mới nhất từ `main`
```cmd
git fetch origin
git merge origin/main
```

### Bước 3: Code & kiểm tra chạy thử
```cmd
npm run dev
```
Chạy bộ test kiểm tra không làm hỏng chức năng của thành viên khác:
```cmd
node --test tests/unit/*.test.js
```

### Bước 4: Kiểm tra thay đổi & Commit
```cmd
git status
git add .
git commit -m "feat(tv1): mô tả ngắn gọn chức năng vừa làm"
```

Quy ước tiền tố commit:
- `feat(...)`: thêm tính năng mới
- `fix(...)`: sửa lỗi
- `style(...)`: chỉnh giao diện CSS/HTML
- `docs(...)`: cập nhật tài liệu

### Bước 5: Đẩy lên nhánh riêng & tạo Pull Request (PR)
```cmd
git push origin <ten-nhanh-cua-minh>
```
Sau đó vào GitHub → bấm **Compare & pull request** (`<nhánh của mình>` → `main`) → ghi ngắn gọn những gì đã làm để nhóm trưởng review và bấm **Merge**.

---

## 5. Xử lý khi gặp xung đột (Merge Conflict)

Nếu Git báo `CONFLICT` khi chạy `git merge origin/main`:
1. Mở các file báo đỏ trong **VS Code** — VS Code sẽ hiển thị rõ 2 khối `Current Change` (code của bạn) và `Incoming Change` (code từ `main`).
2. Chọn giữ phần phù hợp (`Accept Current`, `Accept Incoming`, hoặc `Accept Both`), lưu file.
3. Chạy lại:
   ```cmd
   git add .
   git commit -m "chore: xử lý conflict với main"
   git push origin <ten-nhanh-cua-minh>
   ```

---

## 6. Nguyên tắc bảo mật bắt buộc

- **Tuyệt đối không commit file `.env`** hoặc mật khẩu database, số tài khoản ngân hàng, API Key (`SEPAY_WEBHOOK_KEY`, `GOOGLE_CLIENT_SECRET`) vào Git.
- Chỉ cập nhật tên biến mẫu (không điền giá trị thật) trong `.env.example`.
