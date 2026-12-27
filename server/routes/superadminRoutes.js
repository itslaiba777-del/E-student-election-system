const express = require('express');
const router = express.Router();
const {
  getSuperadminDashboard,
  createAdmin,
  updateAdminStatus,
  updateAdminPassword,
  deleteAdmin,
  getAllAdmins,
  getSystemSettings,
  updateSystemSettings,
  getAllStudents,
  getApprovedCandidates,
} = require('../controllers/superadminController');
const {
  updateStudentStatus,
  updateStudentDetails,
  updateStudentPassword,
  deleteStudent,
} = require('../controllers/adminController');
const { verifyToken, requireRole } = require('../middleware/authMiddleware');
const upload = require('../middleware/uploadMiddleware');

router.use(verifyToken);
router.use(requireRole(['superadmin']));

router.get('/dashboard', getSuperadminDashboard);
router.post('/admins', createAdmin);
router.put('/admins/:id/status', updateAdminStatus);
router.put('/admins/:id/password', updateAdminPassword);
router.delete('/admins/:id', deleteAdmin);
router.get('/admins', getAllAdmins);

router.get('/settings', getSystemSettings);
router.put('/settings', upload.single('logo'), updateSystemSettings);

router.get('/students', getAllStudents);
router.put('/students/:id', updateStudentDetails);
router.put('/students/:id/status', updateStudentStatus);
router.put('/students/:id/password', updateStudentPassword);
router.delete('/students/:id', deleteStudent);

router.get('/candidates', getApprovedCandidates);

module.exports = router;
