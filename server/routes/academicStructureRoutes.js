const express = require('express');
const router = express.Router();
const {
  getFacultiesByUniversity,
  createFaculty,
  updateFaculty,
  deleteFaculty,
  getDepartmentsByFaculty,
  createDepartment,
  updateDepartment,
  deleteDepartment,
  getProgramsByDepartment,
  createProgram,
  updateProgram,
  deleteProgram,
  getAllDepartments,
  getAllPrograms,
  getPublicSettings,
  getHierarchy,
} = require('../controllers/academicStructureController');
const { verifyToken, requireRole } = require('../middleware/authMiddleware');
const requireAdminPermission = require('../middleware/permissionMiddleware');

// Public/Read endpoints
router.get('/public-settings', getPublicSettings);
router.get('/departments', getAllDepartments);
router.get('/programs', getAllPrograms);
router.get('/hierarchy/:university_id', getHierarchy);
router.get('/university/:university_id/faculties', getFacultiesByUniversity);
router.get('/faculty/:faculty_id/departments', getDepartmentsByFaculty);
router.get('/department/:department_id/programs', getProgramsByDepartment);

// Protected Admin/SuperAdmin Creation, Update & Deletion endpoints
router.post('/faculties', verifyToken, requireRole(['superadmin', 'admin']), requireAdminPermission(null, ['university']), createFaculty);
router.put('/faculties/:id', verifyToken, requireRole(['superadmin', 'admin']), requireAdminPermission(null, ['university']), updateFaculty);
router.delete('/faculties/:id', verifyToken, requireRole(['superadmin']), deleteFaculty);

router.post('/departments', verifyToken, requireRole(['superadmin', 'admin']), requireAdminPermission(null, ['university', 'faculty']), createDepartment);
router.put('/departments/:id', verifyToken, requireRole(['superadmin', 'admin']), requireAdminPermission(null, ['university', 'faculty']), updateDepartment);
router.delete('/departments/:id', verifyToken, requireRole(['superadmin', 'admin']), requireAdminPermission(null, ['university']), deleteDepartment);

router.post('/programs', verifyToken, requireRole(['superadmin', 'admin']), requireAdminPermission(null, ['university', 'faculty', 'department']), createProgram);
router.put('/programs/:id', verifyToken, requireRole(['superadmin', 'admin']), requireAdminPermission(null, ['university', 'faculty', 'department']), updateProgram);
router.delete('/programs/:id', verifyToken, requireRole(['superadmin', 'admin']), requireAdminPermission(null, ['university', 'faculty']), deleteProgram);

module.exports = router;
