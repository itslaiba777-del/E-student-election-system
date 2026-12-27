const db = require('../config/db');
const { isValidRegistrationPattern, DEFAULT_REG_PATTERN } = require('../utils/validateRegistrationNumber');
const { saveMulterFile } = require('../utils/mediaStorage');

const parsePositiveInt = (val) => {
  const num = parseInt(val, 10);
  return Number.isInteger(num) && num > 0 ? num : null;
};

const getUniversities = async (req, res) => {
  try {
    const result = await db.query('SELECT * FROM universities ORDER BY university_name ASC');
    return res.status(200).json({ universities: result.rows });
  } catch (error) {
    console.error('Get universities error:', error);
    return res.status(500).json({ message: 'Server error fetching universities.' });
  }
};

const getUniversityById = async (req, res) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ message: 'Valid university ID is required.' });
    const result = await db.query('SELECT * FROM universities WHERE id = $1', [id]);
    if (!result.rows || result.rows.length === 0) {
      return res.status(404).json({ message: 'University not found.' });
    }
    return res.status(200).json({ university: result.rows[0] });
  } catch (error) {
    console.error('Get university by id error:', error);
    return res.status(500).json({ message: 'Server error fetching university details.' });
  }
};

const createUniversity = async (req, res) => {
  try {
    const uniName = (req.body?.university_name || req.body?.name || '').trim();
    const regPattern = (req.body?.registration_number_pattern || DEFAULT_REG_PATTERN).trim();
    let logo_url = req.file ? await saveMulterFile(req.file) : null;

    if (!uniName) {
      return res.status(400).json({ message: 'University name is required.' });
    }
    if (!isValidRegistrationPattern(regPattern)) {
      return res.status(400).json({
        message: 'Invalid registration number pattern. Use A for alphabet and 0 for digit (e.g. AA00-AAA-000), or a regex starting with ^.',
      });
    }

    const result = await db.query(
      `INSERT INTO universities (university_name, logo_url, registration_number_pattern)
       VALUES ($1, $2, $3)
       RETURNING *`,
      [uniName, logo_url, regPattern]
    );

    if (!result.rows || result.rows.length === 0) {
      return res.status(500).json({ message: 'Failed to create university record.' });
    }

    return res.status(201).json({
      message: 'University created successfully.',
      university: result.rows[0],
    });
  } catch (error) {
    if (error.code === '23505') {
      return res.status(400).json({ message: 'A university with this name already exists.' });
    }
    console.error('Create university error:', error);
    return res.status(500).json({ message: 'Server error creating university.' });
  }
};

const updateUniversity = async (req, res) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ message: 'Valid university ID is required.' });

    const uniName = (req.body?.university_name || req.body?.name || '').trim() || null;
    const regPattern = req.body?.registration_number_pattern ? req.body.registration_number_pattern.trim() : null;
    const logo_url = req.file ? await saveMulterFile(req.file) : null;

    if (regPattern && !isValidRegistrationPattern(regPattern)) {
      return res.status(400).json({
        message: 'Invalid registration number pattern. Use A for alphabet and 0 for digit (e.g. AA00-AAA-000), or a regex starting with ^.',
      });
    }

    const result = await db.query(
      `UPDATE universities
       SET university_name = COALESCE($1, university_name),
           registration_number_pattern = COALESCE($2, registration_number_pattern),
           logo_url = COALESCE($3, logo_url),
           updated_at = NOW()
       WHERE id = $4
       RETURNING *`,
      [uniName, regPattern, logo_url, id]
    );

    if (!result.rows || result.rows.length === 0) {
      return res.status(404).json({ message: 'University not found.' });
    }

    return res.status(200).json({
      message: 'University updated successfully.',
      university: result.rows[0],
    });
  } catch (error) {
    console.error('Update university error:', error);
    return res.status(500).json({ message: 'Server error updating university.' });
  }
};

const deleteUniversity = async (req, res) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ message: 'Valid university ID is required.' });

    const result = await db.query('DELETE FROM universities WHERE id = $1 RETURNING id', [id]);
    if (!result.rows || result.rows.length === 0) {
      return res.status(404).json({ message: 'University not found.' });
    }

    return res.status(200).json({ message: 'University deleted successfully.' });
  } catch (error) {
    console.error('Delete university error:', error);
    return res.status(500).json({ message: 'Server error deleting university.' });
  }
};

module.exports = {
  getUniversities,
  getUniversityById,
  createUniversity,
  updateUniversity,
  deleteUniversity,
};
