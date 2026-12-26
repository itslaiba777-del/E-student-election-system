const crypto = require('crypto');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });

const db = require('../config/db');
const generateOTP = require('./generateOTP');

const SINGLE_EMAIL_REGEX = /^[^\s@,;<>()[\]\\]+@[^\s@,;<>()[\]\\]+\.[^\s@,;<>()[\]\\]+$/;
const RESEND_COOLDOWN_SECONDS = 60;
const VERIFY_TOKEN_TTL_MINUTES = 15;

// Ephemeral fallback secret ONLY used if neither OTP_SECRET nor JWT_SECRET is set in env
const EPHEMERAL_OTP_SECRET = crypto.randomBytes(32).toString('hex');
let warnedMissingSecret = false;

const getOtpSigningSecret = () => {
  const configured = (process.env.OTP_SECRET || process.env.JWT_SECRET || '').trim();
  if (configured) return configured;
  if (!warnedMissingSecret) {
    warnedMissingSecret = true;
    console.warn('⚠️ OTP_SECRET / JWT_SECRET is not set. Using ephemeral in-process OTP HMAC key (set JWT_SECRET or OTP_SECRET in .env).');
  }
  return EPHEMERAL_OTP_SECRET;
};

const clampInt = (value, min, max, fallback) => {
  const parsed = parseInt(value, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
};

const isValidEmail = (email) => {
  if (typeof email !== 'string') return false;
  const clean = email.trim();
  if (!clean || /[\r\n]/.test(clean)) return false;
  return SINGLE_EMAIL_REGEX.test(clean);
};

const normalizeEmail = (email) => (typeof email === 'string' ? email.trim().toLowerCase() : '');

const getUserRoleBucket = (role) => (role === 'candidate' ? 'candidate' : 'voter');

const buildVoteIdentifier = (userRole, userId, electionId) =>
  `${getUserRoleBucket(userRole)}:${userId}:${electionId}`;

const hashOtp = (otpCode, identifier) => {
  const secret = getOtpSigningSecret();
  return crypto
    .createHmac('sha256', secret)
    .update(`${identifier}:${String(otpCode).trim()}`)
    .digest('hex');
};

const hashToken = (token) => {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
};

const safeEqualHex = (hexA, hexB) => {
  if (typeof hexA !== 'string' || typeof hexB !== 'string') return false;
  if (hexA.length === 0 || hexA.length !== hexB.length) return false;
  try {
    const bufA = Buffer.from(hexA, 'hex');
    const bufB = Buffer.from(hexB, 'hex');
    if (bufA.length === 0 || bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
  } catch {
    return false;
  }
};

const verifyOtpHash = (otpCode, identifier, expectedHash) => {
  const computed = hashOtp(otpCode, identifier);
  return safeEqualHex(computed, expectedHash);
};

const verifyTokenHash = (token, expectedHash) => {
  if (typeof token !== 'string' || !token.trim()) return false;
  const computed = hashToken(token.trim());
  return safeEqualHex(computed, expectedHash);
};

const getOtpConfig = async () => {
  try {
    const res = await db.query('SELECT otp_expiry_minutes, otp_attempt_limit, face_attempt_limit FROM system_settings LIMIT 1');
    const row = res.rows && res.rows[0] ? res.rows[0] : {};
    return {
      expiryMinutes: clampInt(row.otp_expiry_minutes, 1, 60, 5),
      maxAttempts: clampInt(row.otp_attempt_limit, 2, 10, 3),
      faceMaxAttempts: clampInt(row.face_attempt_limit, 1, 5, 1),
    };
  } catch {
    return { expiryMinutes: 5, maxAttempts: 3, faceMaxAttempts: 1 };
  }
};

const getSecondsUntil = (timestamp) => {
  if (!timestamp) return 0;
  const ms = new Date(timestamp).getTime() - Date.now();
  return Math.max(0, Math.ceil(ms / 1000));
};

const getResendAvailableIn = (lastSentAt) => {
  if (!lastSentAt) return 0;
  const cooldownEndMs = new Date(lastSentAt).getTime() + RESEND_COOLDOWN_SECONDS * 1000;
  return Math.max(0, Math.ceil((cooldownEndMs - Date.now()) / 1000));
};

const pruneExpiredOtps = async () => {
  try {
    await db.query(
      `DELETE FROM otp_verifications
       WHERE expires_at < $1
         AND used_at IS NULL
         AND locked_at IS NULL
         AND (token_expires_at IS NULL OR token_expires_at < $1)`,
      [new Date().toISOString()]
    );
  } catch {
    // Non-fatal background hygiene
  }
};

const getLatestOtpRecord = async ({ purpose, identifier }) => {
  const res = await db.query(
    `SELECT * FROM otp_verifications
     WHERE purpose = $1 AND identifier = $2
     ORDER BY id DESC
     LIMIT 1`,
    [purpose, identifier]
  );
  return res.rows && res.rows[0] ? res.rows[0] : null;
};

const createAndStoreOtp = async ({
  purpose,
  identifier,
  email,
  electionId = null,
  userRole = null,
  userId = null,
  expiryMinutes,
  maxAttempts,
}) => {
  await pruneExpiredOtps();

  const otpCode = generateOTP();
  const otpHash = hashOtp(otpCode, identifier);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + expiryMinutes * 60 * 1000);

  await db.query(
    'DELETE FROM otp_verifications WHERE purpose = $1 AND identifier = $2',
    [purpose, identifier]
  );

  const insertRes = await db.query(
    `INSERT INTO otp_verifications (
       purpose, identifier, email, election_id, user_role, user_id,
       otp_hash, attempts, max_attempts, expires_at, last_sent_at
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, 0, $8, $9, $10)
     RETURNING *`,
    [
      purpose,
      identifier,
      email,
      electionId,
      userRole,
      userId,
      otpHash,
      maxAttempts,
      expiresAt.toISOString(),
      now.toISOString(),
    ]
  );

  const record = insertRes.rows && insertRes.rows[0] ? insertRes.rows[0] : null;
  if (!record) {
    throw new Error('Failed to persist OTP verification record.');
  }

  return {
    id: record.id,
    otpCode,
    expiresAt: record.expires_at || expiresAt.toISOString(),
    expiresInSeconds: expiryMinutes * 60,
    expiryMinutes,
    maxAttempts,
    remainingAttempts: maxAttempts,
    resendAvailableIn: RESEND_COOLDOWN_SECONDS,
  };
};

const deleteOtpRecordById = async (id) => {
  if (!id) return;
  try {
    await db.query('DELETE FROM otp_verifications WHERE id = $1', [id]);
  } catch {
    // Non-fatal rollback helper
  }
};

const incrementOtpAttempts = async (id, newAttempts, lockNow = false) => {
  await db.query(
    'UPDATE otp_verifications SET attempts = $1, locked_at = $2 WHERE id = $3',
    [newAttempts, lockNow ? new Date().toISOString() : null, id]
  );
};

const createVerificationSession = async (id) => {
  const token = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(token);
  const now = new Date();
  const tokenExpiresAt = new Date(now.getTime() + VERIFY_TOKEN_TTL_MINUTES * 60 * 1000);

  await db.query(
    `UPDATE otp_verifications
     SET verified_at = $1, verification_token_hash = $2, token_expires_at = $3
     WHERE id = $4`,
    [now.toISOString(), tokenHash, tokenExpiresAt.toISOString(), id]
  );

  return { token, tokenExpiresAt: tokenExpiresAt.toISOString() };
};

const markFaceVerified = async (id, attempts = null) => {
  if (typeof attempts === 'number') {
    await db.query(
      'UPDATE otp_verifications SET face_verified = true, face_attempts = $1 WHERE id = $2',
      [attempts, id]
    );
    return;
  }
  await db.query('UPDATE otp_verifications SET face_verified = true WHERE id = $1', [id]);
};

const incrementFaceAttempts = async (id, newAttempts, lockNow = false) => {
  await db.query(
    'UPDATE otp_verifications SET face_attempts = $1, locked_at = $2 WHERE id = $3',
    [newAttempts, lockNow ? new Date().toISOString() : null, id]
  );
};

const consumeVerificationToken = async (id) => {
  const res = await db.query(
    'UPDATE otp_verifications SET used_at = $1 WHERE id = $2 AND used_at IS NULL RETURNING id',
    [new Date().toISOString(), id]
  );
  return Boolean(res.rows && res.rows.length > 0);
};

const getVoteLockout = async ({ userRole, userId, electionId }) => {
  const roleBucket = getUserRoleBucket(userRole);
  const res = await db.query(
    `SELECT * FROM vote_lockouts
     WHERE user_role = $1 AND user_id = $2 AND election_id = $3
     LIMIT 1`,
    [roleBucket, userId, electionId]
  );
  return res.rows && res.rows[0] ? res.rows[0] : null;
};

const recordVoteLockout = async ({ userRole, userId, email = null, electionId, reason, attemptsUsed = 0 }) => {
  const roleBucket = getUserRoleBucket(userRole);
  const safeReason = ['locked_otp_fail', 'locked_face_fail'].includes(reason)
    ? reason
    : 'locked_otp_fail';

  const res = await db.query(
    `INSERT INTO vote_lockouts (user_role, user_id, email, election_id, reason, attempts_used, locked_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (user_role, user_id, election_id) DO NOTHING
     RETURNING *`,
    [roleBucket, userId, email, electionId, safeReason, attemptsUsed, new Date().toISOString()]
  );

  if (res.rows && res.rows[0]) return res.rows[0];
  return await getVoteLockout({ userRole: roleBucket, userId, electionId });
};

module.exports = {
  RESEND_COOLDOWN_SECONDS,
  VERIFY_TOKEN_TTL_MINUTES,
  isValidEmail,
  normalizeEmail,
  getUserRoleBucket,
  buildVoteIdentifier,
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
  markFaceVerified,
  incrementFaceAttempts,
  consumeVerificationToken,
  getVoteLockout,
  recordVoteLockout,
};
