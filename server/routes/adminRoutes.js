const express = require('express');
const router = express.Router();
const {
  getAdminDashboard,
  getStudentsList,
  updateStudentStatus,
  getDepartments,
  createDepartment,
  deleteDepartment,
  updateStudentDetails,
  updateStudentPassword,
  deleteStudent,
} = require('../controllers/adminController');
const { verifyToken, requireRole } = require('../middleware/authMiddleware');
const requireAdminPermission = require('../middleware/permissionMiddleware');

router.use(verifyToken);
router.use(requireRole(['admin', 'superadmin']));

router.get('/dashboard', requireAdminPermission(null), getAdminDashboard);
router.get('/departments', requireAdminPermission(null), getDepartments);
router.post('/departments', requireAdminPermission(null, ['university', 'faculty']), createDepartment);
router.delete('/departments/:id', requireAdminPermission(null, ['university']), deleteDepartment);

router.get('/students', requireAdminPermission('can_view_students'), getStudentsList);
router.put('/students/:student_id/status', requireAdminPermission('can_approve_students'), updateStudentStatus);
router.put('/students/:id', requireAdminPermission('can_approve_students'), updateStudentDetails);
router.put('/students/:id/password', requireAdminPermission('can_approve_students'), updateStudentPassword);
router.delete('/students/:id', requireAdminPermission('can_approve_students'), deleteStudent);

module.exports = router;
