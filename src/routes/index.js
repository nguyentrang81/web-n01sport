const express = require('express');
const publicRoutes = require('./public.routes');
const authRoutes = require('./auth.routes');
const customerRoutes = require('./customer.routes');
const managementRoutes = require('./management.routes');
const ownerRoutes = require('./owner.routes');
const receptionRoutes = require('./reception.routes');
const operationsRoutes = require('./operations.routes');
const adminRoutes = require('./admin.routes');
const apiRoutes = require('./api.routes');
const webhookRoutes = require('./webhook.routes');

const router = express.Router();

router.use(publicRoutes);
router.use(authRoutes);
router.use(customerRoutes);
router.use(managementRoutes);
router.use(ownerRoutes);
router.use(receptionRoutes);
router.use(operationsRoutes);
router.use(adminRoutes);
router.use('/api', apiRoutes);
router.use('/webhooks', webhookRoutes);

module.exports = router;
