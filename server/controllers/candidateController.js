const db = require('../config/db');
const { saveMulterFile, deleteMediaByUrl } = require('../utils/mediaStorage');

/**
 * Strip sensitive columns (password_hash, face_encoding) before returning candidate rows
 */
const sanitizeCandidate = (row) => {
  if (!row || typeof row !== 'object') return row;
  const { password_hash, face_encoding, ...safe } = row;
  return safe;
};

/**
 * Register candidate for an election (Photo & Symbol upload)
 */
const registerCandidate = async (req, res) => {
  try {
    const {
      name,
      party,
      slogan,
      motto,
      manifesto,
      bio,
      experience,
      faculty_id,
      department_id,
      program_id,
      election_id,
    } = req.body;

    let photo_url = null;
    let symbol_image_url = null;

    if (req.files) {
      if (req.files.photo && req.files.photo[0]) {
        photo_url = await saveMulterFile(req.files.photo[0]);
      }
      if (req.files.symbol && req.files.symbol[0]) {
        symbol_image_url = await saveMulterFile(req.files.symbol[0]);
      }
    }

    if (!election_id) {
      return res.status(400).json({ message: 'Election ID is required.' });
    }

    // Verify candidate application time window
    const electionResult = await db.query(
      'SELECT candidate_apply_start, candidate_apply_end, status FROM elections WHERE id = $1',
      [election_id]
    );

    if (electionResult.rows.length === 0) {
      return res.status(404).json({ message: 'Election not found.' });
    }

    const election = electionResult.rows[0];
    const now = new Date();
    if (now < new Date(election.candidate_apply_start) || now > new Date(election.candidate_apply_end)) {
      return res.status(400).json({ message: 'Candidate nomination period for this election is closed.' });
    }

    // Retrieve logged-in voter/student record
    let voter = null;
    if (req.user && req.user.id) {
      const voterRes = await db.query(
        'SELECT * FROM voters WHERE id = $1 OR email = $2',
        [req.user.id, req.user.email || '']
      );
      if (voterRes.rows.length > 0) {
        voter = voterRes.rows[0];
      }
    }

    const candEmail = (voter?.email || req.user?.email || req.body.email || '').trim().toLowerCase();
    const candRegNo = voter?.registration_number || req.body.registration_number || null;
    const candCnic = voter?.cnic || req.body.cnic || null;
    const candName = (voter?.full_name || name || req.user?.name || 'Candidate').trim();

    // Check duplicate nomination for this election
    const dupCheck = await db.query(
      `SELECT id, status FROM candidates 
       WHERE election_id = $1 AND (
         (email IS NOT NULL AND email != '' AND LOWER(email) = LOWER($2)) OR
         (registration_number IS NOT NULL AND registration_number != '' AND registration_number = $3) OR
         (cnic IS NOT NULL AND cnic != '' AND cnic = $4)
       )`,
      [election_id, candEmail, candRegNo, candCnic]
    );

    if (dupCheck.rows.length > 0) {
      return res.status(400).json({
        message: `You have already submitted a nomination application for this election. Application status: ${dupCheck.rows[0].status.toUpperCase()}. Duplicate applications are not allowed.`,
        candidate: dupCheck.rows[0],
      });
    }

    const query = `
      INSERT INTO candidates (
        name, party, slogan, motto, manifesto, bio, experience,
        photo_url, symbol_image_url, faculty_id, department_id, program_id,
        election_id, status, email, registration_number, cnic,
        university_id, father_name, mobile_number, cgpa, batch, semester
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'pending', $14, $15, $16, $17, $18, $19, $20, $21, $22)
      RETURNING *
    `;
    const values = [
      candName,
      party ? party.trim() : null,
      slogan ? slogan.trim() : null,
      motto ? motto.trim() : null,
      manifesto ? manifesto.trim() : null,
      bio ? bio.trim() : null,
      experience ? experience.trim() : null,
      photo_url || voter?.profile_image_url || null,
      symbol_image_url,
      voter?.faculty_id || faculty_id || 1,
      voter?.department_id || department_id || 1,
      voter?.program_id || program_id || null,
      election_id,
      candEmail || null,
      candRegNo,
      candCnic,
      voter?.university_id || 1,
      voter?.father_name || null,
      voter?.mobile_number || null,
      voter?.cgpa || null,
      voter?.batch || null,
      voter?.semester || null,
    ];

    const result = await db.query(query, values);
    return res.status(201).json({
      message: 'Candidate nomination submitted successfully. Pending admin approval.',
      candidate: result.rows[0],
    });
  } catch (error) {
    console.error('Register candidate error:', error);
    return res.status(500).json({ message: 'Server error registering candidate.' });
  }
};

/**
 * Get ALL Candidate Applications (Admin & SuperAdmin view)
 */
const getAllCandidates = async (req, res) => {
  try {
    const { status, election_id } = req.query;

    let query = `
      SELECT c.id, c.name, c.name as full_name, c.father_name, c.cnic, c.registration_number,
             c.mobile_number, c.email, c.university_id, c.faculty_id, c.department_id, c.program_id,
             c.batch, c.semester, c.cgpa, c.party, c.party as party_name, c.slogan, c.motto,
             c.manifesto, c.bio, c.experience, c.photo_url, c.symbol_image_url,
             c.election_id, c.status, c.rejection_reason, c.created_at,
             f.faculty_name, d.department_name, p.program_name,
             e.title as election_title, e.position_title
      FROM candidates c
      LEFT JOIN faculties f ON c.faculty_id = f.id
      LEFT JOIN departments d ON c.department_id = d.id
      LEFT JOIN programs p ON c.program_id = p.id
      LEFT JOIN elections e ON c.election_id = e.id
    `;
    let params = [];
    let conditions = [];

    if (status && status !== 'all') {
      params.push(status);
      conditions.push(`c.status = $${params.length}`);
    }

    if (election_id) {
      params.push(election_id);
      conditions.push(`c.election_id = $${params.length}`);
    }

    if (conditions.length > 0) {
      query += ` WHERE ${conditions.join(' AND ')}`;
    }

    query += ' ORDER BY c.created_at DESC';

    const result = await db.query(query, params);

    const formatted = result.rows.map((row) => ({
      ...sanitizeCandidate(row),
      id: row.id,
      full_name: row.name || row.full_name || 'Candidate',
      student_id: row.registration_number || row.student_id || `ST-${row.id}`,
      party_name: row.party || row.party_name || null,
      party: row.party || row.party_name || null,
      slogan: row.slogan || '',
      motto: row.motto || '',
      bio: row.bio || '',
      manifesto: row.manifesto || '',
      experience: row.experience || '',
      photo_url: row.photo_url || null,
      symbol_image_url: row.symbol_image_url || null,
      position_title: row.position_title || 'President',
      applied_date: row.created_at ? new Date(row.created_at).toLocaleDateString() : 'Recent',
      status: row.status || 'pending',
    }));

    return res.status(200).json({ candidates: formatted });
  } catch (error) {
    console.error('Get all candidates error:', error);
    return res.status(500).json({ message: 'Server error fetching all candidates.' });
  }
};

/**
 * Get Candidates for an election
 */
const getCandidatesByElection = async (req, res) => {
  try {
    const { election_id } = req.params;
    const { status } = req.query; // e.g. 'approved' for student voter screen

    let query = `
      SELECT c.id, c.name, c.name as full_name, c.party, c.party as party_name, c.slogan, c.motto,
             c.manifesto, c.bio, c.experience, c.photo_url, c.symbol_image_url,
             c.faculty_id, c.department_id, c.program_id, c.election_id, c.status, c.created_at,
             f.faculty_name, d.department_name, p.program_name
      FROM candidates c
      JOIN faculties f ON c.faculty_id = f.id
      JOIN departments d ON c.department_id = d.id
      LEFT JOIN programs p ON c.program_id = p.id
      WHERE c.election_id = $1
    `;
    let params = [election_id];

    if (status) {
      params.push(status);
      query += ` AND c.status = $${params.length}`;
    }

    query += ' ORDER BY c.name ASC';

    const result = await db.query(query, params);
    return res.status(200).json({ candidates: (result.rows || []).map(sanitizeCandidate) });
  } catch (error) {
    console.error('Get candidates error:', error);
    return res.status(500).json({ message: 'Server error fetching candidates.' });
  }
};

/**
 * Update candidate approval status (Requires can_approve_candidates permission)
 * Supports 'approved', 'rejected', or 'reupload_requested'
 */
const updateCandidateStatus = async (req, res) => {
  try {
    const { candidate_id } = req.params;
    const { status, rejection_reason, reason } = req.body; // 'approved' | 'rejected' | 'reupload_requested'

    const candIdNum = parseInt(candidate_id, 10);

    if (status === 'approved') {
      const candidateCheck = await db.query('SELECT election_id FROM candidates WHERE id = $1', [candIdNum]);
      if (candidateCheck.rows.length > 0) {
        const electionId = candidateCheck.rows[0].election_id;
        const elecRes = await db.query('SELECT total_seats, title FROM elections WHERE id = $1', [electionId]);
        
        if (elecRes.rows.length > 0) {
          const totalSeats = parseInt(elecRes.rows[0].total_seats || 20, 10);
          const countRes = await db.query(
            `SELECT COUNT(*) as approved_count FROM candidates WHERE election_id = $1 AND status = 'approved' AND id != $2`,
            [electionId, candIdNum]
          );
          const approvedCount = parseInt(countRes.rows[0].approved_count, 10);
          
          if (approvedCount >= totalSeats) {
            return res.status(400).json({
              message: `Cannot approve candidate! Candidate seat quota reached (${approvedCount}/${totalSeats} approved). Maximum ${totalSeats} candidate seats allowed for '${elecRes.rows[0].title}'.`
            });
          }
        }
      }
    }

    // If Admin requests Re-upload / Edit: Clear campaign details & ballot image while preserving profile photo_url
    if (status === 'reupload_requested') {
      const resetRes = await db.query(
        `UPDATE candidates
         SET status = 'reupload_requested',
             party = null,
             slogan = null,
             motto = null,
             manifesto = null,
             bio = null,
             experience = null,
             symbol_image_url = null
         WHERE id = $1 RETURNING *`,
        [candIdNum]
      );
      if (resetRes.rows.length === 0) {
        return res.status(404).json({ message: 'Candidate nomination not found.' });
      }
      return res.status(200).json({
        message: 'Re-upload requested! Candidate details reset in database for fresh candidate entry.',
        candidate: sanitizeCandidate(resetRes.rows[0]),
      });
    }

    const rejReason = status === 'rejected' ? (rejection_reason || reason || 'No reason specified') : null;

    const result = await db.query(
      `UPDATE candidates
       SET status = $1,
           rejection_reason = $2
       WHERE id = $3
       RETURNING *`,
      [status, rejReason, candIdNum]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ message: 'Candidate nomination not found.' });
    }

    const candidate = sanitizeCandidate(result.rows[0]);

    return res.status(200).json({
      message: status === 'rejected'
        ? `Candidate application rejected.`
        : `Candidate application approved! Candidate is now eligible to contest in the election.`,
      candidate,
    });
  } catch (error) {
    console.error('Update candidate status error:', error);
    return res.status(500).json({ message: 'Server error updating candidate status.' });
  }
};

/**
 * Update candidate nomination details (party, manifesto, bio, experience, symbol, photo) before deadline
 */
const updateCandidateDetails = async (req, res) => {
  try {
    const { candidate_id } = req.params;
    const { party, slogan, motto, manifesto, bio, experience } = req.body;

    const candResult = await db.query('SELECT * FROM candidates WHERE id = $1', [candidate_id]);

    if (candResult.rows.length === 0) {
      return res.status(404).json({ message: 'Candidate nomination record not found.' });
    }

    const candidate = candResult.rows[0];

    // Ownership check: only the owning candidate/voter, admin, or superadmin may edit nomination details
    const reqRole = req.user?.role;
    const reqId = req.user?.id;
    const reqEmail = (req.user?.email || '').toLowerCase().trim();
    const isPrivileged = reqRole === 'admin' || reqRole === 'superadmin';
    const isOwner =
      (reqRole === 'candidate' && String(candidate.id) === String(reqId)) ||
      (candidate.email && reqEmail && candidate.email.toLowerCase().trim() === reqEmail);

    if (!isPrivileged && !isOwner) {
      return res.status(403).json({ message: 'Forbidden. You can only update your own candidate nomination.' });
    }

    // Lock enforcement: prevent candidates from modifying details after decision or full submission
    const hasSubmittedDetails = Boolean(
      candidate.party && candidate.party.trim() &&
      candidate.slogan && candidate.slogan.trim() &&
      candidate.motto && candidate.motto.trim() &&
      candidate.bio && candidate.bio.trim() &&
      candidate.manifesto && candidate.manifesto.trim()
    );
    if (!isPrivileged) {
      if (candidate.status === 'approved' || candidate.status === 'rejected') {
        return res.status(403).json({
          message: `Nomination is locked because your application is already ${candidate.status}.`,
        });
      }
      if (candidate.status === 'pending' && hasSubmittedDetails) {
        return res.status(403).json({
          message: 'Candidate details are already submitted and locked pending Admin review.',
        });
      }
    }

    // Never overwrite candidate profile picture (photo_url) when uploading ballot image (symbol_image_url)
    let symbol_image_url = candidate.symbol_image_url;

    if (req.files && req.files.symbol && req.files.symbol[0]) {
      symbol_image_url = await saveMulterFile(req.files.symbol[0]);
    }

    const updated = await db.query(
      `UPDATE candidates
       SET party = COALESCE($1, party),
           slogan = COALESCE($2, slogan),
           motto = COALESCE($3, motto),
           manifesto = COALESCE($4, manifesto),
           bio = COALESCE($5, bio),
           experience = COALESCE($6, experience),
           symbol_image_url = COALESCE($7, symbol_image_url),
           status = 'pending'
       WHERE id = $8
       RETURNING *`,
      [
        party ? party.trim() : null,
        slogan ? slogan.trim() : null,
        motto ? motto.trim() : null,
        manifesto ? manifesto.trim() : null,
        bio ? bio.trim() : null,
        experience ? experience.trim() : null,
        symbol_image_url,
        candidate.id,
      ]
    );

    return res.status(200).json({
      message: 'Candidate nomination details uploaded successfully & submitted for Admin Approval!',
      candidate: sanitizeCandidate(updated.rows[0]),
    });
  } catch (error) {
    console.error('Update candidate details error:', error);
    return res.status(500).json({ message: 'Server error updating candidate details.' });
  }
};

/**
 * Get candidate nomination details for current logged-in student user
 */
const getMyNomination = async (req, res) => {
  try {
    const userId = req.user?.id;
    const userRole = req.user?.role;
    const userEmail = (req.user?.email || '').trim().toLowerCase();

    if (!userId && !userEmail) {
      return res.status(401).json({ message: 'Unauthorized' });
    }

    // Strict role-aware lookup prevents voters.id vs candidates.id collision
    const isCandidate = userRole === 'candidate';
    const candRes = isCandidate
      ? await db.query(
          `SELECT c.id, c.name, c.father_name, c.cnic, c.registration_number, c.mobile_number, c.email,
                  c.university_id, c.faculty_id, c.department_id, c.program_id, c.batch, c.semester, c.cgpa,
                  c.party, c.slogan, c.motto, c.manifesto, c.bio, c.experience,
                  c.photo_url, c.symbol_image_url, c.election_id, c.status, c.rejection_reason, c.created_at,
                  e.title as election_title, e.position_title, e.candidate_apply_end, e.status as election_status
           FROM candidates c
           JOIN elections e ON c.election_id = e.id
           WHERE c.id = $1
           ORDER BY c.created_at DESC LIMIT 1`,
          [userId]
        )
      : await db.query(
          `SELECT c.id, c.name, c.father_name, c.cnic, c.registration_number, c.mobile_number, c.email,
                  c.university_id, c.faculty_id, c.department_id, c.program_id, c.batch, c.semester, c.cgpa,
                  c.party, c.slogan, c.motto, c.manifesto, c.bio, c.experience,
                  c.photo_url, c.symbol_image_url, c.election_id, c.status, c.rejection_reason, c.created_at,
                  e.title as election_title, e.position_title, e.candidate_apply_end, e.status as election_status
           FROM candidates c
           JOIN elections e ON c.election_id = e.id
           WHERE c.email IS NOT NULL AND c.email != '' AND LOWER(c.email) = $1
           ORDER BY c.created_at DESC LIMIT 1`,
          [userEmail]
        );

    if (candRes.rows.length === 0) {
      return res.status(200).json({ candidate: null });
    }

    const cand = candRes.rows[0];
    const isDeadlinePassed = cand.candidate_apply_end ? new Date() > new Date(cand.candidate_apply_end) : false;

    return res.status(200).json({
      candidate: cand,
      is_deadline_passed: isDeadlinePassed,
    });
  } catch (error) {
    console.error('Get my nomination error:', error);
    return res.status(500).json({ message: 'Server error fetching candidate nomination.' });
  }
};

/**
 * Convert Candidate profile back to standard Voter profile upon acknowledged rejection
 */
const convertToVoter = async (req, res) => {
  try {
    if (req.user?.role !== 'candidate') {
      return res.status(403).json({ message: 'Only candidate accounts can be converted to voters.' });
    }

    const candidateId = req.user?.id;
    const candidateEmail = (req.user?.email || '').trim().toLowerCase();

    if (!candidateId || !candidateEmail) {
      return res.status(401).json({ message: 'Unauthorized' });
    }

    const candRes = await db.query(
      'SELECT * FROM candidates WHERE id = $1 AND LOWER(email) = $2 LIMIT 1',
      [candidateId, candidateEmail]
    );

    if (candRes.rows.length === 0) {
      return res.status(404).json({ message: 'Candidate account not found.' });
    }

    const c = candRes.rows[0];
    if (c.status !== 'rejected') {
      return res.status(400).json({ message: 'Only rejected candidate profiles can be converted to voter accounts.' });
    }

    // Move candidate into voters table (preserving password_hash & face_encoding)
    await db.query(`
      INSERT INTO voters (
        full_name, father_name, cnic, registration_number, mobile_number, email, password_hash,
        university_id, faculty_id, department_id, program_id, batch, semester, cgpa,
        face_encoding, profile_image_url, status, has_voted
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, 'active', false)
    `, [
      c.name, c.father_name, c.cnic, c.registration_number, c.mobile_number, c.email, c.password_hash,
      c.university_id || 1, c.faculty_id || 1, c.department_id || 1, c.program_id || null,
      c.batch, c.semester, c.cgpa, c.face_encoding || null, c.photo_url,
    ]);

    // Remove from candidates table
    await db.query('DELETE FROM candidates WHERE id = $1', [c.id]);

    return res.status(200).json({
      message: 'Account role converted to standard Voter. Profile automatically logging out...',
    });
  } catch (error) {
    console.error('Convert to voter error:', error);
    return res.status(500).json({ message: 'Server error converting candidate profile to voter.' });
  }
};

/**
 * Permanently delete a candidate record (Admin with can_approve_candidates or SuperAdmin)
 */
const deleteCandidate = async (req, res) => {
  try {
    const candIdNum = parseInt(req.params.candidate_id, 10);
    if (!Number.isInteger(candIdNum) || candIdNum <= 0) {
      return res.status(400).json({ message: 'Valid candidate ID is required.' });
    }

    const existing = await db.query(
      'SELECT id, name, photo_url, symbol_image_url FROM candidates WHERE id = $1',
      [candIdNum]
    );
    if (!existing.rows || existing.rows.length === 0) {
      return res.status(404).json({ message: 'Candidate not found.' });
    }

    const target = existing.rows[0];

    try {
      await db.query('DELETE FROM votes WHERE candidate_id = $1', [candIdNum]);
    } catch (e) {}

    await db.query('DELETE FROM candidates WHERE id = $1', [candIdNum]);

    await deleteMediaByUrl(target.photo_url);
    await deleteMediaByUrl(target.symbol_image_url);

    return res.status(200).json({
      message: `Candidate '${target.name}' deleted permanently from database.`,
      deleted_candidate: { id: target.id, name: target.name },
    });
  } catch (error) {
    console.error('Delete candidate error:', error);
    return res.status(500).json({ message: 'Server error deleting candidate.' });
  }
};

module.exports = {
  registerCandidate,
  getAllCandidates,
  getCandidatesByElection,
  updateCandidateStatus,
  updateCandidateDetails,
  deleteCandidate,
  getMyNomination,
  convertToVoter,
};


