const db = require('../config/db');

const parsePositiveInt = (value) => {
  const num = parseInt(value, 10);
  if (!Number.isInteger(num) || num <= 0 || String(num) !== String(value).trim()) {
    return null;
  }
  return num;
};

const parseValidDateMs = (value) => {
  if (!value) return null;
  const ms = new Date(value).getTime();
  return Number.isNaN(ms) ? null : ms;
};

const computeEffectiveStatus = (elec, nowMs = Date.now()) => {
  if (!elec) return 'upcoming';
  const rawStatus = String(elec.status || 'upcoming').toLowerCase();
  if (rawStatus === 'closed' || rawStatus === 'draft' || rawStatus === 'archived') {
    return rawStatus;
  }

  const startMs = parseValidDateMs(elec.voting_start);
  const endMs = parseValidDateMs(elec.voting_end);

  if (endMs !== null && nowMs > endMs) {
    return 'closed';
  }
  if (startMs !== null && endMs !== null && nowMs >= startMs && nowMs <= endMs) {
    return 'active';
  }
  return 'upcoming';
};

/**
 * Create Election (SuperAdmin or authorized Admin)
 */
const createElection = async (req, res) => {
  try {
    const {
      title,
      position_title = 'President',
      total_seats = 20,
      university_id = 1,
      scope = 'university-wide',
      scope_type = 'all_departments',
      department_id,
      min_semester = 3,
      min_cgpa_criteria = 3.0,
      terms_and_conditions = 'Candidates must be active students with clean disciplinary record.',
      candidate_apply_start,
      candidate_apply_end,
      voter_register_start,
      voter_register_end,
      voting_start,
      voting_end,
    } = req.body || {};

    if (!title || !candidate_apply_start || !candidate_apply_end) {
      return res.status(400).json({ message: 'Title and candidate registration dates are required.' });
    }

    const candStartMs = parseValidDateMs(candidate_apply_start);
    const candEndMs = parseValidDateMs(candidate_apply_end);
    if (candStartMs === null || candEndMs === null) {
      return res.status(400).json({ message: 'Invalid candidate registration start or end date.' });
    }

    const startMs = parseValidDateMs(voting_start);
    const endMs = parseValidDateMs(voting_end);
    if ((voting_start && startMs === null) || (voting_end && endMs === null)) {
      return res.status(400).json({ message: 'Invalid voting start or end date.' });
    }
    if (startMs !== null && endMs !== null && endMs <= startMs) {
      return res.status(400).json({ message: 'Voting end time must be after voting start time.' });
    }

    const query = `
      INSERT INTO elections (
        title, position_title, total_seats, university_id, scope, scope_type, department_id,
        min_semester, min_cgpa_criteria, terms_and_conditions,
        candidate_apply_start, candidate_apply_end, voter_register_start, voter_register_end, voting_start, voting_end, status
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, 'upcoming')
      RETURNING *
    `;

    const rawScope = String(scope || 'university-wide').trim().toLowerCase();
    const normalizedScope = ['university-wide', 'faculty', 'department'].includes(rawScope)
      ? rawScope
      : 'university-wide';

    const resolvedUniId = req.user?.university_id || parsePositiveInt(university_id) || 1;
    const parsedDeptId = parsePositiveInt(department_id);
    const parsedSeats = total_seats != null && total_seats !== '' ? parseInt(total_seats, 10) : 20;
    const parsedSem = min_semester != null && min_semester !== '' ? parseInt(min_semester, 10) : 3;
    const parsedCgpa = min_cgpa_criteria != null && min_cgpa_criteria !== '' ? parseFloat(min_cgpa_criteria) : 3.0;

    if (!Number.isFinite(parsedSeats) || parsedSeats <= 0) {
      return res.status(400).json({ message: 'Total seats must be a positive number.' });
    }
    if (!Number.isFinite(parsedCgpa) || parsedCgpa < 0 || parsedCgpa > 4) {
      return res.status(400).json({ message: 'Minimum CGPA criteria must be between 0.0 and 4.0.' });
    }
    if (!Number.isFinite(parsedSem) || parsedSem < 1 || parsedSem > 12) {
      return res.status(400).json({ message: 'Minimum semester must be between 1 and 12.' });
    }

    const values = [
      title.trim(),
      position_title ? position_title.trim() : 'President',
      parsedSeats,
      resolvedUniId,
      normalizedScope,
      scope_type || 'all_departments',
      parsedDeptId,
      parsedSem,
      parsedCgpa,
      terms_and_conditions || 'Candidates must be active students with clean disciplinary record.',
      candidate_apply_start,
      candidate_apply_end,
      voter_register_start || candidate_apply_start,
      voter_register_end || candidate_apply_end,
      voting_start || null,
      voting_end || null,
    ];

    const result = await db.query(query, values);

    // Log initial schedule entry
    if (voting_start && voting_end) {
      await db.query(
        `INSERT INTO election_schedule_logs (election_id, action_type, voting_start, voting_end)
         VALUES ($1, $2, $3, $4)`,
        [result.rows[0].id, 'INITIAL_SCHEDULE_LAUNCH', voting_start, voting_end]
      );
    }

    return res.status(201).json({
      message: `Election '${title.trim()}' for ${position_title} created successfully.`,
      election: { ...result.rows[0], calculated_status: computeEffectiveStatus(result.rows[0]) },
    });
  } catch (error) {
    console.error('Create election error:', error);
    return res.status(500).json({ message: 'Server error creating election.' });
  }
};

/**
 * Get Elections list based on role & scope
 */
const getElections = async (req, res) => {
  try {
    const { university_id, scope, department_id } = req.query;

    const whereClauses = [];
    const params = [];

    if (university_id) {
      params.push(university_id);
      whereClauses.push(`e.university_id = $${params.length}`);
    }

    if (scope) {
      params.push(scope);
      whereClauses.push(`LOWER(e.scope) = LOWER($${params.length})`);
    }

    if (department_id) {
      params.push(department_id);
      whereClauses.push(`e.department_id = $${params.length}`);
    }

    const whereString = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';

    const query = `
      SELECT e.*, u.university_name
      FROM elections e
      LEFT JOIN universities u ON e.university_id = u.id
      ${whereString}
      ORDER BY e.created_at DESC
    `;

    const result = await db.query(query, params);
    const nowMs = Date.now();
    const updatedElections = (result.rows || []).map((elec) => ({
      ...elec,
      calculated_status: computeEffectiveStatus(elec, nowMs),
    }));

    return res.status(200).json({ elections: updatedElections });
  } catch (error) {
    console.error('Get elections error:', error);
    return res.status(500).json({ message: 'Server error fetching elections.' });
  }
};

/**
 * Get Election by ID (includes approved candidates list for ballot)
 */
const getElectionById = async (req, res) => {
  try {
    const electionIdNum = parsePositiveInt(req.params.id);
    if (!electionIdNum) {
      return res.status(400).json({ message: 'Valid Election ID is required.' });
    }

    const electionRes = await db.query(
      `SELECT e.*, u.university_name, d.department_name
       FROM elections e
       LEFT JOIN universities u ON e.university_id = u.id
       LEFT JOIN departments d ON e.department_id = d.id
       WHERE e.id = $1`,
      [electionIdNum]
    );

    if (electionRes.rows.length === 0) {
      return res.status(404).json({ message: 'Election not found.' });
    }

    const elec = electionRes.rows[0];
    elec.calculated_status = computeEffectiveStatus(elec);

    const candRes = await db.query(
      `SELECT c.id, c.name as full_name, c.party, c.party as party_name, c.slogan, c.motto, c.manifesto,
              c.bio, c.experience, c.photo_url, c.symbol_image_url, c.status, c.election_id,
              e.position_title, d.department_name, f.faculty_name
       FROM candidates c
       JOIN elections e ON c.election_id = e.id
       LEFT JOIN departments d ON c.department_id = d.id
       LEFT JOIN faculties f ON c.faculty_id = f.id
       WHERE c.election_id = $1 AND c.status = 'approved'
       ORDER BY c.name ASC`,
      [electionIdNum]
    );

    return res.status(200).json({
      election: elec,
      candidates: candRes.rows || [],
    });
  } catch (error) {
    console.error('Get election by id error:', error);
    return res.status(500).json({ message: 'Server error fetching election details.' });
  }
};

/**
 * Extend Voting Time (Enforces can_extend_voting_time permission)
 */
const extendVotingTime = async (req, res) => {
  try {
    const electionIdNum = parsePositiveInt(req.params.election_id);
    const { new_voting_end } = req.body || {};

    if (!electionIdNum || !new_voting_end) {
      return res.status(400).json({ message: 'Valid Election ID and new voting end timestamp are required.' });
    }

    const proposedMs = parseValidDateMs(new_voting_end);
    if (proposedMs === null) {
      return res.status(400).json({ message: 'Invalid new voting end timestamp.' });
    }

    const electionResult = await db.query(
      'SELECT voting_start, voting_end, status FROM elections WHERE id = $1',
      [electionIdNum]
    );
    if (electionResult.rows.length === 0) {
      return res.status(404).json({ message: 'Election not found.' });
    }

    const election = electionResult.rows[0];
    if (election.status === 'closed') {
      return res.status(400).json({ message: 'Cannot extend voting time on an election that is already closed.' });
    }

    const currentEndMs = parseValidDateMs(election.voting_end);
    if (currentEndMs !== null && proposedMs <= currentEndMs) {
      return res.status(400).json({ message: 'Extended end time must be after the current voting end time.' });
    }
    if (proposedMs <= Date.now()) {
      return res.status(400).json({ message: 'Extended end time must be in the future.' });
    }

    const result = await db.query(
      `UPDATE elections
       SET voting_end = $1,
           status = CASE WHEN voting_start IS NOT NULL AND voting_start <= NOW() THEN 'active' ELSE status END,
           updated_at = NOW()
       WHERE id = $2 RETURNING *`,
      [new Date(proposedMs).toISOString(), electionIdNum]
    );

    await db.query(
      `INSERT INTO election_schedule_logs (election_id, action_type, voting_start, voting_end)
       VALUES ($1, $2, $3, $4)`,
      [electionIdNum, 'TIME_EXTENDED', election.voting_start, new Date(proposedMs).toISOString()]
    );

    return res.status(200).json({
      message: 'Voting time extended successfully.',
      election: { ...result.rows[0], calculated_status: computeEffectiveStatus(result.rows[0]) },
    });
  } catch (error) {
    console.error('Extend voting time error:', error);
    return res.status(500).json({ message: 'Server error extending voting time.' });
  }
};

/**
 * Mark Closed Election Results as Officially Submitted to SuperAdmin
 */
const submitElectionResults = async (req, res) => {
  try {
    const electionIdNum = parsePositiveInt(req.params.election_id);
    if (!electionIdNum) {
      return res.status(400).json({ message: 'Valid Election ID is required.' });
    }

    const elecRes = await db.query('SELECT * FROM elections WHERE id = $1', [electionIdNum]);
    if (elecRes.rows.length === 0) {
      return res.status(404).json({ message: 'Election not found.' });
    }

    const election = elecRes.rows[0];
    if (computeEffectiveStatus(election) !== 'closed') {
      return res.status(400).json({ message: 'Results can only be submitted after voting has closed.' });
    }

    const updated = await db.query(
      'UPDATE elections SET results_submitted = true, updated_at = NOW() WHERE id = $1 RETURNING *',
      [electionIdNum]
    );

    return res.status(200).json({
      message: 'Official election results submitted to SuperAdmin successfully.',
      election: { ...updated.rows[0], calculated_status: 'closed' },
    });
  } catch (error) {
    console.error('Submit election results error:', error);
    return res.status(500).json({ message: 'Server error submitting election results.' });
  }
};

/**
 * Get Election Results (Exposed ONLY when election is CLOSED)
 * IMPORTANT: Live votes are NEVER exposed during active/upcoming voting!
 */
const getElectionResults = async (req, res) => {
  try {
    const electionIdNum = parsePositiveInt(req.params.election_id);
    if (!electionIdNum) {
      return res.status(400).json({ message: 'Valid Election ID is required.' });
    }

    const electionRes = await db.query(
      `SELECT e.*, u.university_name
       FROM elections e
       LEFT JOIN universities u ON e.university_id = u.id
       WHERE e.id = $1`,
      [electionIdNum]
    );
    if (electionRes.rows.length === 0) {
      return res.status(404).json({ message: 'Election not found.' });
    }

    const election = electionRes.rows[0];
    const effectiveStatus = computeEffectiveStatus(election);
    election.calculated_status = effectiveStatus;

    // Strictly hide results until explicitly closed OR valid voting_end has passed
    if (effectiveStatus !== 'closed') {
      return res.status(403).json({
        message: 'Election is not closed yet. Results are strictly hidden until voting ends.',
        calculated_status: effectiveStatus,
      });
    }

    // Fetch aggregated anonymous vote tally
    const tallyQuery = `
      SELECT c.id as candidate_id, c.name as candidate_name, c.party, c.symbol_image_url, c.photo_url,
             d.department_name,
             COUNT(v.id) as vote_count
      FROM candidates c
      LEFT JOIN votes v ON c.id = v.candidate_id AND v.election_id = $1
      LEFT JOIN departments d ON c.department_id = d.id
      WHERE c.election_id = $1 AND c.status = 'approved'
      GROUP BY c.id, d.department_name
      ORDER BY vote_count DESC, c.name ASC
    `;

    const tallyResult = await db.query(tallyQuery, [electionIdNum]);
    let rows = tallyResult.rows || [];

    // Fallback safety: if memoryDb returned unaggregated candidate rows, count votes directly
    if (rows.length > 0 && rows[0].vote_count === undefined) {
      const votesRes = await db.query('SELECT * FROM votes WHERE election_id = $1', [electionIdNum]);
      const voteCounts = new Map();
      (votesRes.rows || []).forEach((v) => {
        const key = String(v.candidate_id);
        voteCounts.set(key, (voteCounts.get(key) || 0) + 1);
      });
      rows = rows
        .map((c) => ({
          candidate_id: c.id,
          candidate_name: c.name || c.full_name || 'Candidate',
          party: c.party || 'Independent',
          symbol_image_url: c.symbol_image_url || null,
          photo_url: c.photo_url || null,
          department_name: c.department_name || '',
          vote_count: voteCounts.get(String(c.id)) || 0,
        }))
        .sort((a, b) => b.vote_count - a.vote_count);
    }

    const totalVotes = rows.reduce((sum, row) => sum + (parseInt(row.vote_count, 10) || 0), 0);
    const maxVotes = rows.length > 0 ? Math.max(...rows.map((r) => parseInt(r.vote_count, 10) || 0)) : 0;

    // Tie-aware winner calculation
    const formattedResults = rows.map((row, index) => {
      const vCount = parseInt(row.vote_count, 10) || 0;
      const pct = totalVotes > 0 ? Number(((vCount / totalVotes) * 100).toFixed(2)) : 0;
      const isTop = maxVotes > 0 && vCount === maxVotes;
      return {
        rank: index + 1,
        id: row.candidate_id,
        candidate_id: row.candidate_id,
        candidate_name: row.candidate_name,
        full_name: row.candidate_name,
        party: row.party || 'Independent',
        department_name: row.department_name || '',
        symbol_image_url: row.symbol_image_url || null,
        photo_url: row.photo_url || null,
        vote_count: vCount,
        votes: vCount,
        percentage: pct.toFixed(2),
        is_winner: isTop,
      };
    });

    const winners = formattedResults.filter((r) => r.is_winner);
    const isTie = winners.length > 1;
    const winner = winners.length === 1 ? winners[0] : null;
    const runnerUp = !isTie && formattedResults.length > 1 ? formattedResults[1] : null;
    const victoryMargin = winner
      ? winner.vote_count - (runnerUp ? runnerUp.vote_count : 0)
      : 0;

    // Check server-side whether the currently authenticated candidate won (prevents name-collision spoof)
    const isCurrentUserWinner =
      req.user?.role === 'candidate' &&
      winners.some((w) => String(w.candidate_id) === String(req.user.id));

    // Estimate eligible voters count (best-effort)
    let totalEligibleVoters = 0;
    try {
      const countRes = await db.query('SELECT COUNT(*) FROM voters');
      totalEligibleVoters = parseInt(countRes.rows?.[0]?.count || '0', 10) || 0;
    } catch {}
    const turnoutPercent =
      totalEligibleVoters > 0
        ? Number(((totalVotes / totalEligibleVoters) * 100).toFixed(1))
        : 0;

    return res.status(200).json({
      election,
      total_votes_cast: totalVotes,
      total_eligible_voters: totalEligibleVoters,
      voter_turnout_percent: turnoutPercent,
      results_submitted: Boolean(election.results_submitted),
      winner,
      winners,
      is_tie: isTie,
      is_current_user_winner: isCurrentUserWinner,
      victory_margin: victoryMargin,
      results: formattedResults,
      rankings: formattedResults,
      summary: {
        total_votes: totalVotes,
        registered_voters: totalEligibleVoters,
        turnout_percentage: `${turnoutPercent}%`,
      },
    });
  } catch (error) {
    console.error('Get election results error:', error);
    return res.status(500).json({ message: 'Server error tallying election results.' });
  }
};

/**
 * Update / Edit Election details & Schedule dynamically (Admin control)
 */
const updateElectionSchedule = async (req, res) => {
  try {
    const electionIdNum = parsePositiveInt(req.params.election_id);
    if (!electionIdNum) {
      return res.status(400).json({ message: 'Valid Election ID is required.' });
    }

    const {
      title,
      position_title,
      total_seats,
      scope_type,
      department_id,
      min_cgpa_criteria,
      min_semester,
      terms_and_conditions,
      candidate_apply_start,
      candidate_apply_end,
      voter_register_start,
      voter_register_end,
      voting_start,
      voting_end,
    } = req.body || {};

    const electionCheck = await db.query('SELECT * FROM elections WHERE id = $1', [electionIdNum]);
    if (electionCheck.rows.length === 0) {
      return res.status(404).json({ message: 'Election not found.' });
    }

    const existing = electionCheck.rows[0];
    const nextStartStr = voting_start || existing.voting_start;
    const nextEndStr = voting_end || existing.voting_end;
    const nextStartMs = parseValidDateMs(nextStartStr);
    const nextEndMs = parseValidDateMs(nextEndStr);

    if ((voting_start && parseValidDateMs(voting_start) === null) || (voting_end && parseValidDateMs(voting_end) === null)) {
      return res.status(400).json({ message: 'Invalid voting start or end date.' });
    }
    if (nextStartMs !== null && nextEndMs !== null && nextEndMs <= nextStartMs) {
      return res.status(400).json({ message: 'Voting end time must be after voting start time.' });
    }

    const parsedSeats = total_seats != null && total_seats !== '' ? parseInt(total_seats, 10) : null;
    const parsedCgpa = min_cgpa_criteria != null && min_cgpa_criteria !== '' ? parseFloat(min_cgpa_criteria) : null;
    const parsedSem = min_semester != null && min_semester !== '' ? parseInt(min_semester, 10) : null;

    if ((parsedSeats !== null && (!Number.isFinite(parsedSeats) || parsedSeats <= 0)) ||
        (parsedCgpa !== null && (!Number.isFinite(parsedCgpa) || parsedCgpa < 0 || parsedCgpa > 4)) ||
        (parsedSem !== null && (!Number.isFinite(parsedSem) || parsedSem < 1 || parsedSem > 12))) {
      return res.status(400).json({ message: 'Invalid numeric criteria for seats, CGPA (0-4), or semester (1-12).' });
    }

    const updated = await db.query(
      `UPDATE elections
       SET title = COALESCE($1, title),
           position_title = COALESCE($2, position_title),
           total_seats = COALESCE($3, total_seats),
           min_cgpa_criteria = COALESCE($4, min_cgpa_criteria),
           min_semester = COALESCE($5, min_semester),
           terms_and_conditions = COALESCE($6, terms_and_conditions),
           candidate_apply_start = COALESCE($7, candidate_apply_start),
           candidate_apply_end = COALESCE($8, candidate_apply_end),
           voter_register_start = COALESCE($9, voter_register_start),
           voter_register_end = COALESCE($10, voter_register_end),
           voting_start = COALESCE($11, voting_start),
           voting_end = COALESCE($12, voting_end),
           scope_type = COALESCE($13, scope_type),
           department_id = CASE WHEN $13 = 'all_departments' THEN NULL ELSE COALESCE($14, department_id) END,
           updated_at = NOW()
       WHERE id = $15 RETURNING *`,
      [
        title ? title.trim() : null,
        position_title ? position_title.trim() : null,
        parsedSeats,
        parsedCgpa,
        parsedSem,
        terms_and_conditions || null,
        candidate_apply_start || null,
        candidate_apply_end || null,
        voter_register_start || null,
        voter_register_end || null,
        voting_start || null,
        voting_end || null,
        scope_type || null,
        department_id !== undefined && department_id !== null && department_id !== '' ? parsePositiveInt(department_id) : null,
        electionIdNum,
      ]
    );

    const prevEndMs = parseValidDateMs(existing.voting_end);
    let action_type = 'TIMINGS_SAVED_LAUNCHED';
    if (prevEndMs !== null && nextEndMs !== null && nextEndMs > prevEndMs) {
      action_type = 'TIME_EXTENDED';
    } else if (existing.voting_start || existing.voting_end) {
      action_type = 'SCHEDULE_UPDATED';
    }

    await db.query(
      `INSERT INTO election_schedule_logs (election_id, action_type, voting_start, voting_end)
       VALUES ($1, $2, $3, $4)`,
      [
        electionIdNum,
        action_type,
        nextStartMs !== null ? new Date(nextStartMs).toISOString() : null,
        nextEndMs !== null ? new Date(nextEndMs).toISOString() : null,
      ]
    );

    return res.status(200).json({
      message: 'Election details and schedule updated successfully in Database.',
      election: { ...updated.rows[0], calculated_status: computeEffectiveStatus(updated.rows[0]) },
    });
  } catch (error) {
    console.error('Update election schedule error:', error);
    return res.status(500).json({ message: 'Server error updating election schedule.' });
  }
};

/**
 * Get election schedule audit logs
 */
const getScheduleLogs = async (req, res) => {
  try {
    const electionIdNum = parsePositiveInt(req.params.election_id);
    if (!electionIdNum) {
      return res.status(400).json({ message: 'Valid Election ID is required.' });
    }
    const result = await db.query(
      'SELECT * FROM election_schedule_logs WHERE election_id = $1 ORDER BY created_at DESC',
      [electionIdNum]
    );
    return res.status(200).json({ logs: result.rows });
  } catch (error) {
    console.error('Get schedule logs error:', error);
    return res.status(500).json({ message: 'Server error fetching schedule logs.' });
  }
};

/**
 * Get real-time anonymous voter turnout metrics & cumulative timeline for Admin / SuperAdmin dashboards
 */
const getLiveTurnout = async (req, res) => {
  try {
    const requestedElectionId = req.query?.election_id ? parsePositiveInt(req.query.election_id) : null;
    if (req.query?.election_id && !requestedElectionId) {
      return res.status(400).json({ message: 'Invalid election_id parameter.' });
    }

    const nowMs = Date.now();
    const isSuperAdmin = req.user?.role === 'superadmin';
    const adminUniId = req.user?.university_id ? parseInt(req.user.university_id, 10) : null;

    let elecListRes;
    if (!isSuperAdmin && adminUniId) {
      elecListRes = await db.query(
        `SELECT id, title, position_title, university_id, scope, scope_type, department_id,
                scope_reference_id, voting_start, voting_end, status, results_submitted, created_at
         FROM elections
         WHERE university_id = $1 AND LOWER(COALESCE(status, 'upcoming')) != 'archived'
         ORDER BY created_at DESC`,
        [adminUniId]
      );
    } else {
      elecListRes = await db.query(
        `SELECT id, title, position_title, university_id, scope, scope_type, department_id,
                scope_reference_id, voting_start, voting_end, status, results_submitted, created_at
         FROM elections
         WHERE LOWER(COALESCE(status, 'upcoming')) != 'archived'
         ORDER BY created_at DESC`
      );
    }

    const enrichedList = (elecListRes.rows || []).map((el) => ({
      ...el,
      effective_status: computeEffectiveStatus(el, nowMs),
    }));

    if (enrichedList.length === 0) {
      return res.status(200).json({
        server_time: new Date(nowMs).toISOString(),
        has_election: false,
        is_polling_live: false,
        polling_status: 'none',
        elections: [],
        selected_election: null,
        total_eligible_voters: 0,
        total_votes_cast: 0,
        remaining_voters: 0,
        turnout_percent: 0,
        timeline: [],
      });
    }

    // Priority: requested election > active > upcoming > closed (newest first)
    let selected = requestedElectionId
      ? enrichedList.find((el) => Number(el.id) === Number(requestedElectionId))
      : null;

    if (requestedElectionId && !selected) {
      return res.status(404).json({ message: 'Election not found in your scope.' });
    }

    if (!selected) {
      selected =
        enrichedList.find((el) => el.effective_status === 'active') ||
        enrichedList.find((el) => el.effective_status === 'upcoming') ||
        enrichedList[0];
    }

    const pollingStatus = selected.effective_status;
    const isPollingLive = pollingStatus === 'active';

    // Count eligible voters strictly within election scope (active/non-deactivated accounts)
    const scopeType = String(selected.scope_type || selected.scope || 'university-wide').toLowerCase();
    const targetDeptId = selected.department_id || (scopeType === 'department' ? selected.scope_reference_id : null);
    const targetFacultyId = scopeType === 'faculty' ? selected.scope_reference_id : null;

    const voterConditions = [
      "COALESCE(LOWER(status), 'active') NOT IN ('deactivated', 'suspended', 'inactive')",
    ];
    const voterParams = [];

    if (selected.university_id) {
      voterParams.push(selected.university_id);
      voterConditions.push(`university_id = $${voterParams.length}`);
    }
    if (scopeType === 'department' && targetDeptId) {
      voterParams.push(targetDeptId);
      voterConditions.push(`department_id = $${voterParams.length}`);
    } else if (scopeType === 'faculty' && targetFacultyId) {
      voterParams.push(targetFacultyId);
      voterConditions.push(`faculty_id = $${voterParams.length}`);
    }

    let eligibleVotersCount = 0;
    try {
      const voterRes = await db.query(
        `SELECT COUNT(*)::int AS c FROM voters WHERE ${voterConditions.join(' AND ')}`,
        voterParams
      );
      eligibleVotersCount = Number(voterRes.rows?.[0]?.c || 0);
    } catch {}

    // Also include distinct eligible approved candidates in this election (if not already counted as voters)
    let extraCandidatesCount = 0;
    try {
      const candRes = await db.query(
        `SELECT COUNT(*)::int AS c FROM candidates c
         WHERE c.election_id = $1
           AND COALESCE(LOWER(c.status), 'pending') = 'approved'
           AND (
             c.email IS NULL OR c.email = '' OR NOT EXISTS (
               SELECT 1 FROM voters v WHERE LOWER(v.email) = LOWER(c.email)
             )
           )`,
        [selected.id]
      );
      extraCandidatesCount = Number(candRes.rows?.[0]?.c || 0);
    } catch {}

    const totalEligibleVoters = eligibleVotersCount + extraCandidatesCount;

    // Anonymous participation timestamps (never linked to candidate choices or voter PII)
    let participationTimestamps = [];
    try {
      const partRes = await db.query(
        'SELECT voted_at FROM ballot_participation WHERE election_id = $1 ORDER BY voted_at ASC',
        [selected.id]
      );
      participationTimestamps = (partRes.rows || [])
        .map((r) => new Date(r.voted_at).getTime())
        .filter((ms) => Number.isFinite(ms))
        .sort((a, b) => a - b);
    } catch {}

    let rawVotesCount = 0;
    try {
      const votesRes = await db.query(
        'SELECT COUNT(*)::int AS c FROM votes WHERE election_id = $1',
        [selected.id]
      );
      rawVotesCount = Number(votesRes.rows?.[0]?.c || 0);
    } catch {}

    const totalVotesCast = Math.max(participationTimestamps.length, rawVotesCount);
    const effectiveDenominator = Math.max(totalEligibleVoters, totalVotesCast);
    const remainingVoters = Math.max(0, totalEligibleVoters - totalVotesCast);
    const turnoutPercent =
      effectiveDenominator > 0
        ? Number(Math.min(100, (totalVotesCast / effectiveDenominator) * 100).toFixed(1))
        : 0;

    // Build real cumulative turnout timeline ONLY when polling is active or closed
    let timeline = [];
    if (pollingStatus === 'active' || pollingStatus === 'closed') {
      const startMs =
        parseValidDateMs(selected.voting_start) ||
        (participationTimestamps.length > 0 ? participationTimestamps[0] - 60000 : nowMs - 600000);
      const rawEndMs = parseValidDateMs(selected.voting_end) || nowMs;
      const horizonMs = pollingStatus === 'closed' ? Math.max(rawEndMs, startMs + 60000) : Math.max(nowMs, startMs + 60000);
      const safeHorizonMs = Math.min(horizonMs, Math.max(nowMs, startMs + 60000));

      const formatShortTime = (ms) => {
        try {
          return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        } catch {
          return '';
        }
      };

      const buckets = 10;
      const span = Math.max(1000, safeHorizonMs - startMs);

      for (let i = 0; i <= buckets; i++) {
        const pointMs = startMs + (span * i) / buckets;
        let cumVotes;
        if (i === 0) {
          cumVotes = participationTimestamps.filter((t) => t <= startMs).length;
        } else if (i === buckets) {
          cumVotes = totalVotesCast;
        } else {
          cumVotes = participationTimestamps.filter((t) => t <= pointMs).length;
        }
        const pct =
          effectiveDenominator > 0
            ? Number(Math.min(100, (cumVotes / effectiveDenominator) * 100).toFixed(1))
            : 0;

        timeline.push({
          time: new Date(pointMs).toISOString(),
          label: i === 0 ? 'Start' : i === buckets ? (pollingStatus === 'closed' ? 'End' : 'Now') : formatShortTime(pointMs),
          votes: cumVotes,
          percent: pct,
        });
      }
    }

    return res.status(200).json({
      server_time: new Date(nowMs).toISOString(),
      has_election: true,
      is_polling_live: isPollingLive,
      polling_status: pollingStatus,
      elections: enrichedList.map((el) => ({
        id: el.id,
        title: el.title,
        position_title: el.position_title,
        status: el.effective_status,
        voting_start: el.voting_start,
        voting_end: el.voting_end,
      })),
      selected_election: {
        id: selected.id,
        title: selected.title,
        position_title: selected.position_title,
        scope: selected.scope_type || selected.scope,
        voting_start: selected.voting_start,
        voting_end: selected.voting_end,
        status: pollingStatus,
      },
      total_eligible_voters: totalEligibleVoters,
      total_votes_cast: totalVotesCast,
      remaining_voters: remainingVoters,
      turnout_percent: turnoutPercent,
      timeline,
    });
  } catch (error) {
    console.error('Get live turnout error:', error);
    return res.status(500).json({ message: 'Server error fetching live polling turnout.' });
  }
};

module.exports = {
  computeEffectiveStatus,
  createElection,
  getElections,
  getElectionById,
  getLiveTurnout,
  extendVotingTime,
  submitElectionResults,
  getElectionResults,
  updateElectionSchedule,
  getScheduleLogs,
};
