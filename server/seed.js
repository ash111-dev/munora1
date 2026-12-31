const { get, run } = require('./db');
const { hashPassword } = require('./auth');

async function seedIfEmpty() {
  const existing = await get('SELECT COUNT(*) AS count FROM committees');
  if (existing && Number(existing.count) > 0) {
    return;
  }

  console.log('Seeding initial Munora conference data...');

  const unsc = (await run(
    `INSERT INTO committees (code, name, agenda, room, session_number, total_sessions, session_status, session_elapsed_seconds, default_speaking_time, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      'UNSC',
      'United Nations Security Council',
      'Addressing Maritime Security and Freedom of Navigation in the Indo-Pacific',
      'Hall A (Main Auditorium)',
      1,
      4,
      'Active',
      1840,
      90,
      'Opening roll call complete. P5 statements concluded smoothly. Delegates preparing first draft working papers on maritime patrol coordination.'
    ]
  )).lastInsertRowid;

  const unhrc = (await run(
    `INSERT INTO committees (code, name, agenda, room, session_number, total_sessions, session_status, session_elapsed_seconds, default_speaking_time, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      'UNHRC',
      'United Nations Human Rights Council',
      'Protecting Digital Privacy Rights and Preventing Algorithmic Discrimination',
      'Hall B (Senate Wing)',
      1,
      4,
      'On Break',
      2700,
      60,
      'Strong debate during the first moderated caucus on biometric surveillance safeguards. Resume with formal draft resolution Q&A after tea break.'
    ]
  )).lastInsertRowid;

  const ecosoc = (await run(
    `INSERT INTO committees (code, name, agenda, room, session_number, total_sessions, session_status, session_elapsed_seconds, default_speaking_time, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      'ECOSOC',
      'Economic and Social Council',
      'Financing Climate-Resilient Infrastructure for Developing Nations',
      'Room 204 (East Block)',
      1,
      4,
      'Not Started',
      0,
      60,
      'Committee room setup verified. Placards arranged alphabetically. Ready for Session 1 gavel-in.'
    ]
  )).lastInsertRowid;

  const adminId = (await run(
    `INSERT INTO users (username, password_hash, full_name, role, title, committee_id, email, phone)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ['admin', hashPassword('Admin2026!'), 'Priya Gurung', 'admin', 'Head of IT', null, 'it@munora.local', '+977-9800000001']
  )).lastInsertRowid;

  const secgenId = (await run(
    `INSERT INTO users (username, password_hash, full_name, role, title, committee_id, email, phone)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ['secgen', hashPassword('SecGen2026!'), 'Daniel Koirala', 'secretariat', 'Secretary-General', null, 'secgen@munora.local', '+977-9800000002']
  )).lastInsertRowid;

  const chairUnscId = (await run(
    `INSERT INTO users (username, password_hash, full_name, role, title, committee_id, email, phone)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ['chair.unsc', hashPassword('Munora2026!'), 'Aarav Sharma', 'chair', 'Chair', unsc, 'unsc.chair@munora.local', '+977-9800000011']
  )).lastInsertRowid;

  const vcUnscId = (await run(
    `INSERT INTO users (username, password_hash, full_name, role, title, committee_id, email, phone)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ['vc.unsc', hashPassword('Munora2026!'), 'Maya Lin', 'vice_chair', 'Vice-Chair', unsc, 'unsc.vc@munora.local', '+977-9800000012']
  )).lastInsertRowid;

  const chairUnhrcId = (await run(
    `INSERT INTO users (username, password_hash, full_name, role, title, committee_id, email, phone)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ['chair.unhrc', hashPassword('Munora2026!'), 'Rohan Thapa', 'chair', 'Chair', unhrc, 'unhrc.chair@munora.local', '+977-9800000021']
  )).lastInsertRowid;

  await run(
    `INSERT INTO users (username, password_hash, full_name, role, title, committee_id, email, phone)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ['chair.ecosoc', hashPassword('Munora2026!'), 'Clara Bennett', 'chair', 'Chair', ecosoc, 'ecosoc.chair@munora.local', '+977-9800000031']
  );

  const oc1Id = (await run(
    `INSERT INTO users (username, password_hash, full_name, role, title, committee_id, email, phone)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ['oc.logistics1', hashPassword('Logistics2026!'), 'Suman Rai', 'oc_logistics', 'OC Logistics Lead', null, 'logistics1@munora.local', '+977-9800000051']
  )).lastInsertRowid;

  await run(
    `INSERT INTO users (username, password_hash, full_name, role, title, committee_id, email, phone)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ['oc.logistics2', hashPassword('Logistics2026!'), 'Nina Joshi', 'oc_logistics', 'OC Logistics Runner', null, 'logistics2@munora.local', '+977-9800000052']
  );

  const unscDelegates = [
    ['United States', 'Elena Brooks', 'Present and Voting', 2, 165, 8, 9, 9, 'Clear opening framing on joint maritime monitoring.'],
    ['United Kingdom', 'Oliver Grant', 'Present and Voting', 2, 150, 9, 8, 8, 'Strong diplomatic tone; actively building consensus.'],
    ['France', 'Camille Laurent', 'Present and Voting', 1, 82, 8, 8, 7, 'Raised important legal nuance under UNCLOS.'],
    ['China', 'Wei Chen', 'Present and Voting', 2, 174, 8, 9, 8, 'Firm stance on sovereignty and regional dialogue.'],
    ['Russian Federation', 'Nikolai Petrov', 'Present', 1, 78, 7, 8, 7, 'Requested clarification on enforcement mechanisms.'],
    ['Japan', 'Haruto Sato', 'Present and Voting', 2, 162, 9, 9, 9, 'Proposed detailed humanitarian corridor clause.'],
    ['India', 'Ananya Verma', 'Present and Voting', 1, 85, 8, 8, 8, 'Balanced intervention bridging blocs effectively.'],
    ['Brazil', 'Mateus Silva', 'Present', 1, 68, 7, 7, 7, 'Focused on commercial shipping insurance stability.'],
    ['Singapore', 'Rachel Tan', 'Present and Voting', 2, 148, 9, 8, 8, 'Sharp technical input on strait navigation protocols.'],
    ['Australia', 'Liam Carter', 'Absent', 0, 0, 0, 0, 0, 'Not yet checked in for Session 1.']
  ];

  const unscIds = {};
  for (const d of unscDelegates) {
    unscIds[d[0]] = (await run(
      `INSERT INTO delegates (committee_id, country, delegate_name, attendance, speeches_count, total_speaking_seconds, score_diplomacy, score_content, score_participation, remarks)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [unsc, ...d]
    )).lastInsertRowid;
  }

  const unhrcDelegates = [
    ['Germany', 'Lukas Weber', 'Present and Voting', 2, 114, 9, 8, 8, 'Well-structured argument on GDPR-aligned safeguards.'],
    ['Kenya', 'Amina Ochieng', 'Present and Voting', 2, 118, 8, 9, 9, 'Highlighted digital inclusion challenges across East Africa.'],
    ['Nepal', 'Bibek Shrestha', 'Present and Voting', 1, 58, 8, 8, 8, 'Constructive point on cross-border data requests.'],
    ['Canada', 'Sophie Martin', 'Present', 1, 56, 7, 8, 7, 'Supported independent algorithmic audit boards.'],
    ['South Korea', 'Min-ji Park', 'Present and Voting', 1, 60, 8, 8, 8, 'Shared practical public-sector AI governance framework.'],
    ['Mexico', 'Diego Morales', 'Present', 0, 0, 0, 0, 0, ''],
    ['Poland', 'Katarzyna Nowak', 'Absent', 0, 0, 0, 0, 0, '']
  ];
  for (const d of unhrcDelegates) {
    await run(
      `INSERT INTO delegates (committee_id, country, delegate_name, attendance, speeches_count, total_speaking_seconds, score_diplomacy, score_content, score_participation, remarks)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [unhrc, ...d]
    );
  }

  const ecosocDelegates = [
    ['Norway', 'Ingrid Solberg', 'Absent', 0, 0, 0, 0, 0, ''],
    ['Bangladesh', 'Tariq Rahman', 'Absent', 0, 0, 0, 0, 0, ''],
    ['Indonesia', 'Putri Wijaya', 'Absent', 0, 0, 0, 0, 0, ''],
    ['Netherlands', 'Daan de Vries', 'Absent', 0, 0, 0, 0, 0, ''],
    ['Egypt', 'Nadia Hassan', 'Absent', 0, 0, 0, 0, 0, ''],
    ['Chile', 'Sofia Rojas', 'Absent', 0, 0, 0, 0, 0, '']
  ];
  for (const d of ecosocDelegates) {
    await run(
      `INSERT INTO delegates (committee_id, country, delegate_name, attendance, speeches_count, total_speaking_seconds, score_diplomacy, score_content, score_participation, remarks)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [ecosoc, ...d]
    );
  }

  await run(
    'INSERT INTO speakers_list (committee_id, delegate_id, position, duration_seconds, status) VALUES (?, ?, ?, ?, ?)',
    [unsc, unscIds['Japan'], 1, 90, 'Waiting']
  );
  await run(
    'INSERT INTO speakers_list (committee_id, delegate_id, position, duration_seconds, status) VALUES (?, ?, ?, ?, ?)',
    [unsc, unscIds['India'], 2, 90, 'Waiting']
  );
  await run(
    'INSERT INTO speakers_list (committee_id, delegate_id, position, duration_seconds, status) VALUES (?, ?, ?, ?, ?)',
    [unsc, unscIds['Singapore'], 3, 90, 'Waiting']
  );

  await run(
    `INSERT INTO caucuses (committee_id, type, topic, proposed_by, total_seconds, speaker_seconds, elapsed_seconds, status, notes, completed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now', '-25 minutes'))`,
    [unsc, 'Moderated', 'Early-Warning Information Sharing Frameworks', 'United Kingdom', 600, 60, 600, 'Completed', 'Broad agreement on voluntary regional maritime information hubs.']
  );
  await run(
    `INSERT INTO caucuses (committee_id, type, topic, proposed_by, total_seconds, speaker_seconds, elapsed_seconds, status, notes, completed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now', '-12 minutes'))`,
    [unhrc, 'Unmoderated', 'Merging Working Papers 1.1 and 1.2', 'Kenya', 900, 0, 900, 'Completed', 'Two blocs merged draft operative clauses on oversight.']
  );

  await run(
    `INSERT INTO motions (committee_id, motion_type, title, proposed_by, details, majority_type, votes_for, votes_against, votes_abstain, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [unsc, 'Moderated Caucus', 'Maritime Information Sharing (10 min / 60s)', 'United Kingdom', '10 minutes total, 60 seconds per speaker', 'Simple Majority', 7, 1, 1, 'Passed']
  );
  await run(
    `INSERT INTO motions (committee_id, motion_type, title, proposed_by, details, majority_type, votes_for, votes_against, votes_abstain, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [unsc, 'Draft Resolution', 'Introduce Working Paper 1.1 on Safe Shipping Lanes', 'Japan', 'Co-sponsored by Singapore, United Kingdom, France', 'Simple Majority', 0, 0, 0, 'Pending']
  );
  await run(
    `INSERT INTO motions (committee_id, motion_type, title, proposed_by, details, majority_type, votes_for, votes_against, votes_abstain, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [unhrc, 'Unmoderated Caucus', 'Bloc Consultation on Audit Standards (15 min)', 'Kenya', '15 minutes total unmoderated debate', 'Simple Majority', 5, 1, 0, 'Passed']
  );

  await run(
    'INSERT INTO session_logs (committee_id, session_number, actor_name, entry_type, summary) VALUES (?, ?, ?, ?, ?)',
    [unsc, 1, 'Aarav Sharma', 'Roll Call', '9 of 10 delegates marked present. Quorum established (Simple Majority: 5, Two-Thirds: 6).']
  );
  await run(
    'INSERT INTO session_logs (committee_id, session_number, actor_name, entry_type, summary) VALUES (?, ?, ?, ?, ?)',
    [unsc, 1, 'Maya Lin', 'Motion', 'Motion for Moderated Caucus (Maritime Information Sharing) passed 7-1-1.']
  );
  await run(
    'INSERT INTO session_logs (committee_id, session_number, actor_name, entry_type, summary) VALUES (?, ?, ?, ?, ?)',
    [unhrc, 1, 'Rohan Thapa', 'Session', 'Session 1 paused for scheduled 15-minute tea break.']
  );

  const generalChan = (await run(
    `INSERT INTO channels (slug, name, description, scope, committee_id) VALUES (?, ?, ?, ?, ?)`,
    ['general-conference', 'general-conference', 'Announcements and open coordination for all EB, Secretariat, and OC Logistics staff.', 'all', null]
  )).lastInsertRowid;

  const logisticsChan = (await run(
    `INSERT INTO channels (slug, name, description, scope, committee_id) VALUES (?, ?, ?, ?, ?)`,
    ['oc-logistics-requests', 'oc-logistics-requests', 'Live channel for requesting water, runners, microphones, placards, and printouts.', 'all', null]
  )).lastInsertRowid;

  const ebChan = (await run(
    `INSERT INTO channels (slug, name, description, scope, committee_id) VALUES (?, ?, ?, ?, ?)`,
    ['eb-secretariat', 'eb-secretariat', 'Private channel for Chairs, Vice-Chairs, Secretariat, and Head of IT only.', 'eb_admin', null]
  )).lastInsertRowid;

  const unscChan = (await run(
    `INSERT INTO channels (slug, name, description, scope, committee_id) VALUES (?, ?, ?, ?, ?)`,
    ['unsc-eb', 'unsc-eb', 'Internal coordination for the UNSC Executive Board and Secretariat.', 'committee', unsc]
  )).lastInsertRowid;

  await run(
    `INSERT INTO channels (slug, name, description, scope, committee_id) VALUES (?, ?, ?, ?, ?)`,
    ['unhrc-eb', 'unhrc-eb', 'Internal coordination for the UNHRC Executive Board and Secretariat.', 'committee', unhrc]
  );

  await run(
    `INSERT INTO channels (slug, name, description, scope, committee_id) VALUES (?, ?, ?, ?, ?)`,
    ['ecosoc-eb', 'ecosoc-eb', 'Internal coordination for the ECOSOC Executive Board and Secretariat.', 'committee', ecosoc]
  );

  await run(
    'INSERT INTO messages (channel_id, sender_id, body, message_type) VALUES (?, ?, ?, ?)',
    [generalChan, secgenId, 'Welcome everyone to Munora. Chairs are assigned directly to their committees. Please use #oc-logistics-requests or the Call OC button whenever your room needs assistance.', 'chat']
  );
  await run(
    'INSERT INTO messages (channel_id, sender_id, body, message_type) VALUES (?, ?, ?, ?)',
    [generalChan, adminId, 'All conference accounts are active. Reach out here if any room needs projector or mic troubleshooting.', 'chat']
  );
  await run(
    'INSERT INTO messages (channel_id, sender_id, body, message_type) VALUES (?, ?, ?, ?)',
    [logisticsChan, chairUnscId, 'Could we get one extra pitcher of water and 5 spare note chits delivered to Hall A when convenient?', 'chat']
  );
  await run(
    'INSERT INTO messages (channel_id, sender_id, body, message_type) VALUES (?, ?, ?, ?)',
    [logisticsChan, oc1Id, 'Copy that! Suman is heading up to Hall A right now with water and note chits.', 'chat']
  );
  await run(
    'INSERT INTO messages (channel_id, sender_id, body, message_type) VALUES (?, ?, ?, ?)',
    [ebChan, chairUnhrcId, 'UNHRC is on a short break. Quick question for Sec-Gen: should we push draft resolution submission deadline by 15 minutes?', 'chat']
  );
  await run(
    'INSERT INTO messages (channel_id, sender_id, body, message_type) VALUES (?, ?, ?, ?)',
    [unscChan, vcUnscId, 'I have logged Australia as absent for now and queued Japan, India, and Singapore on the GSL.', 'chat']
  );

  await run(
    'INSERT INTO messages (sender_id, recipient_id, body, message_type) VALUES (?, ?, ?, ?)',
    [chairUnscId, oc1Id, 'Hi Suman, please let us know once the printed copies of Working Paper 1.1 are ready.', 'chat']
  );
  await run(
    'INSERT INTO messages (sender_id, recipient_id, body, message_type) VALUES (?, ?, ?, ?)',
    [oc1Id, chairUnscId, 'Printing now! Nina will bring 12 copies to Hall A in about 3 minutes.', 'chat']
  );

  await run(
    `INSERT INTO oc_requests (committee_id, room, category, priority, note, requested_by_id, status)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [unsc, 'Hall A (Main Auditorium)', 'Print Draft Resolution', 'Urgent', 'Need 12 printed copies of Working Paper 1.1 for distribution before the vote.', chairUnscId, 'Open']
  );
  await run(
    `INSERT INTO oc_requests (committee_id, room, category, priority, note, requested_by_id, acknowledged_by_id, status, acknowledged_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now', '-5 minutes'))`,
    [unhrc, 'Hall B (Senate Wing)', 'Water / Refreshments', 'Normal', 'Refill water bottles on the dais during tea break.', chairUnhrcId, oc1Id, 'Acknowledged']
  );

  await run(
    'INSERT INTO audit_logs (user_id, actor_name, action, target, details) VALUES (?, ?, ?, ?, ?)',
    [adminId, 'Priya Gurung', 'System Initialized', 'Munora Server', 'Database created with 3 committees, 8 conference accounts, and messaging channels.']
  );

  console.log('Seed complete.');
}

module.exports = { seedIfEmpty };
