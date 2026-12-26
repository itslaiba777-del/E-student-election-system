const db = require('../config/db');

/**
 * Middleware factory to check admin level and specific permission flags
 * @param {string|null} requiredPermission Column name in admin_permissions table e.g. 'can_approve_candidates'
 * @param {Array<string>} [requiredLevels] Optional allowed admin levels e.g. ['university', 'faculty']
 */
const requireAdminPermission = (requiredPermission, requiredLevels = []) => {
  return async (req, res, next) => {
    try {
      // SuperAdmin bypasses specific admin permission checks
      if (req.user && req.user.role === 'superadmin') {
        req.adminScope = {
          id: req.user.id,
          role: 'superadmin',
          level: 'university',
          university_id: null, // null = unrestricted across all universities for superadmin
          faculty_id: null,
          department_id: null,
          permissions: {
            can_view_candidates: true,
            can_approve_candidates: true,
            can_view_students: true,
            can_approve_students: true,
            can_view_results: true,
            can_submit_results: true,
            can_extend_voting_time: true,
          },
        };
        return next();
      }

      if (!req.user || req.user.role !== 'admin') {
        return res.status(403).json({ message: 'Access restricted to authorized admins.' });
      }

      const adminId = req.user.id;

      // Explicit columns avoid p.id overwriting a.id
      const query = `
        SELECT a.id, a.level, a.university_id, a.faculty_id, a.department_id, a.status,
               p.can_view_candidates, p.can_approve_candidates, p.can_view_students,
               p.can_approve_students, p.can_view_results, p.can_submit_results, p.can_extend_voting_time
        FROM admins a
        LEFT JOIN admin_permissions p ON a.id = p.admin_id
        WHERE a.id = $1 AND a.status = 'active'
      `;
      const result = await db.query(query, [adminId]);

      if (!result.rows || result.rows.length === 0) {
        return res.status(403).json({ message: 'Admin account not found or deactivated.' });
      }

      const admin = result.rows[0];
      const permissions = {
        can_view_candidates: Boolean(admin.can_view_candidates),
        can_approve_candidates: Boolean(admin.can_approve_candidates),
        can_view_students: Boolean(admin.can_view_students),
        can_approve_students: Boolean(admin.can_approve_students),
        can_view_results: Boolean(admin.can_view_results),
        can_submit_results: Boolean(admin.can_submit_results),
        can_extend_voting_time: Boolean(admin.can_extend_voting_time),
      };

      if (requiredLevels.length > 0 && !requiredLevels.includes(admin.level)) {
        return res.status(403).json({
          message: `Action requires ${requiredLevels.join('/')} admin level. Your level is '${admin.level}'.`,
        });
      }

      if (requiredPermission && (!Object.prototype.hasOwnProperty.call(permissions, requiredPermission) || !permissions[requiredPermission])) {
        return res.status(403).json({
          message: `Permission denied. You do not possess '${requiredPermission}' privilege.`,
        });
      }

      req.adminScope = {
        id: admin.id,
        role: 'admin',
        level: admin.level,
        university_id: admin.university_id,
        faculty_id: admin.faculty_id,
        department_id: admin.department_id,
        permissions,
      };

      next();
    } catch (error) {
      console.error('Error verifying admin permission:', error);
      return res.status(500).json({ message: 'Server error checking administrative permissions.' });
    }
  };
};

module.exports = requireAdminPermission;
