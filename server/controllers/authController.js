const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const db = require('../config/db');
const { getJwtSecret, JWT_ALGORITHM, JWT_EXPIRES_IN } = require('../utils/jwtConfig');
const { sendOtpEmail } = require('../utils/sendEmail');
const {
  isValidEmail,
  normalizeEmail,
  getOtpConfig,
  getSecondsUntil,
  getResendAvailableIn,
  verifyOtpHash,
  getLatestOtpRecord,
  createAndStoreOtp,
  deleteOtpRecordById,
  incrementOtpAttempts,
  createVerificationSession,
  consumeVerificationToken,
} = require('../utils/otpService');

const BLOCKED_STATUSES = new Set(['locked', 'inactive', 'suspended', 'deactivated']);

const getClientIp = (req) => {
  const fwd = req.headers['x-forwarded-for'];
  const raw = typeof fwd === 'string' && fwd.trim()
    ? fwd.split(',')[0].trim()
    : req.socket?.remoteAddress || '127.0.0.1';
  return String(raw).slice(0, 100);
};

const signAuthToken = (payload) => {
  return jwt.sign(payload, getJwtSecret(), { algorithm: JWT_ALGORITHM, expiresIn: JWT_EXPIRES_IN });
};

const safeBcryptCompare = async (plain, hash) => {
  if (typeof plain !== 'string' || typeof hash !== 'string' || !hash.trim()) {
    return false;
  }
  try {
    return await bcrypt.compare(plain, hash);
  } catch {
    return false;
  }
};

// Helper to record login attempt in login_audit_log
const logLoginAttempt = async (userType, email, status, ip) => {
  try {
    await db.query(
      `INSERT INTO login_audit_log (user_type, user_email, status, ip_address)
       VALUES ($1, $2, $3, $4)`,
      [userType, email || 'unknown', status, ip || '127.0.0.1']
    );
  } catch (err) {
    console.warn('Failed to insert login audit log:', err.message);
  }
};

/**
 * SuperAdmin Login
 */
const superadminLogin = async (req, res) => {
  const ip = getClientIp(req);
  try {
    const { email, password } = req.body || {};
    if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || !password) {
      await logLoginAttempt('superadmin', typeof email === 'string' ? email : 'invalid', 'failed', ip);
      return res.status(400).json({ message: 'Email and password are required.' });
    }

    const cleanEmail = email.toLowerCase().trim();
    const result = await db.query(
      'SELECT * FROM superadmins WHERE LOWER(email) = $1 OR LOWER(name) = $1',
      [cleanEmail]
    );
    if (result.rows.length === 0) {
      await logLoginAttempt('superadmin', cleanEmail, 'failed', ip);
      return res.status(401).json({ message: 'Incorrect email or password.' });
    }

    const superadmin = result.rows[0];
    const isMatch = await safeBcryptCompare(password, superadmin.password_hash);
    if (!isMatch) {
      await logLoginAttempt('superadmin', cleanEmail, 'failed', ip);
      return res.status(401).json({ message: 'Incorrect email or password.' });
    }

    await logLoginAttempt('superadmin', superadmin.email, 'success', ip);

    const token = signAuthToken({
      id: superadmin.id,
      role: 'superadmin',
      name: superadmin.name,
      email: superadmin.email,
    });

    return res.status(200).json({
      message: 'SuperAdmin login successful.',
      token,
      superadmin: { id: superadmin.id, name: superadmin.name, email: superadmin.email, role: 'superadmin' },
      user: { id: superadmin.id, name: superadmin.name, email: superadmin.email, role: 'superadmin' },
    });
  } catch (error) {
    console.error('SuperAdmin login error:', error);
    return res.status(500).json({ message: 'Server error during authentication.' });
  }
};

/**
 * Admin Login (exact email or full name match — removes first-name collision)
 */
const adminLogin = async (req, res) => {
  const ip = getClientIp(req);
  try {
    const { email, password } = req.body || {};
    if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || !password) {
      await logLoginAttempt('admin', typeof email === 'string' ? email : 'invalid', 'failed', ip);
      return res.status(400).json({ message: 'Email and password are required.' });
    }

    const cleanEmail = email.toLowerCase().trim();
    const query = `
      SELECT a.*, p.can_view_candidates, p.can_approve_candidates, p.can_view_students,
             p.can_approve_students, p.can_view_results, p.can_submit_results, p.can_extend_voting_time
      FROM admins a
      LEFT JOIN admin_permissions p ON a.id = p.admin_id
      WHERE LOWER(a.email) = $1 OR LOWER(a.name) = $1
    `;
    const result = await db.query(query, [cleanEmail]);
    if (result.rows.length === 0) {
      await logLoginAttempt('admin', cleanEmail, 'failed', ip);
      return res.status(401).json({ message: 'Incorrect email or password.' });
    }

    const admin = result.rows[0];
    if (BLOCKED_STATUSES.has(String(admin.status || '').toLowerCase())) {
      await logLoginAttempt('admin', admin.email, 'failed', ip);
      return res.status(403).json({
        message: 'Your account has been deactivated. Contact your SuperAdmin.',
        status: 'inactive',
      });
    }

    const isMatch = await safeBcryptCompare(password, admin.password_hash);
    if (!isMatch) {
      await logLoginAttempt('admin', admin.email, 'failed', ip);
      return res.status(401).json({ message: 'Incorrect email or password.' });
    }

    await logLoginAttempt('admin', admin.email, 'success', ip);

    const token = signAuthToken({
      id: admin.id,
      role: 'admin',
      level: admin.level,
      university_id: admin.university_id,
      faculty_id: admin.faculty_id,
      department_id: admin.department_id,
      name: admin.name,
      email: admin.email,
    });

    const permissions = {
      can_view_candidates: admin.can_view_candidates,
      can_approve_candidates: admin.can_approve_candidates,
      can_view_students: admin.can_view_students,
      can_approve_students: admin.can_approve_students,
      can_view_results: admin.can_view_results,
      can_submit_results: admin.can_submit_results,
      can_extend_voting_time: admin.can_extend_voting_time,
    };

    const userObj = {
      id: admin.id,
      name: admin.name,
      email: admin.email,
      role: 'admin',
      level: admin.level,
      university_id: admin.university_id,
      faculty_id: admin.faculty_id,
      department_id: admin.department_id,
      admin_level: admin.level,
      permissions,
    };

    return res.status(200).json({
      message: 'Admin login successful.',
      token,
      admin: userObj,
      user: userObj,
    });
  } catch (error) {
    console.error('Admin login error:', error);
    return res.status(500).json({ message: 'Server error during authentication.' });
  }
};

/**
 * Student Login (safely falls back from candidates without password_hash to voters)
 */
const studentLogin = async (req, res) => {
  const ip = getClientIp(req);
  try {
    const { identifier, password, university_id } = req.body || {};
    if (
      typeof identifier !== 'string' ||
      typeof password !== 'string' ||
      !identifier.trim() ||
      !password ||
      !university_id
    ) {
      await logLoginAttempt('student', typeof identifier === 'string' ? identifier : 'invalid', 'failed', ip);
      return res.status(400).json({ message: 'University, CNIC/Registration Number, and password are required.' });
    }

    const cleanId = identifier.trim().toLowerCase();
    let userRecord = null;
    let userRole = 'voter';

    // 1. Check candidates table (only entries that have their own password_hash)
    const candQuery = `
      SELECT c.*, c.name as full_name, u.university_name, f.faculty_name, d.department_name, p.program_name
      FROM candidates c
      LEFT JOIN universities u ON c.university_id = u.id
      LEFT JOIN faculties f ON c.faculty_id = f.id
      LEFT JOIN departments d ON c.department_id = d.id
      LEFT JOIN programs p ON c.program_id = p.id
      WHERE c.university_id = $1 AND (LOWER(c.cnic) = $2 OR LOWER(c.registration_number) = $2)
    `;
    const candRes = await db.query(candQuery, [university_id, cleanId]);
    const validCand = (candRes.rows || []).find((c) => typeof c.password_hash === 'string' && c.password_hash.trim());
    if (validCand) {
      userRecord = validCand;
      userRole = 'candidate';
    } else {
      // 2. Check voters table (also handles voters who later submitted a nomination without password_hash)
      const voterQuery = `
        SELECT v.*, u.university_name, f.faculty_name, d.department_name, p.program_name
        FROM voters v
        LEFT JOIN universities u ON v.university_id = u.id
        LEFT JOIN faculties f ON v.faculty_id = f.id
        LEFT JOIN departments d ON v.department_id = d.id
        LEFT JOIN programs p ON v.program_id = p.id
        WHERE v.university_id = $1 AND (LOWER(v.cnic) = $2 OR LOWER(v.registration_number) = $2)
      `;
      const voterRes = await db.query(voterQuery, [university_id, cleanId]);
      if (voterRes.rows && voterRes.rows.length > 0) {
        userRecord = voterRes.rows[0];
        userRole = 'voter';
      }
    }

    if (!userRecord) {
      await logLoginAttempt('student', cleanId, 'failed', ip);
      return res.status(401).json({ message: 'Incorrect credentials or record not found.' });
    }

    if (BLOCKED_STATUSES.has(String(userRecord.status || '').toLowerCase())) {
      await logLoginAttempt('student', userRecord.email || cleanId, 'failed', ip);
      return res.status(403).json({ message: 'Account is locked or deactivated. Please contact university admin.' });
    }

    const isMatch = await safeBcryptCompare(password, userRecord.password_hash);
    if (!isMatch) {
      await logLoginAttempt('student', userRecord.email || cleanId, 'failed', ip);
      return res.status(401).json({ message: 'Incorrect credentials or record not found.' });
    }

    await logLoginAttempt('student', userRecord.email, 'success', ip);

    const token = signAuthToken({
      id: userRecord.id,
      role: userRole,
      user_role: userRole,
      university_id: userRecord.university_id,
      faculty_id: userRecord.faculty_id,
      department_id: userRecord.department_id,
      program_id: userRecord.program_id,
      cnic: userRecord.cnic,
      registration_number: userRecord.registration_number,
      email: userRecord.email,
      full_name: userRecord.full_name || userRecord.name,
    });

    return res.status(200).json({
      message: `${userRole === 'candidate' ? 'Candidate' : 'Voter'} login successful.`,
      token,
      user: {
        id: userRecord.id,
        role: userRole,
        user_role: userRole,
        full_name: userRecord.full_name || userRecord.name || 'Student User',
        father_name: userRecord.father_name || null,
        mobile_number: userRecord.mobile_number || null,
        cnic: userRecord.cnic,
        registration_number: userRecord.registration_number,
        email: userRecord.email,
        profile_image_url: userRecord.profile_image_url || userRecord.photo_url || null,
        photo_url: userRecord.profile_image_url || userRecord.photo_url || null,
        university_id: userRecord.university_id,
        university_name: userRecord.university_name,
        faculty_name: userRecord.faculty_name,
        department_name: userRecord.department_name,
        program_name: userRecord.program_name,
      },
    });
  } catch (error) {
    console.error('Student login error:', error);
    return res.status(500).json({ message: 'Server error during authentication.' });
  }
};

/**
 * Single Unified Login Endpoint
 */
const unifiedLogin = async (req, res) => {
  const ip = getClientIp(req);
  try {
    const { identifier, password } = req.body || {};
    if (typeof identifier !== 'string' || typeof password !== 'string' || !identifier.trim() || !password) {
      await logLoginAttempt('unknown', typeof identifier === 'string' ? identifier : 'invalid', 'failed', ip);
      return res.status(400).json({ message: 'Username/Email/CNIC and password are required.' });
    }

    const cleanIdentifier = identifier.trim();
    const lowerIdentifier = cleanIdentifier.toLowerCase();

    // 1. Check SuperAdmins (by email or exact username)
    const superadminRes = await db.query(
      'SELECT * FROM superadmins WHERE LOWER(email) = $1 OR LOWER(name) = $1',
      [lowerIdentifier]
    );
    if (superadminRes.rows.length > 0) {
      const superadmin = superadminRes.rows[0];
      const isMatch = await safeBcryptCompare(password, superadmin.password_hash);
      if (isMatch) {
        await logLoginAttempt('superadmin', superadmin.email, 'success', ip);
        const token = signAuthToken({
          id: superadmin.id,
          role: 'superadmin',
          name: superadmin.name,
          email: superadmin.email,
        });
        return res.status(200).json({
          message: 'SuperAdmin login successful.',
          token,
          user: { id: superadmin.id, name: superadmin.name, email: superadmin.email, role: 'superadmin', user_role: 'superadmin' },
        });
      }
    }

    // 2. Check Admins (exact email or full name — no first-name collisions)
    const adminRes = await db.query(
      `SELECT a.*, p.can_view_candidates, p.can_approve_candidates, p.can_view_students,
              p.can_approve_students, p.can_view_results, p.can_submit_results, p.can_extend_voting_time
       FROM admins a
       LEFT JOIN admin_permissions p ON a.id = p.admin_id
       WHERE LOWER(a.email) = $1 OR LOWER(a.name) = $1`,
      [lowerIdentifier]
    );
    if (adminRes.rows.length > 0) {
      const admin = adminRes.rows[0];
      if (!BLOCKED_STATUSES.has(String(admin.status || '').toLowerCase())) {
        const isMatch = await safeBcryptCompare(password, admin.password_hash);
        if (isMatch) {
          await logLoginAttempt('admin', admin.email, 'success', ip);
          const token = signAuthToken({
            id: admin.id,
            role: 'admin',
            level: admin.level,
            university_id: admin.university_id,
            faculty_id: admin.faculty_id,
            department_id: admin.department_id,
            name: admin.name,
            email: admin.email,
          });
          return res.status(200).json({
            message: 'Admin login successful.',
            token,
            user: {
              id: admin.id,
              name: admin.name,
              email: admin.email,
              role: 'admin',
              user_role: 'admin',
              level: admin.level,
              university_id: admin.university_id,
              faculty_id: admin.faculty_id,
              department_id: admin.department_id,
              permissions: {
                can_view_candidates: admin.can_view_candidates,
                can_approve_candidates: admin.can_approve_candidates,
                can_view_students: admin.can_view_students,
                can_approve_students: admin.can_approve_students,
                can_view_results: admin.can_view_results,
                can_submit_results: admin.can_submit_results,
                can_extend_voting_time: admin.can_extend_voting_time,
              },
            },
          });
        }
      }
    }

    // 3. Check Candidates (skip nominations that have no password_hash so nominated voters fall through cleanly)
    const candQuery = `
      SELECT c.*, c.name as full_name, u.university_name, f.faculty_name, d.department_name, p.program_name
      FROM candidates c
      LEFT JOIN universities u ON c.university_id = u.id
      LEFT JOIN faculties f ON c.faculty_id = f.id
      LEFT JOIN departments d ON c.department_id = d.id
      LEFT JOIN programs p ON c.program_id = p.id
      WHERE LOWER(c.email) = $1 OR LOWER(c.cnic) = $1 OR LOWER(c.registration_number) = $1
    `;
    const candRes = await db.query(candQuery, [lowerIdentifier]);
    for (const candidate of (candRes.rows || [])) {
      if (BLOCKED_STATUSES.has(String(candidate.status || '').toLowerCase())) continue;
      const isMatch = await safeBcryptCompare(password, candidate.password_hash);
      if (isMatch) {
        await logLoginAttempt('candidate', candidate.email, 'success', ip);
        const token = signAuthToken({
          id: candidate.id,
          role: 'candidate',
          user_role: 'candidate',
          university_id: candidate.university_id,
          faculty_id: candidate.faculty_id,
          department_id: candidate.department_id,
          program_id: candidate.program_id,
          cnic: candidate.cnic,
          registration_number: candidate.registration_number,
          email: candidate.email,
          full_name: candidate.full_name || candidate.name,
        });
        return res.status(200).json({
          message: 'Candidate login successful.',
          token,
          user: {
            id: candidate.id,
            role: 'candidate',
            user_role: 'candidate',
            full_name: candidate.full_name || candidate.name || 'Candidate',
            father_name: candidate.father_name || null,
            mobile_number: candidate.mobile_number || null,
            cnic: candidate.cnic,
            registration_number: candidate.registration_number,
            email: candidate.email,
            profile_image_url: candidate.profile_image_url || candidate.photo_url || null,
            photo_url: candidate.profile_image_url || candidate.photo_url || null,
            university_id: candidate.university_id,
            university_name: candidate.university_name,
            faculty_name: candidate.faculty_name,
            department_name: candidate.department_name,
            program_name: candidate.program_name,
          },
        });
      }
    }

    // 4. Check Voters (by CNIC, Reg Number, or Email)
    const voterQuery = `
      SELECT v.*, u.university_name, f.faculty_name, d.department_name, p.program_name
      FROM voters v
      LEFT JOIN universities u ON v.university_id = u.id
      LEFT JOIN faculties f ON v.faculty_id = f.id
      LEFT JOIN departments d ON v.department_id = d.id
      LEFT JOIN programs p ON v.program_id = p.id
      WHERE LOWER(v.email) = $1 OR LOWER(v.cnic) = $1 OR LOWER(v.registration_number) = $1
    `;
    const voterRes = await db.query(voterQuery, [lowerIdentifier]);
    for (const voter of (voterRes.rows || [])) {
      if (BLOCKED_STATUSES.has(String(voter.status || '').toLowerCase())) continue;
      const isMatch = await safeBcryptCompare(password, voter.password_hash);
      if (isMatch) {
        await logLoginAttempt('voter', voter.email, 'success', ip);
        const token = signAuthToken({
          id: voter.id,
          role: 'voter',
          user_role: 'voter',
          university_id: voter.university_id,
          faculty_id: voter.faculty_id,
          department_id: voter.department_id,
          program_id: voter.program_id,
          cnic: voter.cnic,
          registration_number: voter.registration_number,
          email: voter.email,
          full_name: voter.full_name,
        });
        return res.status(200).json({
          message: 'Voter login successful.',
          token,
          user: {
            id: voter.id,
            role: 'voter',
            user_role: 'voter',
            full_name: voter.full_name || 'Voter',
            father_name: voter.father_name || null,
            mobile_number: voter.mobile_number || null,
            cnic: voter.cnic,
            registration_number: voter.registration_number,
            email: voter.email,
            profile_image_url: voter.profile_image_url || null,
            photo_url: voter.profile_image_url || null,
            university_id: voter.university_id,
            university_name: voter.university_name,
            faculty_name: voter.faculty_name,
            department_name: voter.department_name,
            program_name: voter.program_name,
          },
        });
      }
    }

    await logLoginAttempt('unknown', cleanIdentifier, 'failed', ip);
    return res.status(401).json({ message: 'Invalid credentials. Please check your username/email/CNIC and password.' });
  } catch (error) {
    console.error('Unified login error:', error);
    return res.status(500).json({ message: 'Server error during login.' });
  }
};

/**
 * Forgot Password — Sends real OTP if email exists (generic response avoids user enumeration)
 */
const forgotPassword = async (req, res) => {
  try {
    const { email } = req.body || {};
    if (!isValidEmail(email)) {
      return res.status(400).json({ message: 'Please enter a valid email address.' });
    }

    const cleanEmail = normalizeEmail(email);
    const genericMsg = 'If an account exists for that email address, a 6-digit password reset code has been sent.';

    const existing = await getLatestOtpRecord({ purpose: 'password_reset', identifier: cleanEmail });
    if (existing) {
      const retryAfter = getResendAvailableIn(existing.last_sent_at);
      if (retryAfter > 0) {
        return res.status(429).json({
          message: `Please wait ${retryAfter} second(s) before requesting another reset code.`,
          retry_after_seconds: retryAfter,
        });
      }
    }

    const [voterRes, candRes, adminRes] = await Promise.all([
      db.query('SELECT id FROM voters WHERE LOWER(email) = $1 LIMIT 1', [cleanEmail]),
      db.query('SELECT id, password_hash FROM candidates WHERE LOWER(email) = $1 LIMIT 1', [cleanEmail]),
      db.query('SELECT id FROM admins WHERE LOWER(email) = $1 LIMIT 1', [cleanEmail]),
    ]);

    const accountExists =
      (voterRes.rows && voterRes.rows.length > 0) ||
      (candRes.rows && candRes.rows.some((c) => typeof c.password_hash === 'string' && c.password_hash.trim())) ||
      (adminRes.rows && adminRes.rows.length > 0);

    if (!accountExists) {
      return res.status(200).json({ message: genericMsg, sent: true });
    }

    const { expiryMinutes, maxAttempts } = await getOtpConfig();
    const created = await createAndStoreOtp({
      purpose: 'password_reset',
      identifier: cleanEmail,
      email: cleanEmail,
      expiryMinutes,
      maxAttempts,
    });

    try {
      await sendOtpEmail(cleanEmail, created.otpCode, expiryMinutes);
    } catch (mailErr) {
      await deleteOtpRecordById(created.id);
      console.error('❌ Failed to send password reset OTP:', mailErr.message);
      return res.status(500).json({ message: 'Failed to send password reset email. Please try again later.' });
    }

    return res.status(200).json({
      message: genericMsg,
      sent: true,
      expires_in_seconds: created.expiresInSeconds,
      resend_available_in: created.resendAvailableIn,
    });
  } catch (error) {
    console.error('Forgot password error:', error);
    return res.status(500).json({ message: 'Server error processing password reset request.' });
  }
};

/**
 * Reset Password — Verifies 6-digit DB OTP and updates password hash
 */
const resetPassword = async (req, res) => {
  try {
    const { email, otp_code, new_password } = req.body || {};
    if (!isValidEmail(email) || typeof otp_code !== 'string' || typeof new_password !== 'string') {
      return res.status(400).json({ message: 'Email, 6-digit OTP code, and new password are required.' });
    }

    const cleanEmail = normalizeEmail(email);
    const cleanCode = otp_code.trim();
    if (!/^\d{6}$/.test(cleanCode)) {
      return res.status(400).json({ message: 'OTP code must be exactly 6 digits.' });
    }
    if (new_password.length < 8) {
      return res.status(400).json({ message: 'New password must be at least 8 characters long.' });
    }

    const record = await getLatestOtpRecord({ purpose: 'password_reset', identifier: cleanEmail });
    if (!record) {
      return res.status(400).json({ message: 'No active reset request found. Please request a new code.' });
    }

    const maxAttempts = Number(record.max_attempts) || 3;
    const currentAttempts = Number(record.attempts) || 0;
    if (record.locked_at || currentAttempts >= maxAttempts) {
      return res.status(429).json({ message: 'Too many failed attempts. Please request a new reset code.' });
    }
    if (record.used_at || record.verified_at) {
      return res.status(400).json({ message: 'This reset code has already been used. Please request a new one.' });
    }
    if (getSecondsUntil(record.expires_at) <= 0) {
      return res.status(400).json({ message: 'Reset code has expired. Please request a new code.' });
    }

    if (!verifyOtpHash(cleanCode, cleanEmail, record.otp_hash)) {
      const nextAttempts = currentAttempts + 1;
      const remaining = Math.max(0, maxAttempts - nextAttempts);
      await incrementOtpAttempts(record.id, nextAttempts, remaining === 0);
      return res.status(remaining === 0 ? 429 : 400).json({
        message: remaining === 0
          ? 'Too many failed attempts. Please request a new reset code.'
          : `Invalid reset code. ${remaining} attempt(s) remaining.`,
        remaining_attempts: remaining,
      });
    }

    // Consume OTP before changing password
    await createVerificationSession(record.id);
    const consumed = await consumeVerificationToken(record.id);
    if (!consumed) {
      return res.status(400).json({ message: 'This reset code has already been used.' });
    }

    const newHash = await bcrypt.hash(new_password, 10);
    await db.query('UPDATE voters SET password_hash = $1 WHERE LOWER(email) = $2', [newHash, cleanEmail]);
    await db.query('UPDATE candidates SET password_hash = $1 WHERE LOWER(email) = $2', [newHash, cleanEmail]);
    await db.query('UPDATE admins SET password_hash = $1 WHERE LOWER(email) = $2', [newHash, cleanEmail]);

    return res.status(200).json({
      message: 'Password reset successful! You can now log in with your new password.',
    });
  } catch (error) {
    console.error('Reset password error:', error);
    return res.status(500).json({ message: 'Server error resetting password.' });
  }
};

module.exports = {
  superadminLogin,
  adminLogin,
  studentLogin,
  unifiedLogin,
  forgotPassword,
  resetPassword,
};
