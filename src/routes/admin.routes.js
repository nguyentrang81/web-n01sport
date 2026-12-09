const express = require('express');
const adminAccountController = require('../controllers/admin-account.controller');
const { requireAuth } = require('../middlewares/require-auth');
const { requireRole } = require('../middlewares/require-role');
const { ROLES } = require('../constants/roles');

const router = express.Router();

const requireSystemAdmin = [requireAuth, requireRole(ROLES.SYSTEM_ADMIN)];

// Phân hệ 09: Quản trị hệ thống (TV1 - Chỉ SYSTEM_ADMIN)
// Lưu ý: /quan-tri/tai-khoan/them đặt trước /:id
router.get('/quan-tri/tai-khoan', ...requireSystemAdmin, adminAccountController.index);
router.get('/quan-tri/tai-khoan/them', ...requireSystemAdmin, adminAccountController.createForm);
router.post('/quan-tri/tai-khoan', ...requireSystemAdmin, adminAccountController.store);

router.post('/quan-tri/tai-khoan/:id/trang-thai', ...requireSystemAdmin, adminAccountController.toggleStatus);
router.get('/quan-tri/tai-khoan/:id/vai-tro', ...requireSystemAdmin, adminAccountController.roleForm);
router.post('/quan-tri/tai-khoan/:id/vai-tro', ...requireSystemAdmin, adminAccountController.manageRole);

// Nhật ký thao tác hệ thống (chỉ đọc, không sửa/xóa)
router.get('/quan-tri/nhat-ky', ...requireSystemAdmin, adminAccountController.auditIndex);

module.exports = router;
