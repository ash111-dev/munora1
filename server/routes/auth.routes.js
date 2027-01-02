const express = require('express');
const { get, run } = require('../db');
const {
  EB_ROLES,
  ADMIN_ROLES,
  OC_ROLES,
  verifyPassword,
  createSession,
  deleteSession,
  sanitizeUser,
  getAuthenticatedUser,
  requireAuth,
  setSessionCookie,
  clearSessionCookie,
  logAudit
} = require('../auth');

const router = express.Router();

// Wrong-password counter per username and network address, stored in the database.
const MAX_FAILURES = 5;
const LOCK_MS = 5 * 60 * 1000;

// POST /api/auth/login
router.post('/login', async (req, res) => {
  const { username, password, portal } = req.body || {};
  const cleanUser = String(username || '').trim().toLowerCase();
  const cleanPass = String(password || '');

  if (!cleanUser || !cleanPass) {
    return res.status(400).json({ error: 'Please enter both your username and password.' });
  }

  const key = `${req.ip}|${cleanUser}`;
  const attempt = await get('SELECT count, last FROM login_failures WHERE key = ?', [key]);
  if (attempt && attempt.count >= MAX_FAILURES && Date.now() - attempt.last <= LOCK_MS) {
    return res.status(429).json({ error: 'Too many wrong attempts. Please wait 5 minutes and try again.' });
  }

  const row = await get(
    `SELECT u.*, c.code AS committee_code, c.name AS committee_name, c.room AS committee_room
     FROM users u
     LEFT JOIN committees c ON c.id = u.committee_id
     WHERE LOWER(u.username) = ?`,
    [cleanUser]
  );

  if (!row || !row.is_active || !verifyPassword(cleanPass, row.password_hash)) {
    const now = Date.now();
    await run('DELETE FROM login_failures WHERE last < ?', [now - LOCK_MS]);
    await run(
      `INSERT INTO login_failures (key, count, last) VALUES (?, 1, ?)
       ON CONFLICT(key) DO UPDATE SET count = count + 1, last = excluded.last`,
      [key, now]
    );
    return res.status(401).json({ error: 'Invalid username or password.' });
  }

  await run('DELETE FROM login_failures WHERE key = ?', [key]);

  if (portal === 'oc' && !OC_ROLES.has(row.role)) {
    return res.status(403).json({
      error: 'This account is not an OC Logistics account. Please use the Chair / EB or Secretariat / Admin login tab.'
    });
  }
  if (portal === 'eb' && !EB_ROLES.has(row.role)) {
    if (OC_ROLES.has(row.role)) {
      return res.status(403).json({
        error: 'OC Logistics members have messaging-only access. Please sign in using the OC Logistics tab.'
      });
    }
    return res.status(403).json({
      error: 'Secretariat and IT Admin accounts should sign in using the Admin / Secretariat tab.'
    });
  }
  if (portal === 'admin' && !ADMIN_ROLES.has(row.role)) {
    return res.status(403).json({
      error: 'This account does not have Secretariat or IT Admin privileges. Please select your matching login tab.'
    });
  }

  await run("UPDATE users SET last_seen_at = datetime('now') WHERE id = ?", [row.id]);
  const { token } = await createSession(row.id);
  setSessionCookie(res, token, req);

  const user = sanitizeUser(row);
  await logAudit(user, 'Sign In', portal || row.role, `Signed in as ${user.title || user.role}`);

  res.json({ user });
});

// POST /api/auth/logout
router.post('/logout', requireAuth, async (req, res) => {
  await deleteSession(req.authToken);
  clearSessionCookie(res, req);
  res.json({ ok: true });
});

// GET /api/auth/session (non-error check for initial page load)
router.get('/session', async (req, res) => {
  const session = await getAuthenticatedUser(req);
  if (!session) {
    return res.json({ authenticated: false, user: null });
  }
  await run("UPDATE users SET last_seen_at = datetime('now') WHERE id = ?", [session.user.id]);
  res.json({
    authenticated: true,
    user: session.user
  });
});

// GET /api/auth/me
router.get('/me', requireAuth, async (req, res) => {
  await run("UPDATE users SET last_seen_at = datetime('now') WHERE id = ?", [req.user.id]);
  res.json({ user: req.user });
});

module.exports = router;
