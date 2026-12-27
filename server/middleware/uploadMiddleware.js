const multer = require('multer');
const path = require('path');

const MIME_TO_EXT = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

const ALLOWED_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp']);

// Use memoryStorage so uploads are persisted directly into PostgreSQL stored_media
// instead of Render's ephemeral local filesystem.
const storage = multer.memoryStorage();

const fileFilter = (req, file, cb) => {
  const ext = path.extname(file.originalname || '').toLowerCase();
  const mimeOk = Boolean(MIME_TO_EXT[file.mimetype]);
  const extOk = ALLOWED_EXTS.has(ext);

  if (extOk && mimeOk) {
    return cb(null, true);
  }
  cb(new Error('Only raster image files (JPG, JPEG, PNG, WEBP) are allowed.'));
};

const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024, files: 4 },
  fileFilter,
});

module.exports = upload;
