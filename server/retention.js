const { run } = require('./db');

// Deletes chat messages older than MESSAGE_RETENTION_DAYS. Unset or 0 keeps everything.
function startMessageCleanup() {
  const days = Math.floor(Number(process.env.MESSAGE_RETENTION_DAYS) || 0);
  if (days < 1) return;

  const clean = () =>
    run("DELETE FROM messages WHERE created_at < datetime('now', ?)", [`-${days} days`])
      .then(({ changes }) => changes && console.log(`Removed ${changes} messages older than ${days} days.`))
      .catch((err) => console.error('Message cleanup failed:', err));

  clean();
  setInterval(clean, 60 * 60 * 1000).unref();
}

module.exports = { startMessageCleanup };
