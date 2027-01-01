const clients = new Set();

function addClient(res, user) {
  const client = { res, user };
  clients.add(client);
  return client;
}

function removeClient(client) {
  clients.delete(client);
}

function disconnectUser(userId) {
  for (const client of clients) {
    if (client.user && Number(client.user.id) === Number(userId)) {
      clients.delete(client);
      client.res.end();
    }
  }
}

function broadcast(eventName, payload, filterFn = null) {
  const data = JSON.stringify(payload);
  const frame = `event: ${eventName}\ndata: ${data}\n\n`;
  for (const client of clients) {
    if (filterFn && !filterFn(client.user)) continue;
    try {
      client.res.write(frame);
    } catch (_) {
      clients.delete(client);
    }
  }
}

function getOnlineUserIds() {
  const ids = new Set();
  for (const client of clients) {
    if (client.user && client.user.id) ids.add(client.user.id);
  }
  return Array.from(ids);
}

module.exports = {
  addClient,
  removeClient,
  disconnectUser,
  broadcast,
  getOnlineUserIds
};
