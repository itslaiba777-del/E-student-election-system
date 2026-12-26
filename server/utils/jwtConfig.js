const crypto = require('crypto');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });

const EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');
let warnedMissing = false;

const getJwtSecret = () => {
  const configured = (process.env.JWT_SECRET || '').trim();
  if (configured) return configured;

  if (process.env.NODE_ENV === 'production') {
    throw new Error('JWT_SECRET environment variable is required in production.');
  }

  if (!warnedMissing) {
    warnedMissing = true;
    console.warn('⚠️ JWT_SECRET is not set in .env. Using ephemeral dev secret (sessions reset on restart).');
  }
  return EPHEMERAL_SECRET;
};

module.exports = {
  getJwtSecret,
  JWT_ALGORITHM: 'HS256',
  JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN || '24h',
};
