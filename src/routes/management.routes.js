const express = require('express');
const courtController = require('../controllers/court.controller');
const pricingController = require('../controllers/pricing.controller');
const { requireAuth } = require('../middlewares/require-auth');
const { requireRole } = require('../middlewares/require-role');
const { facilityScope } = require('../middlewares/facility-scope');
const { ROLES } = require('../constants/roles');

const bookings = require('../controllers/booking.controller');
const incidents = require('../controllers/incident.controller');
const promotions = require('../controllers/promotion.controller');
const employees = require('../controllers/employee.controller');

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
router.get('/quan-ly/san/them', ...requireManagementAccess, courtController.createForm);
router.post('/quan-ly/san', ...requireManagementAccess, courtController.store);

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

// Phân hệ 06: Đề xuất / Quản lý khuyến mãi cơ sở (TV3)
router.get('/quan-ly/khuyen-mai', ...requireManagementAccess, promotions.managementList);
router.get('/quan-ly/khuyen-mai/them', ...requireManagementAccess, promotions.createForm);
router.post('/quan-ly/khuyen-mai', ...requireManagementAccess, promotions.store);

// Phân hệ 05: Quản lý nhân sự & phân công Lễ tân cơ sở (TV3)
router.get('/quan-ly/nhan-vien', ...requireManagementAccess, employees.index);
router.get('/quan-ly/nhan-vien/them', ...requireManagementAccess, employees.createForm);
router.post('/quan-ly/nhan-vien', ...requireManagementAccess, employees.store);
router.post('/quan-ly/nhan-vien/:id/phan-cong', ...requireManagementAccess, employees.assign);

module.exports = router;
