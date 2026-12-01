const express = require('express');
const { requireAuth } = require('../middleware/auth');
const { MAX_LENGTH, canAnnounce, startAnnouncement, recentAnnouncements } = require('../utils/announce');

// /api/announcements - only admins (see utils/announce.js canAnnounce) can read or send
const router = express.Router();

router.use(requireAuth, async (req, res, next) => {
  if (await canAnnounce(req.user)) return next();
  return res.status(403).json({ error: 'FORBIDDEN', message: 'ማስታወቂያ ለመላክ ፈቃድ የለዎትም።' });
});

router.get('/', async (req, res) => {
  res.json(await recentAnnouncements());
});

router.post('/', async (req, res) => {
  const text = String((req.body && req.body.text) || '').trim();
  if (!text) return res.status(400).json({ error: 'EMPTY', message: 'የማስታወቂያው ጽሑፍ ባዶ ነው።' });
  if (text.length > MAX_LENGTH) {
    return res.status(400).json({ error: 'TOO_LONG', message: `ማስታወቂያው ከ ${MAX_LENGTH} ፊደል መብለጥ የለበትም።` });
  }
  try {
    const id = await startAnnouncement(req.user, text);
    return res.status(202).json({ id });
  } catch (err) {
    if (err.status === 409) return res.status(409).json({ error: 'BUSY', message: err.message });
    throw err;
  }
});

module.exports = router;
