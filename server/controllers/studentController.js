const bcrypt = require('bcrypt');
const db = require('../config/db');
const {
  validateRegistrationNumber,
  formatPatternErrorMessage,
} = require('../utils/validateRegistrationNumber');
const { parseFaceDescriptor } = require('../utils/faceRecognition');
const { isValidAlphaName, isValidCNIC, isValidPkMobile } = require('../utils/inputValidators');

const getActiveRegistrationPattern = async (universityId) => {
  try {
    if (universityId) {
      const uniResult = await db.query(
        'SELECT registration_number_pattern FROM universities WHERE id = $1',
        [universityId]
      );
      const uniPattern = uniResult.rows?.[0]?.registration_number_pattern;
      if (uniPattern && uniPattern.trim()) return uniPattern.trim();
    }
  } catch {}
  try {
    const sysResult = await db.query(
      'SELECT registration_number_pattern FROM system_settings ORDER BY id ASC LIMIT 1'
    );
    const sysPattern = sysResult.rows?.[0]?.registration_number_pattern;
    if (sysPattern && sysPattern.trim()) return sysPattern.trim();
  } catch {}
  return null;
};

/**
 * Step 1: Verify Student Eligibility against official student_records table and University Pattern
 */
const verifyEligibility = async (req, res) => {
  try {
    const { university_id, cnic, registration_number } = req.body;

    if (!university_id || !cnic || !registration_number) {
      return res.status(400).json({ message: 'University, CNIC, and Registration Number are required.' });
    }

    // 1. Fetch university pattern
    const uniResult = await db.query('SELECT registration_number_pattern FROM universities WHERE id = $1', [university_id]);
    if (uniResult.rows.length === 0) {
      return res.status(404).json({ message: 'Selected university does not exist.' });
    }

    const pattern = uniResult.rows[0].registration_number_pattern || await getActiveRegistrationPattern(null);
    if (pattern && !validateRegistrationNumber(registration_number, pattern)) {
      return res.status(400).json({
        message: formatPatternErrorMessage(registration_number, pattern),
      });
    }

    // 2. Check if already registered as voter or candidate
    const existingVoter = await db.query(
      'SELECT id FROM voters WHERE university_id = $1 AND (cnic = $2 OR registration_number = $3)',
      [university_id, cnic.trim(), registration_number.trim()]
    );
    const existingCandidate = await db.query(
      'SELECT id FROM candidates WHERE (cnic = $1 OR registration_number = $2)',
      [cnic.trim(), registration_number.trim()]
    );
    if (existingVoter.rows.length > 0 || existingCandidate.rows.length > 0) {
      return res.status(400).json({ message: 'Student with this CNIC or Registration Number is already registered.' });
    }

    // 3. Match with simulated official student_records table
    const recordResult = await db.query(
      `SELECT sr.*, d.faculty_id, f.faculty_name, d.department_name, p.program_name
       FROM student_records sr
       JOIN departments d ON sr.department_id = d.id
       JOIN faculties f ON d.faculty_id = f.id
       LEFT JOIN programs p ON sr.program_id = p.id
       WHERE sr.university_id = $1 AND sr.cnic = $2 AND sr.registration_number = $3`,
      [university_id, cnic.trim(), registration_number.trim()]
    );

    if (recordResult.rows.length === 0) {
      return res.status(404).json({
        message: 'No matching record found in official university student database. Please check your credentials.',
      });
    }

    const record = recordResult.rows[0];

    return res.status(200).json({
      message: 'Eligibility verified successfully.',
      student_data: {
        university_id: record.university_id,
        cnic: record.cnic,
        registration_number: record.registration_number,
        full_name: record.full_name,
        father_name: record.father_name,
        dob: record.dob,
        faculty_id: record.faculty_id,
        faculty_name: record.faculty_name,
        department_id: record.department_id,
        department_name: record.department_name,
        program_id: record.program_id,
        program_name: record.program_name,
      },
    });
  } catch (error) {
    console.error('Verify eligibility error:', error);
    return res.status(500).json({ message: 'Server error during eligibility verification.' });
  }
};

const { sendOtpEmail } = require('../utils/sendEmail');
const {
  isValidEmail,
  normalizeEmail,
  getOtpConfig,
  getSecondsUntil,
  getResendAvailableIn,
  verifyOtpHash,
  verifyTokenHash,
  getLatestOtpRecord,
  createAndStoreOtp,
  deleteOtpRecordById,
  incrementOtpAttempts,
  createVerificationSession,
  consumeVerificationToken,
} = require('../utils/otpService');

/**
 * Send OTP Code to Student Email (DB-backed, hashed, rate-limited)
 */
const sendOtp = async (req, res) => {
  try {
    const { email } = req.body || {};
    if (!isValidEmail(email)) {
      return res.status(400).json({ message: 'A valid email address is required.' });
    }

    const cleanEmail = normalizeEmail(email);

    // Enforce resend cooldown
    const existing = await getLatestOtpRecord({ purpose: 'register', identifier: cleanEmail });
    if (existing) {
      const retryAfter = getResendAvailableIn(existing.last_sent_at);
      if (retryAfter > 0) {
        return res.status(429).json({
          message: `Please wait ${retryAfter} second(s) before requesting a new OTP.`,
          retry_after_seconds: retryAfter,
          expires_in_seconds: getSecondsUntil(existing.expires_at),
          max_attempts: Number(existing.max_attempts) || 3,
          remaining_attempts: Math.max(0, (Number(existing.max_attempts) || 3) - (Number(existing.attempts) || 0)),
        });
      }
    }

    const { expiryMinutes, maxAttempts } = await getOtpConfig();
    const created = await createAndStoreOtp({
      purpose: 'register',
      identifier: cleanEmail,
      email: cleanEmail,
      expiryMinutes,
      maxAttempts,
    });

    try {
      await sendOtpEmail(cleanEmail, created.otpCode, expiryMinutes);
    } catch (mailErr) {
      await deleteOtpRecordById(created.id);
      console.error('❌ Failed to send registration OTP email:', mailErr.message);
      return res.status(500).json({
        message: mailErr.message || 'Failed to send OTP to your email address.',
      });
    }

    return res.status(200).json({
      message: `OTP sent successfully to ${cleanEmail}. Please check your inbox (or spam folder).`,
      expires_in_seconds: created.expiresInSeconds,
      expiry_minutes: created.expiryMinutes,
      max_attempts: created.maxAttempts,
      remaining_attempts: created.remainingAttempts,
      resend_available_in: created.resendAvailableIn,
    });
  } catch (error) {
    console.error('Send OTP error:', error);
    return res.status(500).json({ message: 'Server error processing OTP request.' });
  }
};

/**
 * Verify OTP Code (DB-backed, constant-time hash match, attempt-limited, issues single-use verification token)
 */
const verifyOtp = async (req, res) => {
  try {
    const { email, otp_code } = req.body || {};
    if (!isValidEmail(email) || typeof otp_code !== 'string') {
      return res.status(400).json({ message: 'Valid email and 6-digit OTP code are required.' });
    }

    const cleanEmail = normalizeEmail(email);
    const cleanCode = otp_code.trim();
    if (!/^\d{6}$/.test(cleanCode)) {
      return res.status(400).json({ message: 'OTP code must be exactly 6 digits.' });
    }

    const record = await getLatestOtpRecord({ purpose: 'register', identifier: cleanEmail });
    if (!record) {
      return res.status(400).json({ message: 'No OTP record found. Please request a new OTP.' });
    }

    const maxAttempts = Number(record.max_attempts) || 3;
    const currentAttempts = Number(record.attempts) || 0;

    if (record.locked_at || currentAttempts >= maxAttempts) {
      return res.status(429).json({
        message: 'Maximum OTP attempts exceeded. Please request a new verification code.',
        remaining_attempts: 0,
        max_attempts: maxAttempts,
        locked: true,
        retry_after_seconds: getResendAvailableIn(record.last_sent_at),
      });
    }

    if (record.verified_at) {
      return res.status(400).json({
        message: 'This OTP code has already been verified. Please continue registration or request a new code.',
      });
    }

    if (getSecondsUntil(record.expires_at) <= 0) {
      return res.status(400).json({
        message: 'OTP has expired. Please request a new code.',
        expired: true,
        resend_available_in: getResendAvailableIn(record.last_sent_at),
      });
    }

    if (!verifyOtpHash(cleanCode, cleanEmail, record.otp_hash)) {
      const newAttempts = currentAttempts + 1;
      const remainingAttempts = Math.max(0, maxAttempts - newAttempts);
      const lockNow = remainingAttempts === 0;
      await incrementOtpAttempts(record.id, newAttempts, lockNow);

      return res.status(lockNow ? 429 : 400).json({
        message: lockNow
          ? 'Maximum OTP attempts exceeded. Please request a new verification code.'
          : `Invalid OTP code. ${remainingAttempts} attempt(s) remaining.`,
        remaining_attempts: remainingAttempts,
        max_attempts: maxAttempts,
        locked: lockNow,
        retry_after_seconds: lockNow ? getResendAvailableIn(record.last_sent_at) : 0,
      });
    }

    const session = await createVerificationSession(record.id);

    return res.status(200).json({
      message: 'OTP verified successfully.',
      verified: true,
      otp_verification_token: session.token,
      token_expires_at: session.tokenExpiresAt,
    });
  } catch (error) {
    console.error('Verify OTP error:', error);
    return res.status(500).json({ message: 'Server error during OTP verification.' });
  }
};

/**
 * Step 2: Complete Registration with Email, Password & Face Encoding Vector
 */
const registerStudent = async (req, res) => {
  try {
    const {
      full_name,
      father_name,
      mobile_number,
      user_role,
      university_id,
      faculty_id,
      department_id,
      program_id,
      batch,
      semester,
      cgpa,
      cnic,
      registration_number,
      email,
      password,
      face_encoding,
      party_name,
      symbol_url,
      manifesto,
    } = req.body;

    if (!university_id || !cnic || !registration_number || !email || !password) {
      return res.status(400).json({ message: 'University, CNIC, Registration Number, Email, and Password are required.' });
    }
    if (typeof password !== 'string' || password.length < 6) {
      return res.status(400).json({ message: 'Password must be at least 6 characters long.' });
    }

    const trimmedCnic = cnic.trim();
    const trimmedReg = registration_number.trim();
    const trimmedEmail = normalizeEmail(email);
    const role = (user_role && ['voter', 'candidate'].includes(user_role)) ? user_role : 'voter';

    // Strict input type & format validation
    if (full_name && !isValidAlphaName(full_name)) {
      return res.status(400).json({ message: 'Full Name must contain alphabets (letters) only.' });
    }
    if (father_name && !isValidAlphaName(father_name)) {
      return res.status(400).json({ message: 'Father Name must contain alphabets (letters) only.' });
    }
    if (!isValidCNIC(trimmedCnic)) {
      return res.status(400).json({ message: 'CNIC must be 13 digits in format XXXXX-XXXXXXX-X.' });
    }
    if (mobile_number && mobile_number.trim() && !isValidPkMobile(mobile_number)) {
      return res.status(400).json({ message: 'Mobile number must be in format +92 3XX-XXXXXXX.' });
    }

    // Enforce configured university/global Registration Number format pattern strictly
    const activePattern = await getActiveRegistrationPattern(university_id);
    if (activePattern && !validateRegistrationNumber(trimmedReg, activePattern)) {
      return res.status(400).json({
        message: formatPatternErrorMessage(trimmedReg, activePattern),
      });
    }

    // STRICT: Require server-verified email OTP token before registration
    const providedOtpToken = req.body.otp_verification_token || req.headers['x-otp-token'];
    const otpRec = await getLatestOtpRecord({ purpose: 'register', identifier: trimmedEmail });
    const hasValidOtpSession =
      otpRec &&
      otpRec.verified_at &&
      !otpRec.used_at &&
      otpRec.verification_token_hash &&
      getSecondsUntil(otpRec.token_expires_at) > 0 &&
      typeof providedOtpToken === 'string' &&
      verifyTokenHash(providedOtpToken, otpRec.verification_token_hash);

    if (!hasValidOtpSession) {
      return res.status(403).json({
        message: 'Email OTP verification is required before completing registration. Please verify your email first.',
        requires_otp: true,
      });
    }

    // Check dynamic candidate CGPA & semester criteria set by Admin/SuperAdmin for the election
    if (role === 'candidate') {
      let minCgpa = null;
      let minSemester = null;
      try {
        // 1. Prefer active, then upcoming, then latest non-archived election
        const elecRes = await db.query(
          `SELECT min_cgpa_criteria, min_semester, status FROM elections
           WHERE status != $1
           ORDER BY CASE WHEN status = 'active' THEN 0 WHEN status = 'upcoming' THEN 1 ELSE 2 END,
                    created_at DESC
           LIMIT 1`,
          ['archived']
        );
        if (elecRes.rows && elecRes.rows.length > 0) {
          const rawCgpa = elecRes.rows[0].min_cgpa_criteria;
          const rawSem = elecRes.rows[0].min_semester;
          if (rawCgpa !== undefined && rawCgpa !== null && rawCgpa !== '') {
            const parsed = parseFloat(rawCgpa);
            if (Number.isFinite(parsed)) minCgpa = parsed;
          }
          if (rawSem !== undefined && rawSem !== null && rawSem !== '') {
            const parsedSem = parseInt(rawSem, 10);
            if (Number.isFinite(parsedSem)) minSemester = parsedSem;
          }
        } else {
          // 2. Fallback to system_settings only when no election exists
          const sysSettings = await db.query('SELECT min_candidate_cgpa FROM system_settings LIMIT 1');
          const rawSysCgpa = sysSettings.rows?.[0]?.min_candidate_cgpa;
          if (rawSysCgpa !== undefined && rawSysCgpa !== null && rawSysCgpa !== '') {
            const parsed = parseFloat(rawSysCgpa);
            if (Number.isFinite(parsed)) minCgpa = parsed;
          }
        }
      } catch (err) {
        console.warn('Could not read election criteria:', err);
      }

      const numCgpa = parseFloat(cgpa);
      if (!Number.isFinite(numCgpa) || numCgpa < 0 || numCgpa > 4) {
        return res.status(400).json({
          message: `Invalid CGPA (${cgpa || 'N/A'}). Please enter a value between 0.0 and 4.0.`,
          eligible_as_voter: true,
        });
      }
      if (minCgpa !== null && numCgpa < minCgpa) {
        return res.status(400).json({
          message: `Ineligible for candidate registration. Your CGPA (${numCgpa}) is below the required threshold (${minCgpa}).`,
          eligible_as_voter: true,
        });
      }

      if (minSemester !== null && minSemester > 0) {
        const numSem = parseInt(semester, 10);
        if (!Number.isFinite(numSem) || numSem < minSemester) {
          return res.status(400).json({
            message: `Ineligible for candidate registration. Your semester (${semester || 'N/A'}) is below the required minimum (Semester ${minSemester}).`,
            eligible_as_voter: true,
          });
        }
      }
    }

    // Check if email or CNIC/Reg number already registered in voters or candidates
    const existingVoter = await db.query(
      'SELECT id FROM voters WHERE email = $1 OR (university_id = $2 AND (cnic = $3 OR registration_number = $4))',
      [trimmedEmail, university_id, trimmedCnic, trimmedReg]
    );
    const existingCand = await db.query(
      'SELECT id FROM candidates WHERE email = $1 OR (cnic = $2 OR registration_number = $3)',
      [trimmedEmail, trimmedCnic, trimmedReg]
    );
    if (existingVoter.rows.length > 0 || existingCand.rows.length > 0) {
      return res.status(400).json({ message: 'User with this Email, CNIC, or Registration Number is already registered.' });
    }

    // Resolve real faculty/department (supports department_id directly so swapped IDs never persist)
    let resolvedFacultyId = faculty_id ? parseInt(faculty_id, 10) : null;
    let resolvedDeptId = department_id ? parseInt(department_id, 10) : null;
    let resolvedProgramId = program_id ? parseInt(program_id, 10) : null;

    if (resolvedDeptId) {
      const deptLookup = await db.query(
        'SELECT id, faculty_id FROM departments WHERE id = $1 LIMIT 1',
        [resolvedDeptId]
      );
      if (deptLookup.rows && deptLookup.rows.length > 0 && deptLookup.rows[0].faculty_id) {
        resolvedFacultyId = deptLookup.rows[0].faculty_id;
      }
    }

    if (!resolvedFacultyId || !resolvedDeptId) {
      const defaultDept = await db.query(
        `SELECT d.id as dept_id, d.faculty_id
         FROM departments d
         LEFT JOIN faculties f ON d.faculty_id = f.id
         WHERE COALESCE(d.university_id, f.university_id) = $1 LIMIT 1`,
        [university_id]
      );
      if (defaultDept.rows.length > 0) {
        resolvedDeptId = resolvedDeptId || defaultDept.rows[0].dept_id;
        resolvedFacultyId = resolvedFacultyId || defaultDept.rows[0].faculty_id;
      }
    }

    const salt = await bcrypt.genSalt(10);
    const password_hash = await bcrypt.hash(password, salt);

    // Parse base64 image & strictly validate 128-dim facial descriptor vector
    let profileImageUrl = null;
    let faceDescriptorToStore = face_encoding;
    let base64Image = req.body.photo_url || null;

    if (typeof face_encoding === 'object' && face_encoding !== null && !Array.isArray(face_encoding)) {
      if (face_encoding.image) base64Image = face_encoding.image;
      if (face_encoding.descriptor) faceDescriptorToStore = face_encoding.descriptor;
    } else if (typeof face_encoding === 'string' && face_encoding.startsWith('data:image')) {
      base64Image = face_encoding;
      faceDescriptorToStore = null;
    }

    const validatedDescriptor = parseFaceDescriptor(faceDescriptorToStore);
    if (!validatedDescriptor) {
      return res.status(400).json({
        message: 'A valid 128-point facial biometric scan is required to complete registration.',
      });
    }
    faceDescriptorToStore = validatedDescriptor;

    if (base64Image && base64Image.startsWith('data:image')) {
      try {
        const fs = require('fs');
        const path = require('path');
        const uploadsDir = path.join(__dirname, '../uploads/profile_pics');
        if (!fs.existsSync(uploadsDir)) {
          fs.mkdirSync(uploadsDir, { recursive: true });
        }
        const base64Data = base64Image.replace(/^data:image\/\w+;base64,/, '');
        const filename = `profile_${Date.now()}_${Math.floor(Math.random() * 1000)}.jpg`;
        const filePath = path.join(uploadsDir, filename);
        fs.writeFileSync(filePath, Buffer.from(base64Data, 'base64'));
        profileImageUrl = `/uploads/profile_pics/${filename}`;
      } catch (imgErr) {
        console.warn('Could not save profile picture file:', imgErr);
      }
    }

    // Resolve father_name and mobile_number from student_records if missing
    let resolvedFatherName = father_name ? father_name.trim() : null;
    let resolvedMobileNumber = mobile_number ? mobile_number.trim() : null;

    try {
      const srRec = await db.query(
        'SELECT father_name, mobile_number FROM student_records WHERE university_id = $1 AND (cnic = $2 OR registration_number = $3) LIMIT 1',
        [university_id, trimmedCnic, trimmedReg]
      );
      if (srRec.rows.length > 0) {
        if (!resolvedFatherName && srRec.rows[0].father_name) {
          resolvedFatherName = srRec.rows[0].father_name;
        }
        if (!resolvedMobileNumber && srRec.rows[0].mobile_number) {
          resolvedMobileNumber = srRec.rows[0].mobile_number;
        }
      }
    } catch (e) {}

    let newStudent = null;

    if (role === 'candidate') {
      let electionId = req.body.election_id ? parseInt(req.body.election_id, 10) : null;
      if (!Number.isInteger(electionId) || electionId <= 0) electionId = null;
      if (electionId) {
        try {
          const checkElec = await db.query("SELECT id FROM elections WHERE id = $1 AND status != 'archived'", [electionId]);
          if (!checkElec.rows || checkElec.rows.length === 0) electionId = null;
        } catch {
          electionId = null;
        }
      }
      if (!electionId) {
        try {
          const elecRes = await db.query(
            `SELECT id FROM elections WHERE status != 'archived'
             ORDER BY CASE WHEN status = 'active' THEN 0 WHEN status = 'upcoming' THEN 1 ELSE 2 END,
                      created_at DESC
             LIMIT 1`
          );
          if (elecRes.rows && elecRes.rows.length > 0) {
            electionId = elecRes.rows[0].id;
          }
        } catch (e) {}
      }

      const candSlogan = (req.body.slogan || req.body.party_slogan || '').trim() || null;

      const insertCandQuery = `
        INSERT INTO candidates (
          name, father_name, cnic, registration_number, mobile_number, email, password_hash,
          university_id, faculty_id, department_id, program_id, batch, semester, cgpa,
          photo_url, symbol_image_url, party, manifesto, election_id, status, face_encoding, slogan
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, 'pending', $20, $21)
        RETURNING id, name as full_name, father_name, cnic, registration_number, mobile_number, email, photo_url as profile_image_url, status, created_at
      `;
      const candValues = [
        full_name ? full_name.trim() : 'Candidate',
        resolvedFatherName || null,
        trimmedCnic,
        trimmedReg,
        resolvedMobileNumber || null,
        trimmedEmail,
        password_hash,
        university_id,
        resolvedFacultyId || 1,
        resolvedDeptId || 1,
        resolvedProgramId,
        batch || null,
        semester || null,
        cgpa ? parseFloat(cgpa) : null,
        profileImageUrl,
        symbol_url && symbol_url.trim() ? symbol_url.trim() : null,
        party_name && party_name.trim() ? party_name.trim() : null,
        manifesto && manifesto.trim() ? manifesto.trim() : null,
        electionId || 1,
        typeof faceDescriptorToStore === 'object' ? JSON.stringify(faceDescriptorToStore) : faceDescriptorToStore || null,
        candSlogan,
      ];

      const result = await db.query(insertCandQuery, candValues);
      newStudent = { ...result.rows[0], user_role: 'candidate' };
    } else {
      // Role is voter: Insert directly into voters table!
      const insertVoterQuery = `
        INSERT INTO voters (
          full_name, father_name, cnic, registration_number, mobile_number, email, password_hash,
          university_id, faculty_id, department_id, program_id, batch, semester, cgpa,
          face_encoding, profile_image_url, status, has_voted
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, 'active', false)
        RETURNING id, full_name, father_name, cnic, registration_number, mobile_number, email, profile_image_url, status, created_at
      `;
      const voterValues = [
        full_name ? full_name.trim() : 'Voter User',
        resolvedFatherName || null,
        trimmedCnic,
        trimmedReg,
        resolvedMobileNumber || null,
        trimmedEmail,
        password_hash,
        university_id,
        resolvedFacultyId || 1,
        resolvedDeptId || 1,
        resolvedProgramId,
        batch || null,
        semester || null,
        cgpa ? parseFloat(cgpa) : null,
        typeof faceDescriptorToStore === 'object' ? JSON.stringify(faceDescriptorToStore) : faceDescriptorToStore || null,
        profileImageUrl,
      ];

      const result = await db.query(insertVoterQuery, voterValues);
      newStudent = { ...result.rows[0], user_role: 'voter' };
    }

    // Consume OTP verification token so it cannot be reused
    await consumeVerificationToken(otpRec.id);

    return res.status(201).json({
      message: `${role === 'candidate' ? 'Candidate nomination' : 'Voter'} registered successfully. You can now log in.`,
      user: newStudent,
      student: newStudent,
    });
  } catch (error) {
    console.error('Register student error:', error);
    return res.status(500).json({ message: 'Server error during registration.' });
  }
};

/**
 * Get Student Profile
 */
const getProfile = async (req, res) => {
  try {
    const studentId = req.user.id;
    const isCandidate = req.user.role === 'candidate';
    const query = isCandidate
      ? `
        SELECT c.id, c.name as full_name, c.father_name, c.cnic, c.registration_number, c.mobile_number,
               'candidate' as user_role, c.email, c.photo_url as profile_image_url, c.symbol_image_url as symbol_url,
               c.party as party_name, c.manifesto, c.face_encoding, c.batch, c.semester, c.cgpa, c.status, c.created_at,
               u.id as university_id, u.university_name, u.logo_url,
               f.id as faculty_id, f.faculty_name,
               d.id as department_id, d.department_name,
               p.id as program_id, p.program_name
        FROM candidates c
        LEFT JOIN universities u ON c.university_id = u.id
        LEFT JOIN faculties f ON c.faculty_id = f.id
        LEFT JOIN departments d ON c.department_id = d.id
        LEFT JOIN programs p ON c.program_id = p.id
        WHERE c.id = $1
      `
      : `
        SELECT v.id, v.full_name, v.father_name, v.cnic, v.registration_number, v.mobile_number,
               'voter' as user_role, v.email, v.profile_image_url, v.face_encoding, v.batch, v.semester, v.cgpa, v.status, v.has_voted, v.created_at,
               u.id as university_id, u.university_name, u.logo_url,
               f.id as faculty_id, f.faculty_name,
               d.id as department_id, d.department_name,
               p.id as program_id, p.program_name
        FROM voters v
        LEFT JOIN universities u ON v.university_id = u.id
        LEFT JOIN faculties f ON v.faculty_id = f.id
        LEFT JOIN departments d ON v.department_id = d.id
        LEFT JOIN programs p ON v.program_id = p.id
        WHERE v.id = $1
      `;
    const result = await db.query(query, [studentId]);
    if (result.rows.length === 0) {
      return res.status(404).json({ message: 'User profile not found.' });
    }

    const student = result.rows[0];

    // Fallback for father_name / mobile_number if null
    if (!student.father_name || !student.mobile_number) {
      try {
        const srRec = await db.query(
          'SELECT father_name, mobile_number FROM student_records WHERE university_id = $1 AND (cnic = $2 OR registration_number = $3) LIMIT 1',
          [student.university_id || 1, student.cnic, student.registration_number]
        );
        if (srRec.rows.length > 0) {
          if (!student.father_name && srRec.rows[0].father_name) {
            student.father_name = srRec.rows[0].father_name;
          }
          if (!student.mobile_number && srRec.rows[0].mobile_number) {
            student.mobile_number = srRec.rows[0].mobile_number;
          }
        }
      } catch (e) {}
    }

    return res.status(200).json({ student });
  } catch (error) {
    console.error('Get student profile error:', error);
    return res.status(500).json({ message: 'Server error retrieving profile.' });
  }
};

module.exports = {
  verifyEligibility,
  sendOtp,
  verifyOtp,
  registerStudent,
  getProfile,
};

