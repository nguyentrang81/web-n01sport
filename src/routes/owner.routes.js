const express = require('express');
const pricingController = require('../controllers/pricing.controller');
const { requireAuth } = require('../middlewares/require-auth');
const { requireRole } = require('../middlewares/require-role');
const { ROLES } = require('../constants/roles');

const router = express.Router();

const requireOwnerAccess = [requireAuth, requireRole(ROLES.OWNER)];

// Phân hệ 02: Chủ hệ thống trực tiếp tạo bảng giá sân (TV1)
router.get('/chu-he-thong/bang-gia/them', ...requireOwnerAccess, pricingController.createForm);
router.post('/chu-he-thong/bang-gia', ...requireOwnerAccess, pricingController.store);

module.exports = router;
