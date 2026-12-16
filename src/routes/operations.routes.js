const express = require('express');
const { requireAuth } = require('../middlewares/require-auth');
const { requireRole, requireStaffPosition } = require('../middlewares/require-role');
const { ROLES } = require('../constants/roles');
const ctrl = require('../controllers/operations.controller');

const router = express.Router();
const technicalAccess = [requireAuth, requireRole(ROLES.STAFF, ROLES.FACILITY_MANAGER, ROLES.OWNER), requireStaffPosition('TECHNICAL')];
const cleaningAccess = [requireAuth, requireRole(ROLES.STAFF, ROLES.FACILITY_MANAGER, ROLES.OWNER), requireStaffPosition('CLEANING')];
const managerAccess = [requireAuth, requireRole(ROLES.FACILITY_MANAGER, ROLES.OWNER)];

// Nhân viên Kỹ thuật (TECHNICAL)
router.get('/ky-thuat/nhiem-vu', ...technicalAccess, ctrl.technicalBoard);
router.post('/ky-thuat/nhiem-vu/:id/tiep-nhan', ...technicalAccess, ctrl.acceptTechnical);
router.post('/ky-thuat/nhiem-vu/:id/cap-nhat', ...technicalAccess, ctrl.updateTechnical);
router.post('/ky-thuat/nhiem-vu/:id/de-xuat-bao-tri', ...technicalAccess, ctrl.requestMaintenance);
router.post('/ky-thuat/nhiem-vu/:id/dong', ...technicalAccess, ctrl.closeTechnical);

// Nhân viên Vệ sinh (CLEANING)
router.get('/ve-sinh/cong-viec', ...cleaningAccess, ctrl.cleaningBoard);
router.post('/ve-sinh/cong-viec/:id/trang-thai', ...cleaningAccess, ctrl.updateCleaningStatus);
router.post('/ve-sinh/bao-su-co', ...cleaningAccess, ctrl.reportIncidentFromCleaning);

// Quản lý cơ sở / Chủ hệ thống điều phối Kỹ thuật & Vệ sinh
router.get('/quan-ly/dieu-phoi', ...managerAccess, ctrl.managerOperations);
router.post('/quan-ly/dieu-phoi/giao-ky-thuat', ...managerAccess, ctrl.assignTechnical);
router.post('/quan-ly/dieu-phoi/bao-tri/:id', ...managerAccess, ctrl.decideMaintenance);
router.post('/quan-ly/dieu-phoi/giao-ve-sinh', ...managerAccess, ctrl.assignCleaning);

module.exports = router;
