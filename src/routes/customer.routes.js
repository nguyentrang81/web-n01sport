const express = require('express');
const accountController = require('../controllers/account.controller');
const { requireAuth } = require('../middlewares/require-auth');

const router = express.Router();

// Phân hệ 01: Hồ sơ cá nhân & Đổi mật khẩu (TV1)
router.get('/tai-khoan/ho-so', requireAuth, accountController.showProfile);
router.post('/tai-khoan/ho-so', requireAuth, accountController.updateProfile);
router.post('/tai-khoan/mat-khau', requireAuth, accountController.changePassword);

module.exports = router;
