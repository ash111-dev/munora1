const express = require('express');
const { get, all, run, batch } = require('../db');
const { clashingFields } = require('../conflicts');
const { requireAuth, isAdmin, isEB, isOC, logAudit } = require('../auth');
const { broadcast } = require('../events');

const router = express.Router();

function canAccessCommittee(user, committeeId) {
  if (!user || isOC(user)) return false;
  if (isAdmin(user)) return true;
  if (isEB(user)) return Number(user.committee_id) === Number(committeeId);
  return false;
}

async function getCommitteeSnapshot(committeeId) {
  const committee = await get('SELECT * FROM committees WHERE id = ?', [committeeId]);
  if (!committee) return null;

  const [delegates, speakers, caucuses, motions, logs, board] = await Promise.all([
    all('SELECT * FROM delegates WHERE committee_id = ? ORDER BY country ASC', [committeeId]),
    all(
      `SELECT s.*, d.country, d.delegate_name, d.attendance
       FROM speakers_list s
       JOIN delegates d ON d.id = s.delegate_id
       WHERE s.committee_id = ? AND s.status IN ('Waiting', 'Speaking')
       ORDER BY s.position ASC, s.id ASC`,
      [committeeId]
    ),
    all('SELECT * FROM caucuses WHERE committee_id = ? ORDER BY id DESC LIMIT 20', [committeeId]),
    all('SELECT * FROM motions WHERE committee_id = ? ORDER BY id DESC LIMIT 40', [committeeId]),
    all('SELECT * FROM session_logs WHERE committee_id = ? ORDER BY id DESC LIMIT 30', [committeeId]),
    all('SELECT id, full_name, username, role, title, last_seen_at FROM users WHERE committee_id = ? AND is_active = 1', [committeeId])
  ]);

  const presentCount = delegates.filter(
    (d) => d.attendance === 'Present' || d.attendance === 'Present and Voting'
  ).length;
  const presentVotingCount = delegates.filter(
    (d) => d.attendance === 'Present and Voting'
  ).length;

  const simpleMajority = presentCount > 0 ? Math.floor(presentCount / 2) + 1 : 0;
  const twoThirds = presentCount > 0 ? Math.ceil((presentCount * 2) / 3) : 0;

  return {
    committee,
    board,
    delegates,
    speakers,
    caucuses,
    motions,
    logs,
    quorum: {
      total: delegates.length,
      present: presentCount,
      present_and_voting: presentVotingCount,
      absent: delegates.length - presentCount,
      simple_majority: simpleMajority,
      two_thirds: twoThirds
    }
  };
}

async function addSessionLog(committeeId, sessionNumber, actorName, entryType, summary) {
  await run(
    'INSERT INTO session_logs (committee_id, session_number, actor_name, entry_type, summary) VALUES (?, ?, ?, ?, ?)',
    [committeeId, sessionNumber || 1, actorName, entryType, summary]
  );
}

function emitCommitteeUpdate(committeeId, reason) {
  broadcast(
    'committee_update',
    { committee_id: Number(committeeId), reason, at: new Date().toISOString() },
    (user) => canAccessCommittee(user, committeeId)
  );
}

router.use(requireAuth, (req, res, next) => {
  if (isOC(req.user)) {
    return res.status(403).json({
      error: 'OC Logistics accounts only have access to Conference Messaging.'
    });
  }
  next();
});

router.get('/mine', async (req, res) => {
  if (!req.user.committee_id) {
    if (isAdmin(req.user)) {
      const first = await get('SELECT id FROM committees ORDER BY id ASC LIMIT 1');
      if (!first) return res.status(404).json({ error: 'No committees have been created yet.' });
      return res.json(await getCommitteeSnapshot(first.id));
    }
    return res.status(404).json({
      error: 'No committee is assigned to your account yet. Please contact the Head of IT.'
    });
  }
  const snap = await getCommitteeSnapshot(req.user.committee_id);
  if (!snap) return res.status(404).json({ error: 'Assigned committee not found.' });
  res.json(snap);
});

router.get('/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!canAccessCommittee(req.user, id)) {
    return res.status(403).json({ error: 'You can only view your assigned committee.' });
  }
  const snap = await getCommitteeSnapshot(id);
  if (!snap) return res.status(404).json({ error: 'Committee not found.' });
  res.json(snap);
});

router.patch('/:id/session', async (req, res) => {
  const id = Number(req.params.id);
  if (!canAccessCommittee(req.user, id)) {
    return res.status(403).json({ error: 'Access denied.' });
  }
  const committee = await get('SELECT * FROM committees WHERE id = ?', [id]);
  if (!committee) return res.status(404).json({ error: 'Committee not found.' });

  const { action, default_speaking_time } = req.body || {};
  let status = committee.session_status;
  let elapsed = Number(committee.session_elapsed_seconds || 0);
  let sessionNumber = Number(committee.session_number || 1);
  let startedAt = committee.session_started_at;
  let speakTime = default_speaking_time !== undefined
    ? Math.max(15, Math.min(600, Number(default_speaking_time) || 60))
    : committee.default_speaking_time;

  if (action === 'start' || action === 'resume') {
    status = 'Active';
    startedAt = new Date().toISOString();
    await addSessionLog(id, sessionNumber, req.user.full_name, 'Session', `Session ${sessionNumber} ${action === 'start' ? 'started' : 'resumed'}.`);
  } else if (action === 'pause') {
    if (status === 'Active' && startedAt) {
      elapsed += Math.max(0, Math.floor((Date.now() - new Date(startedAt).getTime()) / 1000));
    }
    status = 'On Break';
    startedAt = null;
    await addSessionLog(id, sessionNumber, req.user.full_name, 'Session', `Session ${sessionNumber} paused for break.`);
  } else if (action === 'complete') {
    if (status === 'Active' && startedAt) {
      elapsed += Math.max(0, Math.floor((Date.now() - new Date(startedAt).getTime()) / 1000));
    }
    status = 'Completed';
    startedAt = null;
    await addSessionLog(id, sessionNumber, req.user.full_name, 'Session', `Session ${sessionNumber} marked completed.`);
  } else if (action === 'next_session') {
    sessionNumber += 1;
    elapsed = 0;
    status = 'Not Started';
    startedAt = null;
    await addSessionLog(id, sessionNumber, req.user.full_name, 'Session', `Moved to Session ${sessionNumber}.`);
  } else if (action === 'reset_timer') {
    elapsed = 0;
    startedAt = status === 'Active' ? new Date().toISOString() : null;
  }

  await run(
    `UPDATE committees
     SET session_status = ?, session_elapsed_seconds = ?, session_number = ?,
         session_started_at = ?, default_speaking_time = ?, updated_at = datetime('now')
     WHERE id = ?`,
    [status, elapsed, sessionNumber, startedAt, speakTime, id]
  );

  emitCommitteeUpdate(id, 'session');
  res.json(await getCommitteeSnapshot(id));
});

router.patch('/:id/notes', async (req, res) => {
  const id = Number(req.params.id);
  if (!canAccessCommittee(req.user, id)) {
    return res.status(403).json({ error: 'Access denied.' });
  }
  const notes = String((req.body && req.body.notes) || '');
  const base = req.body && req.body.base;
  const current = await get('SELECT notes FROM committees WHERE id = ?', [id]);
  if (!current) return res.status(404).json({ error: 'Committee not found.' });
  const clash = () => res.status(409).json({
    error: 'Someone else changed these notes while you were typing.',
    conflict: true,
    current: { notes: current.notes }
  });
  if (clashingFields(current, { notes: base }, { notes }, ['notes']).length) return clash();
  const result = await run(
    "UPDATE committees SET notes = ?, updated_at = datetime('now') WHERE id = ? AND notes = ?",
    [notes, id, current.notes]
  );
  if (!result.changes) {
    current.notes = (await get('SELECT notes FROM committees WHERE id = ?', [id])).notes;
    return clash();
  }
  emitCommitteeUpdate(id, 'notes');
  res.json({ ok: true, notes });
});

router.post('/:id/delegates', async (req, res) => {
  const id = Number(req.params.id);
  if (!canAccessCommittee(req.user, id)) {
    return res.status(403).json({ error: 'Access denied.' });
  }
  const country = String((req.body && req.body.country) || '').trim();
  const delegateName = String((req.body && req.body.delegate_name) || '').trim();
  const attendance = String((req.body && req.body.attendance) || 'Absent');
  if (!country) {
    return res.status(400).json({ error: 'Country or delegation name is required.' });
  }
  try {
    await run(
      'INSERT INTO delegates (committee_id, country, delegate_name, attendance) VALUES (?, ?, ?, ?)',
      [id, country, delegateName, attendance]
    );
  } catch (_) {
    return res.status(409).json({ error: 'That country is already listed in this committee.' });
  }
  const committee = await get('SELECT session_number FROM committees WHERE id = ?', [id]);
  await addSessionLog(id, committee.session_number, req.user.full_name, 'Roll Call', `Added delegation: ${country}.`);
  emitCommitteeUpdate(id, 'delegates');
  res.status(201).json(await getCommitteeSnapshot(id));
});

// Bulk import: one delegation per line, optionally "Country | Delegate name" (or a tab, as pasted from a spreadsheet).
const MAX_BULK = 250;

router.post('/:id/delegates/bulk', async (req, res) => {
  const id = Number(req.params.id);
  if (!canAccessCommittee(req.user, id)) {
    return res.status(403).json({ error: 'Access denied.' });
  }
  const committee = await get('SELECT session_number FROM committees WHERE id = ?', [id]);
  if (!committee) return res.status(404).json({ error: 'Committee not found.' });
  const b = req.body || {};
  const attendance = ['Present and Voting', 'Present', 'Absent'].includes(b.attendance) ? b.attendance : 'Absent';
  const lines = String(b.list || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return res.status(400).json({ error: 'Type or paste at least one country.' });
  if (lines.length > MAX_BULK) {
    return res.status(400).json({ error: `Import at most ${MAX_BULK} delegations at a time.` });
  }

  const rows = await all('SELECT country FROM delegates WHERE committee_id = ?', [id]);
  const taken = new Set(rows.map((r) => r.country.toLowerCase()));
  const fresh = [];
  const skipped = [];
  for (const line of lines) {
    const [country, delegateName = ''] = line.split(/\||\t/).map((part) => part.trim());
    if (!country) continue;
    if (taken.has(country.toLowerCase())) {
      skipped.push(country);
      continue;
    }
    taken.add(country.toLowerCase());
    fresh.push({ country, delegateName });
  }

  if (fresh.length) {
    await batch(fresh.map((d) => ({
      sql: 'INSERT OR IGNORE INTO delegates (committee_id, country, delegate_name, attendance) VALUES (?, ?, ?, ?)',
      args: [id, d.country, d.delegateName, attendance]
    })));
    await addSessionLog(id, committee.session_number, req.user.full_name, 'Roll Call', `Imported ${fresh.length} delegations.`);
    emitCommitteeUpdate(id, 'delegates');
  }
  res.status(201).json({ added: fresh.length, skipped, snapshot: await getCommitteeSnapshot(id) });
});

// Results as a spreadsheet file (CSV opens in Excel and Google Sheets).
function csvCell(value) {
  let text = String(value ?? '');
  // A cell starting with these would run as a formula when the file is opened.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

router.get('/:id/export.csv', async (req, res) => {
  const id = Number(req.params.id);
  if (!canAccessCommittee(req.user, id)) {
    return res.status(403).json({ error: 'Access denied.' });
  }
  const committee = await get('SELECT code FROM committees WHERE id = ?', [id]);
  if (!committee) return res.status(404).json({ error: 'Committee not found.' });
  const delegates = await all('SELECT * FROM delegates WHERE committee_id = ? ORDER BY country ASC', [id]);

  const table = [[
    'Country', 'Delegate', 'Attendance', 'Speeches', 'Speaking time (seconds)',
    'Diplomacy', 'Content', 'Participation', 'Total (out of 30)', 'Remarks'
  ]];
  for (const d of delegates) {
    table.push([
      d.country, d.delegate_name, d.attendance, d.speeches_count, d.total_speaking_seconds,
      d.score_diplomacy, d.score_content, d.score_participation,
      d.score_diplomacy + d.score_content + d.score_participation, d.remarks
    ]);
  }
  const fileName = `${committee.code.replace(/[^A-Za-z0-9_-]+/g, '-')}-results.csv`;
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', `attachment; filename="${fileName}"`);
  res.set('Cache-Control', 'no-store');
  // The leading mark tells Excel the file is UTF-8, so names with accents display correctly.
  res.send(`\uFEFF${table.map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`);
});

// Shared timers, so every desk of a committee shows the same countdown.
router.get('/:id/timers', async (req, res) => {
  const id = Number(req.params.id);
  if (!canAccessCommittee(req.user, id)) {
    return res.status(403).json({ error: 'Access denied.' });
  }
  const row = await get('SELECT state, at, version FROM committee_timers WHERE committee_id = ?', [id]);
  if (!row) return res.json({ version: 0, state: null });
  res.json({ version: row.version, state: JSON.parse(row.state), age_ms: Math.max(0, Date.now() - row.at) });
});

router.put('/:id/timers', async (req, res) => {
  const id = Number(req.params.id);
  if (!canAccessCommittee(req.user, id)) {
    return res.status(403).json({ error: 'Access denied.' });
  }
  if (!(await get('SELECT id FROM committees WHERE id = ?', [id]))) {
    return res.status(404).json({ error: 'Committee not found.' });
  }
  const b = req.body || {};
  const s = b.state || {};
  const seconds = (v) => Math.max(0, Math.min(7200, Math.floor(Number(v) || 0)));
  const ref = (v) => (Number(v) > 0 ? Number(v) : null);
  const state = {
    speakerRunning: Boolean(s.speakerRunning),
    speakerRemaining: seconds(s.speakerRemaining),
    speakerTotal: seconds(s.speakerTotal),
    speakerTargetId: ref(s.speakerTargetId),
    caucusRunning: Boolean(s.caucusRunning),
    caucusRemaining: seconds(s.caucusRemaining),
    caucusSpeakerRemaining: seconds(s.caucusSpeakerRemaining),
    caucusId: ref(s.caucusId)
  };
  const elapsed = Math.max(0, Math.min(2000, Number(b.elapsed_ms) || 0));
  const row = await get(
    `INSERT INTO committee_timers (committee_id, state, at) VALUES (?, ?, ?)
     ON CONFLICT(committee_id) DO UPDATE SET state = excluded.state, at = excluded.at, version = version + 1
     RETURNING version`,
    [id, JSON.stringify(state), Date.now() - elapsed]
  );
  broadcast(
    'timer_update',
    { committee_id: id, version: row.version },
    (user) => canAccessCommittee(user, id)
  );
  res.json({ version: row.version });
});

router.patch('/:id/delegates/:delegateId', async (req, res) => {
  const id = Number(req.params.id);
  const delegateId = Number(req.params.delegateId);
  if (!canAccessCommittee(req.user, id)) {
    return res.status(403).json({ error: 'Access denied.' });
  }
  const existing = await get('SELECT * FROM delegates WHERE id = ? AND committee_id = ?', [delegateId, id]);
  if (!existing) return res.status(404).json({ error: 'Delegate not found.' });

  const b = req.body || {};
  const attendance = b.attendance !== undefined ? b.attendance : existing.attendance;
  const delegateName = b.delegate_name !== undefined ? String(b.delegate_name).trim() : existing.delegate_name;
  const scoreDip = b.score_diplomacy !== undefined ? Math.max(0, Math.min(10, Number(b.score_diplomacy) || 0)) : existing.score_diplomacy;
  const scoreCon = b.score_content !== undefined ? Math.max(0, Math.min(10, Number(b.score_content) || 0)) : existing.score_content;
  const scorePar = b.score_participation !== undefined ? Math.max(0, Math.min(10, Number(b.score_participation) || 0)) : existing.score_participation;
  const remarks = b.remarks !== undefined ? String(b.remarks) : existing.remarks;

  const scores = ['score_diplomacy', 'score_content', 'score_participation', 'remarks'];
  const next = { score_diplomacy: scoreDip, score_content: scoreCon, score_participation: scorePar, remarks };
  if (clashingFields(existing, b.base, next, scores).length) {
    return res.status(409).json({
      error: `Someone else changed the evaluation for ${existing.country}.`,
      conflict: true,
      current: existing
    });
  }

  await run(
    `UPDATE delegates
     SET attendance = ?, delegate_name = ?, score_diplomacy = ?, score_content = ?, score_participation = ?, remarks = ?
     WHERE id = ? AND committee_id = ?`,
    [attendance, delegateName, scoreDip, scoreCon, scorePar, remarks, delegateId, id]
  );

  emitCommitteeUpdate(id, 'delegates');
  res.json(await getCommitteeSnapshot(id));
});

router.delete('/:id/delegates/:delegateId', async (req, res) => {
  const id = Number(req.params.id);
  const delegateId = Number(req.params.delegateId);
  if (!canAccessCommittee(req.user, id)) {
    return res.status(403).json({ error: 'Access denied.' });
  }
  await run('DELETE FROM delegates WHERE id = ? AND committee_id = ?', [delegateId, id]);
  emitCommitteeUpdate(id, 'delegates');
  res.json(await getCommitteeSnapshot(id));
});

router.post('/:id/speakers', async (req, res) => {
  const id = Number(req.params.id);
  if (!canAccessCommittee(req.user, id)) {
    return res.status(403).json({ error: 'Access denied.' });
  }
  const delegateId = Number(req.body && req.body.delegate_id);
  const duration = Math.max(15, Math.min(600, Number(req.body && req.body.duration_seconds) || 60));
  const delegate = await get('SELECT * FROM delegates WHERE id = ? AND committee_id = ?', [delegateId, id]);
  if (!delegate) return res.status(404).json({ error: 'Select a valid delegate from this committee.' });

  const maxRow = await get(
    "SELECT COALESCE(MAX(position), 0) AS max_pos FROM speakers_list WHERE committee_id = ? AND status IN ('Waiting', 'Speaking')",
    [id]
  );
  const nextPos = (maxRow ? Number(maxRow.max_pos) : 0) + 1;
  await run(
    'INSERT INTO speakers_list (committee_id, delegate_id, position, duration_seconds, status) VALUES (?, ?, ?, ?, ?)',
    [id, delegateId, nextPos, duration, 'Waiting']
  );
  emitCommitteeUpdate(id, 'speakers');
  res.status(201).json(await getCommitteeSnapshot(id));
});

router.post('/:id/speakers/:speakerId/complete', async (req, res) => {
  const id = Number(req.params.id);
  const speakerId = Number(req.params.speakerId);
  if (!canAccessCommittee(req.user, id)) {
    return res.status(403).json({ error: 'Access denied.' });
  }
  const entry = await get(
    `SELECT s.*, d.country FROM speakers_list s JOIN delegates d ON d.id = s.delegate_id
     WHERE s.id = ? AND s.committee_id = ?`,
    [speakerId, id]
  );
  if (!entry) return res.status(404).json({ error: 'Speaker entry not found.' });

  const spokenSeconds = Math.max(0, Math.min(1800, Number(req.body && req.body.spoken_seconds) || entry.duration_seconds));
  const yieldTo = String((req.body && req.body.yield_to) || '').trim();

  await run("UPDATE speakers_list SET status = 'Completed', yield_to = ? WHERE id = ?", [yieldTo, speakerId]);
  await run(
    'UPDATE delegates SET speeches_count = speeches_count + 1, total_speaking_seconds = total_speaking_seconds + ? WHERE id = ?',
    [spokenSeconds, entry.delegate_id]
  );

  const committee = await get('SELECT session_number FROM committees WHERE id = ?', [id]);
  const note = yieldTo
    ? `${entry.country} spoke (${spokenSeconds}s, yielded to ${yieldTo}).`
    : `${entry.country} completed speech (${spokenSeconds}s).`;
  await addSessionLog(id, committee.session_number, req.user.full_name, 'Speech', note);

  emitCommitteeUpdate(id, 'speakers');
  res.json(await getCommitteeSnapshot(id));
});

router.delete('/:id/speakers/:speakerId', async (req, res) => {
  const id = Number(req.params.id);
  const speakerId = Number(req.params.speakerId);
  if (!canAccessCommittee(req.user, id)) {
    return res.status(403).json({ error: 'Access denied.' });
  }
  await run('DELETE FROM speakers_list WHERE id = ? AND committee_id = ?', [speakerId, id]);
  emitCommitteeUpdate(id, 'speakers');
  res.json(await getCommitteeSnapshot(id));
});

router.post('/:id/caucuses', async (req, res) => {
  const id = Number(req.params.id);
  if (!canAccessCommittee(req.user, id)) {
    return res.status(403).json({ error: 'Access denied.' });
  }
  const b = req.body || {};
  const type = b.type === 'Unmoderated' ? 'Unmoderated' : 'Moderated';
  const topic = String(b.topic || '').trim();
  const proposedBy = String(b.proposed_by || '').trim();
  const totalMinutes = Math.max(1, Math.min(120, Number(b.total_minutes) || 10));
  const speakerSeconds = type === 'Moderated' ? Math.max(15, Math.min(300, Number(b.speaker_seconds) || 60)) : 0;

  if (!topic) return res.status(400).json({ error: 'Please enter a caucus topic or purpose.' });

  await run("UPDATE caucuses SET status = 'Completed', completed_at = datetime('now') WHERE committee_id = ? AND status = 'Active'", [id]);
  await run(
    `INSERT INTO caucuses (committee_id, type, topic, proposed_by, total_seconds, speaker_seconds, status)
     VALUES (?, ?, ?, ?, ?, ?, 'Active')`,
    [id, type, topic, proposedBy, totalMinutes * 60, speakerSeconds]
  );

  const committee = await get('SELECT session_number FROM committees WHERE id = ?', [id]);
  await addSessionLog(
    id,
    committee.session_number,
    req.user.full_name,
    'Caucus',
    `Started ${type} Caucus: "${topic}" (${totalMinutes} min${speakerSeconds ? ` / ${speakerSeconds}s per speaker` : ''}).`
  );

  emitCommitteeUpdate(id, 'caucuses');
  res.status(201).json(await getCommitteeSnapshot(id));
});

router.patch('/:id/caucuses/:caucusId', async (req, res) => {
  const id = Number(req.params.id);
  const caucusId = Number(req.params.caucusId);
  if (!canAccessCommittee(req.user, id)) {
    return res.status(403).json({ error: 'Access denied.' });
  }
  const existing = await get('SELECT * FROM caucuses WHERE id = ? AND committee_id = ?', [caucusId, id]);
  if (!existing) return res.status(404).json({ error: 'Caucus not found.' });

  const b = req.body || {};
  const status = b.status || existing.status;
  const elapsed = b.elapsed_seconds !== undefined ? Number(b.elapsed_seconds) : existing.elapsed_seconds;
  const notes = b.notes !== undefined ? String(b.notes) : existing.notes;
  const completedAt = status === 'Completed' ? new Date().toISOString() : existing.completed_at;

  await run(
    'UPDATE caucuses SET status = ?, elapsed_seconds = ?, notes = ?, completed_at = ? WHERE id = ? AND committee_id = ?',
    [status, elapsed, notes, completedAt, caucusId, id]
  );
  emitCommitteeUpdate(id, 'caucuses');
  res.json(await getCommitteeSnapshot(id));
});

router.post('/:id/motions', async (req, res) => {
  const id = Number(req.params.id);
  if (!canAccessCommittee(req.user, id)) {
    return res.status(403).json({ error: 'Access denied.' });
  }
  const b = req.body || {};
  const motionType = String(b.motion_type || 'Moderated Caucus').trim();
  const title = String(b.title || '').trim();
  const proposedBy = String(b.proposed_by || '').trim();
  const details = String(b.details || '').trim();
  const majorityType = b.majority_type === 'Two-Thirds' ? 'Two-Thirds' : 'Simple Majority';

  if (!title) return res.status(400).json({ error: 'Motion title is required.' });

  await run(
    `INSERT INTO motions (committee_id, motion_type, title, proposed_by, details, majority_type, status)
     VALUES (?, ?, ?, ?, ?, ?, 'Pending')`,
    [id, motionType, title, proposedBy, details, majorityType]
  );
  const committee = await get('SELECT session_number FROM committees WHERE id = ?', [id]);
  await addSessionLog(id, committee.session_number, req.user.full_name, 'Motion', `Logged motion: ${title} (${proposedBy || 'Delegate'}).`);

  emitCommitteeUpdate(id, 'motions');
  res.status(201).json(await getCommitteeSnapshot(id));
});

router.patch('/:id/motions/:motionId', async (req, res) => {
  const id = Number(req.params.id);
  const motionId = Number(req.params.motionId);
  if (!canAccessCommittee(req.user, id)) {
    return res.status(403).json({ error: 'Access denied.' });
  }
  const existing = await get('SELECT * FROM motions WHERE id = ? AND committee_id = ?', [motionId, id]);
  if (!existing) return res.status(404).json({ error: 'Motion not found.' });

  const b = req.body || {};
  const votesFor = b.votes_for !== undefined ? Math.max(0, Number(b.votes_for) || 0) : existing.votes_for;
  const votesAgainst = b.votes_against !== undefined ? Math.max(0, Number(b.votes_against) || 0) : existing.votes_against;
  const votesAbstain = b.votes_abstain !== undefined ? Math.max(0, Number(b.votes_abstain) || 0) : existing.votes_abstain;

  const votes = ['votes_for', 'votes_against', 'votes_abstain'];
  const nextVotes = { votes_for: votesFor, votes_against: votesAgainst, votes_abstain: votesAbstain };
  if (clashingFields(existing, b.base, nextVotes, votes).length) {
    return res.status(409).json({
      error: `Someone else changed the vote count for "${existing.title}".`,
      conflict: true,
      current: existing
    });
  }

  let status = b.status || existing.status;
  if (b.auto_tally) {
    const voting = votesFor + votesAgainst;
    if (existing.majority_type === 'Two-Thirds') {
      status = voting > 0 && votesFor * 3 >= voting * 2 ? 'Passed' : 'Failed';
    } else {
      status = votesFor > votesAgainst ? 'Passed' : 'Failed';
    }
  }

  await run(
    'UPDATE motions SET votes_for = ?, votes_against = ?, votes_abstain = ?, status = ? WHERE id = ? AND committee_id = ?',
    [votesFor, votesAgainst, votesAbstain, status, motionId, id]
  );

  const committee = await get('SELECT session_number FROM committees WHERE id = ?', [id]);
  await addSessionLog(
    id,
    committee.session_number,
    req.user.full_name,
    'Vote',
    `Motion "${existing.title}" marked ${status} (${votesFor}-${votesAgainst}-${votesAbstain}).`
  );
  await logAudit(req.user, 'Recorded Vote', existing.title, `Committee #${id}: ${status} (${votesFor}-${votesAgainst}-${votesAbstain})`);

  emitCommitteeUpdate(id, 'motions');
  res.json(await getCommitteeSnapshot(id));
});

router.delete('/:id/motions/:motionId', async (req, res) => {
  const id = Number(req.params.id);
  const motionId = Number(req.params.motionId);
  if (!canAccessCommittee(req.user, id)) {
    return res.status(403).json({ error: 'Access denied.' });
  }
  await run('DELETE FROM motions WHERE id = ? AND committee_id = ?', [motionId, id]);
  emitCommitteeUpdate(id, 'motions');
  res.json(await getCommitteeSnapshot(id));
});

module.exports = router;
