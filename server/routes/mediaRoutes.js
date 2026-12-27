const express = require('express');
const router = express.Router();
const { getMediaById } = require('../utils/mediaStorage');

router.get('/:id', async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ message: 'Valid media ID is required.' });
    }

    const media = await getMediaById(id);
    if (!media || !media.data) {
      return res.status(404).json({ message: 'Image not found.' });
    }

    res.setHeader('Content-Type', media.mime_type || 'application/octet-stream');
    res.setHeader('Content-Length', media.size_bytes || media.data.length);
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.status(200).send(media.data);
  } catch (err) {
    console.error('Serve media error:', err.message);
    return res.status(500).json({ message: 'Failed to retrieve image.' });
  }
});

module.exports = router;
