const bcrypt = require('bcrypt');
const db = require('./db');

/**
 * Auto-initialize database tables, default SuperAdmin, and System Branding settings
 */
const initDb = async () => {
  try {
    // 1. Ensure system_settings columns exist
    await db.query(`
      CREATE TABLE IF NOT EXISTS system_settings (
        id SERIAL PRIMARY KEY,
        university_name VARCHAR(255) DEFAULT '',
        campus_name VARCHAR(255) DEFAULT '',
        logo_url VARCHAR(500) DEFAULT '',
        registration_number_pattern VARCHAR(255) DEFAULT '^[A-Z]{2,4}-[0-9]{4}-[0-9]{3,5}$',
        otp_expiry_minutes INT DEFAULT 10,
        session_timeout_minutes INT DEFAULT 30,
        face_attempt_limit INT DEFAULT 1,
        otp_attempt_limit INT DEFAULT 5,
        enforce_mfa BOOLEAN DEFAULT true,
        ip_restriction BOOLEAN DEFAULT false,
        support_email VARCHAR(255) DEFAULT '',
        emergency_phone VARCHAR(50) DEFAULT '',
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // Add missing columns if system_settings already existed
    await db.query(`ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS university_name VARCHAR(255) DEFAULT 'COMSATS University'`);
    await db.query(`ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS campus_name VARCHAR(255) DEFAULT 'Main Campus'`);
    await db.query(`ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS logo_url VARCHAR(500) DEFAULT '/uploads/default-logo.png'`);
    await db.query(`ALTER TABLE system_settings ADD COLUMN IF NOT EXISTS registration_number_pattern VARCHAR(255) DEFAULT '^[A-Z]{2,4}-[0-9]{4}-[0-9]{3,5}$'`);

    // Ensure at least one row exists in system_settings
    const settingsCheck = await db.query('SELECT COUNT(*) FROM system_settings');
    if (parseInt(settingsCheck.rows[0].count, 10) === 0) {
      await db.query(`
        INSERT INTO system_settings (university_name, campus_name, logo_url, registration_number_pattern)
        VALUES ('', '', '', '^[A-Z]{2,4}-[0-9]{4}-[0-9]{3,5}$')
      `);
    }

    // 2. Ensure faculties, departments, and programs tables exist
    await db.query(`
      CREATE TABLE IF NOT EXISTS faculties (
        id SERIAL PRIMARY KEY,
        university_id INT DEFAULT 1,
        faculty_name VARCHAR(255) NOT NULL,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await db.query(`
      CREATE TABLE IF NOT EXISTS departments (
        id SERIAL PRIMARY KEY,
        university_id INT DEFAULT 1,
        faculty_id INT,
        department_name VARCHAR(255) NOT NULL,
        department_code VARCHAR(50),
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await db.query(`
      CREATE TABLE IF NOT EXISTS programs (
        id SERIAL PRIMARY KEY,
        department_id INT,
        program_name VARCHAR(255) NOT NULL,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // Seed default departments & programs if departments table is empty
    const deptCheck = await db.query('SELECT COUNT(*) FROM departments');
    if (parseInt(deptCheck.rows[0]?.count || 0, 10) === 0) {
      const d1 = await db.query(`INSERT INTO departments (department_name, faculty_id) VALUES ('Department of Computer Science', 1) RETURNING id`);
      const d2 = await db.query(`INSERT INTO departments (department_name, faculty_id) VALUES ('Department of Software Engineering', 1) RETURNING id`);
      const d3 = await db.query(`INSERT INTO departments (department_name, faculty_id) VALUES ('Department of Electrical Engineering', 1) RETURNING id`);
      const d4 = await db.query(`INSERT INTO departments (department_name, faculty_id) VALUES ('Department of Business Administration', 1) RETURNING id`);
      
      const csId = d1.rows[0].id;
      const seId = d2.rows[0].id;
      const eeId = d3.rows[0].id;
      const baId = d4.rows[0].id;

      await db.query(`INSERT INTO programs (program_name, department_id) VALUES ('BS Computer Science', $1)`, [csId]);
      await db.query(`INSERT INTO programs (program_name, department_id) VALUES ('BS Artificial Intelligence', $1)`, [csId]);
      await db.query(`INSERT INTO programs (program_name, department_id) VALUES ('BS Cyber Security', $1)`, [csId]);
      await db.query(`INSERT INTO programs (program_name, department_id) VALUES ('BS Software Engineering', $1)`, [seId]);
      await db.query(`INSERT INTO programs (program_name, department_id) VALUES ('BS Electrical Engineering', $1)`, [eeId]);
      await db.query(`INSERT INTO programs (program_name, department_id) VALUES ('BBA Business Administration', $1)`, [baId]);
      console.log('✅ Default Departments and Programs seeded.');
    }

    // 3. Ensure elections table has position, scope, CGPA limit, Terms, and Voter Register End columns
    await db.query(`ALTER TABLE elections ADD COLUMN IF NOT EXISTS position_title VARCHAR(255) DEFAULT 'President'`);
    await db.query(`ALTER TABLE elections ADD COLUMN IF NOT EXISTS scope_type VARCHAR(50) DEFAULT 'all_departments'`);
    await db.query(`ALTER TABLE elections ADD COLUMN IF NOT EXISTS department_id INT`);
    await db.query(`ALTER TABLE elections ADD COLUMN IF NOT EXISTS min_cgpa_criteria NUMERIC(3,2) DEFAULT 3.00`);
    await db.query(`ALTER TABLE elections ADD COLUMN IF NOT EXISTS terms_and_conditions TEXT`);
    await db.query(`ALTER TABLE elections ADD COLUMN IF NOT EXISTS total_seats INT DEFAULT 1`);
    await db.query(`ALTER TABLE elections ADD COLUMN IF NOT EXISTS voter_register_end TIMESTAMP WITH TIME ZONE`);
    await db.query(`ALTER TABLE elections ADD COLUMN IF NOT EXISTS results_submitted BOOLEAN DEFAULT false`);

    // 4. Ensure default SuperAdmin exists (Username: superadmin, Password: superadmin123)
    const superCheck = await db.query("SELECT * FROM superadmins WHERE email = 'superadmin@system.com' OR name = 'superadmin'");
    if (superCheck.rows.length === 0) {
      const hash = await bcrypt.hash('superadmin123', 10);
      await db.query(
        `INSERT INTO superadmins (name, email, password_hash)
         VALUES ('superadmin', 'superadmin@system.com', $1)`,
        [hash]
      );
      console.log('✅ Default SuperAdmin created: superadmin / superadmin123');
    }

    // 5. Ensure election_schedule_logs table exists
    await db.query(`
      CREATE TABLE IF NOT EXISTS election_schedule_logs (
        id SERIAL PRIMARY KEY,
        election_id INT NOT NULL,
        action_type VARCHAR(100) DEFAULT 'INITIAL_SCHEDULE',
        voting_start TIMESTAMP WITH TIME ZONE,
        voting_end TIMESTAMP WITH TIME ZONE,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // 6. Ensure persistent OTP & 2FA verification tables exist (role-safe across voters & candidates)
    await db.query(`
      CREATE TABLE IF NOT EXISTS otp_verifications (
        id SERIAL PRIMARY KEY,
        purpose VARCHAR(30) NOT NULL,
        identifier VARCHAR(255) NOT NULL,
        email VARCHAR(255) NOT NULL,
        election_id INT,
        user_role VARCHAR(30),
        user_id INT,
        otp_hash VARCHAR(255) NOT NULL,
        attempts INT DEFAULT 0,
        max_attempts INT DEFAULT 5,
        expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
        last_sent_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        verified_at TIMESTAMP WITH TIME ZONE,
        verification_token_hash VARCHAR(255),
        token_expires_at TIMESTAMP WITH TIME ZONE,
        face_verified BOOLEAN DEFAULT false,
        face_attempts INT DEFAULT 0,
        used_at TIMESTAMP WITH TIME ZONE,
        locked_at TIMESTAMP WITH TIME ZONE,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      )
    `);
    await db.query(`ALTER TABLE otp_verifications ADD COLUMN IF NOT EXISTS face_attempts INT DEFAULT 0`);
    await db.query(`
      CREATE INDEX IF NOT EXISTS idx_otp_verifications_lookup
      ON otp_verifications (purpose, identifier)
    `);

    await db.query(`
      CREATE TABLE IF NOT EXISTS vote_lockouts (
        id SERIAL PRIMARY KEY,
        user_role VARCHAR(30) NOT NULL,
        user_id INT NOT NULL,
        email VARCHAR(255),
        election_id INT NOT NULL,
        reason VARCHAR(100) NOT NULL,
        attempts_used INT DEFAULT 0,
        locked_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(user_role, user_id, election_id)
      )
    `);

    // 7. Per-election participation ledger (decoupled from anonymous votes table)
    await db.query(`
      CREATE TABLE IF NOT EXISTS ballot_participation (
        id SERIAL PRIMARY KEY,
        election_id INT NOT NULL,
        user_role VARCHAR(30) NOT NULL,
        user_id INT NOT NULL,
        voted_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(election_id, user_role, user_id)
      )
    `);

    console.log('✅ Database initialization, departments & election criteria verified successfully.');
  } catch (err) {
    console.warn('⚠️ Database init check warning:', err.message);
  }
};

module.exports = initDb;
