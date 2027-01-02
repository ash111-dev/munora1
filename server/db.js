const fs = require('fs');
const path = require('path');
const { createClient } = require('@libsql/client');

const DATA_DIR = path.join(__dirname, '..', 'data');
const LOCAL_DB_FILE = path.join(DATA_DIR, 'munora.sqlite');

const TURSO_URL = (process.env.TURSO_DATABASE_URL || '').trim();
const TURSO_TOKEN = (process.env.TURSO_AUTH_TOKEN || '').trim();
const IS_CLOUD = Boolean(TURSO_URL);
const DB_LABEL = IS_CLOUD ? TURSO_URL : LOCAL_DB_FILE;

let client = null;

function ensureDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function normalizeRow(row) {
  if (!row) return null;
  const out = {};
  for (const [k, v] of Object.entries(row)) {
    out[k] = typeof v === 'bigint' ? Number(v) : v;
  }
  return out;
}

async function all(sql, params = []) {
  const res = await client.execute({ sql, args: params });
  return res.rows.map(normalizeRow);
}

async function get(sql, params = []) {
  const rows = await all(sql, params);
  return rows.length > 0 ? rows[0] : null;
}

async function run(sql, params = []) {
  const res = await client.execute({ sql, args: params });
  return {
    lastInsertRowid: res.lastInsertRowid !== undefined && res.lastInsertRowid !== null ? Number(res.lastInsertRowid) : 0,
    changes: Number(res.rowsAffected || 0)
  };
}

async function batch(statements) {
  return client.batch(statements, 'write');
}

const SCHEMA_STATEMENTS = [
  'PRAGMA foreign_keys = ON',

  `CREATE TABLE IF NOT EXISTS committees (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    agenda TEXT NOT NULL DEFAULT '',
    room TEXT NOT NULL DEFAULT '',
    session_number INTEGER NOT NULL DEFAULT 1,
    total_sessions INTEGER NOT NULL DEFAULT 4,
    session_status TEXT NOT NULL DEFAULT 'Not Started',
    session_elapsed_seconds INTEGER NOT NULL DEFAULT 0,
    session_started_at TEXT,
    default_speaking_time INTEGER NOT NULL DEFAULT 60,
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,

  `CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    full_name TEXT NOT NULL,
    role TEXT NOT NULL,
    title TEXT NOT NULL DEFAULT '',
    committee_id INTEGER,
    email TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    is_active INTEGER NOT NULL DEFAULT 1,
    last_seen_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (committee_id) REFERENCES committees(id) ON DELETE SET NULL
  )`,

  `CREATE TABLE IF NOT EXISTS auth_sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    expires_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  )`,

  `CREATE TABLE IF NOT EXISTS delegates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    committee_id INTEGER NOT NULL,
    country TEXT NOT NULL,
    delegate_name TEXT NOT NULL DEFAULT '',
    attendance TEXT NOT NULL DEFAULT 'Absent',
    speeches_count INTEGER NOT NULL DEFAULT 0,
    total_speaking_seconds INTEGER NOT NULL DEFAULT 0,
    score_diplomacy INTEGER NOT NULL DEFAULT 0,
    score_content INTEGER NOT NULL DEFAULT 0,
    score_participation INTEGER NOT NULL DEFAULT 0,
    remarks TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(committee_id, country),
    FOREIGN KEY (committee_id) REFERENCES committees(id) ON DELETE CASCADE
  )`,

  `CREATE TABLE IF NOT EXISTS speakers_list (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    committee_id INTEGER NOT NULL,
    delegate_id INTEGER NOT NULL,
    position INTEGER NOT NULL DEFAULT 1,
    duration_seconds INTEGER NOT NULL DEFAULT 60,
    status TEXT NOT NULL DEFAULT 'Waiting',
    yield_to TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (committee_id) REFERENCES committees(id) ON DELETE CASCADE,
    FOREIGN KEY (delegate_id) REFERENCES delegates(id) ON DELETE CASCADE
  )`,

  `CREATE TABLE IF NOT EXISTS caucuses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    committee_id INTEGER NOT NULL,
    type TEXT NOT NULL,
    topic TEXT NOT NULL,
    proposed_by TEXT NOT NULL DEFAULT '',
    total_seconds INTEGER NOT NULL,
    speaker_seconds INTEGER NOT NULL DEFAULT 0,
    elapsed_seconds INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'Active',
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    completed_at TEXT,
    FOREIGN KEY (committee_id) REFERENCES committees(id) ON DELETE CASCADE
  )`,

  `CREATE TABLE IF NOT EXISTS motions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    committee_id INTEGER NOT NULL,
    motion_type TEXT NOT NULL,
    title TEXT NOT NULL,
    proposed_by TEXT NOT NULL DEFAULT '',
    details TEXT NOT NULL DEFAULT '',
    majority_type TEXT NOT NULL DEFAULT 'Simple Majority',
    votes_for INTEGER NOT NULL DEFAULT 0,
    votes_against INTEGER NOT NULL DEFAULT 0,
    votes_abstain INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'Pending',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (committee_id) REFERENCES committees(id) ON DELETE CASCADE
  )`,

  `CREATE TABLE IF NOT EXISTS session_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    committee_id INTEGER NOT NULL,
    session_number INTEGER NOT NULL,
    actor_name TEXT NOT NULL,
    entry_type TEXT NOT NULL,
    summary TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (committee_id) REFERENCES committees(id) ON DELETE CASCADE
  )`,

  `CREATE TABLE IF NOT EXISTS channels (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    slug TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    scope TEXT NOT NULL DEFAULT 'all',
    committee_id INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (committee_id) REFERENCES committees(id) ON DELETE CASCADE
  )`,

  `CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    channel_id INTEGER,
    sender_id INTEGER NOT NULL,
    recipient_id INTEGER,
    body TEXT NOT NULL,
    message_type TEXT NOT NULL DEFAULT 'chat',
    metadata_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (channel_id) REFERENCES channels(id) ON DELETE CASCADE,
    FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (recipient_id) REFERENCES users(id) ON DELETE CASCADE
  )`,

  `CREATE TABLE IF NOT EXISTS oc_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    committee_id INTEGER,
    room TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL,
    priority TEXT NOT NULL DEFAULT 'Normal',
    note TEXT NOT NULL DEFAULT '',
    requested_by_id INTEGER NOT NULL,
    acknowledged_by_id INTEGER,
    resolved_by_id INTEGER,
    status TEXT NOT NULL DEFAULT 'Open',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    acknowledged_at TEXT,
    resolved_at TEXT,
    FOREIGN KEY (committee_id) REFERENCES committees(id) ON DELETE SET NULL,
    FOREIGN KEY (requested_by_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (acknowledged_by_id) REFERENCES users(id) ON DELETE SET NULL,
    FOREIGN KEY (resolved_by_id) REFERENCES users(id) ON DELETE SET NULL
  )`,

  `CREATE TABLE IF NOT EXISTS audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    actor_name TEXT NOT NULL DEFAULT 'System',
    action TEXT NOT NULL,
    target TEXT NOT NULL DEFAULT '',
    details TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
  )`,

  // One shared speaker and caucus timer per committee. "at" is when it was last set, in milliseconds.
  `CREATE TABLE IF NOT EXISTS committee_timers (
    committee_id INTEGER PRIMARY KEY,
    state TEXT NOT NULL,
    at INTEGER NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    FOREIGN KEY (committee_id) REFERENCES committees(id) ON DELETE CASCADE
  )`,

  // Wrong-password counter, kept here so a server restart does not clear a lockout.
  `CREATE TABLE IF NOT EXISTS login_failures (
    key TEXT PRIMARY KEY,
    count INTEGER NOT NULL,
    last INTEGER NOT NULL
  )`
];

async function initDb() {
  if (IS_CLOUD) {
    client = createClient({
      url: TURSO_URL,
      authToken: TURSO_TOKEN || undefined
    });
  } else {
    ensureDir();
    client = createClient({
      url: `file:${LOCAL_DB_FILE}`
    });
  }

  for (const stmt of SCHEMA_STATEMENTS) {
    await client.execute(stmt);
  }
  // Added after the first release, so existing databases need the column too.
  const columns = await all('PRAGMA table_info(messages)');
  if (!columns.some((c) => c.name === 'edited_at')) {
    await client.execute('ALTER TABLE messages ADD COLUMN edited_at TEXT');
  }
  return client;
}

module.exports = {
  DB_PATH: DB_LABEL,
  LOCAL_DB_FILE,
  IS_CLOUD,
  initDb,
  all,
  get,
  run,
  batch
};
