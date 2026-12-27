const bcrypt = require('bcrypt');
const db = require('../config/db');
const { isValidRegistrationPattern } = require('../utils/validateRegistrationNumber');
const { saveMulterFile } = require('../utils/mediaStorage');

const parsePositiveInt = (val) => {
  const num = parseInt(val, 10);
  return Number.isInteger(num) && num > 0 ? num : null;
};

/**
 * SuperAdmin Dashboard Overview across system
 */
const getSuperadminDashboard = async (req, res) => {
  try {
    const [totalUniversities, totalAdmins, totalStudents, totalElections] = await Promise.all([
      db.query('SELECT COUNT(*) FROM universities'),
      db.query('SELECT COUNT(*) FROM admins'),
      db.query('SELECT COUNT(*) FROM voters'),
      db.query('SELECT COUNT(*) FROM elections'),
    ]);

    return res.status(200).json({
      metrics: {
        universities: parseInt(totalUniversities.rows?.[0]?.count || '0', 10),
        admins: parseInt(totalAdmins.rows?.[0]?.count || '0', 10),
        students: parseInt(totalStudents.rows?.[0]?.count || '0', 10),
        elections: parseInt(totalElections.rows?.[0]?.count || '0', 10),
      },
    });
  } catch (error) {
    console.error('Superadmin dashboard error:', error);
    return res.status(500).json({ message: 'Server error loading superadmin dashboard.' });
  }
};

/**
 * Create Admin Account with Granular Permissions (no fake 201 on failure)
 */
const createAdmin = async (req, res) => {
  try {
    const {
      name,
      email,
      password,
      level,
      university_id = 1,
      faculty_id,
      department_id,
      permissions = {},
    } = req.body || {};

    if (!name || !email || !level) {
      return res.status(400).json({ message: 'Name, email, and level are required.' });
    }
    if (!['university', 'faculty', 'department'].includes(level)) {
      return res.status(400).json({ message: 'Invalid admin level specified.' });
    }

    const cleanEmail = email.toLowerCase().trim();
    const cleanName = name.trim();
    const customPassword = typeof password === 'string' && password.trim() ? password.trim() : null;
    if (customPassword && customPassword.length < 6) {
      return res.status(400).json({ message: 'Password must be at least 6 characters long.' });
    }

    const firstName = cleanName.split(' ')[0];
    const finalPassword = customPassword || `${firstName.toLowerCase()}123`;

    const existing = await db.query('SELECT id FROM admins WHERE LOWER(email) = $1', [cleanEmail]);
    if (existing.rows && existing.rows.length > 0) {
      return res.status(400).json({ message: 'Admin email already in use.' });
    }

    const password_hash = await bcrypt.hash(finalPassword, 10);

    const adminRes = await db.query(
      `INSERT INTO admins (name, email, password_hash, level, university_id, faculty_id, department_id, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'active')
       RETURNING id, name, email, level, university_id, faculty_id, department_id, status`,
      [
        cleanName,
        cleanEmail,
        password_hash,
        level,
        parsePositiveInt(university_id) || 1,
        level !== 'university' ? parsePositiveInt(faculty_id) || null : null,
        level === 'department' ? parsePositiveInt(department_id) || null : null,
      ]
    );

    if (!adminRes.rows || adminRes.rows.length === 0) {
      return res.status(500).json({ message: 'Failed to create admin record in database.' });
    }

    const newAdmin = adminRes.rows[0];
    const permValues = [
      newAdmin.id,
      Boolean(permissions.can_view_candidates),
      Boolean(permissions.can_approve_candidates),
      Boolean(permissions.can_view_students),
      Boolean(permissions.can_approve_students),
      Boolean(permissions.can_view_results),
      Boolean(permissions.can_submit_results),
      Boolean(permissions.can_extend_voting_time),
    ];

    let permRecord = {
      can_view_candidates: permValues[1],
      can_approve_candidates: permValues[2],
      can_view_students: permValues[3],
      can_approve_students: permValues[4],
      can_view_results: permValues[5],
      can_submit_results: permValues[6],
      can_extend_voting_time: permValues[7],
    };

    try {
      const permRes = await db.query(
        `INSERT INTO admin_permissions (
           admin_id, can_view_candidates, can_approve_candidates, can_view_students,
           can_approve_students, can_view_results, can_submit_results, can_extend_voting_time
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING *`,
        permValues
      );
      if (permRes.rows && permRes.rows.length > 0) permRecord = permRes.rows[0];
    } catch (permErr) {
      console.warn('Admin permissions insert warning:', permErr.message);
    }

    return res.status(201).json({
      message: customPassword
        ? 'Admin account created successfully.'
        : 'Admin account created successfully with a default initial password. Please change it after first login.',
      admin: {
        ...newAdmin,
        username: firstName.toLowerCase(),
        ...(customPassword ? {} : { default_password: finalPassword }),
        permissions: permRecord,
      },
    });
  } catch (error) {
    console.error('Create admin error:', error);
    return res.status(500).json({ message: 'Server error creating admin account.' });
  }
};

/**
 * SuperAdmin Toggle Admin Status (Persisted to DB)
 */
const updateAdminStatus = async (req, res) => {
  try {
    const adminId = parsePositiveInt(req.params.id);
    const { status } = req.body || {};

    if (!adminId) {
      return res.status(400).json({ message: 'Valid admin ID is required.' });
    }
    if (!['active', 'inactive', 'suspended'].includes(status)) {
      return res.status(400).json({ message: 'Invalid status. Allowed: active, inactive, suspended.' });
    }

    const result = await db.query(
      'UPDATE admins SET status = $1 WHERE id = $2 RETURNING id, name, email, status',
      [status, adminId]
    );
    if (!result.rows || result.rows.length === 0) {
      return res.status(404).json({ message: 'Admin account not found.' });
    }

    return res.status(200).json({
      message: `Admin status updated to '${status}'.`,
      admin: result.rows[0],
    });
  } catch (error) {
    console.error('Update admin status error:', error);
    return res.status(500).json({ message: 'Server error updating admin status.' });
  }
};

/**
 * SuperAdmin Change/Reset Admin Password (min 6 chars)
 */
const updateAdminPassword = async (req, res) => {
  try {
    const adminId = parsePositiveInt(req.params.id);
    const { new_password } = req.body || {};

    if (!adminId) {
      return res.status(400).json({ message: 'Valid admin ID is required.' });
    }
    if (typeof new_password !== 'string' || new_password.trim().length < 6) {
      return res.status(400).json({ message: 'New password must be at least 6 characters long.' });
    }

    const password_hash = await bcrypt.hash(new_password.trim(), 10);
    const result = await db.query(
      'UPDATE admins SET password_hash = $1 WHERE id = $2 RETURNING id, name, email',
      [password_hash, adminId]
    );

    if (!result.rows || result.rows.length === 0) {
      return res.status(404).json({ message: 'Admin account not found.' });
    }

    return res.status(200).json({
      message: `Password updated successfully for admin ${result.rows[0].name}.`,
      admin: result.rows[0],
    });
  } catch (error) {
    console.error('Update admin password error:', error);
    return res.status(500).json({ message: 'Server error resetting admin password.' });
  }
};

/**
 * Get All Admins List with Permissions
 */
const getAllAdmins = async (req, res) => {
  try {
    const query = `
      SELECT a.id, a.name, a.email, a.level, a.status, a.created_at,
             u.university_name, f.faculty_name, d.department_name,
             p.can_view_candidates, p.can_approve_candidates, p.can_view_students,
             p.can_approve_students, p.can_view_results, p.can_submit_results, p.can_extend_voting_time
      FROM admins a
      LEFT JOIN universities u ON a.university_id = u.id
      LEFT JOIN faculties f ON a.faculty_id = f.id
      LEFT JOIN departments d ON a.department_id = d.id
      LEFT JOIN admin_permissions p ON a.id = p.admin_id
      ORDER BY a.created_at DESC
    `;
    const result = await db.query(query);
    return res.status(200).json({ admins: result.rows });
  } catch (error) {
    console.error('Get all admins error:', error);
    return res.status(500).json({ message: 'Server error fetching admins.' });
  }
};

/**
 * Get Public System Settings & Branding (limited non-secret branding fields for public callers)
 */
const getSystemSettings = async (req, res) => {
  try {
    const result = await db.query('SELECT * FROM system_settings ORDER BY id ASC LIMIT 1');
    if (!result.rows || result.rows.length === 0) {
      return res.status(200).json({
        settings: {
          university_name: '',
          campus_name: '',
          logo_url: '',
          registration_number_pattern: '^[A-Z]{2,4}-[0-9]{4}-[0-9]{3,5}$',
        },
      });
    }
    const s = result.rows[0];
    // Return full settings only to authenticated superadmin; public gets branding fields only
    if (req.user?.role === 'superadmin') {
      return res.status(200).json({ settings: s });
    }
    return res.status(200).json({
      settings: {
        university_name: s.university_name || '',
        campus_name: s.campus_name || '',
        logo_url: s.logo_url || '',
        registration_number_pattern: s.registration_number_pattern || '^[A-Z]{2,4}-[0-9]{4}-[0-9]{3,5}$',
      },
    });
  } catch (error) {
    console.error('Get system settings error:', error);
    return res.status(500).json({ message: 'Server error fetching system settings.' });
  }
};

/**
 * Update System Settings & Global University Branding (SuperAdmin)
 */
const updateSystemSettings = async (req, res) => {
  try {
    const {
      university_name,
      campus_name,
      registration_number_pattern,
      support_email,
      emergency_phone,
    } = req.body || {};

    if (registration_number_pattern && registration_number_pattern.trim() && !isValidRegistrationPattern(registration_number_pattern)) {
      return res.status(400).json({
        message: 'Invalid registration number pattern. Use A for alphabet and 0 for digit (e.g. AA00-AAA-000), or a regex starting with ^.',
      });
    }

    let logo_url = null;
    if (req.file) {
      logo_url = await saveMulterFile(req.file);
    }

    const check = await db.query('SELECT id FROM system_settings ORDER BY id ASC LIMIT 1');

    let updated;
    if (!check.rows || check.rows.length === 0) {
      updated = await db.query(
        `INSERT INTO system_settings (university_name, campus_name, logo_url, registration_number_pattern, support_email, emergency_phone)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
        [
          university_name ? university_name.trim() : '',
          campus_name ? campus_name.trim() : '',
          logo_url || '',
          registration_number_pattern ? registration_number_pattern.trim() : '^[A-Z]{2,4}-[0-9]{4}-[0-9]{3,5}$',
          support_email ? support_email.trim() : '',
          emergency_phone ? emergency_phone.trim() : '',
        ]
      );
    } else {
      const id = check.rows[0].id;
      updated = await db.query(
        `UPDATE system_settings
         SET university_name = COALESCE($1, university_name),
             campus_name = COALESCE($2, campus_name),
             logo_url = COALESCE($3, logo_url),
             registration_number_pattern = COALESCE($4, registration_number_pattern),
             support_email = COALESCE($5, support_email),
             emergency_phone = COALESCE($6, emergency_phone),
             updated_at = NOW()
         WHERE id = $7 RETURNING *`,
        [
          university_name !== undefined && university_name !== '' ? university_name.trim() : null,
          campus_name !== undefined && campus_name !== '' ? campus_name.trim() : null,
          logo_url,
          registration_number_pattern && registration_number_pattern.trim() ? registration_number_pattern.trim() : null,
          support_email && support_email.trim() ? support_email.trim() : null,
          emergency_phone && emergency_phone.trim() ? emergency_phone.trim() : null,
          id,
        ]
      );
    }

    const cleanRegPattern = registration_number_pattern && registration_number_pattern.trim() ? registration_number_pattern.trim() : null;
    if (university_name && university_name.trim()) {
      try {
        await db.query(
          `INSERT INTO universities (id, university_name, logo_url, registration_number_pattern)
           VALUES (1, $1, $2, COALESCE($3, 'AA00-AAA-000'))
           ON CONFLICT (id) DO UPDATE SET
             university_name = $1,
             logo_url = COALESCE($2, universities.logo_url),
             registration_number_pattern = COALESCE($3, universities.registration_number_pattern)`,
          [university_name.trim(), logo_url, cleanRegPattern]
        );
      } catch (syncErr) {
        console.warn('University branding sync warning:', syncErr.message);
      }
    } else if (cleanRegPattern) {
      try {
        await db.query(
          `UPDATE universities SET registration_number_pattern = $1, updated_at = NOW() WHERE id = 1`,
          [cleanRegPattern]
        );
      } catch (syncErr) {
        console.warn('University pattern sync warning:', syncErr.message);
      }
    }

    return res.status(200).json({
      message: 'System branding and university settings updated successfully.',
      settings: updated.rows[0],
    });
  } catch (error) {
    console.error('Update system settings error:', error);
    return res.status(500).json({ message: 'Server error updating system settings.' });
  }
};

/**
 * Get All Registered Students / Voters (SuperAdmin View)
 */
const getAllStudents = async (req, res) => {
  try {
    const result = await db.query(
      `SELECT v.id, v.full_name, v.father_name, v.email, v.cnic, v.registration_number, v.mobile_number,
              v.profile_image_url, v.batch, v.semester, 'voter' as user_role, v.status, v.created_at,
              u.university_name, d.department_name, p.program_name,
              (v.face_encoding IS NOT NULL AND v.face_encoding != '') AS has_biometrics
       FROM voters v
       LEFT JOIN universities u ON v.university_id = u.id
       LEFT JOIN departments d ON v.department_id = d.id
       LEFT JOIN programs p ON v.program_id = p.id
       ORDER BY v.created_at DESC`
    );
    return res.status(200).json({ students: result.rows });
  } catch (error) {
    console.error('Get all students error:', error);
    return res.status(500).json({ message: 'Server error fetching all students.' });
  }
};

/**
 * Get ONLY Approved Candidates (SuperAdmin View)
 */
const getApprovedCandidates = async (req, res) => {
  try {
    const result = await db.query(
      `SELECT c.id, c.name, c.father_name, c.cnic, c.registration_number, c.mobile_number, c.email,
              c.cgpa, c.party, c.slogan, c.motto, c.bio, c.manifesto, c.experience,
              c.photo_url, c.symbol_image_url, c.status, c.created_at,
              e.title as election_title, e.position_title, d.department_name
       FROM candidates c
       JOIN elections e ON c.election_id = e.id
       LEFT JOIN departments d ON c.department_id = d.id
       WHERE c.status = 'approved'
       ORDER BY c.created_at DESC`
    );
    return res.status(200).json({ candidates: result.rows });
  } catch (error) {
    console.error('Get approved candidates error:', error);
    return res.status(500).json({ message: 'Server error fetching approved candidates.' });
  }
};

/**
 * SuperAdmin Permanently Delete Admin Account & Permissions
 */
const deleteAdmin = async (req, res) => {
  try {
    const adminId = parsePositiveInt(req.params.id);
    if (!adminId) {
      return res.status(400).json({ message: 'Valid admin ID is required.' });
    }

    await db.query('DELETE FROM admin_permissions WHERE admin_id = $1', [adminId]);
    const deleted = await db.query(
      'DELETE FROM admins WHERE id = $1 RETURNING id, name, email',
      [adminId]
    );

    if (!deleted.rows || deleted.rows.length === 0) {
      return res.status(404).json({ message: 'Admin account not found.' });
    }

    return res.status(200).json({
      message: `Admin '${deleted.rows[0].name}' permanently deleted from database.`,
      deleted_admin: deleted.rows[0],
    });
  } catch (error) {
    console.error('Delete admin error:', error);
    return res.status(500).json({ message: 'Server error deleting admin account.' });
  }
};

module.exports = {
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
};
