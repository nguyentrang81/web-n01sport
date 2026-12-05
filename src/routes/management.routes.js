const express = require('express');
const courtController = require('../controllers/court.controller');
const pricingController = require('../controllers/pricing.controller');
const { requireAuth } = require('../middlewares/require-auth');
const { requireRole } = require('../middlewares/require-role');
const { facilityScope } = require('../middlewares/facility-scope');
const { ROLES } = require('../constants/roles');

const bookings = require('../controllers/booking.controller');
const incidents = require('../controllers/incident.controller');

const router = express.Router();
const managerOnly = [requireAuth, requireRole(ROLES.FACILITY_MANAGER), facilityScope];
const incidentAccess = [requireAuth, requireRole(ROLES.OWNER, ROLES.FACILITY_MANAGER, ROLES.STAFF)];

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
router.get('/quan-ly/san/them', ...managerOnly, courtController.createForm);
router.post('/quan-ly/san', ...managerOnly, courtController.store);

router.get('/quan-ly/san/:id/sua', ...managerOnly, courtController.editForm);
router.post('/quan-ly/san/:id', ...managerOnly, courtController.update);
router.post('/quan-ly/san/:id/gio-hoat-dong', ...managerOnly, courtController.updateOperatingHours);

// Lịch hoạt động sân & Bảng giá hiện hành
router.get('/quan-ly/lich-san', ...requireManagementAccess, courtController.calendar);
router.get('/quan-ly/bang-gia', ...requireManagementAccess, pricingController.index);

router.get('/quan-ly/lich-dat', ...requireManagementAccess, bookings.managementList);
router.post('/quan-ly/lich-dat/:id/ghi-chu', ...requireManagementAccess, bookings.saveManagementNote);
router.get('/quan-ly/su-co', ...incidentAccess, incidents.list);
router.post('/quan-ly/su-co', requireAuth, requireRole(ROLES.STAFF), incidents.report);
router.post('/quan-ly/su-co/chan-truc-tiep', ...managerOnly, incidents.blockDirect);
router.post('/quan-ly/su-co/:id/de-xuat-huy', ...managerOnly, incidents.propose);
router.post('/quan-ly/su-co/:id/:action', ...requireManagementAccess, incidents.change);

module.exports = router;
