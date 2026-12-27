const db = require('../config/db');

const parsePositiveInt = (val) => {
  const num = parseInt(val, 10);
  return Number.isInteger(num) && num > 0 ? num : null;
};

// --- FACULTIES ---

const getFacultiesByUniversity = async (req, res) => {
  try {
    const uniId = parsePositiveInt(req.params.university_id);
    if (!uniId) return res.status(400).json({ message: 'Valid university ID is required.' });
    const result = await db.query('SELECT * FROM faculties WHERE university_id = $1 ORDER BY faculty_name ASC', [uniId]);
    return res.status(200).json({ faculties: result.rows });
  } catch (error) {
    console.error('Get faculties error:', error);
    return res.status(500).json({ message: 'Server error fetching faculties.' });
  }
};

const createFaculty = async (req, res) => {
  try {
    const { faculty_name, name, university_id } = req.body || {};
    const fName = (faculty_name || name || '').trim();
    if (!fName) {
      return res.status(400).json({ message: 'Faculty name is required.' });
    }
    const uniId = parsePositiveInt(university_id) || 1;
    const result = await db.query(
      'INSERT INTO faculties (faculty_name, university_id) VALUES ($1, $2) RETURNING *',
      [fName, uniId]
    );
    return res.status(201).json({ message: 'Faculty created.', faculty: result.rows[0] });
  } catch (error) {
    console.error('Create faculty error:', error);
    return res.status(500).json({ message: 'Server error creating faculty.' });
  }
};

const updateFaculty = async (req, res) => {
  try {
    const facId = parsePositiveInt(req.params.id);
    const fName = (req.body?.faculty_name || req.body?.name || '').trim();
    if (!facId || !fName) {
      return res.status(400).json({ message: 'Valid faculty ID and name are required.' });
    }
    const result = await db.query(
      'UPDATE faculties SET faculty_name = $1 WHERE id = $2 RETURNING *',
      [fName, facId]
    );
    if (!result.rows || result.rows.length === 0) {
      return res.status(404).json({ message: 'Faculty not found.' });
    }
    return res.status(200).json({ message: 'Faculty updated.', faculty: result.rows[0] });
  } catch (error) {
    console.error('Update faculty error:', error);
    return res.status(500).json({ message: 'Server error updating faculty.' });
  }
};

const deleteFaculty = async (req, res) => {
  try {
    const facId = parsePositiveInt(req.params.id);
    if (!facId) return res.status(400).json({ message: 'Valid faculty ID is required.' });
    const deleted = await db.query('DELETE FROM faculties WHERE id = $1 RETURNING id', [facId]);
    if (!deleted.rows || deleted.rows.length === 0) {
      return res.status(404).json({ message: 'Faculty not found.' });
    }
    return res.status(200).json({ message: 'Faculty deleted successfully.' });
  } catch (error) {
    console.error('Delete faculty error:', error);
    return res.status(500).json({ message: 'Server error deleting faculty.' });
  }
};

// --- DEPARTMENTS ---

const getDepartmentsByFaculty = async (req, res) => {
  try {
    const facId = parsePositiveInt(req.params.faculty_id);
    if (!facId) return res.status(400).json({ message: 'Valid faculty ID is required.' });
    const result = await db.query('SELECT * FROM departments WHERE faculty_id = $1 ORDER BY department_name ASC', [facId]);
    return res.status(200).json({ departments: result.rows });
  } catch (error) {
    console.error('Get departments error:', error);
    return res.status(500).json({ message: 'Server error fetching departments.' });
  }
};

const createDepartment = async (req, res) => {
  try {
    const { department_name, name, faculty_id, university_id } = req.body || {};
    const dName = (department_name || name || '').trim();
    if (!dName) {
      return res.status(400).json({ message: 'Department name is required.' });
    }
    const uniId = parsePositiveInt(university_id) || req.user?.university_id || 1;
    let facId = parsePositiveInt(faculty_id);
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
      'INSERT INTO departments (department_name, faculty_id, university_id) VALUES ($1, $2, $3) RETURNING *',
      [dName, facId, uniId]
    );
    return res.status(201).json({ message: 'Department created.', department: result.rows[0] });
  } catch (error) {
    console.error('Create department error:', error);
    return res.status(500).json({ message: 'Server error creating department.' });
  }
};

const updateDepartment = async (req, res) => {
  try {
    const deptId = parsePositiveInt(req.params.id);
    const dName = (req.body?.department_name || req.body?.name || '').trim();
    if (!deptId || !dName) {
      return res.status(400).json({ message: 'Valid department ID and name are required.' });
    }
    const result = await db.query(
      'UPDATE departments SET department_name = $1 WHERE id = $2 RETURNING *',
      [dName, deptId]
    );
    if (!result.rows || result.rows.length === 0) {
      return res.status(404).json({ message: 'Department not found.' });
    }
    return res.status(200).json({ message: 'Department updated.', department: result.rows[0] });
  } catch (error) {
    console.error('Update department error:', error);
    return res.status(500).json({ message: 'Server error updating department.' });
  }
};

// SAFE: does NOT delete unrelated faculty rows!
const deleteDepartment = async (req, res) => {
  try {
    const deptId = parsePositiveInt(req.params.id);
    if (!deptId) return res.status(400).json({ message: 'Valid department ID is required.' });
    await db.query('DELETE FROM programs WHERE department_id = $1', [deptId]);
    const deleted = await db.query('DELETE FROM departments WHERE id = $1 RETURNING id', [deptId]);
    if (!deleted.rows || deleted.rows.length === 0) {
      return res.status(404).json({ message: 'Department not found.' });
    }
    return res.status(200).json({ message: 'Department and associated degree programs deleted successfully.' });
  } catch (error) {
    console.error('Delete department error:', error);
    return res.status(500).json({ message: 'Server error deleting department.' });
  }
};

// --- PROGRAMS ---

const getProgramsByDepartment = async (req, res) => {
  try {
    const deptId = parsePositiveInt(req.params.department_id);
    if (!deptId) return res.status(400).json({ message: 'Valid department ID is required.' });
    const result = await db.query('SELECT * FROM programs WHERE department_id = $1 ORDER BY program_name ASC', [deptId]);
    return res.status(200).json({ programs: result.rows });
  } catch (error) {
    console.error('Get programs error:', error);
    return res.status(500).json({ message: 'Server error fetching programs.' });
  }
};

const createProgram = async (req, res) => {
  try {
    const { program_name, name, department_id } = req.body || {};
    const pName = (program_name || name || '').trim();
    const deptId = parsePositiveInt(department_id);
    if (!pName || !deptId) {
      return res.status(400).json({ message: 'Program name and valid department ID are required.' });
    }
    const result = await db.query(
      'INSERT INTO programs (program_name, department_id) VALUES ($1, $2) RETURNING *',
      [pName, deptId]
    );
    return res.status(201).json({ message: 'Program created.', program: result.rows[0] });
  } catch (error) {
    console.error('Create program error:', error);
    return res.status(500).json({ message: 'Server error creating program.' });
  }
};

const updateProgram = async (req, res) => {
  try {
    const progId = parsePositiveInt(req.params.id);
    const pName = (req.body?.program_name || req.body?.name || '').trim();
    if (!progId || !pName) {
      return res.status(400).json({ message: 'Valid program ID and name are required.' });
    }
    const result = await db.query(
      'UPDATE programs SET program_name = $1 WHERE id = $2 RETURNING *',
      [pName, progId]
    );
    if (!result.rows || result.rows.length === 0) {
      return res.status(404).json({ message: 'Program not found.' });
    }
    return res.status(200).json({ message: 'Program updated.', program: result.rows[0] });
  } catch (error) {
    console.error('Update program error:', error);
    return res.status(500).json({ message: 'Server error updating program.' });
  }
};

const deleteProgram = async (req, res) => {
  try {
    const progId = parsePositiveInt(req.params.id);
    if (!progId) return res.status(400).json({ message: 'Valid program ID is required.' });
    const deleted = await db.query('DELETE FROM programs WHERE id = $1 RETURNING id', [progId]);
    if (!deleted.rows || deleted.rows.length === 0) {
      return res.status(404).json({ message: 'Program not found.' });
    }
    return res.status(200).json({ message: 'Degree Program deleted successfully.' });
  } catch (error) {
    console.error('Delete program error:', error);
    return res.status(500).json({ message: 'Server error deleting program.' });
  }
};

const getAllDepartments = async (req, res) => {
  try {
    const result = await db.query('SELECT * FROM departments ORDER BY id ASC');
    return res.status(200).json({ departments: result.rows });
  } catch (error) {
    console.error('Get all departments error:', error);
    return res.status(500).json({ message: 'Server error fetching departments.' });
  }
};

const getAllPrograms = async (req, res) => {
  try {
    const result = await db.query('SELECT * FROM programs ORDER BY id ASC');
    return res.status(200).json({ programs: result.rows });
  } catch (error) {
    console.error('Get all programs error:', error);
    return res.status(500).json({ message: 'Server error fetching programs.' });
  }
};

const getPublicSettings = async (req, res) => {
  try {
    const result = await db.query('SELECT university_name, campus_name, logo_url FROM system_settings LIMIT 1');
    const settings = result.rows && result.rows[0] ? result.rows[0] : {
      university_name: '',
      campus_name: '',
      logo_url: '',
    };
    return res.status(200).json({ settings });
  } catch (err) {
    return res.status(500).json({ message: 'Server error fetching public settings.' });
  }
};

/**
 * Get University-Filtered Academic Hierarchy (no fake faculty ID 999)
 */
const getHierarchy = async (req, res) => {
  try {
    const uniId = parsePositiveInt(req.params.university_id);
    const facultiesRes = uniId
      ? await db.query('SELECT * FROM faculties WHERE university_id = $1 ORDER BY id ASC', [uniId])
      : await db.query('SELECT * FROM faculties ORDER BY id ASC');
    const deptsRes = await db.query('SELECT * FROM departments ORDER BY id ASC');
    const progsRes = await db.query('SELECT * FROM programs ORDER BY id ASC');

    const faculties = facultiesRes.rows || [];
    const departments = deptsRes.rows || [];
    const programs = progsRes.rows || [];

    const hierarchy = faculties.map((f) => ({
      id: f.id,
      university_id: f.university_id || uniId || 1,
      name: f.faculty_name,
      faculty_name: f.faculty_name,
      expanded: true,
      departments: departments
        .filter((d) => String(d.faculty_id) === String(f.id))
        .map((d) => ({
          id: d.id,
          faculty_id: f.id,
          name: d.department_name,
          department_name: d.department_name,
          expanded: true,
          programs: programs
            .filter((p) => String(p.department_id) === String(d.id))
            .map((p) => ({
              id: p.id,
              department_id: d.id,
              name: p.program_name,
              program_name: p.program_name,
            })),
        })),
    }));

    return res.status(200).json({ faculties: hierarchy });
  } catch (err) {
    console.error('Get hierarchy error:', err);
    return res.status(500).json({ message: 'Server error fetching academic hierarchy.' });
  }
};

module.exports = {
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
};
