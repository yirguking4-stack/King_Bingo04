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
  let photo = null;
  const raw = req.body && req.body.photo;
  if (raw) {
    const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(raw));
    if (!m) return res.status(400).json({ error: 'BAD_IMAGE', message: 'ምስሉ ትክክል አይደለም።' });
    const buffer = Buffer.from(m[2], 'base64');
    if (buffer.length < 100 || buffer.length > 700 * 1024) {
      return res.status(400).json({ error: 'BAD_IMAGE', message: 'ምስሉ በጣም ትልቅ ነው።' });
    }
    photo = { buffer };
  }
  if (!text && !photo) return res.status(400).json({ error: 'EMPTY', message: 'የማስታወቂያው ጽሑፍ ወይም ምስል ባዶ ነው።' });
  if (text.length > MAX_LENGTH) {
    return res.status(400).json({ error: 'TOO_LONG', message: `ማስታወቂያው ከ ${MAX_LENGTH} ፊደል መብለጥ የለበትም።` });
  }
  try {
    const id = await startAnnouncement(req.user, text, photo);
    return res.status(202).json({ id });
  } catch (err) {
    if (err.status === 409) return res.status(409).json({ error: 'BUSY', message: err.message });
    throw err;
  }
});

module.exports = router;
