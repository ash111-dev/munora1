export async function apiRequest(url, options = {}) {
  const config = {
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {})
    },
    ...options
  };
  if (config.body && typeof config.body !== 'string') {
    config.body = JSON.stringify(config.body);
  }
  const res = await fetch(url, config);
  let data = null;
  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    data = await res.json();
  } else {
    data = await res.text();
  }
  if (!res.ok) {
    const err = new Error((data && data.error) || `Request failed (${res.status})`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

export const api = {
  get: (url) => apiRequest(url, { method: 'GET' }),
  post: (url, body) => apiRequest(url, { method: 'POST', body }),
  patch: (url, body) => apiRequest(url, { method: 'PATCH', body }),
  put: (url, body) => apiRequest(url, { method: 'PUT', body }),
  del: (url) => apiRequest(url, { method: 'DELETE' })
};

let eventSource = null;

export function connectLiveStream(handlers) {
  disconnectLiveStream();
  try {
    eventSource = new EventSource('/api/stream');
    for (const [eventName, fn] of Object.entries(handlers)) {
      eventSource.addEventListener(eventName, (ev) => {
        try {
          fn(JSON.parse(ev.data));
        } catch (_) {
          fn({});
        }
      });
    }
    return eventSource;
  } catch (_) {
    return null;
  }
}

export function disconnectLiveStream() {
  if (eventSource) {
    eventSource.close();
    eventSource = null;
  }
}
