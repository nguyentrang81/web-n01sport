const express = require('express');
const accountController = require('../controllers/account.controller');
const { requireAuth } = require('../middlewares/require-auth');

const bookings = require('../controllers/booking.controller');
const payments = require('../controllers/payment.controller');
const notifications = require('../controllers/notification.controller');
const { requireRole } = require('../middlewares/require-role');
const { ROLES } = require('../constants/roles');

const router = express.Router();
const customerAccess = [requireAuth, requireRole(ROLES.CUSTOMER, ROLES.COACH)];

// Phân hệ 01: Hồ sơ cá nhân & Đổi mật khẩu (TV1)
router.get('/tai-khoan/ho-so', requireAuth, accountController.showProfile);
router.post('/tai-khoan/ho-so', requireAuth, accountController.updateProfile);
router.post('/tai-khoan/mat-khau', requireAuth, accountController.changePassword);

router.get('/tai-khoan/lich-dat', ...customerAccess, bookings.list);
router.get('/tai-khoan/giao-dich', ...customerAccess, payments.history);
router.get('/tai-khoan/lich-dat/:id', ...customerAccess, bookings.show);
router.post('/tai-khoan/lich-dat/:id/ghi-chu', ...customerAccess, bookings.saveOwnNote);
router.post('/tai-khoan/lich-dat/:id/huy', ...customerAccess, bookings.cancel);
router.get('/tai-khoan/lich-dat/:id/thanh-toan', ...customerAccess, payments.qr);
router.get('/tai-khoan/lich-dat/:id/thanh-toan/trang-thai', ...customerAccess, payments.statusJson);
router.post('/tai-khoan/lich-dat/:id/thanh-toan', ...customerAccess, payments.request);
router.get('/tai-khoan/lich-dat/:id/bien-nhan', ...customerAccess, payments.receipt);

// Phân hệ 07: Thông báo trong ứng dụng (TV3)
router.get('/tai-khoan/thong-bao', requireAuth, notifications.index);
router.post('/tai-khoan/thong-bao/:id/doc', requireAuth, notifications.markRead);
router.post('/tai-khoan/thong-bao/doc-tat-ca', requireAuth, notifications.markAllRead);

module.exports = router;
