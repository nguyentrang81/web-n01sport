const express = require('express');
const authController = require('../controllers/auth.controller');
const { requireGuest } = require('../middlewares/require-auth');

const router = express.Router();

router.get('/dang-ky', requireGuest, authController.showRegisterForm);
router.post('/dang-ky', requireGuest, authController.register);

router.get('/dang-nhap', requireGuest, authController.showLoginForm);
router.post('/dang-nhap', requireGuest, authController.login);

router.get('/auth/google', requireGuest, authController.startGoogleAuth);
router.get('/auth/google/callback', requireGuest, authController.handleGoogleCallback);
router.post('/auth/google/simulate', requireGuest, authController.handleGoogleSimulate);

router.post('/dang-xuat', authController.logout);

module.exports = router;
