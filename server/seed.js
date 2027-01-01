const { get, run } = require('./db');

// Password hash for the first admin account. The plain password is not stored anywhere.
const FIRST_ADMIN_HASH = '0c4ab055f0a458d21739ff10abd7cca2:02044f3c0a3b9b0e227aeb1856af2d4eae2ff0017193ae4865749172ecc2c3ad6c8251e7be179fb81ff540f15137033de4809e666c4d7c9e362de66d35c1cc9f';

const SHARED_CHANNELS = [
  ['general-conference', 'Announcements and open coordination for all staff.', 'all'],
  ['oc-logistics-requests', 'Requesting water, runners, microphones, placards and printouts.', 'all'],
  ['eb-secretariat', 'Private channel for Chairs, Vice-Chairs, Secretariat and Head of IT.', 'eb_admin']
];

async function seedIfEmpty() {
  for (const [slug, description, scope] of SHARED_CHANNELS) {
    await run('INSERT OR IGNORE INTO channels (slug, name, description, scope) VALUES (?, ?, ?, ?)', [slug, slug, description, scope]);
  }

  const existing = await get('SELECT COUNT(*) AS count FROM users');
  if (existing && Number(existing.count) > 0) return;

  await run(
    'INSERT INTO users (username, password_hash, full_name, role, title) VALUES (?, ?, ?, ?, ?)',
    ['admin', FIRST_ADMIN_HASH, 'Administrator', 'admin', 'Head of IT']
  );
  console.log('Created the first admin account (username: admin).');
}

module.exports = { seedIfEmpty };
