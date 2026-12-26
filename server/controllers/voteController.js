const crypto = require('crypto');
const db = require('../config/db');
const { sendOtpEmail } = require('../utils/sendEmail');
const { parseFaceDescriptor, compareFaceEncodings } = require('../utils/faceRecognition');
const {
  RESEND_COOLDOWN_SECONDS,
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
} = require('../utils/otpService');

const parsePositiveInt = (value) => {
  const num = parseInt(value, 10);
  if (!Number.isInteger(num) || num <= 0 || String(num) !== String(value).trim()) {
    return null;
  }
  return num;
};

const isVotingWindowLive = (election) => {
  if (!election) return false;
  if (election.status === 'closed' || election.status === 'draft' || election.status === 'archived') {
    return false;
  }
  if (!election.voting_start || !election.voting_end) return false;
  const start = new Date(election.voting_start).getTime();
  const end = new Date(election.voting_end).getTime();
  if (Number.isNaN(start) || Number.isNaN(end)) return false;
  const now = Date.now();
  return now >= start && now <= end;
};

const isEligibleForElectionScope = (account, election) => {
  if (!account || !election) return false;
  if (election.university_id && account.university_id && String(account.university_id) !== String(election.university_id)) {
    return false;
  }
  const scopeStr = String(election.scope || '').toLowerCase();
  const scopeType = String(election.scope_type || '').toLowerCase();
  if ((scopeStr === 'department' || scopeType === 'specific_department') && election.department_id) {
    if (account.department_id && String(account.department_id) !== String(election.department_id)) {
      return false;
    }
  }
  if (scopeStr === 'faculty' && election.scope_reference_id) {
    if (account.faculty_id && String(account.faculty_id) !== String(election.scope_reference_id)) {
      return false;
    }
  }
  return true;
};

const hasUserVotedInElection = async (roleBucket, userId, electionIdNum) => {
  const partRes = await db.query(
    'SELECT id FROM ballot_participation WHERE election_id = $1 AND user_role = $2 AND user_id = $3 LIMIT 1',
    [electionIdNum, roleBucket, userId]
  );
  if (partRes.rows && partRes.rows.length > 0) return true;

  // Backward-compatibility check for legacy pre-anonymization votes (voter role only)
  if (roleBucket === 'voter') {
    try {
      const legacyVote = await db.query(
        'SELECT id FROM votes WHERE election_id = $1 AND (voter_id = $2 OR student_id = $2)',
        [electionIdNum, userId]
      );
      if (legacyVote.rows && legacyVote.rows.length > 0) return true;
    } catch {}
  }

  return false;
};

/**
 * Look up authenticated user strictly in their own table (avoids voters.id vs candidates.id collisions)
 */
const findAuthenticatedVoter = async (reqUser) => {
  const roleBucket = getUserRoleBucket(reqUser?.role);
  const userId = parsePositiveInt(reqUser?.id);
  if (!userId) return { roleBucket, account: null };

  if (roleBucket === 'candidate') {
    const res = await db.query(
      'SELECT id, status, email, name AS full_name, face_encoding, university_id, faculty_id, department_id FROM candidates WHERE id = $1',
      [userId]
    );
    return {
      roleBucket,
      account: res.rows && res.rows[0] ? res.rows[0] : null,
    };
  }

  const res = await db.query(
    'SELECT id, status, email, full_name, face_encoding, university_id, faculty_id, department_id FROM voters WHERE id = $1',
    [userId]
  );
  return {
    roleBucket,
    account: res.rows && res.rows[0] ? res.rows[0] : null,
  };
};

/**
 * Cast Vote for an Election (Per-election, DB transaction, anonymous ballot, strict 2FA)
 */
const castVote = async (req, res) => {
  try {
    const { election_id, candidate_id, verification_token } = req.body || {};
    const electionIdNum = parsePositiveInt(election_id);
    const candidateIdNum = parsePositiveInt(candidate_id);

    if (!electionIdNum || !candidateIdNum) {
      return res.status(400).json({ message: 'Valid Election ID and Candidate ID are required to cast vote.' });
    }

    const { roleBucket, account } = await findAuthenticatedVoter(req.user);
    if (!account) {
      return res.status(404).json({ message: 'Voter account not found.' });
    }

    const userId = account.id;

    if (account.status === 'locked' || account.status === 'deactivated') {
      return res.status(403).json({ message: 'Voter account is locked or deactivated.' });
    }

    // 0. Check persistent lockout for this election
    const lockout = await getVoteLockout({ userRole: roleBucket, userId, electionId: electionIdNum });
    if (lockout) {
      return res.status(403).json({
        message: 'Your voting access is locked for this election due to failed verification attempts.',
        locked: true,
        reason: lockout.reason,
      });
    }

    // 1. Verify election exists, voting is live, and voter is eligible for scope
    const electionRes = await db.query('SELECT * FROM elections WHERE id = $1', [electionIdNum]);
    if (electionRes.rows.length === 0) {
      return res.status(404).json({ message: 'Election not found.' });
    }
    const election = electionRes.rows[0];

    if (!isVotingWindowLive(election)) {
      return res.status(400).json({ message: 'Voting window is not active for this election.' });
    }

    if (!isEligibleForElectionScope(account, election)) {
      return res.status(403).json({ message: 'You are not eligible to vote in this election scope.' });
    }

    // 2. Verify candidate is approved for this election
    const candRes = await db.query('SELECT * FROM candidates WHERE id = $1 AND election_id = $2', [candidateIdNum, electionIdNum]);
    if (candRes.rows.length === 0) {
      return res.status(404).json({ message: 'Candidate not found for this election.' });
    }

    if (candRes.rows[0].status !== 'approved') {
      return res.status(400).json({ message: 'Votes can only be cast for admin-approved candidates.' });
    }

    // 3. Per-election duplicate vote check (allows voting in other elections!)
    const alreadyVoted = await hasUserVotedInElection(roleBucket, userId, electionIdNum);
    if (alreadyVoted) {
      return res.status(400).json({
        message: 'Vote Cast Already! Candidate list is locked for this election.',
        has_voted: true,
      });
    }

    // 4. STRICT 2FA SECURITY CHECK: DB-backed OTP session, REQUIRED token & face verification
    const identifier = buildVoteIdentifier(roleBucket, userId, electionIdNum);
    const session = await getLatestOtpRecord({ purpose: 'vote', identifier });
    const providedToken = verification_token || req.headers['x-2fa-token'];

    const hasValidSession =
      session &&
      session.verified_at &&
      !session.used_at &&
      session.verification_token_hash &&
      getSecondsUntil(session.token_expires_at) > 0;

    if (!hasValidSession) {
      return res.status(403).json({
        message: '2FA Security Check Failed: Real OTP verification is required before casting a vote.',
        requires_2fa: true,
      });
    }

    if (typeof providedToken !== 'string' || !verifyTokenHash(providedToken, session.verification_token_hash)) {
      return res.status(403).json({
        message: '2FA Security Check Failed: Valid 2FA verification token is required.',
        requires_2fa: true,
      });
    }

    if (!session.face_verified) {
      return res.status(403).json({
        message: '2FA Security Check Failed: Facial biometric verification is required before casting a vote.',
        requires_face_verify: true,
      });
    }

    // 5. Atomically record participation + anonymous ballot + consume 2FA token
    let pgClient = null;
    try {
      pgClient = await db.pool.connect();
    } catch {
      pgClient = null;
    }

    if (pgClient) {
      try {
        await pgClient.query('BEGIN');

        const tokenRes = await pgClient.query(
          'UPDATE otp_verifications SET used_at = $1 WHERE id = $2 AND used_at IS NULL RETURNING id',
          [new Date().toISOString(), session.id]
        );
        if (!tokenRes.rows || tokenRes.rows.length === 0) {
          await pgClient.query('ROLLBACK');
          return res.status(403).json({
            message: '2FA verification token has already been used.',
            requires_2fa: true,
          });
        }

        const partInsert = await pgClient.query(
          `INSERT INTO ballot_participation (election_id, user_role, user_id, voted_at)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (election_id, user_role, user_id) DO NOTHING
           RETURNING id`,
          [electionIdNum, roleBucket, userId, new Date().toISOString()]
        );
        if (!partInsert.rows || partInsert.rows.length === 0) {
          await pgClient.query('ROLLBACK');
          return res.status(400).json({
            message: 'Vote Cast Already! Candidate list is locked for this election.',
            has_voted: true,
          });
        }

        // ANONYMOUS vote record: NO voter_id or student_id stored!
        await pgClient.query(
          'INSERT INTO votes (election_id, candidate_id) VALUES ($1, $2)',
          [electionIdNum, candidateIdNum]
        );

        await pgClient.query('COMMIT');
      } catch (txErr) {
        try { await pgClient.query('ROLLBACK'); } catch {}
        throw txErr;
      } finally {
        pgClient.release();
      }
    } else {
      // Fallback local JSON path (used only when PostgreSQL pool is offline)
      const consumed = await consumeVerificationToken(session.id);
      if (!consumed) {
        return res.status(403).json({
          message: '2FA verification token has already been used.',
          requires_2fa: true,
        });
      }

      const partRes = await db.query(
        `INSERT INTO ballot_participation (election_id, user_role, user_id, voted_at)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (election_id, user_role, user_id) DO NOTHING
         RETURNING id`,
        [electionIdNum, roleBucket, userId, new Date().toISOString()]
      );
      if (!partRes.rows || partRes.rows.length === 0) {
        return res.status(400).json({
          message: 'Vote Cast Already! Candidate list is locked for this election.',
          has_voted: true,
        });
      }

      await db.query(
        'INSERT INTO votes (election_id, candidate_id) VALUES ($1, $2)',
        [electionIdNum, candidateIdNum]
      );
    }

    const receiptCode = crypto.randomBytes(6).toString('hex').toUpperCase();
    const receipt_id = `CV-${new Date().getFullYear()}-${electionIdNum}-${receiptCode.slice(0, 4)}-${receiptCode.slice(4, 8)}-${receiptCode.slice(8, 12)}`;

    return res.status(200).json({
      message: 'Vote Cast Successfully! Your anonymous ballot has been recorded.',
      receipt_id,
      election_id: electionIdNum,
      election_title: election.title,
      has_voted: true,
    });
  } catch (error) {
    console.error('Cast vote error:', error);
    return res.status(500).json({ message: 'Server error casting vote.' });
  }
};

/**
 * Get Voter Status (including persistent lockout & OTP status) for an election
 */
const getVoterStatus = async (req, res) => {
  try {
    const electionIdNum = parsePositiveInt(req.params.election_id);
    if (!electionIdNum) {
      return res.status(400).json({ message: 'Valid Election ID is required.' });
    }

    const { roleBucket, account } = await findAuthenticatedVoter(req.user);
    if (!account) {
      return res.status(404).json({ message: 'Voter account not found.' });
    }

    const hasVoted = await hasUserVotedInElection(roleBucket, account.id, electionIdNum);

    const lockout = await getVoteLockout({
      userRole: roleBucket,
      userId: account.id,
      electionId: electionIdNum,
    });

    const identifier = buildVoteIdentifier(roleBucket, account.id, electionIdNum);
    const otpRec = await getLatestOtpRecord({ purpose: 'vote', identifier });
    const otpVerified = Boolean(
      otpRec &&
        otpRec.verified_at &&
        !otpRec.used_at &&
        getSecondsUntil(otpRec.token_expires_at) > 0
    );
    const faceVerified = Boolean(otpVerified && otpRec.face_verified);

    return res.status(200).json({
      election_id: electionIdNum,
      has_voted: hasVoted,
      is_locked: Boolean(lockout),
      lockout_reason: lockout ? lockout.reason : null,
      otp_verified: otpVerified,
      face_verified: faceVerified,
    });
  } catch (error) {
    console.error('Get voter status error:', error);
    return res.status(500).json({ message: 'Server error fetching voter status.' });
  }
};

/**
 * Get Current OTP Status for Election (never sends email)
 */
const getOtpStatus = async (req, res) => {
  try {
    const electionIdNum = parsePositiveInt(req.params.election_id);
    if (!electionIdNum) {
      return res.status(400).json({ message: 'Valid Election ID is required.' });
    }

    const { roleBucket, account } = await findAuthenticatedVoter(req.user);
    if (!account) {
      return res.status(404).json({ message: 'Voter account not found.' });
    }

    const lockout = await getVoteLockout({
      userRole: roleBucket,
      userId: account.id,
      electionId: electionIdNum,
    });
    if (lockout) {
      return res.status(200).json({
        locked: true,
        reason: lockout.reason,
        attempts_used: Number(lockout.attempts_used) || 0,
      });
    }

    const identifier = buildVoteIdentifier(roleBucket, account.id, electionIdNum);
    const rec = await getLatestOtpRecord({ purpose: 'vote', identifier });
    if (!rec) {
      const { maxAttempts, expiryMinutes } = await getOtpConfig();
      return res.status(200).json({
        locked: false,
        has_active_otp: false,
        otp_verified: false,
        expires_in_seconds: 0,
        expiry_minutes: expiryMinutes,
        attempts_used: 0,
        max_attempts: maxAttempts,
        remaining_attempts: maxAttempts,
        resend_available_in: 0,
      });
    }

    const expiresIn = getSecondsUntil(rec.expires_at);
    const maxAttempts = Number(rec.max_attempts) || 3;
    const attemptsUsed = Number(rec.attempts) || 0;
    const remainingAttempts = Math.max(0, maxAttempts - attemptsUsed);

    return res.status(200).json({
      locked: Boolean(rec.locked_at),
      has_active_otp: !rec.verified_at && !rec.locked_at && expiresIn > 0,
      otp_verified: Boolean(rec.verified_at && !rec.used_at && getSecondsUntil(rec.token_expires_at) > 0),
      expires_in_seconds: expiresIn,
      attempts_used: attemptsUsed,
      max_attempts: maxAttempts,
      remaining_attempts: remainingAttempts,
      resend_available_in: getResendAvailableIn(rec.last_sent_at),
    });
  } catch (error) {
    console.error('Get OTP status error:', error);
    return res.status(500).json({ message: 'Server error fetching OTP status.' });
  }
};

/**
 * Request Real OTP for Vote Verification (DB-backed, idempotent on page refresh, cooldown-enforced)
 */
const requestOTP = async (req, res) => {
  try {
    const { election_id, force_resend = false } = req.body || {};
    const electionIdNum = parsePositiveInt(election_id);

    if (!electionIdNum) {
      return res.status(400).json({ message: 'Valid Election ID is required.' });
    }

    const { roleBucket, account } = await findAuthenticatedVoter(req.user);
    if (!account) {
      return res.status(404).json({ message: 'Voter account not found.' });
    }

    if (account.status === 'locked' || account.status === 'deactivated') {
      return res.status(403).json({ message: 'Your voter account is locked or deactivated.' });
    }

    // Check persistent lockout BEFORE sending any email
    const lockout = await getVoteLockout({
      userRole: roleBucket,
      userId: account.id,
      electionId: electionIdNum,
    });
    if (lockout) {
      return res.status(403).json({
        message: 'Your voting access is permanently locked for this election due to failed verification attempts.',
        locked: true,
        reason: lockout.reason,
      });
    }

    // Verify election exists & voting is active before sending OTP emails
    const electionRes = await db.query('SELECT * FROM elections WHERE id = $1', [electionIdNum]);
    if (electionRes.rows.length === 0) {
      return res.status(404).json({ message: 'Election not found.' });
    }
    if (!isVotingWindowLive(electionRes.rows[0])) {
      return res.status(400).json({ message: 'Voting window is not active for this election.' });
    }

    if (!isEligibleForElectionScope(account, electionRes.rows[0])) {
      return res.status(403).json({ message: 'You are not eligible to vote in this election scope.' });
    }

    const alreadyVoted = await hasUserVotedInElection(roleBucket, account.id, electionIdNum);
    if (alreadyVoted) {
      return res.status(400).json({ message: 'You have already voted in this election.', has_voted: true });
    }

    const identifier = buildVoteIdentifier(roleBucket, account.id, electionIdNum);
    const existing = await getLatestOtpRecord({ purpose: 'vote', identifier });

    if (existing) {
      const expiresIn = getSecondsUntil(existing.expires_at);
      const maxAttempts = Number(existing.max_attempts) || 3;
      const attemptsUsed = Number(existing.attempts) || 0;
      const remainingAttempts = Math.max(0, maxAttempts - attemptsUsed);
      const resendAvailableIn = getResendAvailableIn(existing.last_sent_at);

      // If page was refreshed while an active unexpired OTP exists, reuse it instead of spamming email
      if (!force_resend && !existing.verified_at && !existing.locked_at && expiresIn > 0 && remainingAttempts > 0) {
        return res.status(200).json({
          already_sent: true,
          message: `An active verification code was already sent to ${account.email}. Please check your inbox (or spam folder).`,
          expires_in_seconds: expiresIn,
          attempts_used: attemptsUsed,
          max_attempts: maxAttempts,
          remaining_attempts: remainingAttempts,
          resend_available_in: resendAvailableIn,
        });
      }

      // Enforce resend cooldown for manual resend or rapid retries
      if (resendAvailableIn > 0 && !existing.verified_at) {
        return res.status(429).json({
          message: `Please wait ${resendAvailableIn} second(s) before requesting a new verification code.`,
          retry_after_seconds: resendAvailableIn,
          expires_in_seconds: expiresIn,
          attempts_used: attemptsUsed,
          max_attempts: maxAttempts,
          remaining_attempts: remainingAttempts,
          resend_available_in: resendAvailableIn,
        });
      }
    }

    const { expiryMinutes, maxAttempts } = await getOtpConfig();
    const created = await createAndStoreOtp({
      purpose: 'vote',
      identifier,
      email: account.email,
      electionId: electionIdNum,
      userRole: roleBucket,
      userId: account.id,
      expiryMinutes,
      maxAttempts,
    });

    try {
      await sendOtpEmail(account.email, created.otpCode, expiryMinutes);
    } catch (mailErr) {
      await deleteOtpRecordById(created.id);
      console.error('❌ Vote OTP email delivery error:', mailErr.message);
      return res.status(500).json({ message: mailErr.message || 'Failed to send verification OTP to voter email.' });
    }

    return res.status(200).json({
      already_sent: false,
      message: `Verification OTP sent to ${account.email}. Please check your inbox (or spam folder).`,
      expires_in_seconds: created.expiresInSeconds,
      expiry_minutes: created.expiryMinutes,
      attempts_used: 0,
      max_attempts: created.maxAttempts,
      remaining_attempts: created.remainingAttempts,
      resend_available_in: RESEND_COOLDOWN_SECONDS,
    });
  } catch (error) {
    console.error('Request vote OTP error:', error);
    return res.status(500).json({ message: 'Server error generating vote verification OTP.' });
  }
};

/**
 * Verify Real OTP for Vote (DB-backed, constant-time compare, persistent lockout on exhaustion)
 */
const verifyOTP = async (req, res) => {
  try {
    const { election_id, otp_code, otp } = req.body || {};
    const code = typeof (otp_code ?? otp) === 'string' ? (otp_code ?? otp).trim() : '';
    const electionIdNum = parsePositiveInt(election_id);

    if (!electionIdNum) {
      return res.status(400).json({ message: 'Valid Election ID is required.' });
    }

    if (!/^\d{6}$/.test(code)) {
      return res.status(400).json({ message: 'OTP code must be exactly 6 digits.' });
    }

    const { roleBucket, account } = await findAuthenticatedVoter(req.user);
    if (!account) {
      return res.status(404).json({ message: 'Voter account not found.' });
    }

    // Check persistent lockout first
    const lockout = await getVoteLockout({
      userRole: roleBucket,
      userId: account.id,
      electionId: electionIdNum,
    });
    if (lockout) {
      return res.status(403).json({
        message: 'Your voting access is permanently locked for this election due to failed verification attempts.',
        locked: true,
        reason: lockout.reason,
        remaining_attempts: 0,
      });
    }

    const identifier = buildVoteIdentifier(roleBucket, account.id, electionIdNum);
    const record = await getLatestOtpRecord({ purpose: 'vote', identifier });

    if (!record) {
      return res.status(400).json({
        message: 'No active OTP request found. Please request a new verification code.',
      });
    }

    const maxAttempts = Number(record.max_attempts) || 3;
    const currentAttempts = Number(record.attempts) || 0;

    if (record.locked_at || currentAttempts >= maxAttempts) {
      await recordVoteLockout({
        userRole: roleBucket,
        userId: account.id,
        email: account.email,
        electionId: electionIdNum,
        reason: 'locked_otp_fail',
        attemptsUsed: currentAttempts,
      });
      return res.status(403).json({
        message: 'Maximum OTP attempts exceeded. You are locked out of voting for this election.',
        remaining_attempts: 0,
        max_attempts: maxAttempts,
        locked: true,
      });
    }

    if (record.verified_at) {
      return res.status(400).json({
        message: 'This OTP code has already been used. Please request a new code if needed.',
      });
    }

    if (getSecondsUntil(record.expires_at) <= 0) {
      return res.status(400).json({
        message: 'Verification OTP has expired. Please request a new code.',
        expired: true,
        resend_available_in: getResendAvailableIn(record.last_sent_at),
      });
    }

    if (!verifyOtpHash(code, identifier, record.otp_hash)) {
      const newAttempts = currentAttempts + 1;
      const remainingAttempts = Math.max(0, maxAttempts - newAttempts);
      const lockNow = remainingAttempts === 0;

      await incrementOtpAttempts(record.id, newAttempts, lockNow);

      if (lockNow) {
        await recordVoteLockout({
          userRole: roleBucket,
          userId: account.id,
          email: account.email,
          electionId: electionIdNum,
          reason: 'locked_otp_fail',
          attemptsUsed: newAttempts,
        });
        return res.status(403).json({
          message: 'Maximum OTP attempts exceeded. You are locked out of voting for this election.',
          attempts_used: newAttempts,
          max_attempts: maxAttempts,
          remaining_attempts: 0,
          locked: true,
        });
      }

      return res.status(400).json({
        message: `Invalid verification OTP code. ${remainingAttempts} attempt(s) remaining.`,
        attempts_used: newAttempts,
        max_attempts: maxAttempts,
        remaining_attempts: remainingAttempts,
        locked: false,
      });
    }

    // Create DB-backed 2FA session token
    const session = await createVerificationSession(record.id);

    console.log(`✅ [2FA OTP VERIFIED] Role: ${roleBucket} | ID: ${account.id} | Election: ${electionIdNum}`);

    return res.status(200).json({
      message: 'OTP verification successful! Proceeding to biometric check.',
      verified: true,
      verification_token: session.token,
      token_expires_at: session.tokenExpiresAt,
    });
  } catch (error) {
    console.error('Verify vote OTP error:', error);
    return res.status(500).json({ message: 'Server error verifying OTP.' });
  }
};

/**
 * Persist Lockout Record for Authenticated Voter (idempotent)
 */
const logLockout = async (req, res) => {
  try {
    const { election_id, reason } = req.body || {};
    const electionIdNum = parsePositiveInt(election_id);
    if (!electionIdNum) {
      return res.status(400).json({ message: 'Valid Election ID is required.' });
    }

    const { roleBucket, account } = await findAuthenticatedVoter(req.user);
    if (!account) {
      return res.status(404).json({ message: 'Voter account not found.' });
    }

    const electionRes = await db.query('SELECT id FROM elections WHERE id = $1', [electionIdNum]);
    if (electionRes.rows.length === 0) {
      return res.status(404).json({ message: 'Election not found.' });
    }

    const safeReason = ['locked_otp_fail', 'locked_face_fail'].includes(reason)
      ? reason
      : 'locked_otp_fail';

    const identifier = buildVoteIdentifier(roleBucket, account.id, electionIdNum);
    const otpRec = await getLatestOtpRecord({ purpose: 'vote', identifier });
    const attemptsUsed = otpRec ? Number(otpRec.attempts) || 0 : 0;

    const lockout = await recordVoteLockout({
      userRole: roleBucket,
      userId: account.id,
      email: account.email,
      electionId: electionIdNum,
      reason: safeReason,
      attemptsUsed,
    });

    return res.status(200).json({
      locked: true,
      election_id: electionIdNum,
      reason: lockout ? lockout.reason : safeReason,
      locked_at: lockout ? lockout.locked_at : new Date().toISOString(),
    });
  } catch (error) {
    console.error('Log lockout error:', error);
    return res.status(500).json({ message: 'Server error recording lockout.' });
  }
};

/**
 * Verify Facial Biometrics for Vote (Real 128-dim Euclidean match against enrolled DB encoding)
 */
const verifyFace = async (req, res) => {
  try {
    const { election_id, face_descriptor, verification_token } = req.body || {};
    const electionIdNum = parsePositiveInt(election_id);

    if (!electionIdNum) {
      return res.status(400).json({ message: 'Valid Election ID is required.' });
    }

    const { roleBucket, account } = await findAuthenticatedVoter(req.user);
    if (!account) {
      return res.status(404).json({ message: 'Voter account not found.' });
    }

    const lockout = await getVoteLockout({
      userRole: roleBucket,
      userId: account.id,
      electionId: electionIdNum,
    });
    if (lockout) {
      return res.status(403).json({
        message: 'Your voting access is permanently locked for this election.',
        locked: true,
        reason: lockout.reason,
        remaining_attempts: 0,
      });
    }

    // Verify 2FA OTP was completed first (DB-backed)
    const identifier = buildVoteIdentifier(roleBucket, account.id, electionIdNum);
    const session = await getLatestOtpRecord({ purpose: 'vote', identifier });
    const hasValidSession =
      session &&
      session.verified_at &&
      !session.used_at &&
      session.verification_token_hash &&
      getSecondsUntil(session.token_expires_at) > 0;

    if (!hasValidSession) {
      return res.status(403).json({
        message: '2FA Security Check Failed: OTP verification must be completed first.',
        requires_2fa: true,
      });
    }

    const providedToken = verification_token || req.headers['x-2fa-token'];
    if (typeof providedToken !== 'string' || !verifyTokenHash(providedToken, session.verification_token_hash)) {
      return res.status(403).json({
        message: '2FA Security Check Failed: Valid OTP verification token is required.',
        requires_2fa: true,
      });
    }

    // Ensure account has a real enrolled 128-dim face descriptor
    if (!parseFaceDescriptor(account.face_encoding)) {
      return res.status(400).json({
        message: 'No valid biometric face profile is registered for this account. Please contact your department admin.',
        missing_enrollment: true,
      });
    }

    // Validate captured descriptor (do NOT lock out for missing/corrupt input)
    if (!parseFaceDescriptor(face_descriptor)) {
      return res.status(400).json({
        message: 'Invalid facial scan. Please center your face in good lighting and capture again.',
        invalid_capture: true,
      });
    }

    const { faceMaxAttempts } = await getOtpConfig();
    const currentFaceAttempts = Number(session.face_attempts) || 0;

    if (currentFaceAttempts >= faceMaxAttempts) {
      await recordVoteLockout({
        userRole: roleBucket,
        userId: account.id,
        email: account.email,
        electionId: electionIdNum,
        reason: 'locked_face_fail',
        attemptsUsed: currentFaceAttempts,
      });
      return res.status(403).json({
        message: 'Face verification failed. Maximum allowed attempts exceeded; voting access is locked for this election.',
        matched: false,
        locked: true,
        attempts_used: currentFaceAttempts,
        max_attempts: faceMaxAttempts,
        remaining_attempts: 0,
      });
    }

    // Perform real Euclidean distance comparison against enrolled DB descriptor
    const comparison = compareFaceEncodings(account.face_encoding, face_descriptor);

    if (!comparison.matched) {
      const newAttempts = currentFaceAttempts + 1;
      const remainingAttempts = Math.max(0, faceMaxAttempts - newAttempts);
      const lockNow = remainingAttempts === 0;

      await incrementFaceAttempts(session.id, newAttempts, lockNow);

      if (lockNow) {
        await recordVoteLockout({
          userRole: roleBucket,
          userId: account.id,
          email: account.email,
          electionId: electionIdNum,
          reason: 'locked_face_fail',
          attemptsUsed: newAttempts,
        });
        return res.status(403).json({
          message: 'Face did not match your registered biometric profile. Your voting access is now locked for this election.',
          matched: false,
          locked: true,
          attempts_used: newAttempts,
          max_attempts: faceMaxAttempts,
          remaining_attempts: 0,
          distance: comparison.distance,
        });
      }

      return res.status(400).json({
        message: `Face did not match your registered biometric profile. ${remainingAttempts} attempt(s) remaining.`,
        matched: false,
        locked: false,
        attempts_used: newAttempts,
        max_attempts: faceMaxAttempts,
        remaining_attempts: remainingAttempts,
        distance: comparison.distance,
      });
    }

    // Matched! Mark facial biometrics as verified in DB-backed 2FA session
    await markFaceVerified(session.id, currentFaceAttempts + 1);

    return res.status(200).json({
      message: 'Facial biometric identity verified successfully! Proceeding to ballot booth.',
      verified: true,
      matched: true,
      distance: comparison.distance,
    });
  } catch (error) {
    console.error('Verify face error:', error);
    return res.status(500).json({ message: 'Server error verifying facial biometrics.' });
  }
};

module.exports = {
  castVote,
  getVoterStatus,
  getOtpStatus,
  requestOTP,
  verifyOTP,
  logLockout,
  verifyFace,
};
