const express = require('express');
const { get, all, run, batch } = require('../db');
const { clashingFields } = require('../conflicts');
const { requireAuth, requireRole, hashPassword, sanitizeUser, logAudit } = require('../auth');
const { getOnlineUserIds, broadcast, disconnectUser } = require('../events');

const router = express.Router();

router.use(requireAuth, requireRole('admin', 'secretariat'));

const ROLE_TITLES = {
  chair: 'Chair',
  vice_chair: 'Vice-Chair',
  director: 'Director',
  secretariat: 'Secretary-General',
  admin: 'Head of IT',
  oc_logistics: 'OC Logistics'
};
const BOARD_ROLES = ['chair', 'vice_chair', 'director'];
const MIN_PASSWORD = 6;

const channelSlug = (code) => `${code.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-eb`;
const clamp = (value, min, max, fallback) => Math.max(min, Math.min(max, Number(value) || fallback));

async function hasOtherAdmin(id) {
  return Boolean(await get("SELECT id FROM users WHERE role = 'admin' AND is_active = 1 AND id <> ?", [id]));
}

async function committeeExists(id) {
  return Boolean(await get('SELECT id FROM committees WHERE id = ?', [id]));
}

router.get('/overview', async (req, res) => {
  const committees = await all('SELECT * FROM committees ORDER BY code ASC');
  const onlineIds = new Set(getOnlineUserIds());
  if (req.user && req.user.id) onlineIds.add(req.user.id);

  const committeeSummaries = await Promise.all(
    committees.map(async (c) => {
      const [chairs, counts, motionsCount, openRequests, lastLog] = await Promise.all([
        all('SELECT id, full_name, username, role, title, last_seen_at FROM users WHERE committee_id = ? AND is_active = 1', [c.id]),
        get(
          `SELECT
             COUNT(*) AS total_delegates,
             SUM(CASE WHEN attendance IN ('Present', 'Present and Voting') THEN 1 ELSE 0 END) AS present_delegates,
             SUM(speeches_count) AS total_speeches
           FROM delegates WHERE committee_id = ?`,
          [c.id]
        ),
        get(
          "SELECT COUNT(*) AS total, SUM(CASE WHEN status = 'Passed' THEN 1 ELSE 0 END) AS passed FROM motions WHERE committee_id = ?",
          [c.id]
        ),
        get(
          "SELECT COUNT(*) AS cnt FROM oc_requests WHERE committee_id = ? AND status IN ('Open', 'Acknowledged')",
          [c.id]
        ),
        get('SELECT summary, actor_name, created_at FROM session_logs WHERE committee_id = ? ORDER BY id DESC LIMIT 1', [c.id])
      ]);

      return {
        ...c,
        chairs: chairs.map((u) => ({ ...u, is_online: onlineIds.has(u.id) })),
        total_delegates: Number((counts && counts.total_delegates) || 0),
        present_delegates: Number((counts && counts.present_delegates) || 0),
        total_speeches: Number((counts && counts.total_speeches) || 0),
        total_motions: Number((motionsCount && motionsCount.total) || 0),
        passed_motions: Number((motionsCount && motionsCount.passed) || 0),
        open_requests: Number((openRequests && openRequests.cnt) || 0),
        last_activity: lastLog || null
      };
    })
  );

  const [rawUsers, openRequests, auditLogs, messageCount] = await Promise.all([
    all(
      `SELECT u.id, u.username, u.full_name, u.role, u.title, u.committee_id, u.email, u.phone,
              u.is_active, u.last_seen_at, u.created_at,
              c.code AS committee_code, c.name AS committee_name, c.room AS committee_room
       FROM users u
       LEFT JOIN committees c ON c.id = u.committee_id
       ORDER BY u.role ASC, u.full_name ASC`
    ),
    all(
      `SELECT r.*, c.code AS committee_code, u.full_name AS requested_by_name
       FROM oc_requests r
       LEFT JOIN committees c ON c.id = r.committee_id
       JOIN users u ON u.id = r.requested_by_id
       WHERE r.status IN ('Open', 'Acknowledged')
       ORDER BY CASE WHEN r.priority = 'Urgent' THEN 0 ELSE 1 END, r.id DESC`
    ),
    all('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 30'),
    get('SELECT COUNT(*) AS cnt FROM messages')
  ]);

  const users = rawUsers.map((u) => ({ ...sanitizeUser(u), is_online: onlineIds.has(u.id) }));

  res.json({
    stats: {
      committees: committeeSummaries.length,
      active_committees: committeeSummaries.filter((c) => c.session_status === 'Active').length,
      total_delegates: committeeSummaries.reduce((acc, c) => acc + c.total_delegates, 0),
      present_delegates: committeeSummaries.reduce((acc, c) => acc + c.present_delegates, 0),
      staff_accounts: users.filter((u) => u.is_active).length,
      online_now: onlineIds.size,
      open_requests: openRequests.length,
      messages_sent: Number((messageCount && messageCount.cnt) || 0)
    },
    committees: committeeSummaries,
    users,
    open_requests: openRequests,
    audit_logs: auditLogs
  });
});

router.post('/committees', async (req, res) => {
  const b = req.body || {};
  const code = String(b.code || '').trim().toUpperCase();
  const name = String(b.name || '').trim();
  const agenda = String(b.agenda || '').trim();
  const room = String(b.room || '').trim();
  const totalSessions = Math.max(1, Math.min(20, Number(b.total_sessions) || 4));
  const defaultSpeaking = Math.max(15, Math.min(600, Number(b.default_speaking_time) || 60));

  if (!code || !name) {
    return res.status(400).json({ error: 'Committee code and full name are required.' });
  }
  try {
    const result = await run(
      `INSERT INTO committees (code, name, agenda, room, total_sessions, default_speaking_time)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [code, name, agenda, room, totalSessions, defaultSpeaking]
    );
    const committeeId = result.lastInsertRowid;
    const slug = channelSlug(code);
    await run(
      'INSERT OR IGNORE INTO channels (slug, name, description, scope, committee_id) VALUES (?, ?, ?, ?, ?)',
      [slug, slug, `Internal coordination for the ${code} Executive Board and Secretariat.`, 'committee', committeeId]
    );
    await logAudit(req.user, 'Created Committee', code, `${name} (${room || 'Room TBD'})`);
    broadcast('admin_update', { reason: 'committee_created' });
    res.status(201).json({ id: committeeId, code, name });
  } catch (_) {
    return res.status(409).json({ error: 'A committee with that code already exists.' });
  }
});

router.patch('/committees/:id', async (req, res) => {
  const id = Number(req.params.id);
  const existing = await get('SELECT * FROM committees WHERE id = ?', [id]);
  if (!existing) return res.status(404).json({ error: 'Committee not found.' });

  const b = req.body || {};
  const text = (key) => (b[key] !== undefined ? String(b[key]).trim() : existing[key]);
  const code = text('code').toUpperCase();
  const name = text('name');
  if (!code || !name) {
    return res.status(400).json({ error: 'Committee code and full name are required.' });
  }
  if (await get('SELECT id FROM committees WHERE code = ? AND id <> ?', [code, id])) {
    return res.status(409).json({ error: 'A committee with that code already exists.' });
  }

  const next = {
    code,
    name,
    agenda: text('agenda'),
    room: text('room'),
    total_sessions: b.total_sessions !== undefined ? clamp(b.total_sessions, 1, 20, 4) : existing.total_sessions,
    default_speaking_time: b.default_speaking_time !== undefined ? clamp(b.default_speaking_time, 15, 600, 60) : existing.default_speaking_time
  };
  if (clashingFields(existing, b.base, next, Object.keys(next)).length) {
    return res.status(409).json({ error: `Someone else changed ${existing.code} while you were editing it.`, conflict: true });
  }

  await run(
    `UPDATE committees
     SET code = ?, name = ?, agenda = ?, room = ?, total_sessions = ?, default_speaking_time = ?, updated_at = datetime('now')
     WHERE id = ?`,
    [
      next.code,
      next.name,
      next.agenda,
      next.room,
      next.total_sessions,
      next.default_speaking_time,
      id
    ]
  );
  if (code !== existing.code) {
    const slug = channelSlug(code);
    await run(
      "UPDATE OR IGNORE channels SET slug = ?, name = ?, description = ? WHERE committee_id = ? AND scope = 'committee'",
      [slug, slug, `Internal coordination for the ${code} Executive Board and Secretariat.`, id]
    );
  }
  await logAudit(req.user, 'Updated Committee', code, 'Updated committee details.');
  broadcast('admin_update', { reason: 'committee_updated' });
  res.json({ ok: true });
});

router.delete('/committees/:id', async (req, res) => {
  const id = Number(req.params.id);
  const existing = await get('SELECT * FROM committees WHERE id = ?', [id]);
  if (!existing) return res.status(404).json({ error: 'Committee not found.' });

  const remove = (sql) => ({ sql, args: [id] });
  await batch([
    remove('DELETE FROM committee_timers WHERE committee_id = ?'),
    remove('DELETE FROM speakers_list WHERE committee_id = ?'),
    remove('DELETE FROM delegates WHERE committee_id = ?'),
    remove('DELETE FROM caucuses WHERE committee_id = ?'),
    remove('DELETE FROM motions WHERE committee_id = ?'),
    remove('DELETE FROM session_logs WHERE committee_id = ?'),
    remove('DELETE FROM messages WHERE channel_id IN (SELECT id FROM channels WHERE committee_id = ?)'),
    remove('DELETE FROM channels WHERE committee_id = ?'),
    remove('UPDATE oc_requests SET committee_id = NULL WHERE committee_id = ?'),
    remove('UPDATE users SET committee_id = NULL WHERE committee_id = ?'),
    remove('DELETE FROM committees WHERE id = ?')
  ]);
  await logAudit(req.user, 'Deleted Committee', existing.code, existing.name);
  broadcast('admin_update', { reason: 'committee_deleted' });
  res.json({ ok: true });
});

router.post('/users', async (req, res) => {
  const b = req.body || {};
  const username = String(b.username || '').trim().toLowerCase();
  const password = String(b.password || '');
  const fullName = String(b.full_name || '').trim();
  const role = String(b.role || 'chair');
  const title = String(b.title || '').trim();
  const committeeId = b.committee_id ? Number(b.committee_id) : null;
  const email = String(b.email || '').trim();
  const phone = String(b.phone || '').trim();

  if (!username || !password || !fullName) {
    return res.status(400).json({ error: 'Username, password, and full name are required.' });
  }
  if (password.length < MIN_PASSWORD) {
    return res.status(400).json({ error: `Password must be at least ${MIN_PASSWORD} characters.` });
  }
  if (!ROLE_TITLES[role]) {
    return res.status(400).json({ error: 'Invalid role selected.' });
  }
  const finalCommitteeId = BOARD_ROLES.includes(role) ? committeeId : null;
  if (finalCommitteeId && !(await committeeExists(finalCommitteeId))) {
    return res.status(400).json({ error: 'That committee does not exist.' });
  }

  try {
    const result = await run(
      `INSERT INTO users (username, password_hash, full_name, role, title, committee_id, email, phone)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [username, hashPassword(password), fullName, role, title || ROLE_TITLES[role], finalCommitteeId, email, phone]
    );
    await logAudit(req.user, 'Created Account', username, `Role: ${role}${finalCommitteeId ? `, Committee #${finalCommitteeId}` : ''}`);
    broadcast('admin_update', { reason: 'user_created' });
    res.status(201).json({ id: result.lastInsertRowid, username });
  } catch (_) {
    return res.status(409).json({ error: 'That username is already in use.' });
  }
});

router.patch('/users/:id', async (req, res) => {
  const id = Number(req.params.id);
  const existing = await get('SELECT * FROM users WHERE id = ?', [id]);
  if (!existing) return res.status(404).json({ error: 'User not found.' });

  const b = req.body || {};
  const text = (key) => (b[key] !== undefined ? String(b[key]).trim() : existing[key]);
  const role = text('role');
  const username = text('username').toLowerCase();
  const fullName = text('full_name');
  const password = b.password ? String(b.password) : '';
  const isActive = b.is_active !== undefined ? (b.is_active ? 1 : 0) : existing.is_active;
  const committeeId = b.committee_id !== undefined ? (b.committee_id ? Number(b.committee_id) : null) : existing.committee_id;
  const finalCommitteeId = BOARD_ROLES.includes(role) ? committeeId : null;

  if (!ROLE_TITLES[role]) return res.status(400).json({ error: 'Invalid role selected.' });
  if (!username || !fullName) return res.status(400).json({ error: 'Username and full name are required.' });
  if (password && password.length < MIN_PASSWORD) {
    return res.status(400).json({ error: `Password must be at least ${MIN_PASSWORD} characters.` });
  }
  if (id === req.user.id && (role !== existing.role || !isActive)) {
    return res.status(400).json({ error: 'You cannot change your own role or disable your own account.' });
  }
  if (existing.role === 'admin' && (role !== 'admin' || !isActive) && !(await hasOtherAdmin(id))) {
    return res.status(400).json({ error: 'At least one active admin account must remain.' });
  }
  if (finalCommitteeId && !(await committeeExists(finalCommitteeId))) {
    return res.status(400).json({ error: 'That committee does not exist.' });
  }
  if (await get('SELECT id FROM users WHERE LOWER(username) = ? AND id <> ?', [username, id])) {
    return res.status(409).json({ error: 'That username is already in use.' });
  }

  const next = {
    username,
    full_name: fullName,
    role,
    title: text('title') || ROLE_TITLES[role],
    committee_id: finalCommitteeId,
    is_active: isActive
  };
  // The accounts screen holds is_active as true/false; the database holds 1/0.
  const base = b.base && { ...b.base, is_active: b.base.is_active === undefined ? undefined : Number(b.base.is_active) };
  if (clashingFields(existing, base, next, Object.keys(next)).length) {
    return res.status(409).json({ error: `Someone else changed ${existing.username} while you were editing it.`, conflict: true });
  }

  await run(
    `UPDATE users
     SET username = ?, full_name = ?, role = ?, title = ?, committee_id = ?, is_active = ?
     WHERE id = ?`,
    [username, fullName, role, text('title') || ROLE_TITLES[role], finalCommitteeId, isActive, id]
  );

  if (password) {
    await run('UPDATE users SET password_hash = ? WHERE id = ?', [hashPassword(password), id]);
  }
  // A new password or a disabled account signs that person out everywhere (except your own current session).
  if (password || !isActive) {
    await run('DELETE FROM auth_sessions WHERE user_id = ? AND token <> ?', [id, req.authToken]);
    if (id !== req.user.id) disconnectUser(id);
  }

  await logAudit(req.user, 'Updated Account', username, `Role: ${role}, Active: ${Boolean(isActive)}`);
  broadcast('admin_update', { reason: 'user_updated' });
  res.json({ ok: true });
});

router.delete('/users/:id', async (req, res) => {
  const id = Number(req.params.id);
  const existing = await get('SELECT * FROM users WHERE id = ?', [id]);
  if (!existing) return res.status(404).json({ error: 'User not found.' });
  if (id === req.user.id) {
    return res.status(400).json({ error: 'You cannot delete your own account.' });
  }
  if (existing.role === 'admin' && !(await hasOtherAdmin(id))) {
    return res.status(400).json({ error: 'At least one active admin account must remain.' });
  }

  const remove = (sql, args = [id]) => ({ sql, args });
  await batch([
    remove('DELETE FROM auth_sessions WHERE user_id = ?'),
    remove('DELETE FROM messages WHERE sender_id = ? OR recipient_id = ?', [id, id]),
    remove('DELETE FROM oc_requests WHERE requested_by_id = ?'),
    remove('UPDATE oc_requests SET acknowledged_by_id = NULL WHERE acknowledged_by_id = ?'),
    remove('UPDATE oc_requests SET resolved_by_id = NULL WHERE resolved_by_id = ?'),
    remove('UPDATE audit_logs SET user_id = NULL WHERE user_id = ?'),
    remove('DELETE FROM users WHERE id = ?')
  ]);
  disconnectUser(id);
  await logAudit(req.user, 'Deleted Account', existing.username, `Role: ${existing.role}`);
  broadcast('admin_update', { reason: 'user_deleted' });
  res.json({ ok: true });
});

router.get('/export', async (req, res) => {
  const [
    committees,
    users,
    delegates,
    speakers_list,
    caucuses,
    motions,
    session_logs,
    channels,
    messages,
    oc_requests,
    audit_logs
  ] = await Promise.all([
    all('SELECT * FROM committees'),
    all('SELECT id, username, full_name, role, title, committee_id, email, phone, is_active, last_seen_at, created_at FROM users'),
    all('SELECT * FROM delegates'),
    all('SELECT * FROM speakers_list'),
    all('SELECT * FROM caucuses'),
    all('SELECT * FROM motions'),
    all('SELECT * FROM session_logs'),
    all('SELECT * FROM channels'),
    all('SELECT * FROM messages'),
    all('SELECT * FROM oc_requests'),
    all('SELECT * FROM audit_logs')
  ]);

  const payload = {
    exported_at: new Date().toISOString(),
    app: 'Munora',
    committees,
    users,
    delegates,
    speakers_list,
    caucuses,
    motions,
    session_logs,
    channels,
    messages,
    oc_requests,
    audit_logs
  };
  await logAudit(req.user, 'Exported Backup', 'JSON Snapshot', 'Database backup downloaded.');
  const filename = `munora-backup-${new Date().toISOString().slice(0, 10)}.json`;
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Content-Type', 'application/json');
  res.send(JSON.stringify(payload, null, 2));
});

module.exports = router;
