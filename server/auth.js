const crypto = require('crypto');
const { get, run } = require('./db');

const COOKIE_NAME = 'munora_session';
const SESSION_TTL_HOURS = 24 * 7;

const EB_ROLES = new Set(['chair', 'vice_chair', 'director']);
const ADMIN_ROLES = new Set(['admin', 'secretariat']);
const OC_ROLES = new Set(['oc_logistics']);

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

function parseCookies(cookieHeader) {
  const cookies = {};
  if (!cookieHeader) return cookies;
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim();
    const val = pair.slice(idx + 1).trim();
    cookies[key] = decodeURIComponent(val);
  }
  return cookies;
}

async function createSession(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + SESSION_TTL_HOURS * 3600 * 1000).toISOString();
  await run(
    'INSERT INTO auth_sessions (token, user_id, expires_at) VALUES (?, ?, ?)',
    [token, userId, expiresAt]
  );
  return { token, expiresAt };
}

async function deleteSession(token) {
  if (!token) return;
  await run('DELETE FROM auth_sessions WHERE token = ?', [token]);
}

function extractToken(req) {
  const cookies = parseCookies(req.headers.cookie);
  if (cookies[COOKIE_NAME]) return cookies[COOKIE_NAME];
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) {
    return auth.slice(7).trim();
  }
  if (req.query && req.query.token) {
    return String(req.query.token);
  }
  return null;
}

function sanitizeUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    username: user.username,
    full_name: user.full_name,
    role: user.role,
    title: user.title,
    committee_id: user.committee_id,
    committee_code: user.committee_code || null,
    committee_name: user.committee_name || null,
    committee_room: user.committee_room || null,
    email: user.email || '',
    phone: user.phone || '',
    is_active: Boolean(user.is_active),
    last_seen_at: user.last_seen_at || null
  };
}

async function getAuthenticatedUser(req) {
  const token = extractToken(req);
  if (!token) return null;
  const row = await get(
    `SELECT s.token, s.expires_at,
            u.id, u.username, u.full_name, u.role, u.title, u.committee_id,
            u.email, u.phone, u.is_active, u.last_seen_at,
            c.code AS committee_code, c.name AS committee_name, c.room AS committee_room
     FROM auth_sessions s
     JOIN users u ON u.id = s.user_id
     LEFT JOIN committees c ON c.id = u.committee_id
     WHERE s.token = ?`,
    [token]
  );
  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now() || !row.is_active) {
    await deleteSession(token);
    return null;
  }
  return { token, user: sanitizeUser(row) };
}

async function requireAuth(req, res, next) {
  try {
    const session = await getAuthenticatedUser(req);
    if (!session) {
      return res.status(401).json({ error: 'Authentication required. Please sign in.' });
    }
    req.authToken = session.token;
    req.user = session.user;
    next();
  } catch (err) {
    next(err);
  }
}

function requireRole(...allowedRoles) {
  const allowed = new Set(allowedRoles);
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    if (!allowed.has(req.user.role)) {
      return res.status(403).json({
        error: 'Access denied. Your account does not have permission for this section.'
      });
    }
    next();
  };
}

function isAdmin(user) {
  return Boolean(user && ADMIN_ROLES.has(user.role));
}

function isEB(user) {
  return Boolean(user && EB_ROLES.has(user.role));
}

function isOC(user) {
  return Boolean(user && OC_ROLES.has(user.role));
}

async function logAudit(user, action, target = '', details = '') {
  await run(
    'INSERT INTO audit_logs (user_id, actor_name, action, target, details) VALUES (?, ?, ?, ?, ?)',
    [user ? user.id : null, user ? user.full_name : 'System', action, target, details]
  );
}

function isSecureRequest(req) {
  if (!req) return false;
  return Boolean(req.secure || req.headers['x-forwarded-proto'] === 'https');
}

function setSessionCookie(res, token, req) {
  const maxAge = SESSION_TTL_HOURS * 3600;
  const secureAttr = isSecureRequest(req) ? '; Secure' : '';
  res.setHeader(
    'Set-Cookie',
    `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secureAttr}`
  );
}

function clearSessionCookie(res, req) {
  const secureAttr = isSecureRequest(req) ? '; Secure' : '';
  res.setHeader(
    'Set-Cookie',
    `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureAttr}`
  );
}

module.exports = {
  COOKIE_NAME,
  EB_ROLES,
  ADMIN_ROLES,
  OC_ROLES,
  hashPassword,
  verifyPassword,
  createSession,
  deleteSession,
  extractToken,
  sanitizeUser,
  getAuthenticatedUser,
  requireAuth,
  requireRole,
  isAdmin,
  isEB,
  isOC,
  logAudit,
  setSessionCookie,
  clearSessionCookie
};
