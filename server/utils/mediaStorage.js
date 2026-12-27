const fs = require('fs');
const path = require('path');
const db = require('../config/db');

const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_BYTES = 5 * 1024 * 1024; // 5 MB

let mediaTableReady = false;

const normalizeMime = (mime) => {
  const m = String(mime || '').toLowerCase().trim();
  if (m === 'image/jpg') return 'image/jpeg';
  return m;
};

const ensureMediaTable = async () => {
  if (mediaTableReady) return;
  await db.query(`
    CREATE TABLE IF NOT EXISTS stored_media (
      id SERIAL PRIMARY KEY,
      mime_type VARCHAR(100) NOT NULL,
      original_name VARCHAR(255),
      data BYTEA NOT NULL,
      size_bytes INT NOT NULL,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    )
  `);
  mediaTableReady = true;
};

const saveMediaBuffer = async ({ buffer, mimeType, originalName = 'image' }) => {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new Error('Empty image data.');
  }
  if (buffer.length > MAX_BYTES) {
    throw new Error('Image is too large. Maximum allowed size is 5 MB.');
  }
  const cleanMime = normalizeMime(mimeType);
  if (!ALLOWED_MIME_TYPES.has(cleanMime)) {
    throw new Error('Only JPG, PNG, and WEBP images are allowed.');
  }

  await ensureMediaTable();
  const safeName = String(originalName || 'image').slice(0, 250);
  const result = await db.query(
    `INSERT INTO stored_media (mime_type, original_name, data, size_bytes)
     VALUES ($1, $2, $3, $4)
     RETURNING id`,
    [cleanMime, safeName, buffer, buffer.length]
  );

  const id = result.rows?.[0]?.id;
  if (!id) {
    throw new Error('Failed to persist image in database.');
  }
  return `/api/media/${id}`;
};

const saveBase64Image = async (dataUrl, originalName = 'profile.jpg') => {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
    throw new Error('Invalid image data URL.');
  }
  const match = dataUrl.match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,(.+)$/i);
  if (!match) {
    throw new Error('Only JPG, PNG, and WEBP images are allowed.');
  }
  const mimeType = normalizeMime(match[1]);
  const buffer = Buffer.from(match[2], 'base64');
  return saveMediaBuffer({ buffer, mimeType, originalName });
};

const saveMulterFile = async (file) => {
  if (!file) return null;
  let buffer = file.buffer;
  if (!buffer && file.path) {
    buffer = fs.readFileSync(file.path);
  }
  const safeName = path.basename(file.originalname || 'upload.jpg');
  return saveMediaBuffer({
    buffer,
    mimeType: file.mimetype,
    originalName: safeName,
  });
};

const getMediaById = async (id) => {
  const numId = parseInt(id, 10);
  if (!Number.isInteger(numId) || numId <= 0) return null;
  await ensureMediaTable();
  const result = await db.query(
    'SELECT id, mime_type, original_name, data, size_bytes FROM stored_media WHERE id = $1',
    [numId]
  );
  return result.rows?.[0] || null;
};

const deleteMediaByUrl = async (url) => {
  if (typeof url !== 'string') return;
  const match = url.match(/\/api\/media\/(\d+)$/);
  if (!match) return;
  try {
    await ensureMediaTable();
    await db.query('DELETE FROM stored_media WHERE id = $1', [parseInt(match[1], 10)]);
  } catch (err) {
    console.warn('Could not delete stored media:', err.message);
  }
};

module.exports = {
  ensureMediaTable,
  saveMediaBuffer,
  saveBase64Image,
  saveMulterFile,
  getMediaById,
  deleteMediaByUrl,
};
