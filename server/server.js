const express = require('express');
const cors = require('cors');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });

const db = require('./config/db');
const initDb = require('./config/initDb');
const initAutoCloseElectionsJob = require('./utils/autoCloseElection');

// Import Routes
const authRoutes = require('./routes/authRoutes');
const studentRoutes = require('./routes/studentRoutes');
const adminRoutes = require('./routes/adminRoutes');
const superadminRoutes = require('./routes/superadminRoutes');
const universityRoutes = require('./routes/universityRoutes');
const academicStructureRoutes = require('./routes/academicStructureRoutes');
const candidateRoutes = require('./routes/candidateRoutes');
const electionRoutes = require('./routes/electionRoutes');
const voteRoutes = require('./routes/voteRoutes');
const mediaRoutes = require('./routes/mediaRoutes');

const app = express();
const PORT = process.env.PORT || 5000;

// Enable CORS and JSON body parsing (10mb allows base64 face capture photos during registration)
app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Serve static uploads folder (candidate photos, symbols, logos, profile pics)
app.use('/uploads', (req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  next();
}, express.static(path.join(__dirname, 'uploads')));

// Register API Routes
app.use('/api/auth', authRoutes);
app.use('/api/students', studentRoutes);
app.use('/api/admins', adminRoutes);
app.use('/api/superadmin', superadminRoutes);
app.use('/api/universities', universityRoutes);
app.use('/api/academic-structure', academicStructureRoutes);
app.use('/api/candidates', candidateRoutes);
app.use('/api/elections', electionRoutes);
app.use('/api/votes', voteRoutes);
app.use('/api/media', mediaRoutes);

// Root landing endpoint
app.get('/', (req, res) => {
  res.status(200).json({
    status: 'success',
    message: 'University Student E-Election System Backend API is live and running!',
    endpoints: {
      health: '/api/health',
      auth: '/api/auth',
      elections: '/api/elections',
      candidates: '/api/candidates',
      students: '/api/students'
    }
  });
});

// Health check endpoint (reports REAL PostgreSQL status instead of always returning 200)
app.get('/api/health', async (req, res) => {
  try {
    const dbCheck = await db.pool.query('SELECT NOW()');
    return res.status(200).json({
      status: 'OK',
      database: 'connected',
      message: 'University Student E-Voting System API is connected to PostgreSQL.',
      db_time: dbCheck.rows[0].now,
    });
  } catch (err) {
    return res.status(503).json({
      status: 'DEGRADED',
      database: 'disconnected',
      message: 'API is running, but PostgreSQL database connection failed.',
      error_code: err.code || null,
      error: err.message,
    });
  }
});

// Global error handler (returns clean JSON instead of HTML stack traces for Multer / JSON errors)
app.use((err, req, res, next) => {
  if (!err) return next();
  if (err.name === 'MulterError') {
    const msg = err.code === 'LIMIT_FILE_SIZE'
      ? 'Uploaded file is too large. Maximum allowed size is 5 MB.'
      : err.message || 'File upload error.';
    return res.status(400).json({ message: msg });
  }
  if (err.type === 'entity.too.large') {
    return res.status(413).json({ message: 'Request payload is too large. Please retake a smaller photo and try again.' });
  }
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ message: 'Invalid JSON payload.' });
  }
  console.error('Unhandled API error:', err.message);
  return res.status(err.status || 400).json({ message: err.message || 'Unexpected server error.' });
});

// Initialize database tables, SuperAdmin credentials & system branding
initDb();

// Initialize Node-Cron scheduled job to auto-close expired elections
initAutoCloseElectionsJob();

// Start Express Server
app.listen(PORT, () => {
  console.log(`====================================================`);
  console.log(`E-Voting Backend Server listening on port ${PORT}`);
  console.log(`Health check: http://localhost:${PORT}/api/health`);
  console.log(`====================================================`);
});

module.exports = app;
