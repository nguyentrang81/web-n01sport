const express = require('express');
const accountController = require('../controllers/account.controller');
const { requireAuth } = require('../middlewares/require-auth');

const bookings = require('../controllers/booking.controller');
const payments = require('../controllers/payment.controller');
const { requireRole } = require('../middlewares/require-role');
const { ROLES } = require('../constants/roles');

const router = express.Router();
const customerAccess = [requireAuth, requireRole(ROLES.CUSTOMER, ROLES.COACH)];

// Phân hệ 01: Hồ sơ cá nhân & Đổi mật khẩu (TV1)
router.get('/tai-khoan/ho-so', requireAuth, accountController.showProfile);
router.post('/tai-khoan/ho-so', requireAuth, accountController.updateProfile);
router.post('/tai-khoan/mat-khau', requireAuth, accountController.changePassword);

router.get('/tai-khoan/lich-dat', ...customerAccess, bookings.list);
router.get('/tai-khoan/lich-dat/:id', ...customerAccess, bookings.show);
router.post('/tai-khoan/lich-dat/:id/huy', ...customerAccess, bookings.cancel);
router.get('/tai-khoan/lich-dat/:id/thanh-toan', ...customerAccess, payments.qr);
router.post('/tai-khoan/lich-dat/:id/thanh-toan', ...customerAccess, payments.request);
router.get('/tai-khoan/lich-dat/:id/bien-nhan', ...customerAccess, payments.receipt);

module.exports = router;
