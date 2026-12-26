const { Pool } = require('pg');
const path = require('path');
const bcrypt = require('bcrypt');
require('dotenv').config({ path: path.join(__dirname, '../.env') });

let rawConnectionString = process.env.DATABASE_URL;

const poolConfig = rawConnectionString
  ? {
      connectionString: rawConnectionString,
      ssl: { rejectUnauthorized: false },
      connectionTimeoutMillis: 5000,
      idleTimeoutMillis: 30000,
      max: 10,
    }
  : {
      user: process.env.DB_USER || 'postgres',
      host: process.env.DB_HOST || 'localhost',
      database: process.env.DB_NAME || 'postgres',
      password: process.env.DB_PASSWORD || 'postgres',
      port: parseInt(process.env.DB_PORT || '5432', 10),
    };

const pool = new Pool(poolConfig);

// In-Memory Database Store Fallback if PostgreSQL cloud service is offline
const memoryDb = {
  superadmins: [
    {
      id: 1,
      name: 'superadmin',
      email: 'superadmin@system.com',
      password_hash: '$2b$10$3n9g3sN00x0G/7.Xj3O68.d.tJ2cE6pXp80Z9k0w5n1Y0O.O0O0O0', // bcrypt superadmin123
    },
  ],
  admins: [],
  system_settings: [
    {
      id: 1,
      university_name: 'COMSATS University Islamabad',
      campus_name: 'Main Campus',
      logo_url: '/uploads/default-logo.png',
      registration_number_pattern: '^[A-Z]{2,4}-[0-9]{4}-[0-9]{3,5}$',
      support_email: 'support@campusvote.edu',
      emergency_phone: '+1 (555) 012-3456',
      min_candidate_cgpa: 3.0,
    },
  ],
  universities: [
    {
      id: 1,
      university_name: 'COMSATS University Islamabad',
      logo_url: '/uploads/default-logo.png',
    },
  ],
  faculties: [
    { id: 1, faculty_name: 'Department of Computer Science', university_id: 1 },
    { id: 2, faculty_name: 'Department of Software Engineering', university_id: 1 },
    { id: 3, faculty_name: 'Department of Electrical Engineering', university_id: 1 },
    { id: 4, faculty_name: 'Department of Business Administration', university_id: 1 },
  ],
  departments: [
    { id: 1, department_name: 'Department of Computer Science', department_code: 'CS', faculty_id: 1, university_id: 1 },
    { id: 2, department_name: 'Department of Software Engineering', department_code: 'SE', faculty_id: 2, university_id: 1 },
    { id: 3, department_name: 'Department of Electrical Engineering', department_code: 'EE', faculty_id: 3, university_id: 1 },
    { id: 4, department_name: 'Department of Business Administration', department_code: 'BA', faculty_id: 4, university_id: 1 },
  ],
  programs: [
    { id: 1, program_name: 'BS Computer Science', department_id: 1 },
    { id: 2, program_name: 'BS Artificial Intelligence', department_id: 1 },
    { id: 3, program_name: 'BS Cyber Security', department_id: 1 },
    { id: 4, program_name: 'BS Software Engineering', department_id: 2 },
    { id: 5, program_name: 'BS Electrical Engineering', department_id: 3 },
    { id: 6, program_name: 'BBA Business Administration', department_id: 4 },
  ],
  students: [],
  student_records: [
    {
      id: 1,
      university_id: 1,
      cnic: '3456787654567',
      registration_number: 'FA22BCS056',
      full_name: 'Abdullah',
      father_name: 'Muhammad Akram',
      dob: '2002-05-14',
      faculty_id: 1,
      faculty_name: 'Department of Computer Science',
      department_id: 1,
      department_name: 'Department of Computer Science',
      program_id: 1,
      program_name: 'BS Computer Science',
    },
    {
      id: 2,
      university_id: 1,
      cnic: '34567-8765456-7',
      registration_number: 'FA22-BCS-056',
      full_name: 'Abdullah',
      father_name: 'Muhammad Akram',
      dob: '2002-05-14',
      faculty_id: 1,
      faculty_name: 'Department of Computer Science',
      department_id: 1,
      department_name: 'Department of Computer Science',
      program_id: 1,
      program_name: 'BS Computer Science',
    },
    {
      id: 3,
      university_id: 1,
      cnic: '35202-1234567-1',
      registration_number: 'FA21-BCS-042',
      full_name: 'Hamza Ahmed',
      father_name: 'Ahmed Hassan',
      dob: '2001-08-20',
      faculty_id: 1,
      faculty_name: 'Department of Computer Science',
      department_id: 1,
      department_name: 'Department of Computer Science',
      program_id: 1,
      program_name: 'BS Computer Science',
    },
  ],
  elections: [],
  candidates: [],
  votes: [],
  ballot_participation: [],
  otp_verifications: [],
  vote_lockouts: [],
};

const fs = require('fs');
const DB_FILE_PATH = path.join(__dirname, '../data/persistent_db.json');

let lastLoadedMtime = 0;

const persistToDisk = () => {
  try {
    const dir = path.dirname(DB_FILE_PATH);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const tmpPath = `${DB_FILE_PATH}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(memoryDb, null, 2), 'utf8');
    fs.renameSync(tmpPath, DB_FILE_PATH);
    lastLoadedMtime = fs.statSync(DB_FILE_PATH).mtimeMs;
  } catch (err) {
    console.warn('Persistent DB write warning:', err.message);
  }
};

const loadFromDisk = () => {
  try {
    if (fs.existsSync(DB_FILE_PATH)) {
      const stat = fs.statSync(DB_FILE_PATH);
      const content = fs.readFileSync(DB_FILE_PATH, 'utf8');
      const loaded = JSON.parse(content);
      Object.assign(memoryDb, loaded);
      lastLoadedMtime = stat.mtimeMs;
      console.log('✅ Persistent Database loaded from disk:', {
        students: memoryDb.students?.length || 0,
        candidates: memoryDb.candidates?.length || 0,
        admins: memoryDb.admins?.length || 0,
        elections: memoryDb.elections?.length || 0,
      });
    } else {
      persistToDisk();
    }
  } catch (err) {
    console.warn('Persistent DB load error:', err.message);
  }
};

const syncFromDiskIfNeeded = () => {
  try {
    if (fs.existsSync(DB_FILE_PATH)) {
      const stat = fs.statSync(DB_FILE_PATH);
      if (stat.mtimeMs > lastLoadedMtime) {
        const content = fs.readFileSync(DB_FILE_PATH, 'utf8');
        const loaded = JSON.parse(content);
        Object.assign(memoryDb, loaded);
        lastLoadedMtime = stat.mtimeMs;
      }
    }
  } catch (err) {
    console.warn('Persistent DB sync warning:', err.message);
  }
};

// Auto-load persistent database from disk on startup
loadFromDisk();

// Initialize synchronous bcrypt hash for fallback
(async () => {
  try {
    if (memoryDb.superadmins && memoryDb.superadmins[0] && !memoryDb.superadmins[0].password_hash) {
      const hashSuper = await bcrypt.hash('superadmin123', 10);
      memoryDb.superadmins[0].password_hash = hashSuper;
    }
  } catch (e) {}
})();

let isDbConnected = false;

pool.on('connect', () => {
  isDbConnected = true;
});

pool.on('error', (err) => {
  isDbConnected = false;
});

const handleMemoryQuery = (queryStr, text, params) => {
  syncFromDiskIfNeeded();

  // 1. SELECT COUNT
  if (queryStr.startsWith('select count(*)')) {
    if (queryStr.includes('from superadmins')) return { rows: [{ count: (memoryDb.superadmins || []).length }] };
    if (queryStr.includes('from universities')) return { rows: [{ count: (memoryDb.universities || []).length }] };
    if (queryStr.includes('from admins')) return { rows: [{ count: (memoryDb.admins || []).length }] };
    if (queryStr.includes('from students')) return { rows: [{ count: (memoryDb.students || []).length }] };
    if (queryStr.includes('from voters')) return { rows: [{ count: (memoryDb.voters || []).length }] };
    if (queryStr.includes('from elections')) return { rows: [{ count: (memoryDb.elections || []).length }] };
    if (queryStr.includes('from system_settings')) return { rows: [{ count: (memoryDb.system_settings || []).length }] };
    if (queryStr.includes('from departments')) return { rows: [{ count: (memoryDb.departments || []).length }] };
    if (queryStr.includes('from faculties')) return { rows: [{ count: (memoryDb.faculties || []).length }] };
    if (queryStr.includes('from programs')) return { rows: [{ count: (memoryDb.programs || []).length }] };
    if (queryStr.includes('from candidates')) return { rows: [{ count: (memoryDb.candidates || []).length }] };
    if (queryStr.includes('from votes')) return { rows: [{ count: (memoryDb.votes || []).length }] };
    if (queryStr.includes('from student_records')) return { rows: [{ count: (memoryDb.student_records || []).length }] };
    return { rows: [{ count: 0 }] };
  }

    // 2. SELECT FROM superadmins
    if (queryStr.includes('from superadmins')) {
      const match = memoryDb.superadmins.find((s) => {
        if (!params || params.length === 0) return true;
        const val = (params[0] || '').toString().toLowerCase();
        return s.email.toLowerCase() === val || s.name.toLowerCase() === val;
      });
      return { rows: match ? [match] : [] };
    }

    // 3. SELECT FROM admins
    if (queryStr.includes('from admins')) {
      if (params && params.length > 0) {
        const val = (params[0] || '').toString().toLowerCase();
        const match = memoryDb.admins.find(
          (a) =>
            (a.id && a.id.toString() === val) ||
            a.email.toLowerCase() === val ||
            a.name.toLowerCase() === val
        );
        if (match) {
          const enrichedAdmin = {
            ...match,
            can_approve_candidates: Boolean(match.can_approve_candidates),
            can_approve_students: Boolean(match.can_approve_students),
            can_view_candidates: Boolean(match.can_view_candidates),
            can_view_students: Boolean(match.can_view_students),
            can_view_results: Boolean(match.can_view_results),
            can_submit_results: Boolean(match.can_submit_results),
            can_extend_voting_time: Boolean(match.can_extend_voting_time),
          };
          return { rows: [enrichedAdmin] };
        }
        return { rows: [] };
      }
      return { rows: memoryDb.admins };
    }

    // 4. SELECT FROM system_settings
    if (queryStr.includes('from system_settings')) {
      return { rows: memoryDb.system_settings };
    }

    // 4b. SELECT FROM student_records (returns [] on mismatch — never leaks all rows!)
    if (queryStr.includes('from student_records')) {
      if (params && params.length >= 3) {
        const cnicVal = (params[1] || '').toString().trim().replace(/-/g, '');
        const regVal = (params[2] || '').toString().trim().replace(/-/g, '');
        const match = (memoryDb.student_records || []).find((sr) => {
          const uniOk = !params[0] || String(sr.university_id) === String(params[0]);
          const srCnic = String(sr.cnic || '').replace(/-/g, '');
          const srReg = String(sr.registration_number || '').replace(/-/g, '');
          return uniOk && srCnic === cnicVal && srReg === regVal;
        });
        return { rows: match ? [match] : [] };
      }
      return { rows: memoryDb.student_records || [] };
    }

    // 4c. DELETE FROM students / voters (honors WHERE id = $1!)
    if (queryStr.startsWith('delete from students')) {
      if (queryStr.includes('where id = $1') && params && params.length > 0) {
        const before = memoryDb.students || [];
        const removed = before.filter((s) => s.id == params[0]);
        memoryDb.students = before.filter((s) => s.id != params[0]);
        return { rows: removed.map((s) => ({ id: s.id })) };
      }
      memoryDb.students = [];
      return { rows: [] };
    }
    if (queryStr.startsWith('delete from voters')) {
      if (queryStr.includes('where id = $1') && params && params.length > 0) {
        const before = memoryDb.voters || [];
        const removed = before.filter((s) => s.id == params[0]);
        memoryDb.voters = before.filter((s) => s.id != params[0]);
        return { rows: removed.map((s) => ({ id: s.id })) };
      }
      memoryDb.voters = [];
      return { rows: [] };
    }

    // DELETE FROM departments (SAFE: NEVER touches faculties!)
    if (queryStr.startsWith('delete from departments')) {
      const id = params[0];
      const before = memoryDb.departments || [];
      const removed = before.filter((d) => d.id == id);
      memoryDb.departments = before.filter((d) => d.id != id);
      if (memoryDb.programs) {
        memoryDb.programs = memoryDb.programs.filter((p) => p.department_id != id);
      }
      return { rows: removed.map((d) => ({ id: d.id })) };
    }

    // DELETE FROM programs
    if (queryStr.startsWith('delete from programs')) {
      const id = params[0];
      const before = memoryDb.programs || [];
      if (queryStr.includes('where department_id')) {
        const removed = before.filter((p) => p.department_id == id);
        memoryDb.programs = before.filter((p) => p.department_id != id);
        return { rows: removed.map((p) => ({ id: p.id })) };
      }
      const removed = before.filter((p) => p.id == id);
      memoryDb.programs = before.filter((p) => p.id != id);
      return { rows: removed.map((p) => ({ id: p.id })) };
    }

    // DELETE FROM faculties
    if (queryStr.startsWith('delete from faculties')) {
      const id = params[0];
      const before = memoryDb.faculties || [];
      const removed = before.filter((f) => f.id == id);
      memoryDb.faculties = before.filter((f) => f.id != id);
      return { rows: removed.map((f) => ({ id: f.id })) };
    }

    // UPDATE faculties / departments / programs
    if (queryStr.startsWith('update faculties')) {
      const f = (memoryDb.faculties || []).find((item) => item.id == params[1]);
      if (f) { f.faculty_name = params[0]; return { rows: [f] }; }
      return { rows: [] };
    }
    if (queryStr.startsWith('update departments')) {
      const d = (memoryDb.departments || []).find((item) => item.id == params[1]);
      if (d) { d.department_name = params[0]; return { rows: [d] }; }
      return { rows: [] };
    }
    if (queryStr.startsWith('update programs')) {
      const p = (memoryDb.programs || []).find((item) => item.id == params[1]);
      if (p) { p.program_name = params[0]; return { rows: [p] }; }
      return { rows: [] };
    }

    // universities CRUD fallback
    if (queryStr.includes('from universities')) {
      const list = memoryDb.universities || [];
      if (queryStr.includes('where id = $1') && params && params.length > 0) {
        return { rows: list.filter((u) => u.id == params[0]) };
      }
      return { rows: list };
    }
    if (queryStr.startsWith('insert into universities')) {
      if (!memoryDb.universities) memoryDb.universities = [];
      const nextId = memoryDb.universities.reduce((max, u) => Math.max(max, Number(u.id) || 0), 0) + 1;
      const newUni = {
        id: nextId,
        university_name: params[0],
        logo_url: params[1] || null,
        registration_number_pattern: params[2] || '^[A-Z]{2,4}-[0-9]{4}-[0-9]{3,5}$',
        created_at: new Date().toISOString(),
      };
      memoryDb.universities.push(newUni);
      return { rows: [newUni] };
    }
    if (queryStr.startsWith('update universities')) {
      const u = (memoryDb.universities || []).find((item) => item.id == params[3]);
      if (u) {
        if (params[0]) u.university_name = params[0];
        if (params[1]) u.registration_number_pattern = params[1];
        if (params[2]) u.logo_url = params[2];
        u.updated_at = new Date().toISOString();
        return { rows: [u] };
      }
      return { rows: [] };
    }
    if (queryStr.startsWith('delete from universities')) {
      const before = memoryDb.universities || [];
      const removed = before.filter((u) => u.id == params[0]);
      memoryDb.universities = before.filter((u) => u.id != params[0]);
      return { rows: removed.map((u) => ({ id: u.id })) };
    }

    // INSERT INTO faculties
    if (queryStr.startsWith('insert into faculties')) {
      const name = params[0] || 'New Faculty';
      const uniId = params[1] || 1;
      const newFac = {
        id: (memoryDb.faculties || []).length + 1,
        faculty_name: name,
        university_id: uniId,
        created_at: new Date().toISOString(),
      };
      if (!memoryDb.faculties) memoryDb.faculties = [];
      memoryDb.faculties.push(newFac);
      return { rows: [newFac] };
    }

    // INSERT INTO departments
    if (queryStr.startsWith('insert into departments')) {
      const name = params[0] || 'New Department';
      const code = typeof params[1] === 'string' ? params[1] : (typeof params[2] === 'string' ? params[2] : name.substring(0, 4).toUpperCase());
      const facId = typeof params[1] === 'number' ? params[1] : (typeof params[2] === 'number' ? params[2] : (typeof params[3] === 'number' ? params[3] : 1));
      const newDept = {
        id: (memoryDb.departments || []).length + 1,
        department_name: name,
        department_code: code,
        faculty_id: facId,
        university_id: 1,
        created_at: new Date().toISOString(),
      };
      if (!memoryDb.departments) memoryDb.departments = [];
      memoryDb.departments.push(newDept);
      if (!memoryDb.faculties) memoryDb.faculties = [];
      if (!memoryDb.faculties.some((f) => f.id == newDept.id)) {
        memoryDb.faculties.push({ id: newDept.id, faculty_name: name, university_id: 1 });
      }
      return { rows: [newDept] };
    }

    // INSERT INTO programs
    if (queryStr.startsWith('insert into programs')) {
      const pName = params[0] || 'New Program';
      const dId = parseInt(params[1], 10) || 1;
      const newProg = {
        id: (memoryDb.programs || []).length + 100,
        program_name: pName,
        department_id: dId,
        created_at: new Date().toISOString(),
      };
      if (!memoryDb.programs) memoryDb.programs = [];
      memoryDb.programs.push(newProg);
      return { rows: [newProg] };
    }

    // SELECT FROM faculties
    if (queryStr.includes('from faculties')) {
      if (queryStr.includes('where university_id = $1') && params && params.length > 0) {
        return { rows: (memoryDb.faculties || []).filter((f) => f.university_id == params[0]) };
      }
      return { rows: memoryDb.faculties || [] };
    }

    // SELECT FROM departments
    if (queryStr.includes('from departments')) {
      if (queryStr.includes('where faculty_id')) {
        const facId = params[0];
        return { rows: (memoryDb.departments || []).filter((d) => d.faculty_id == facId) };
      }
      return { rows: memoryDb.departments || [] };
    }

    // SELECT FROM programs
    if (queryStr.includes('from programs')) {
      if (queryStr.includes('where department_id')) {
        const deptId = params[0];
        return { rows: (memoryDb.programs || []).filter((p) => p.department_id == deptId) };
      }
      return { rows: memoryDb.programs || [] };
    }

    // INSERT INTO students
    if (queryStr.startsWith('insert into students')) {
      const newStudent = {
        id: (memoryDb.students || []).length + 1,
        full_name: params[0] || 'Student User',
        father_name: params[1] || null,
        cnic: params[2] || '',
        registration_number: params[3] || '',
        mobile_number: params[4] || null,
        user_role: params[5] || 'voter',
        university_id: params[6] || 1,
        faculty_id: params[7] || 1,
        department_id: params[8] || 1,
        program_id: params[9] || null,
        batch: params[10] || null,
        semester: params[11] || null,
        cgpa: params[12] || null,
        email: params[13] || '',
        password_hash: params[14] || '',
        face_encoding: params[15] || null,
        profile_image_url: params[16] || null,
        party_name: params[17] || null,
        symbol_url: params[18] || null,
        manifesto: params[19] || null,
        status: 'active',
        created_at: new Date().toISOString(),
      };
      if (!memoryDb.students) memoryDb.students = [];
      memoryDb.students.unshift(newStudent);

      // If candidate, also create candidate application record in candidates memoryDb
      if (newStudent.user_role === 'candidate') {
        if (!memoryDb.candidates) memoryDb.candidates = [];
        const cand = {
          id: memoryDb.candidates.length + 1,
          name: newStudent.full_name,
          party: newStudent.party_name || 'Independent',
          manifesto: newStudent.manifesto || '',
          photo_url: newStudent.profile_image_url || null,
          symbol_image_url: newStudent.symbol_url || null,
          faculty_id: newStudent.faculty_id || 1,
          department_id: newStudent.department_id || 1,
          program_id: newStudent.program_id || null,
          election_id: 1,
          status: 'pending',
          created_at: new Date().toISOString(),
        };
        if (!memoryDb.candidates.some((c) => c.name === cand.name)) {
          memoryDb.candidates.unshift(cand);
        }
      }

      return { rows: [newStudent] };
    }

    // INSERT INTO voters
    if (queryStr.startsWith('insert into voters')) {
      const newVoter = {
        id: (memoryDb.voters || []).length + 1,
        full_name: params[0] || 'Voter User',
        father_name: params[1] || null,
        cnic: params[2] || '',
        registration_number: params[3] || '',
        mobile_number: params[4] || null,
        email: params[5] || '',
        password_hash: params[6] || '',
        university_id: params[7] || 1,
        faculty_id: params[8] || 1,
        department_id: params[9] || 1,
        program_id: params[10] || null,
        batch: params[11] || null,
        semester: params[12] || null,
        cgpa: params[13] || null,
        face_encoding: params[14] || null,
        profile_image_url: params[15] || null,
        status: 'active',
        has_voted: false,
        created_at: new Date().toISOString(),
      };
      if (!memoryDb.voters) memoryDb.voters = [];
      memoryDb.voters.unshift(newVoter);
      return { rows: [newVoter] };
    }

    // UPDATE voters
    if (queryStr.startsWith('update voters')) {
      if (queryStr.includes('set password_hash = $1')) {
        if (queryStr.includes('where lower(email) = $2')) {
          const email = String(params[1] || '').toLowerCase();
          const matched = (memoryDb.voters || []).filter((s) => (s.email || '').toLowerCase() === email);
          matched.forEach((s) => { s.password_hash = params[0]; });
          return { rows: matched };
        }
        const v = (memoryDb.voters || []).find((s) => s.id == params[1]);
        if (v) { v.password_hash = params[0]; return { rows: [v] }; }
        return { rows: [] };
      }
      if (queryStr.includes('set has_voted')) {
        const id = params[0];
        const email = params[1] || '';
        const v = (memoryDb.voters || []).find((s) => s.id == id || (email && s.email === email));
        if (v) {
          v.has_voted = true;
          return { rows: [v] };
        }
        return { rows: [] };
      }
      const statusVal = params[0];
      const voterId = params[1];
      const v = (memoryDb.voters || []).find((s) => s.id == voterId);
      if (v) {
        v.status = statusVal;
        return { rows: [v] };
      }
      return { rows: [] };
    }

    // INSERT INTO candidates
    if (queryStr.startsWith('insert into candidates')) {
      const newCand = {
        id: (memoryDb.candidates || []).length + 1,
        name: params[0],
        party: params[1],
        slogan: params[2] || '',
        motto: params[3] || '',
        manifesto: params[4] || params[2] || '',
        bio: params[5] || params[3] || '',
        experience: params[6] || params[4] || '',
        photo_url: params[6] || params[3] || null,
        symbol_image_url: params[7] || params[4] || null,
        faculty_id: params[8] || params[5] || 1,
        department_id: params[9] || params[6] || 1,
        program_id: params[10] || params[7] || null,
        election_id: params[11] || params[8] || 1,
        status: params[12] || 'pending',
        created_at: new Date().toISOString(),
      };
      if (!memoryDb.candidates) memoryDb.candidates = [];
      memoryDb.candidates.unshift(newCand);
      return { rows: [newCand] };
    }

    // UPDATE candidates
    if (queryStr.startsWith('update candidates')) {
      if (queryStr.includes('set password_hash = $1') && queryStr.includes('where lower(email) = $2')) {
        const email = String(params[1] || '').toLowerCase();
        const matched = (memoryDb.candidates || []).filter((c) => (c.email || '').toLowerCase() === email);
        matched.forEach((c) => { c.password_hash = params[0]; });
        return { rows: matched };
      }
      const id = params[params.length - 1];
      const cand = (memoryDb.candidates || []).find((c) => c.id == id);
      if (cand) {
        if (queryStr.includes('set status')) {
          cand.status = params[0];
        } else {
          if (params[0] !== null && params[0] !== undefined) cand.party = params[0];
          if (params[1] !== null && params[1] !== undefined) cand.slogan = params[1];
          if (params[2] !== null && params[2] !== undefined) cand.motto = params[2];
          if (params[3] !== null && params[3] !== undefined) cand.manifesto = params[3];
          if (params[4] !== null && params[4] !== undefined) cand.bio = params[4];
          if (params[5] !== null && params[5] !== undefined) cand.experience = params[5];
          if (params[6] !== null && params[6] !== undefined) cand.photo_url = params[6];
          if (params[7] !== null && params[7] !== undefined) cand.symbol_image_url = params[7];
          cand.status = 'pending';
        }
        return { rows: [cand] };
      }
      return { rows: [] };
    }

    // 7. SELECT FROM students
    if (queryStr.includes('from students')) {
      let resultRows = memoryDb.students || [];

      // Filter by user_role
      if (queryStr.includes("user_role = 'candidate'") || (params && params.includes('candidate'))) {
        resultRows = resultRows.filter((s) => s.user_role === 'candidate');
      } else if (queryStr.includes("user_role = 'voter'") || queryStr.includes("user_role is null") || (params && params.includes('voter'))) {
        resultRows = resultRows.filter((s) => s.user_role === 'voter' || !s.user_role);
      }

      if (params && params.length > 0) {
        if (params.length > 1 && (queryStr.includes('cnic') || queryStr.includes('registration_number'))) {
          const uniId = params[0];
          const searchVals = params.slice(1).map((p) => (p || '').toString().toLowerCase().trim().replace(/-/g, ''));
          const matches = resultRows.filter((s) => {
            const sCnic = (s.cnic || '').toString().toLowerCase().replace(/-/g, '');
            const sReg = (s.registration_number || '').toString().toLowerCase().replace(/-/g, '');
            const uniMatches = !uniId || s.university_id == uniId;
            const idMatches = searchVals.some((v) => v && (sCnic === v || sReg === v || sCnic.includes(v) || sReg.includes(v)));
            return uniMatches && idMatches;
          });
          resultRows = matches;
        } else {
          const val = (params[0] || '').toString().toLowerCase().trim();
          const matches = resultRows.filter((s) => {
            return (
              (s.email && s.email.toLowerCase() === val) ||
              (s.cnic && s.cnic.toLowerCase() === val) ||
              (s.registration_number && s.registration_number.toLowerCase() === val) ||
              (s.id && s.id.toString() === val)
            );
          });
          resultRows = matches;
        }
      }
      const enriched = resultRows.map((s) => ({
        ...s,
        university_name: s.university_name || 'COMSATS University Islamabad',
        faculty_name: s.faculty_name || 'Department of Computer Science',
        department_name: s.department_name || 'Department of Computer Science',
        program_name: s.program_name || 'BS Computer Science',
        father_name: s.father_name || null,
        mobile_number: s.mobile_number || null,
        profile_image_url: s.profile_image_url || s.photo_url || null,
        photo_url: s.profile_image_url || s.photo_url || null,
      }));
      return { rows: enriched };
    }

    // 7b. SELECT FROM voters
    if (queryStr.includes('from voters')) {
      let resultRows = memoryDb.voters || [];
      if (params && params.length > 0) {
        if (params.length > 1 && (queryStr.includes('cnic') || queryStr.includes('registration_number'))) {
          const uniId = params[0];
          const searchVals = params.slice(1).map((p) => (p || '').toString().toLowerCase().trim().replace(/-/g, ''));
          const matches = resultRows.filter((s) => {
            const sCnic = (s.cnic || '').toString().toLowerCase().replace(/-/g, '');
            const sReg = (s.registration_number || '').toString().toLowerCase().replace(/-/g, '');
            const uniMatches = !uniId || s.university_id == uniId;
            const idMatches = searchVals.some((v) => v && (sCnic === v || sReg === v || sCnic.includes(v) || sReg.includes(v)));
            return uniMatches && idMatches;
          });
          resultRows = matches;
        } else {
          const val = (params[0] || '').toString().toLowerCase().trim();
          const matches = resultRows.filter((s) => {
            return (
              (s.email && s.email.toLowerCase() === val) ||
              (s.cnic && s.cnic.toLowerCase() === val) ||
              (s.registration_number && s.registration_number.toLowerCase() === val) ||
              (s.id && s.id.toString() === val)
            );
          });
          resultRows = matches;
        }
      }
      const enriched = resultRows.map((s) => ({
        ...s,
        university_name: s.university_name || 'COMSATS University Islamabad',
        faculty_name: s.faculty_name || 'Department of Computer Science',
        department_name: s.department_name || 'Department of Computer Science',
        program_name: s.program_name || 'BS Computer Science',
        father_name: s.father_name || null,
        mobile_number: s.mobile_number || null,
        profile_image_url: s.profile_image_url || null,
      }));
      return { rows: enriched };
    }

    // 8. INSERT INTO admins
    if (queryStr.startsWith('insert into admins')) {
      const newAdmin = {
        id: memoryDb.admins.length + 1,
        name: params[0] || 'Admin',
        email: params[1] || 'admin@university.edu',
        password_hash: params[2],
        level: params[3] || 'university',
        university_id: params[4] || 1,
        status: 'active',
        created_at: new Date().toISOString(),
      };
      memoryDb.admins.unshift(newAdmin);
      return { rows: [newAdmin] };
    }

    // 6. UPDATE admins (password_hash or status)
    if (queryStr.startsWith('update admins set status = $1')) {
      const admin = (memoryDb.admins || []).find((a) => a.id == params[1]);
      if (admin) {
        admin.status = params[0];
        return { rows: [{ id: admin.id, name: admin.name, email: admin.email, status: admin.status }] };
      }
      return { rows: [] };
    }
    if (queryStr.startsWith('update admins set password_hash')) {
      if (queryStr.includes('where lower(email) = $2')) {
        const email = String(params[1] || '').toLowerCase();
        const matched = (memoryDb.admins || []).filter((a) => (a.email || '').toLowerCase() === email);
        matched.forEach((a) => { a.password_hash = params[0]; });
        return { rows: matched };
      }
      const id = params[1];
      const admin = memoryDb.admins.find((a) => a.id == id);
      if (admin) {
        admin.password_hash = params[0];
        return { rows: [admin] };
      }
      return { rows: [] };
    }

    // 7. UPDATE system_settings
    if (queryStr.startsWith('update system_settings') || queryStr.startsWith('insert into system_settings')) {
      if (params[0]) memoryDb.system_settings[0].university_name = params[0];
      if (params[1]) memoryDb.system_settings[0].campus_name = params[1];
      if (params[2]) memoryDb.system_settings[0].logo_url = params[2];
      if (params[3]) memoryDb.system_settings[0].registration_number_pattern = params[3];
      return { rows: memoryDb.system_settings };
    }

    // 8. INSERT INTO elections
    if (queryStr.startsWith('insert into elections')) {
      const newElec = {
        id: (memoryDb.elections || []).length + 1,
        title: params[0],
        position_title: params[1],
        total_seats: params[2] || 20,
        university_id: params[3],
        scope: params[4],
        scope_type: params[5],
        department_id: params[6],
        min_semester: params[7],
        min_cgpa_criteria: params[8],
        terms_and_conditions: params[9],
        candidate_apply_start: params[10],
        candidate_apply_end: params[11],
        voter_register_start: params[12],
        voter_register_end: params[13],
        voting_start: params[14],
        voting_end: params[15],
        status: 'upcoming',
        created_at: new Date().toISOString(),
      };
      if (!memoryDb.elections) memoryDb.elections = [];
      memoryDb.elections.unshift(newElec);
      return { rows: [newElec] };
    }

    // 8b. UPDATE elections
    if (queryStr.startsWith('update elections')) {
      if (queryStr.includes("set status = 'closed'") && queryStr.includes("where status = 'active'")) {
        const cutoff = new Date(params[0]).getTime();
        const closed = [];
        (memoryDb.elections || []).forEach((e) => {
          if (e.status === 'active' && e.voting_end && new Date(e.voting_end).getTime() <= cutoff) {
            e.status = 'closed';
            e.updated_at = new Date().toISOString();
            closed.push({ id: e.id, title: e.title });
          }
        });
        return { rows: closed, rowCount: closed.length };
      }
      if (queryStr.includes("set status = 'active'") && queryStr.includes("where status = 'upcoming'")) {
        const nowMs = new Date(params[0]).getTime();
        const activated = [];
        (memoryDb.elections || []).forEach((e) => {
          if (
            e.status === 'upcoming' &&
            e.voting_start &&
            e.voting_end &&
            new Date(e.voting_start).getTime() <= nowMs &&
            new Date(e.voting_end).getTime() > nowMs
          ) {
            e.status = 'active';
            e.updated_at = new Date().toISOString();
            activated.push({ id: e.id, title: e.title });
          }
        });
        return { rows: activated, rowCount: activated.length };
      }
      if (queryStr.includes("set status = 'closed'") && queryStr.includes("status = 'upcoming'")) {
        const nowMs = new Date(params[0]).getTime();
        const closed = [];
        (memoryDb.elections || []).forEach((e) => {
          if (
            (e.status === 'active' || e.status === 'upcoming') &&
            e.voting_end &&
            new Date(e.voting_end).getTime() <= nowMs
          ) {
            e.status = 'closed';
            e.updated_at = new Date().toISOString();
            closed.push({ id: e.id, title: e.title });
          }
        });
        return { rows: closed, rowCount: closed.length };
      }

      const id = params[params.length - 1];
      const elec = (memoryDb.elections || []).find((e) => e.id == id);
      if (!elec) return { rows: [], rowCount: 0 };

      if (queryStr.includes('set results_submitted = true')) {
        elec.results_submitted = true;
        elec.updated_at = new Date().toISOString();
        return { rows: [elec], rowCount: 1 };
      }
      if (queryStr.includes('set voting_end = $1')) {
        elec.voting_end = params[0];
        if (elec.status !== 'closed' && new Date(params[0]).getTime() > Date.now() && elec.voting_start && new Date(elec.voting_start).getTime() <= Date.now()) {
          elec.status = 'active';
        }
        elec.updated_at = new Date().toISOString();
        return { rows: [elec], rowCount: 1 };
      }

      if (params[0]) elec.title = params[0];
      if (params[1]) elec.position_title = params[1];
      if (params[2]) elec.total_seats = params[2];
      if (params[3]) elec.min_cgpa_criteria = params[3];
      if (params[4]) elec.min_semester = params[4];
      if (params[5]) elec.terms_and_conditions = params[5];
      if (params[6]) elec.candidate_apply_start = params[6];
      if (params[7]) elec.candidate_apply_end = params[7];
      if (params[8]) elec.voter_register_start = params[8];
      if (params[9]) elec.voter_register_end = params[9];
      if (params[10]) elec.voting_start = params[10];
      if (params[11]) elec.voting_end = params[11];
      return { rows: [elec], rowCount: 1 };
    }

    // 9. SELECT FROM elections
    if (queryStr.includes('from elections')) {
      const rows = memoryDb.elections || [];
      if (queryStr.includes('where id = $1') || queryStr.includes('where e.id = $1')) {
        return { rows: rows.filter((e) => e.id == params[0]) };
      }
      return { rows };
    }

    // 9a. INSERT INTO candidates
    if (queryStr.startsWith('insert into candidates')) {
      if (!memoryDb.candidates) memoryDb.candidates = [];
      const newCand = {
        id: memoryDb.candidates.length + 1,
        name: params[0],
        party: params[1],
        slogan: params[2],
        motto: params[3],
        manifesto: params[4],
        bio: params[5],
        experience: params[6],
        photo_url: params[7],
        symbol_image_url: params[8],
        faculty_id: params[9] || 1,
        department_id: params[10] || 1,
        program_id: params[11] || null,
        election_id: params[12] || 1,
        status: 'pending',
        email: params[13] || null,
        registration_number: params[14] || null,
        cnic: params[15] || null,
        created_at: new Date().toISOString(),
      };
      memoryDb.candidates.push(newCand);
      return { rows: [newCand] };
    }

    // 9b. UPDATE candidates
    if (queryStr.startsWith('update candidates')) {
      const id = params[params.length - 1];
      const cand = (memoryDb.candidates || []).find((c) => c.id == id);
      if (cand) {
        if (queryStr.includes('reupload_requested')) {
          cand.status = 'reupload_requested';
          cand.party = null;
          cand.slogan = null;
          cand.motto = null;
          cand.manifesto = null;
          cand.bio = null;
          cand.experience = null;
          cand.photo_url = null;
          cand.symbol_image_url = null;
        } else {
          cand.status = params[0] || cand.status;
          cand.rejection_reason = params[1] || null;
        }
        return { rows: [cand] };
      }
      return { rows: [] };
    }

    // 10. SELECT FROM candidates
    if (queryStr.includes('from candidates')) {
      let rows = [...(memoryDb.candidates || [])];
      if (queryStr.includes("status = 'approved'") || (params && params.includes('approved'))) {
        rows = rows.filter((c) => c.status === 'approved');
      } else if (queryStr.includes("status = 'pending'") || (params && params.includes('pending'))) {
        rows = rows.filter((c) => c.status === 'pending');
      } else if (queryStr.includes("status = 'rejected'") || (params && params.includes('rejected'))) {
        rows = rows.filter((c) => c.status === 'rejected');
      }

      if ((queryStr.includes('where id = $1 and election_id = $2') || queryStr.includes('where c.id = $1 and c.election_id = $2')) && params && params.length >= 2) {
        rows = rows.filter((c) => c.id == params[0] && c.election_id == params[1]);
      } else if ((queryStr.includes('where c.id = $1 and lower(c.email) = $2') || queryStr.includes('where id = $1 and lower(email) = $2')) && params && params.length >= 2) {
        const emailNeedle = String(params[1] || '').toLowerCase().trim();
        rows = rows.filter((c) => c.id == params[0] && (c.email || '').toLowerCase() === emailNeedle);
      } else if (queryStr.includes('election_id = $') || queryStr.includes('c.election_id = $')) {
        const elecId = params[0] || params[1];
        if (elecId) rows = rows.filter((c) => c.election_id == elecId);
      } else if ((queryStr.includes('where id = $1') || queryStr.includes('where c.id = $1')) && params && params.length > 0) {
        rows = rows.filter((c) => c.id == params[0]);
      }

      if (queryStr.includes('name ilike') && params && params.length > 0) {
        const searchName = (params[0] || '').toString().replace(/%/g, '').toLowerCase().trim();
        rows = rows.filter((c) => (c.name || '').toLowerCase().includes(searchName));
      } else if (
        (queryStr.includes('lower(c.email) = $1') || queryStr.includes('lower(email) = $1')) &&
        params &&
        params.length > 0
      ) {
        const needle = String(params[0] || '').toLowerCase().trim();
        rows = rows.filter(
          (c) =>
            (c.email && c.email.toLowerCase() === needle) ||
            (c.cnic && c.cnic.toLowerCase() === needle) ||
            (c.registration_number && c.registration_number.toLowerCase() === needle)
        );
      }

      const enriched = rows.map((c) => ({
        ...c,
        election_title: (memoryDb.elections && memoryDb.elections.find((e) => e.id == c.election_id)?.title) || 'Fall 2026 General Election',
        position_title: (memoryDb.elections && memoryDb.elections.find((e) => e.id == c.election_id)?.position_title) || 'President',
        department_name: c.department_name || (memoryDb.departments && memoryDb.departments.find((d) => d.id == c.department_id)?.department_name) || 'Department of Computer Science',
      }));
      return { rows: enriched };
    }

    // 10b. INSERT INTO votes (anonymous: supports both 2-param anonymous and legacy 3-param inserts)
    if (queryStr.startsWith('insert into votes')) {
      if (!memoryDb.votes) memoryDb.votes = [];
      const nextId = memoryDb.votes.reduce((max, v) => Math.max(max, Number(v.id) || 0), 0) + 1;
      const newVote = {
        id: nextId,
        election_id: params[0],
        candidate_id: params[1],
        timestamp: new Date().toISOString(),
      };
      memoryDb.votes.push(newVote);
      return { rows: [newVote] };
    }

    // 10c. SELECT FROM votes
    if (queryStr.includes('from votes')) {
      let rows = memoryDb.votes || [];
      if (params && params.length >= 2) {
        rows = rows.filter((v) => v.election_id == params[0] && (v.voter_id == params[1] || v.student_id == params[1]));
      } else if (params && params.length === 1) {
        rows = rows.filter((v) => v.election_id == params[0] || v.voter_id == params[0] || v.student_id == params[0]);
      }
      return { rows };
    }

    // 10d. ballot_participation (per-election anonymous double-vote guard)
    if (queryStr.startsWith('insert into ballot_participation')) {
      if (!memoryDb.ballot_participation) memoryDb.ballot_participation = [];
      const exists = memoryDb.ballot_participation.find(
        (p) => p.election_id == params[0] && p.user_role === params[1] && p.user_id == params[2]
      );
      if (exists) return { rows: [] };
      const nextId = memoryDb.ballot_participation.reduce((max, p) => Math.max(max, Number(p.id) || 0), 0) + 1;
      const rec = {
        id: nextId,
        election_id: params[0],
        user_role: params[1],
        user_id: params[2],
        voted_at: params[3] || new Date().toISOString(),
      };
      memoryDb.ballot_participation.push(rec);
      return { rows: [rec] };
    }

    if (queryStr.includes('from ballot_participation')) {
      const match = (memoryDb.ballot_participation || []).find(
        (p) => p.election_id == params[0] && p.user_role === params[1] && p.user_id == params[2]
      );
      return { rows: match ? [match] : [] };
    }

    // 11. INSERT INTO election_schedule_logs
    if (queryStr.includes('insert into election_schedule_logs')) {
      if (!memoryDb.election_schedule_logs) memoryDb.election_schedule_logs = [];
      const newLog = {
        id: memoryDb.election_schedule_logs.length + 1,
        election_id: parseInt(params[0], 10),
        action_type: params[1] || 'INITIAL_SCHEDULE',
        voting_start: params[2],
        voting_end: params[3],
        created_at: new Date().toISOString(),
      };
      memoryDb.election_schedule_logs.unshift(newLog);
      return { rows: [newLog] };
    }

    // 12. SELECT FROM election_schedule_logs
    if (queryStr.includes('from election_schedule_logs')) {
      const elecId = params[0];
      const logs = (memoryDb.election_schedule_logs || []).filter(
        (l) => l.election_id == elecId
      );
      return { rows: logs };
    }

    // 13. otp_verifications fallback handlers
    if (queryStr.startsWith('delete from otp_verifications')) {
      if (!memoryDb.otp_verifications) memoryDb.otp_verifications = [];
      if (queryStr.includes('where purpose = $1 and identifier = $2')) {
        memoryDb.otp_verifications = memoryDb.otp_verifications.filter(
          (r) => !(r.purpose === params[0] && r.identifier === params[1])
        );
      } else if (queryStr.includes('where id = $1')) {
        memoryDb.otp_verifications = memoryDb.otp_verifications.filter((r) => r.id != params[0]);
      } else if (queryStr.includes('where expires_at < $1')) {
        const cutoff = new Date(params[0]).getTime();
        memoryDb.otp_verifications = memoryDb.otp_verifications.filter((r) => {
          const isExpired = new Date(r.expires_at).getTime() < cutoff;
          const isTokenExpired = !r.token_expires_at || new Date(r.token_expires_at).getTime() < cutoff;
          return !(isExpired && !r.used_at && !r.locked_at && isTokenExpired);
        });
      }
      return { rows: [] };
    }

    if (queryStr.startsWith('insert into otp_verifications')) {
      if (!memoryDb.otp_verifications) memoryDb.otp_verifications = [];
      const nextId = memoryDb.otp_verifications.reduce((max, r) => Math.max(max, Number(r.id) || 0), 0) + 1;
      const newRec = {
        id: nextId,
        purpose: params[0],
        identifier: params[1],
        email: params[2],
        election_id: params[3] ?? null,
        user_role: params[4] ?? null,
        user_id: params[5] ?? null,
        otp_hash: params[6],
        attempts: 0,
        max_attempts: params[7],
        expires_at: params[8],
        last_sent_at: params[9],
        verified_at: null,
        verification_token_hash: null,
        token_expires_at: null,
        face_verified: false,
        face_attempts: 0,
        used_at: null,
        locked_at: null,
        created_at: new Date().toISOString(),
      };
      memoryDb.otp_verifications.push(newRec);
      return { rows: [newRec] };
    }

    if (queryStr.includes('from otp_verifications')) {
      const list = (memoryDb.otp_verifications || [])
        .filter((r) => r.purpose === params[0] && r.identifier === params[1])
        .sort((a, b) => Number(b.id) - Number(a.id));
      return { rows: list.slice(0, 1) };
    }

    if (queryStr.startsWith('update otp_verifications')) {
      if (!memoryDb.otp_verifications) memoryDb.otp_verifications = [];
      if (queryStr.includes('set attempts = $1')) {
        const rec = memoryDb.otp_verifications.find((r) => r.id == params[2]);
        if (rec) {
          rec.attempts = params[0];
          rec.locked_at = params[1];
          return { rows: [rec] };
        }
        return { rows: [] };
      }
      if (queryStr.includes('set verified_at = $1')) {
        const rec = memoryDb.otp_verifications.find((r) => r.id == params[3]);
        if (rec) {
          rec.verified_at = params[0];
          rec.verification_token_hash = params[1];
          rec.token_expires_at = params[2];
          return { rows: [rec] };
        }
        return { rows: [] };
      }
      if (queryStr.includes('set face_verified = true')) {
        if (queryStr.includes('face_attempts = $1')) {
          const rec = memoryDb.otp_verifications.find((r) => r.id == params[1]);
          if (rec) {
            rec.face_verified = true;
            rec.face_attempts = params[0];
            return { rows: [rec] };
          }
          return { rows: [] };
        }
        const rec = memoryDb.otp_verifications.find((r) => r.id == params[0]);
        if (rec) {
          rec.face_verified = true;
          return { rows: [rec] };
        }
        return { rows: [] };
      }
      if (queryStr.includes('set face_attempts = $1')) {
        const rec = memoryDb.otp_verifications.find((r) => r.id == params[2]);
        if (rec) {
          rec.face_attempts = params[0];
          rec.locked_at = params[1];
          return { rows: [rec] };
        }
        return { rows: [] };
      }
      if (queryStr.includes('set used_at = $1')) {
        const rec = memoryDb.otp_verifications.find((r) => r.id == params[1] && !r.used_at);
        if (rec) {
          rec.used_at = params[0];
          return { rows: [{ id: rec.id }] };
        }
        return { rows: [] };
      }
      return { rows: [] };
    }

    // 14. vote_lockouts fallback handlers
    if (queryStr.startsWith('insert into vote_lockouts')) {
      if (!memoryDb.vote_lockouts) memoryDb.vote_lockouts = [];
      const existing = memoryDb.vote_lockouts.find(
        (l) => l.user_role === params[0] && l.user_id == params[1] && l.election_id == params[3]
      );
      if (existing) {
        return { rows: [] };
      }
      const nextId = memoryDb.vote_lockouts.reduce((max, l) => Math.max(max, Number(l.id) || 0), 0) + 1;
      const newLock = {
        id: nextId,
        user_role: params[0],
        user_id: params[1],
        email: params[2],
        election_id: params[3],
        reason: params[4],
        attempts_used: params[5] || 0,
        locked_at: params[6],
      };
      memoryDb.vote_lockouts.push(newLock);
      return { rows: [newLock] };
    }

    if (queryStr.includes('from vote_lockouts')) {
      const match = (memoryDb.vote_lockouts || []).find(
        (l) => l.user_role === params[0] && l.user_id == params[1] && l.election_id == params[2]
      );
      return { rows: match ? [match] : [] };
    }

    return { rows: [] };
};

const CONNECTION_ERROR_CODES = new Set([
  'ENOTFOUND',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ECONNRESET',
  'EAI_AGAIN',
  '57P01', // admin_shutdown
  '57P03', // cannot_connect_now
  '08001', // sqlclient_unable_to_establish_sqlconnection
  '08003', // connection_does_not_exist
  '08004', // sqlserver_rejected_establishment_of_sqlconnection
  '08006', // connection_failure
]);

const isConnectionError = (err) => {
  if (!err) return false;
  if (err.code && CONNECTION_ERROR_CODES.has(err.code)) return true;
  const msg = String(err.message || '').toLowerCase();
  return (
    msg.includes('connection timeout') ||
    msg.includes('timeout expired') ||
    msg.includes('connection terminated unexpectedly') ||
    msg.includes('failed to connect')
  );
};

const isJsonFallbackAllowed = () => {
  if (process.env.ALLOW_JSON_FALLBACK === 'false') return false;
  if (process.env.NODE_ENV === 'production' && process.env.ALLOW_JSON_FALLBACK !== 'true') {
    return false;
  }
  return true;
};

let lastDbError = null;

const safeQuery = async (text, params = []) => {
  try {
    const res = await pool.query(text, params);
    isDbConnected = true;
    lastDbError = null;
    return res;
  } catch (err) {
    lastDbError = { code: err.code || null, message: err.message, at: new Date().toISOString() };

    // NEVER swallow SQL syntax, missing column/table, unique/FK/CHECK constraint errors!
    if (!isConnectionError(err) || !isJsonFallbackAllowed()) {
      isDbConnected = isConnectionError(err) ? false : isDbConnected;
      console.error('❌ [DB QUERY ERROR]:', err.code || 'ERR', err.message, '| Query:', String(text).replace(/\s+/g, ' ').trim().substring(0, 140));
      throw err;
    }

    isDbConnected = false;
    console.warn('⚠️ [DB OFFLINE FALLBACK — local JSON]:', err.code || err.message, '| Query:', String(text).replace(/\s+/g, ' ').trim().substring(0, 100));
    const queryStr = text.trim().toLowerCase();
    const res = handleMemoryQuery(queryStr, text, params);
    if (
      queryStr.startsWith('insert') ||
      queryStr.startsWith('update') ||
      queryStr.startsWith('delete')
    ) {
      persistToDisk();
    }
    return res;
  }
};

module.exports = {
  query: safeQuery,
  pool,
  isConnectionError,
  getDbStatus: () => ({ connected: isDbConnected, fallback_allowed: isJsonFallbackAllowed(), last_error: lastDbError }),
};
