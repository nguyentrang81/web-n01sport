const express = require('express');
const pricingController = require('../controllers/pricing.controller');
const { requireAuth } = require('../middlewares/require-auth');
const { requireRole } = require('../middlewares/require-role');
const { ROLES } = require('../constants/roles');

const facility = require('../controllers/facility.controller');
const refunds = require('../controllers/refund.controller');
const payments = require('../controllers/payment.controller');
const promotions = require('../controllers/promotion.controller');

const router = express.Router();

const requireOwnerAccess = [requireAuth, requireRole(ROLES.OWNER)];

// Phân hệ 02: Chủ hệ thống trực tiếp tạo bảng giá sân (TV1)
router.get('/chu-he-thong/bang-gia/them', ...requireOwnerAccess, pricingController.createForm);
router.post('/chu-he-thong/bang-gia', ...requireOwnerAccess, pricingController.store);

router.get('/chu-he-thong/dia-ban-co-so', ...requireOwnerAccess, facility.areas);
router.post('/chu-he-thong/dia-ban-co-so', ...requireOwnerAccess, facility.create);
router.post('/chu-he-thong/dia-ban-co-so/:id', ...requireOwnerAccess, facility.assignArea);
router.get('/chu-he-thong/hoan-tien', ...requireOwnerAccess, refunds.list);
router.get('/chu-he-thong/khuyen-mai', ...requireOwnerAccess, promotions.list);
router.post('/chu-he-thong/khuyen-mai/:id/duyet', ...requireOwnerAccess, promotions.decide);
router.post('/chu-he-thong/chuong-trinh/:id/bat-tat', ...requireOwnerAccess, promotions.toggle);
router.post('/chu-he-thong/khuyen-mai/:id/trang-thai', ...requireOwnerAccess, promotions.toggle);
router.post('/chu-he-thong/hoan-tien/:id/duyet', ...requireOwnerAccess, refunds.decide);
router.post('/chu-he-thong/hoan-tien/:id/thu-lai', ...requireOwnerAccess, refunds.retry);
router.post('/chu-he-thong/doi-soat/:id/hoan-tien', ...requireOwnerAccess, refunds.reconcile);
router.post('/chu-he-thong/mo-phong/thanh-toan/:id', ...requireOwnerAccess, payments.simulate);
router.post('/chu-he-thong/mo-phong/hoan-tien/:id', ...requireOwnerAccess, refunds.simulate);

module.exports = router;
