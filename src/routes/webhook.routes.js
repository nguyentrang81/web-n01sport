const express = require('express');
const payment = require('../controllers/payment.controller');
const refund = require('../controllers/refund.controller');

const router = express.Router();

router.post('/payments', payment.webhook);
router.post('/refunds', refund.webhook);
router.post('/sepay', payment.sepayWebhook);

module.exports = router;
