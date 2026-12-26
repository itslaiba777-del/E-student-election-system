const express = require('express');
const router = express.Router();
const {
  getUniversities,
  getUniversityById,
  createUniversity,
  updateUniversity,
  deleteUniversity,
} = require('../controllers/universityController');
const { verifyToken, requireRole } = require('../middleware/authMiddleware');
const upload = require('../middleware/uploadMiddleware');

// Public routes for university selector
router.get('/', getUniversities);
router.get('/:id', getUniversityById);

// Protected SuperAdmin routes
router.post('/', verifyToken, requireRole(['superadmin']), upload.single('logo'), createUniversity);
router.put('/:id', verifyToken, requireRole(['superadmin']), upload.single('logo'), updateUniversity);
router.delete('/:id', verifyToken, requireRole(['superadmin']), deleteUniversity);

module.exports = router;
