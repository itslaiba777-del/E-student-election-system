const express = require('express');
const router = express.Router();
const {
  createElection,
  getElections,
  getElectionById,
  getLiveTurnout,
  extendVotingTime,
  submitElectionResults,
  getElectionResults,
  updateElectionSchedule,
  getScheduleLogs,
} = require('../controllers/electionController');
const { verifyToken, requireRole } = require('../middleware/authMiddleware');
const requireAdminPermission = require('../middleware/permissionMiddleware');

// Get elections list
router.get('/', getElections);

// Real-time anonymous voter turnout graph endpoint (Admin & SuperAdmin only; MUST be before /:id)
router.get('/live-turnout', verifyToken, requireRole(['admin', 'superadmin']), getLiveTurnout);

// Get single election by ID with candidates
router.get('/:id', getElectionById);

// Create election (SuperAdmin or Admin)
router.post('/', verifyToken, requireRole(['superadmin', 'admin']), createElection);

// Dynamic Schedule Update / Extension & Scope Assignment
router.put('/:election_id/schedule', verifyToken, requireRole(['admin', 'superadmin']), requireAdminPermission('can_extend_voting_time'), updateElectionSchedule);
router.put('/:election_id', verifyToken, requireRole(['admin', 'superadmin']), requireAdminPermission(null), updateElectionSchedule);

// Get schedule history audit trail
router.get('/:election_id/schedule-history', verifyToken, requireRole(['admin', 'superadmin']), getScheduleLogs);

// Extend voting time (Requires can_extend_voting_time permission)
router.put(
  '/:election_id/extend',
  verifyToken,
  requireRole(['admin', 'superadmin']),
  requireAdminPermission('can_extend_voting_time'),
  extendVotingTime
);

// Officially submit closed election results to SuperAdmin
router.put(
  '/:election_id/submit-results',
  verifyToken,
  requireRole(['admin', 'superadmin']),
  requireAdminPermission('can_submit_results'),
  submitElectionResults
);

// Get election results (Available when election is closed)
router.get(
  '/:election_id/results',
  verifyToken,
  requireRole(['admin', 'superadmin', 'student', 'voter', 'candidate']),
  getElectionResults
);

module.exports = router;
