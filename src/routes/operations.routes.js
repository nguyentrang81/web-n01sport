const express = require('express');
const { requireAuth } = require('../middlewares/require-auth');
const { requireRole } = require('../middlewares/require-role');
const { ROLES } = require('../constants/roles');
const ctrl = require('../controllers/operations.controller');

const router = express.Router();
const staffAccess = [requireAuth, requireRole(ROLES.STAFF, ROLES.FACILITY_MANAGER, ROLES.OWNER)];
const managerAccess = [requireAuth, requireRole(ROLES.FACILITY_MANAGER, ROLES.OWNER)];

// Nhân viên Kỹ thuật (TECHNICAL)
router.get('/ky-thuat/nhiem-vu', ...staffAccess, ctrl.technicalBoard);
router.post('/ky-thuat/nhiem-vu/:id/tiep-nhan', ...staffAccess, ctrl.acceptTechnical);
router.post('/ky-thuat/nhiem-vu/:id/cap-nhat', ...staffAccess, ctrl.updateTechnical);
router.post('/ky-thuat/nhiem-vu/:id/de-xuat-bao-tri', ...staffAccess, ctrl.requestMaintenance);
router.post('/ky-thuat/nhiem-vu/:id/dong', ...staffAccess, ctrl.closeTechnical);

// Nhân viên Vệ sinh (CLEANING)
router.get('/ve-sinh/cong-viec', ...staffAccess, ctrl.cleaningBoard);
router.post('/ve-sinh/cong-viec/:id/trang-thai', ...staffAccess, ctrl.updateCleaningStatus);
router.post('/ve-sinh/bao-su-co', ...staffAccess, ctrl.reportIncidentFromCleaning);

// Quản lý cơ sở / Chủ hệ thống điều phối Kỹ thuật & Vệ sinh
router.get('/quan-ly/dieu-phoi', ...managerAccess, ctrl.managerOperations);
router.post('/quan-ly/dieu-phoi/giao-ky-thuat', ...managerAccess, ctrl.assignTechnical);
router.post('/quan-ly/dieu-phoi/bao-tri/:id', ...managerAccess, ctrl.decideMaintenance);
router.post('/quan-ly/dieu-phoi/giao-ve-sinh', ...managerAccess, ctrl.assignCleaning);

module.exports = router;
