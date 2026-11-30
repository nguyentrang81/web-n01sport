const express = require('express');
const courtController = require('../controllers/court.controller');
const pricingController = require('../controllers/pricing.controller');
const { requireAuth } = require('../middlewares/require-auth');
const { requireRole } = require('../middlewares/require-role');
const { facilityScope } = require('../middlewares/facility-scope');
const { ROLES } = require('../constants/roles');

const router = express.Router();

const requireManagementAccess = [
  requireAuth,
  requireRole(ROLES.OWNER, ROLES.FACILITY_MANAGER),
  facilityScope
];

// Tổng quan Quản lý (/quan-ly)
router.get('/quan-ly', ...requireManagementAccess, courtController.dashboard);

// Phân hệ 02: Quản lý sân thể thao (TV1)
// Lưu ý: /quan-ly/san/them đặt trước /quan-ly/san/:id
router.get('/quan-ly/san', ...requireManagementAccess, courtController.index);
router.get('/quan-ly/san/them', ...requireManagementAccess, courtController.createForm);
router.post('/quan-ly/san', ...requireManagementAccess, courtController.store);

router.get('/quan-ly/san/:id/sua', ...requireManagementAccess, courtController.editForm);
router.post('/quan-ly/san/:id', ...requireManagementAccess, courtController.update);
router.post('/quan-ly/san/:id/gio-hoat-dong', ...requireManagementAccess, courtController.updateOperatingHours);

// Lịch hoạt động sân & Bảng giá hiện hành
router.get('/quan-ly/lich-san', ...requireManagementAccess, courtController.calendar);
router.get('/quan-ly/bang-gia', ...requireManagementAccess, pricingController.index);

module.exports = router;
