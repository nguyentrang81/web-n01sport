const express = require('express');
const adminController = require('../controllers/admin.controller');
const { requireAuth } = require('../middlewares/require-auth');
const { requireRole } = require('../middlewares/require-role');
const { ROLES } = require('../constants/roles');

const router = express.Router();
const adminAccess = [requireAuth, requireRole(ROLES.SYSTEM_ADMIN)];

router.get('/quan-tri/tai-khoan', ...adminAccess, adminController.accounts);
router.post('/quan-tri/tai-khoan/:id/trang-thai', ...adminAccess, adminController.toggleAccountStatus);
router.get('/quan-tri/nhat-ky', ...adminAccess, adminController.auditLogs);

module.exports = router;
