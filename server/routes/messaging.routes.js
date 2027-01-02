const express = require('express');
const { get, all, run } = require('../db');
const { requireAuth, isAdmin, isEB, isOC, logAudit } = require('../auth');
const { broadcast, getOnlineUserIds } = require('../events');

const router = express.Router();

router.use(requireAuth);

function canAccessChannel(user, channel) {
  if (!user || !channel) return false;
  if (channel.scope === 'all') return true;
  if (isOC(user)) return false;
  if (isAdmin(user)) return true;
  if (channel.scope === 'eb_admin' && isEB(user)) return true;
  if (channel.scope === 'committee' && isEB(user)) {
    return Number(user.committee_id) === Number(channel.committee_id);
  }
  return false;
}

router.get('/bootstrap', async (req, res) => {
  const [allChannels, rawDirectory, requests, dmPartners, committees] = await Promise.all([
    all(
      `SELECT ch.*, c.code AS committee_code
       FROM channels ch
       LEFT JOIN committees c ON c.id = ch.committee_id
       ORDER BY CASE ch.scope WHEN 'all' THEN 0 WHEN 'eb_admin' THEN 1 ELSE 2 END, ch.name ASC`
    ),
    all(
      `SELECT u.id, u.username, u.full_name, u.role, u.title, u.committee_id, u.last_seen_at,
              c.code AS committee_code, c.room AS committee_room
       FROM users u
       LEFT JOIN committees c ON c.id = u.committee_id
       WHERE u.is_active = 1
       ORDER BY
         CASE u.role
           WHEN 'secretariat' THEN 0
           WHEN 'admin' THEN 1
           WHEN 'chair' THEN 2
           WHEN 'vice_chair' THEN 3
           WHEN 'director' THEN 4
           ELSE 5
         END,
         u.full_name ASC`
    ),
    all(
      `SELECT r.*, c.code AS committee_code,
              req_u.full_name AS requested_by_name, req_u.title AS requested_by_title,
              ack_u.full_name AS acknowledged_by_name,
              res_u.full_name AS resolved_by_name
       FROM oc_requests r
       LEFT JOIN committees c ON c.id = r.committee_id
       JOIN users req_u ON req_u.id = r.requested_by_id
       LEFT JOIN users ack_u ON ack_u.id = r.acknowledged_by_id
       LEFT JOIN users res_u ON res_u.id = r.resolved_by_id
       ORDER BY
         CASE r.status WHEN 'Open' THEN 0 WHEN 'Acknowledged' THEN 1 ELSE 2 END,
         CASE r.priority WHEN 'Urgent' THEN 0 ELSE 1 END,
         r.id DESC
       LIMIT 30`
    ),
    all(
      `SELECT
         CASE WHEN sender_id = ? THEN recipient_id ELSE sender_id END AS partner_id,
         MAX(created_at) AS last_at,
         COUNT(*) AS message_count
       FROM messages
       WHERE recipient_id IS NOT NULL AND (sender_id = ? OR recipient_id = ?)
       GROUP BY partner_id`,
      [req.user.id, req.user.id, req.user.id]
    ),
    all('SELECT id, code, name, room FROM committees ORDER BY code ASC')
  ]);

  const channels = allChannels.filter((ch) => canAccessChannel(req.user, ch));
  const onlineIds = new Set(getOnlineUserIds());
  if (req.user && req.user.id) onlineIds.add(req.user.id);

  const directory = rawDirectory.map((u) => ({
    ...u,
    is_online: onlineIds.has(u.id)
  }));

  res.json({
    channels,
    directory,
    requests,
    dm_partners: dmPartners,
    committees
  });
});

router.get('/channels/:channelId/messages', async (req, res) => {
  const channelId = Number(req.params.channelId);
  const channel = await get('SELECT * FROM channels WHERE id = ?', [channelId]);
  if (!channel) return res.status(404).json({ error: 'Channel not found.' });
  if (!canAccessChannel(req.user, channel)) {
    return res.status(403).json({ error: 'You do not have access to this channel.' });
  }

  const messages = await all(
    `SELECT m.*, u.full_name AS sender_name, u.role AS sender_role, u.title AS sender_title,
            c.code AS sender_committee_code
     FROM messages m
     JOIN users u ON u.id = m.sender_id
     LEFT JOIN committees c ON c.id = u.committee_id
     WHERE m.channel_id = ?
     ORDER BY m.id DESC
     LIMIT 200`,
    [channelId]
  );

  res.json({ channel, messages: messages.reverse() });
});

router.post('/channels/:channelId/messages', async (req, res) => {
  const channelId = Number(req.params.channelId);
  const channel = await get('SELECT * FROM channels WHERE id = ?', [channelId]);
  if (!channel) return res.status(404).json({ error: 'Channel not found.' });
  if (!canAccessChannel(req.user, channel)) {
    return res.status(403).json({ error: 'You do not have access to post in this channel.' });
  }

  const body = String((req.body && req.body.body) || '').trim();
  if (!body) return res.status(400).json({ error: 'Message cannot be empty.' });

  const inserted = await run(
    'INSERT INTO messages (channel_id, sender_id, body, message_type) VALUES (?, ?, ?, ?)',
    [channelId, req.user.id, body, 'chat']
  );

  const msg = await get(
    `SELECT m.*, u.full_name AS sender_name, u.role AS sender_role, u.title AS sender_title,
            c.code AS sender_committee_code
     FROM messages m
     JOIN users u ON u.id = m.sender_id
     LEFT JOIN committees c ON c.id = u.committee_id
     WHERE m.id = ?`,
    [inserted.lastInsertRowid]
  );

  broadcast('new_message', { kind: 'channel', channel_id: channelId, message: msg }, (user) =>
    canAccessChannel(user, channel)
  );
  res.status(201).json({ message: msg });
});

router.get('/dm/:userId/messages', async (req, res) => {
  const partnerId = Number(req.params.userId);
  const partner = await get(
    `SELECT u.id, u.full_name, u.role, u.title, c.code AS committee_code
     FROM users u
     LEFT JOIN committees c ON c.id = u.committee_id
     WHERE u.id = ? AND u.is_active = 1`,
    [partnerId]
  );
  if (!partner) return res.status(404).json({ error: 'Member not found.' });

  const messages = await all(
    `SELECT m.*, u.full_name AS sender_name, u.role AS sender_role, u.title AS sender_title,
            c.code AS sender_committee_code
     FROM messages m
     JOIN users u ON u.id = m.sender_id
     LEFT JOIN committees c ON c.id = u.committee_id
     WHERE m.channel_id IS NULL
       AND ((m.sender_id = ? AND m.recipient_id = ?) OR (m.sender_id = ? AND m.recipient_id = ?))
     ORDER BY m.id DESC
     LIMIT 200`,
    [req.user.id, partnerId, partnerId, req.user.id]
  );

  res.json({ partner, messages: messages.reverse() });
});

router.post('/dm/:userId/messages', async (req, res) => {
  const partnerId = Number(req.params.userId);
  const partner = await get('SELECT id, full_name FROM users WHERE id = ? AND is_active = 1', [partnerId]);
  if (!partner) return res.status(404).json({ error: 'Recipient not found.' });

  const body = String((req.body && req.body.body) || '').trim();
  if (!body) return res.status(400).json({ error: 'Message cannot be empty.' });

  const inserted = await run(
    'INSERT INTO messages (sender_id, recipient_id, body, message_type) VALUES (?, ?, ?, ?)',
    [req.user.id, partnerId, body, 'chat']
  );

  const msg = await get(
    `SELECT m.*, u.full_name AS sender_name, u.role AS sender_role, u.title AS sender_title,
            c.code AS sender_committee_code
     FROM messages m
     JOIN users u ON u.id = m.sender_id
     LEFT JOIN committees c ON c.id = u.committee_id
     WHERE m.id = ?`,
    [inserted.lastInsertRowid]
  );

  broadcast(
    'new_message',
    { kind: 'dm', sender_id: req.user.id, recipient_id: partnerId, message: msg },
    (user) => user.id === req.user.id || user.id === partnerId
  );
  res.status(201).json({ message: msg });
});

// People can change their own message for this long after sending it.
const CHANGE_WINDOW_MS = 5 * 60 * 1000;
// created_at is stored by SQLite in UTC without a zone marker.
const isRecent = (message) => Date.now() - Date.parse(`${message.created_at.replace(' ', 'T')}Z`) <= CHANGE_WINDOW_MS;
const TOO_LATE = 'Messages can only be edited or deleted within 5 minutes of sending.';

// Finds a message the signed-in user is allowed to see, with its channel if it has one.
async function findVisibleMessage(user, id) {
  const message = await get('SELECT * FROM messages WHERE id = ?', [id]);
  if (!message) return null;
  if (message.channel_id === null) {
    const mine = message.sender_id === user.id || message.recipient_id === user.id;
    return mine ? { message, channel: null } : null;
  }
  const channel = await get('SELECT * FROM channels WHERE id = ?', [message.channel_id]);
  return canAccessChannel(user, channel) ? { message, channel } : null;
}

function emitMessageChange({ message, channel }, change) {
  broadcast(
    'message_changed',
    { id: message.id, ...change },
    (user) => (channel ? canAccessChannel(user, channel) : user.id === message.sender_id || user.id === message.recipient_id)
  );
}

router.patch('/messages/:id', async (req, res) => {
  const found = await findVisibleMessage(req.user, Number(req.params.id));
  if (!found) return res.status(404).json({ error: 'Message not found.' });
  if (found.message.sender_id !== req.user.id || found.message.message_type !== 'chat') {
    return res.status(403).json({ error: 'You can only edit your own messages.' });
  }
  if (!isRecent(found.message)) return res.status(403).json({ error: TOO_LATE });
  const body = String((req.body && req.body.body) || '').trim();
  if (!body) return res.status(400).json({ error: 'Message cannot be empty.' });

  await run("UPDATE messages SET body = ?, edited_at = datetime('now') WHERE id = ?", [body, found.message.id]);
  const { edited_at } = await get('SELECT edited_at FROM messages WHERE id = ?', [found.message.id]);
  emitMessageChange(found, { body, edited_at });
  res.json({ id: found.message.id, body, edited_at });
});

router.delete('/messages/:id', async (req, res) => {
  const found = await findVisibleMessage(req.user, Number(req.params.id));
  if (!found) return res.status(404).json({ error: 'Message not found.' });
  const own = found.message.sender_id === req.user.id;
  // The admin and Secretary-General can also remove anyone's message from a channel.
  const moderator = Boolean(isAdmin(req.user) && found.channel);
  if (!own && !moderator) {
    return res.status(403).json({ error: 'You can only delete your own messages.' });
  }
  if (!moderator && !isRecent(found.message)) return res.status(403).json({ error: TOO_LATE });
  await run('DELETE FROM messages WHERE id = ?', [found.message.id]);
  if (!own) await logAudit(req.user, 'Deleted Message', found.channel.name, `Message #${found.message.id}`);
  emitMessageChange(found, { deleted: true });
  res.json({ ok: true });
});

router.post('/requests', async (req, res) => {
  const b = req.body || {};
  const category = String(b.category || 'Need Runner / Placard').trim();
  const priority = b.priority === 'Urgent' ? 'Urgent' : 'Normal';
  const note = String(b.note || '').trim();
  const committeeId = b.committee_id ? Number(b.committee_id) : req.user.committee_id || null;
  let room = String(b.room || '').trim();

  if (!room && committeeId) {
    const comm = await get('SELECT room FROM committees WHERE id = ?', [committeeId]);
    if (comm && comm.room) room = comm.room;
  }

  const inserted = await run(
    `INSERT INTO oc_requests (committee_id, room, category, priority, note, requested_by_id, status)
     VALUES (?, ?, ?, ?, ?, ?, 'Open')`,
    [committeeId, room || 'Conference Desk', category, priority, note, req.user.id]
  );

  const requestRow = await get(
    `SELECT r.*, c.code AS committee_code,
            req_u.full_name AS requested_by_name, req_u.title AS requested_by_title
     FROM oc_requests r
     LEFT JOIN committees c ON c.id = r.committee_id
     JOIN users req_u ON req_u.id = r.requested_by_id
     WHERE r.id = ?`,
    [inserted.lastInsertRowid]
  );

  const logisticsChan = await get("SELECT id FROM channels WHERE slug = 'oc-logistics-requests'");
  if (logisticsChan) {
    const summary = `[${priority.toUpperCase()} CALL] ${category} at ${room || 'Conference Desk'}${note ? `: ${note}` : ''}`;
    const msgIns = await run(
      'INSERT INTO messages (channel_id, sender_id, body, message_type, metadata_json) VALUES (?, ?, ?, ?, ?)',
      [logisticsChan.id, req.user.id, summary, 'request_alert', JSON.stringify({ request_id: requestRow.id, priority })]
    );
    const msg = await get(
      `SELECT m.*, u.full_name AS sender_name, u.role AS sender_role, u.title AS sender_title,
              c.code AS sender_committee_code
       FROM messages m
       JOIN users u ON u.id = m.sender_id
       LEFT JOIN committees c ON c.id = u.committee_id
       WHERE m.id = ?`,
      [msgIns.lastInsertRowid]
    );
    broadcast('new_message', { kind: 'channel', channel_id: logisticsChan.id, message: msg });
  }

  broadcast('oc_request_update', { request: requestRow, action: 'created' });
  res.status(201).json({ request: requestRow });
});

router.patch('/requests/:id', async (req, res) => {
  const id = Number(req.params.id);
  const existing = await get('SELECT * FROM oc_requests WHERE id = ?', [id]);
  if (!existing) return res.status(404).json({ error: 'Request not found.' });

  const action = String((req.body && req.body.action) || '');
  // The person who raised a request may close it; only logistics and the Secretariat can do more.
  const ownResolve = action === 'resolve' && Number(existing.requested_by_id) === Number(req.user.id);
  if (!isOC(req.user) && !isAdmin(req.user) && !ownResolve) {
    return res.status(403).json({ error: 'Only OC Logistics, the Secretariat or the person who made the request can update it.' });
  }
  if (action === 'acknowledge') {
    await run(
      "UPDATE oc_requests SET status = 'Acknowledged', acknowledged_by_id = ?, acknowledged_at = datetime('now') WHERE id = ?",
      [req.user.id, id]
    );
  } else if (action === 'resolve') {
    await run(
      `UPDATE oc_requests
       SET status = 'Resolved',
           acknowledged_by_id = COALESCE(acknowledged_by_id, ?),
           acknowledged_at = COALESCE(acknowledged_at, datetime('now')),
           resolved_by_id = ?,
           resolved_at = datetime('now')
       WHERE id = ?`,
      [req.user.id, req.user.id, id]
    );
  } else {
    return res.status(400).json({ error: 'Action must be acknowledge or resolve.' });
  }

  const updated = await get(
    `SELECT r.*, c.code AS committee_code,
            req_u.full_name AS requested_by_name, req_u.title AS requested_by_title,
            ack_u.full_name AS acknowledged_by_name,
            res_u.full_name AS resolved_by_name
     FROM oc_requests r
     LEFT JOIN committees c ON c.id = r.committee_id
     JOIN users req_u ON req_u.id = r.requested_by_id
     LEFT JOIN users ack_u ON ack_u.id = r.acknowledged_by_id
     LEFT JOIN users res_u ON res_u.id = r.resolved_by_id
     WHERE r.id = ?`,
    [id]
  );

  broadcast('oc_request_update', { request: updated, action });
  res.json({ request: updated });
});

module.exports = router;
