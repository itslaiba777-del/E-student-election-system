const bcrypt = require('bcrypt');
const fs = require('fs');
const path = require('path');
const db = require('../config/db');
const { deleteMediaByUrl } = require('../utils/mediaStorage');

const UPLOADS_ROOT = path.resolve(__dirname, '../uploads');
const ALLOWED_STATUSES = ['active', 'locked', 'pending', 'deactivated'];

const parsePositiveInt = (val) => {
  const num = parseInt(val, 10);
  return Number.isInteger(num) && num > 0 ? num : null;
};

const isVoterInScope = (voter, scope) => {
  if (!scope || scope.role === 'superadmin') return true;
  if (scope.university_id && voter.university_id && String(voter.university_id) !== String(scope.university_id)) {
    return false;
  }
  if (scope.level === 'faculty' && scope.faculty_id && String(voter.faculty_id) !== String(scope.faculty_id)) {
    return false;
  }
  if (scope.level === 'department' && scope.department_id && String(voter.department_id) !== String(scope.department_id)) {
    return false;
  }
  return true;
};

/**
 * Get Admin Dashboard Overview (fail-closed on missing scope)
 */
const getAdminDashboard = async (req, res) => {
  try {
    const scope = req.adminScope;
    if (!scope) {
      return res.status(403).json({ message: 'Admin scope is required.' });
    }

    const { level, university_id, faculty_id, department_id } = scope;
    const isSuper = scope.role === 'superadmin' || !university_id;

    let studentWhere = '';
    let candidateWhere = '';
    let params = [];

    if (!isSuper) {
      params.push(university_id);
      studentWhere = 'WHERE university_id = $1';
      candidateWhere = 'WHERE e.university_id = $1';

      if (level === 'faculty' && faculty_id) {
        params.push(faculty_id);
        studentWhere += ` AND faculty_id = $${params.length}`;
        candidateWhere += ` AND c.faculty_id = $${params.length}`;
      } else if (level === 'department' && department_id) {
        params.push(department_id);
        studentWhere += ` AND department_id = $${params.length}`;
        candidateWhere += ` AND c.department_id = $${params.length}`;
      }
    }

    const totalStudentsResult = await db.query(`SELECT COUNT(*) FROM voters ${studentWhere}`, params);
    const totalCandidatesResult = await db.query(
      `SELECT COUNT(*) FROM candidates c JOIN elections e ON c.election_id = e.id ${candidateWhere}`,
      params
    );
    const activeElectionsResult = isSuper
      ? await db.query(`SELECT COUNT(*) FROM elections WHERE status = 'active'`)
      : await db.query(`SELECT COUNT(*) FROM elections WHERE university_id = $1 AND status = 'active'`, [university_id]);

    return res.status(200).json({
      scope: { level, university_id, faculty_id, department_id },
      metrics: {
        total_students: parseInt(totalStudentsResult.rows?.[0]?.count || '0', 10),
        total_candidates: parseInt(totalCandidatesResult.rows?.[0]?.count || '0', 10),
        active_elections: parseInt(activeElectionsResult.rows?.[0]?.count || '0', 10),
      },
    });
  } catch (error) {
    console.error('Get admin dashboard error:', error);
    return res.status(500).json({ message: 'Server error loading admin dashboard.' });
  }
};

/**
 * Get Students List (Enforces can_view_students permission & level scope)
 */
const getStudentsList = async (req, res) => {
  try {
    const scope = req.adminScope;
    if (!scope) {
      return res.status(403).json({ message: 'Admin scope is required.' });
    }

    const { level, university_id, faculty_id, department_id } = scope;
    const whereClauses = [];
    const params = [];

    if (scope.role !== 'superadmin' && university_id) {
      params.push(university_id);
      whereClauses.push(`v.university_id = $${params.length}`);
      if (level === 'faculty' && faculty_id) {
        params.push(faculty_id);
        whereClauses.push(`v.faculty_id = $${params.length}`);
      } else if (level === 'department' && department_id) {
        params.push(department_id);
        whereClauses.push(`v.department_id = $${params.length}`);
      }
    }

    const whereStr = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';

    const query = `
      SELECT v.id, v.full_name, v.father_name, v.cnic, v.registration_number, v.mobile_number,
             'voter' as user_role, v.email, v.profile_image_url, v.batch, v.semester, v.cgpa,
             v.status, v.created_at, f.faculty_name, d.department_name, p.program_name,
             (v.face_encoding IS NOT NULL AND v.face_encoding != '') AS has_biometrics
      FROM voters v
      LEFT JOIN faculties f ON v.faculty_id = f.id
      LEFT JOIN departments d ON v.department_id = d.id
      LEFT JOIN programs p ON v.program_id = p.id
      ${whereStr}
      ORDER BY v.created_at DESC
    `;

    const result = await db.query(query, params);
    return res.status(200).json({ students: result.rows });
  } catch (error) {
    console.error('Get students list error:', error);
    return res.status(500).json({ message: 'Server error fetching students list.' });
  }
};

/**
 * Update Student Status (Enforces allowlist + admin scope)
 */
const updateStudentStatus = async (req, res) => {
  try {
    const voterId = parsePositiveInt(req.params.student_id || req.params.id);
    const { status } = req.body || {};

    if (!voterId) {
      return res.status(400).json({ message: 'Valid voter ID is required.' });
    }
    if (!ALLOWED_STATUSES.includes(status)) {
      return res.status(400).json({ message: `Invalid status value. Allowed: ${ALLOWED_STATUSES.join(', ')}` });
    }

    const checkRes = await db.query('SELECT id, university_id, faculty_id, department_id FROM voters WHERE id = $1', [voterId]);
    if (!checkRes.rows || checkRes.rows.length === 0) {
      return res.status(404).json({ message: 'Voter not found.' });
    }
    if (req.user?.role !== 'superadmin' && !isVoterInScope(checkRes.rows[0], req.adminScope)) {
      return res.status(403).json({ message: 'Forbidden. Voter is outside your administrative scope.' });
    }

    const result = await db.query(
      'UPDATE voters SET status = $1 WHERE id = $2 RETURNING id, registration_number, status',
      [status, voterId]
    );

    return res.status(200).json({
      message: `Student status updated to '${status}'.`,
      student: result.rows[0],
    });
  } catch (error) {
    console.error('Update student status error:', error);
    return res.status(500).json({ message: 'Server error updating student status.' });
  }
};

/**
 * Get Departments (scoped for admins)
 */
const getDepartments = async (req, res) => {
  try {
    const scope = req.adminScope;
    const result =
      scope && scope.role !== 'superadmin' && scope.university_id
        ? await db.query('SELECT * FROM departments WHERE university_id = $1 ORDER BY department_name ASC', [scope.university_id])
        : await db.query('SELECT * FROM departments ORDER BY department_name ASC');
    return res.status(200).json({ departments: result.rows });
  } catch (error) {
    console.error('Get departments error:', error);
    return res.status(500).json({ message: 'Server error fetching departments.' });
  }
};

/**
 * Create New Department
 */
const createDepartment = async (req, res) => {
  try {
    const { department_name, department_code, university_id, faculty_id } = req.body || {};

    if (!department_name || !department_name.trim()) {
      return res.status(400).json({ message: 'Department name is required.' });
    }

    const code = department_code
      ? department_code.trim().toUpperCase()
      : department_name.trim().substring(0, 4).toUpperCase();
    const uniId = req.adminScope?.university_id || parsePositiveInt(university_id) || 1;
    let facId = parsePositiveInt(faculty_id);

    // Ensure a valid faculty_id exists for this university (keeps FK constraints intact on fresh DBs)
    if (!facId) {
      const facRes = await db.query(
        'SELECT id FROM faculties WHERE university_id = $1 ORDER BY id ASC LIMIT 1',
        [uniId]
      );
      if (facRes.rows && facRes.rows.length > 0) {
        facId = facRes.rows[0].id;
      } else {
        const createdFac = await db.query(
          'INSERT INTO faculties (faculty_name, university_id) VALUES ($1, $2) RETURNING id',
          ['General Faculty', uniId]
        );
        facId = createdFac.rows?.[0]?.id || null;
      }
    }

    const result = await db.query(
      `INSERT INTO departments (university_id, department_name, department_code, faculty_id)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [uniId, department_name.trim(), code, facId]
    );

    return res.status(201).json({
      message: `Department '${department_name.trim()}' created successfully.`,
      department: result.rows[0],
    });
  } catch (error) {
    console.error('Create department error:', error);
    return res.status(500).json({ message: 'Server error creating department.' });
  }
};

/**
 * Delete Department (SAFE: does NOT delete unrelated faculty rows!)
 */
const deleteDepartment = async (req, res) => {
  try {
    const deptId = parsePositiveInt(req.params.id);
    if (!deptId) {
      return res.status(400).json({ message: 'Valid department ID is required.' });
    }

    await db.query('DELETE FROM programs WHERE department_id = $1', [deptId]);
    const deleted = await db.query('DELETE FROM departments WHERE id = $1 RETURNING id', [deptId]);
    if (!deleted.rows || deleted.rows.length === 0) {
      return res.status(404).json({ message: 'Department not found.' });
    }

    return res.status(200).json({ message: 'Department deleted successfully.' });
  } catch (error) {
    console.error('Delete department error:', error);
    return res.status(500).json({ message: 'Server error deleting department.' });
  }
};

/**
 * Update Student / Voter Details (never leaks password_hash or face_encoding)
 */
const updateStudentDetails = async (req, res) => {
  try {
    const voterId = parsePositiveInt(req.params.id);
    if (!voterId) {
      return res.status(400).json({ message: 'Valid voter ID is required.' });
    }

    const { full_name, father_name, cnic, registration_number, mobile_number, email, status } = req.body || {};

    if (status !== undefined && status !== null && !ALLOWED_STATUSES.includes(status)) {
      return res.status(400).json({ message: `Invalid status value. Allowed: ${ALLOWED_STATUSES.join(', ')}` });
    }

    const { isValidAlphaName, isValidCNIC, isValidPkMobile } = require('../utils/inputValidators');
    if (full_name && full_name.trim() && !isValidAlphaName(full_name)) {
      return res.status(400).json({ message: 'Full Name must contain alphabets (letters) only.' });
    }
    if (father_name && father_name.trim() && !isValidAlphaName(father_name)) {
      return res.status(400).json({ message: 'Father Name must contain alphabets (letters) only.' });
    }
    if (cnic && cnic.trim() && !isValidCNIC(cnic)) {
      return res.status(400).json({ message: 'CNIC must be 13 digits in format XXXXX-XXXXXXX-X.' });
    }
    if (mobile_number && mobile_number.trim() && !isValidPkMobile(mobile_number)) {
      return res.status(400).json({ message: 'Mobile number must be in format +92 3XX-XXXXXXX.' });
    }

    const checkRes = await db.query('SELECT id, university_id, faculty_id, department_id FROM voters WHERE id = $1', [voterId]);
    if (!checkRes.rows || checkRes.rows.length === 0) {
      return res.status(404).json({ message: 'Voter profile not found.' });
    }
    if (req.user?.role !== 'superadmin' && !isVoterInScope(checkRes.rows[0], req.adminScope)) {
      return res.status(403).json({ message: 'Forbidden. Voter is outside your administrative scope.' });
    }

    if (registration_number && registration_number.trim()) {
      const { validateRegistrationNumber, formatPatternErrorMessage } = require('../utils/validateRegistrationNumber');
      let pattern = null;
      try {
        const uniRes = await db.query('SELECT registration_number_pattern FROM universities WHERE id = $1', [checkRes.rows[0].university_id]);
        pattern = uniRes.rows?.[0]?.registration_number_pattern || null;
      } catch {}
      if (!pattern) {
        try {
          const sysRes = await db.query('SELECT registration_number_pattern FROM system_settings ORDER BY id ASC LIMIT 1');
          pattern = sysRes.rows?.[0]?.registration_number_pattern || null;
        } catch {}
      }
      if (pattern && !validateRegistrationNumber(registration_number.trim(), pattern)) {
        return res.status(400).json({
          message: formatPatternErrorMessage(registration_number.trim(), pattern),
        });
      }
    }

    const query = `
      UPDATE voters
      SET full_name = COALESCE($1, full_name),
          father_name = COALESCE($2, father_name),
          cnic = COALESCE($3, cnic),
          registration_number = COALESCE($4, registration_number),
          mobile_number = COALESCE($5, mobile_number),
          email = COALESCE($6, email),
          status = COALESCE($7, status)
      WHERE id = $8
      RETURNING id, full_name, father_name, cnic, registration_number, mobile_number, email,
                university_id, faculty_id, department_id, program_id, batch, semester, cgpa,
                profile_image_url, status, created_at
    `;

    const result = await db.query(query, [
      full_name ? full_name.trim() : null,
      father_name ? father_name.trim() : null,
      cnic ? cnic.trim() : null,
      registration_number ? registration_number.trim() : null,
      mobile_number ? mobile_number.trim() : null,
      email ? email.trim().toLowerCase() : null,
      status || null,
      voterId,
    ]);

    return res.status(200).json({
      message: 'Voter details updated successfully.',
      student: result.rows[0],
    });
  } catch (error) {
    console.error('Update student details error:', error);
    return res.status(500).json({ message: 'Server error updating voter profile.' });
  }
};

/**
 * Update Student / Voter Password (min 6 chars, scoped)
 */
const updateStudentPassword = async (req, res) => {
  try {
    const voterId = parsePositiveInt(req.params.id);
    const { password } = req.body || {};

    if (!voterId) {
      return res.status(400).json({ message: 'Valid voter ID is required.' });
    }
    if (typeof password !== 'string' || password.trim().length < 6) {
      return res.status(400).json({ message: 'Password must be at least 6 characters long.' });
    }

    const checkRes = await db.query('SELECT id, university_id, faculty_id, department_id, full_name FROM voters WHERE id = $1', [voterId]);
    if (!checkRes.rows || checkRes.rows.length === 0) {
      return res.status(404).json({ message: 'Voter account not found.' });
    }
    if (req.user?.role !== 'superadmin' && !isVoterInScope(checkRes.rows[0], req.adminScope)) {
      return res.status(403).json({ message: 'Forbidden. Voter is outside your administrative scope.' });
    }

    const password_hash = await bcrypt.hash(password.trim(), 10);
    await db.query('UPDATE voters SET password_hash = $1 WHERE id = $2 RETURNING id, full_name, email', [password_hash, voterId]);

    return res.status(200).json({
      message: `Password updated successfully for voter '${checkRes.rows[0].full_name}'.`,
    });
  } catch (error) {
    console.error('Update student password error:', error);
    return res.status(500).json({ message: 'Server error updating voter password.' });
  }
};

/**
 * Delete Student / Voter & Profile Picture File (safe path containment check)
 */
const deleteStudent = async (req, res) => {
  try {
    const voterId = parsePositiveInt(req.params.id);
    if (!voterId) {
      return res.status(400).json({ message: 'Valid voter ID is required.' });
    }

    const stRes = await db.query('SELECT * FROM voters WHERE id = $1', [voterId]);
    if (!stRes.rows || stRes.rows.length === 0) {
      return res.status(404).json({ message: 'Voter account not found.' });
    }

    const student = stRes.rows[0];
    if (req.user?.role !== 'superadmin' && !isVoterInScope(student, req.adminScope)) {
      return res.status(403).json({ message: 'Forbidden. Voter is outside your administrative scope.' });
    }

    if (typeof student.profile_image_url === 'string' && student.profile_image_url.startsWith('/uploads/')) {
      try {
        const resolvedPath = path.resolve(__dirname, '..', `.${student.profile_image_url}`);
        if (resolvedPath.startsWith(UPLOADS_ROOT + path.sep) && fs.existsSync(resolvedPath)) {
          fs.unlinkSync(resolvedPath);
        }
      } catch (fileErr) {
        console.warn('Could not delete image file:', fileErr.message);
      }
    }
    await deleteMediaByUrl(student.profile_image_url);

    await db.query('DELETE FROM voters WHERE id = $1', [voterId]);

    return res.status(200).json({
      message: `Voter account '${student.full_name}' deleted successfully.`,
    });
  } catch (error) {
    console.error('Delete student error:', error);
    return res.status(500).json({ message: 'Server error deleting voter account.' });
  }
};

module.exports = {
  getAdminDashboard,
  getStudentsList,
  updateStudentStatus,
  getDepartments,
  createDepartment,
  deleteDepartment,
  updateStudentDetails,
  updateStudentPassword,
  deleteStudent,
};
