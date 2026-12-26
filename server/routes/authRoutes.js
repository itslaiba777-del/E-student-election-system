const express = require('express');
const router = express.Router();
const { superadminLogin, adminLogin, studentLogin, unifiedLogin, forgotPassword, resetPassword } = require('../controllers/authController');
const { getSystemSettings } = require('../controllers/superadminController');

router.post('/login', unifiedLogin);
router.post('/superadmin/login', superadminLogin);
router.post('/admin/login', adminLogin);
router.post('/student/login', studentLogin);
router.post('/forgot-password', forgotPassword);
router.post('/reset-password', resetPassword);

// Public branding endpoint
router.get('/system/settings', getSystemSettings);

module.exports = router;


