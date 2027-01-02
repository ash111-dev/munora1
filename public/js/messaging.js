import { api } from './api.js';
import { esc, formatTimestamp, roleLabel, showToast, openModal } from './utils.js';

export function openQuickCallModal({ user, committees = [], onCreated = null }) {
  const defaultCommitteeId = user.committee_id || '';
  const defaultRoom = user.committee_room || '';

  openModal(
    'Call OC Logistics / Assistance',
    `
      <p style="margin:0 0 14px;color:var(--ink-secondary);font-size:14px;">
        Send a structured request straight to OC Logistics and the Secretariat. It also appears immediately in <strong>#oc-logistics-requests</strong>.
      </p>
      <form id="oc-call-form">
        <div class="form-field">
          <label for="call-category">What do you need?</label>
          <select id="call-category" name="category" class="select">
            <option>Need Runner / Placard</option>
            <option>Water / Refreshments</option>
            <option>Microphone / Tech Issue</option>
            <option>Print Draft Resolution</option>
            <option>Projector / IT Support</option>
            <option>Request Secretary-General</option>
            <option>Other Assistance</option>
          </select>
        </div>
        <div class="grid-equal" style="gap:12px;">
          <div class="form-field">
            <label for="call-priority">Priority</label>
            <select id="call-priority" name="priority" class="select">
              <option value="Normal">Normal</option>
              <option value="Urgent">Urgent</option>
            </select>
          </div>
          <div class="form-field">
            <label for="call-committee">Committee (optional)</label>
            <select id="call-committee" name="committee_id" class="select">
              <option value="">General / Desk</option>
              ${committees.map((c) => `
                <option value="${c.id}" ${Number(defaultCommitteeId) === Number(c.id) ? 'selected' : ''}>${esc(c.code)}</option>
              `).join('')}
            </select>
          </div>
        </div>
        <div class="form-field">
          <label for="call-room">Room / Location</label>
          <input id="call-room" name="room" type="text" class="input" value="${esc(defaultRoom)}" placeholder="e.g. Hall A (Main Auditorium)" required>
        </div>
        <div class="form-field">
          <label for="call-note">Details</label>
          <textarea id="call-note" name="note" class="textarea" rows="3" placeholder="Briefly describe what is needed or how many copies..."></textarea>
        </div>
        <div class="modal-actions">
          <button type="button" class="btn btn-secondary" id="call-cancel-btn">Cancel</button>
          <button type="submit" class="btn btn-primary" id="call-submit-btn">Send Request</button>
        </div>
      </form>
    `,
    (modalEl, close) => {
      modalEl.querySelector('#call-cancel-btn').addEventListener('click', close);
      const commSel = modalEl.querySelector('#call-committee');
      const roomInp = modalEl.querySelector('#call-room');
      commSel.addEventListener('change', () => {
        const picked = committees.find((c) => Number(c.id) === Number(commSel.value));
        if (picked && picked.room) roomInp.value = picked.room;
      });
      modalEl.querySelector('#oc-call-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const btn = form.querySelector('#call-submit-btn');
        btn.disabled = true;
        try {
          await api.post('/api/messaging/requests', {
            category: form.category.value,
            priority: form.priority.value,
            committee_id: form.committee_id.value ? Number(form.committee_id.value) : null,
            room: form.room.value.trim(),
            note: form.note.value.trim()
          });
          showToast('Request sent to OC Logistics.', 'success');
          close();
          if (onCreated) onCreated();
        } catch (err) {
          showToast(err.message, 'error');
          btn.disabled = false;
        }
      });
    }
  );
}

const CHANGE_WINDOW_MS = 5 * 60 * 1000;

// When the 5 minute window for editing or deleting a message closes.
function changeDeadline(message) {
  return Date.parse(`${message.created_at.replace(' ', 'T')}Z`) + CHANGE_WINDOW_MS;
}

export function createMessagingView(container, { user, onUnreadCountChange }) {
  let state = {
    channels: [],
    directory: [],
    requests: [],
    committees: [],
    selectedType: 'channel', // 'channel' | 'dm'
    selectedId: null,
    selectedTitle: '',
    selectedSub: '',
    messages: [],
    mobileThreadOpen: false,
    destroyed: false
  };

  async function bootstrap(keepSelection = true) {
    try {
      const data = await api.get('/api/messaging/bootstrap');
      if (state.destroyed) return;
      state.channels = data.channels || [];
      state.directory = data.directory || [];
      state.requests = data.requests || [];
      state.committees = data.committees || [];

      const openCount = state.requests.filter((r) => r.status === 'Open').length;
      if (onUnreadCountChange) onUnreadCountChange(openCount);

      if (!keepSelection || !state.selectedId) {
        const defaultChan = state.channels.find((c) => c.slug === (user.role === 'oc_logistics' ? 'oc-logistics-requests' : 'general-conference')) || state.channels[0];
        if (defaultChan) {
          await openThread('channel', defaultChan.id, `# ${defaultChan.name}`, defaultChan.description, false);
          return;
        }
      }
      render();
    } catch (err) {
      if (!state.destroyed) {
        container.innerHTML = `<div class="card"><div class="form-error">${esc(err.message)}</div></div>`;
      }
    }
  }

  async function openThread(type, id, title, sub, openMobile = true) {
    state.selectedType = type;
    state.selectedId = Number(id);
    state.selectedTitle = title;
    state.selectedSub = sub;
    if (openMobile) state.mobileThreadOpen = true;
    render();
    try {
      const url = type === 'channel'
        ? `/api/messaging/channels/${id}/messages`
        : `/api/messaging/dm/${id}/messages`;
      const data = await api.get(url);
      if (state.destroyed) return;
      state.messages = data.messages || [];
      render();
      scrollFeedToBottom();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  // Redraws without losing what is being typed or jumping away from the current scroll position.
  function redraw() {
    const input = container.querySelector('#msg-input');
    const draft = input ? input.value : '';
    const focused = input && document.activeElement === input;
    const top = container.querySelector('#msg-feed')?.scrollTop;
    render();
    const next = container.querySelector('#msg-input');
    if (next) {
      next.value = draft;
      if (focused) next.focus();
    }
    const feed = container.querySelector('#msg-feed');
    if (feed && top !== undefined) feed.scrollTop = top;
  }

  function applyMessageChange(change) {
    if (!state.messages.some((m) => m.id === change.id)) return;
    state.messages = change.deleted
      ? state.messages.filter((m) => m.id !== change.id)
      : state.messages.map((m) => (m.id === change.id ? { ...m, body: change.body, edited_at: change.edited_at } : m));
    redraw();
  }

  function openEditMessage(message) {
    openModal(
      'Edit Message',
      `
        <p style="margin:0 0 12px;color:var(--ink-secondary);font-size:14px;">
          You can only edit or delete your message within <strong>5 minutes</strong> of sending it.
        </p>
        <form id="edit-msg-form">
          <div class="form-field">
            <label for="edit-msg-body">Message</label>
            <textarea id="edit-msg-body" class="textarea" rows="4" required>${esc(message.body)}</textarea>
          </div>
          <div class="modal-actions">
            <button type="submit" class="btn btn-primary">Save</button>
          </div>
        </form>
      `,
      (modalEl, close) => {
        modalEl.querySelector('#edit-msg-form').addEventListener('submit', async (e) => {
          e.preventDefault();
          try {
            const saved = await api.patch(`/api/messaging/messages/${message.id}`, {
              body: modalEl.querySelector('#edit-msg-body').value.trim()
            });
            close();
            applyMessageChange(saved);
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
      }
    );
  }

  function scrollFeedToBottom() {
    const feed = container.querySelector('#msg-feed');
    if (feed) {
      feed.scrollTop = feed.scrollHeight;
    }
  }

  function groupDirectory(members) {
    const groups = {
      'Secretariat & IT': [],
      'Executive Board (Chairs & Vice-Chairs)': [],
      'OC Logistics': []
    };
    for (const m of members) {
      if (m.id === user.id) continue;
      if (m.role === 'secretariat' || m.role === 'admin') groups['Secretariat & IT'].push(m);
      else if (m.role === 'oc_logistics') groups['OC Logistics'].push(m);
      else groups['Executive Board (Chairs & Vice-Chairs)'].push(m);
    }
    return groups;
  }

  function messageActions(m, mine, isAlert) {
    const moderator = state.selectedType === 'channel' && ['admin', 'secretariat'].includes(user.role);
    const deadline = changeDeadline(m);
    const recent = Date.now() < deadline;
    const expires = `data-expires="${deadline}"`;
    const edit = mine && !isAlert && recent
      ? `<button type="button" class="btn btn-secondary btn-sm" ${expires} data-edit-msg="${m.id}">&#9998; Edit</button>` : '';
    const del = moderator || (mine && recent)
      ? `<button type="button" class="btn btn-danger btn-sm" ${moderator ? '' : expires} data-del-msg="${m.id}">&#10005; Delete</button>` : '';
    return edit || del ? `<div class="msg-actions">${edit}${del}</div>` : '';
  }

  // Removes the buttons once their time is up, without redrawing the screen.
  const expiryTimer = setInterval(() => {
    container.querySelectorAll('[data-expires]').forEach((btn) => {
      if (Date.now() >= Number(btn.dataset.expires)) btn.remove();
    });
  }, 5000);

  function render() {
    if (state.destroyed) return;
    const isOc = user.role === 'oc_logistics';
    const canHandleRequests = ['oc_logistics', 'admin', 'secretariat'].includes(user.role);
    const activeRequests = state.requests.filter((r) => r.status === 'Open' || r.status === 'Acknowledged');
    const grouped = groupDirectory(state.directory);

    container.innerHTML = `
      ${isOc ? `
        <div class="oc-only-banner">
          <div>
            <strong>OC Logistics Desk (Messaging Only):</strong>
            Your account is scoped exclusively to conference chat and handling room calls from chairs and the Secretariat.
          </div>
          <span class="badge badge-amber">Logistics Access</span>
        </div>
      ` : ''}

      <div class="requests-strip">
        <div class="requests-strip-head">
          <h3>Active Room Calls & Requests (${activeRequests.length})</h3>
          <button type="button" class="btn btn-gold btn-sm" id="msg-new-call-btn">+ New Call / Request</button>
        </div>
        ${activeRequests.length === 0 ? `
          <div style="font-size:14px;color:var(--ink-muted);">All room requests are resolved. Conference floor is running smoothly.</div>
        ` : `
          <div class="requests-row">
            ${activeRequests.map((r) => `
              <div class="req-card ${r.priority === 'Urgent' ? 'urgent' : ''}">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
                  <span class="badge ${r.priority === 'Urgent' ? 'badge-red' : 'badge-amber'}">${esc(r.priority)}</span>
                  <span class="badge ${r.status === 'Acknowledged' ? 'badge-navy' : 'badge-muted'}">${esc(r.status)}</span>
                </div>
                <div class="req-card-title">${esc(r.category)}</div>
                <div class="req-card-meta">
                  ${r.committee_code ? `${esc(r.committee_code)} | ` : ''}${esc(r.room)} | By ${esc(r.requested_by_name)}
                </div>
                ${r.note ? `<div style="font-size:13px;color:var(--ink-secondary);">${esc(r.note)}</div>` : ''}
                <div style="display:${canHandleRequests || Number(r.requested_by_id) === Number(user.id) ? 'flex' : 'none'};gap:6px;margin-top:4px;">
                  ${r.status === 'Open' && canHandleRequests ? `
                    <button type="button" class="btn btn-secondary btn-sm" data-req-action="acknowledge" data-req-id="${r.id}">Acknowledge</button>
                  ` : ''}
                  <button type="button" class="btn btn-success btn-sm" data-req-action="resolve" data-req-id="${r.id}">Mark Resolved</button>
                </div>
              </div>
            `).join('')}
          </div>
        `}
      </div>

      <div class="msg-shell ${isOc ? 'with-oc-banner' : ''} ${state.mobileThreadOpen ? 'mobile-thread-open' : ''}">
        <aside class="msg-sidebar" aria-label="Channels and conference members">
          <div class="msg-sidebar-section">
            <div class="msg-section-label">Channels</div>
            ${state.channels.map((ch) => `
              <button
                type="button"
                class="thread-item ${state.selectedType === 'channel' && state.selectedId === ch.id ? 'active' : ''}"
                data-open-channel="${ch.id}"
                data-title="# ${esc(ch.name)}"
                data-sub="${esc(ch.description)}"
              >
                <span style="font-weight:700;opacity:0.75;width:14px;">#</span>
                <span class="thread-item-info">
                  <span class="thread-name">${esc(ch.name)}</span>
                  <span class="thread-sub">${ch.scope === 'eb_admin' ? 'EB & Secretariat only' : ch.scope === 'committee' ? `${esc(ch.committee_code)} board` : 'All conference staff'}</span>
                </span>
              </button>
            `).join('')}
          </div>

          ${Object.entries(grouped).map(([label, members]) => members.length === 0 ? '' : `
            <div class="msg-sidebar-section">
              <div class="msg-section-label">${esc(label)}</div>
              ${members.map((m) => `
                <button
                  type="button"
                  class="thread-item ${state.selectedType === 'dm' && state.selectedId === m.id ? 'active' : ''}"
                  data-open-dm="${m.id}"
                  data-title="${esc(m.full_name)}"
                  data-sub="${esc(m.title || roleLabel(m.role))}${m.committee_code ? ` (${esc(m.committee_code)})` : ''}"
                >
                  <span class="dot ${m.is_online ? 'online' : ''}" title="${m.is_online ? 'Online now' : 'Offline'}"></span>
                  <span class="thread-item-info">
                    <span class="thread-name">${esc(m.full_name)}</span>
                    <span class="thread-sub">${esc(m.title || roleLabel(m.role))}${m.committee_code ? ` | ${esc(m.committee_code)}` : ''}</span>
                  </span>
                </button>
              `).join('')}
            </div>
          `).join('')}
        </aside>

        <section class="msg-pane">
          <div class="msg-header">
            <div class="msg-header-left">
              <button type="button" class="btn btn-secondary btn-sm msg-back-btn" id="msg-back-btn">Back</button>
              <div style="min-width:0;">
                <h3>${esc(state.selectedTitle || 'Conference Messaging')}</h3>
                <p>${esc(state.selectedSub || 'Select a channel or member to start chatting.')}</p>
              </div>
            </div>
            <button type="button" class="btn btn-secondary btn-sm" id="msg-refresh-btn">Refresh</button>
          </div>

          <div class="msg-feed" id="msg-feed">
            ${state.messages.length === 0 ? `
              <div class="empty-state">No messages here yet. Send the first message below.</div>
            ` : state.messages.map((m) => {
              const mine = Number(m.sender_id) === Number(user.id);
              const isAlert = m.message_type === 'request_alert';
              return `
                <div class="msg-row ${mine && !isAlert ? 'mine' : ''} ${isAlert ? 'alert-row' : ''}">
                  <div class="msg-meta">
                    <strong>${esc(m.sender_name)}</strong>
                    <span>${esc(m.sender_title || roleLabel(m.sender_role))}${m.sender_committee_code ? ` (${esc(m.sender_committee_code)})` : ''}</span>
                    <span>${esc(formatTimestamp(m.created_at))}${m.edited_at ? ' (edited)' : ''}</span>
                  </div>
                  <div class="msg-bubble">${esc(m.body)}</div>
                  ${messageActions(m, mine, isAlert)}
                </div>
              `;
            }).join('')}
          </div>

          <form class="msg-composer" id="msg-compose-form">
            <textarea
              id="msg-input"
              placeholder="${state.selectedId ? `Write a message to ${esc(state.selectedTitle)}...` : 'Select a conversation...'}"
              rows="1"
              ${!state.selectedId ? 'disabled' : ''}
            ></textarea>
            <button type="submit" class="btn btn-primary" ${!state.selectedId ? 'disabled' : ''}>Send</button>
          </form>
        </section>
      </div>
    `;

    // Bind sidebar events
    container.querySelectorAll('[data-open-channel]').forEach((btn) => {
      btn.addEventListener('click', () => {
        openThread('channel', btn.dataset.openChannel, btn.dataset.title, btn.dataset.sub, true);
      });
    });
    container.querySelectorAll('[data-open-dm]').forEach((btn) => {
      btn.addEventListener('click', () => {
        openThread('dm', btn.dataset.openDm, btn.dataset.title, btn.dataset.sub, true);
      });
    });

    // Back button for mobile
    const backBtn = container.querySelector('#msg-back-btn');
    if (backBtn) {
      backBtn.addEventListener('click', () => {
        state.mobileThreadOpen = false;
        render();
      });
    }

    container.querySelector('#msg-refresh-btn').addEventListener('click', async () => {
      await bootstrap(true);
      if (state.selectedId) {
        await openThread(state.selectedType, state.selectedId, state.selectedTitle, state.selectedSub, state.mobileThreadOpen);
      }
    });

    container.querySelector('#msg-new-call-btn').addEventListener('click', () => {
      openQuickCallModal({
        user,
        committees: state.committees,
        onCreated: () => bootstrap(true)
      });
    });

    container.querySelectorAll('[data-req-action]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        try {
          await api.patch(`/api/messaging/requests/${btn.dataset.reqId}`, { action: btn.dataset.reqAction });
          showToast(btn.dataset.reqAction === 'resolve' ? 'Request marked resolved.' : 'Request acknowledged.', 'success');
          await bootstrap(true);
        } catch (err) {
          showToast(err.message, 'error');
          btn.disabled = false;
        }
      });
    });

    container.querySelectorAll('[data-edit-msg]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const message = state.messages.find((m) => m.id === Number(btn.dataset.editMsg));
        if (message) openEditMessage(message);
      });
    });
    container.querySelectorAll('[data-del-msg]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = Number(btn.dataset.delMsg);
        // Buttons without an expiry belong to the admin or Secretary-General, who have no time limit.
        const note = btn.dataset.expires ? '\n\nMessages can only be edited or deleted within 5 minutes of sending.' : '';
        if (!window.confirm(`Delete this message for everyone?${note}`)) return;
        try {
          await api.del(`/api/messaging/messages/${id}`);
          applyMessageChange({ id, deleted: true });
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });

    // Composer submit
    const form = container.querySelector('#msg-compose-form');
    const textarea = container.querySelector('#msg-input');
    if (textarea) {
      textarea.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          form.requestSubmit();
        }
      });
    }
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const body = textarea.value.trim();
      if (!body || !state.selectedId) return;
      textarea.value = '';
      try {
        const url = state.selectedType === 'channel'
          ? `/api/messaging/channels/${state.selectedId}/messages`
          : `/api/messaging/dm/${state.selectedId}/messages`;
        const res = await api.post(url, { body });
        if (!state.messages.some((m) => m.id === res.message.id)) {
          state.messages.push(res.message);
          render();
          scrollFeedToBottom();
        }
      } catch (err) {
        textarea.value = body;
        showToast(err.message, 'error');
      }
    });
  }

  bootstrap(false);

  return {
    destroy() {
      clearInterval(expiryTimer);
      state.destroyed = true;
    },
    handleLiveEvent(eventName, payload) {
      if (state.destroyed) return;
      if (eventName === 'new_message') {
        const msg = payload.message;
        if (!msg) return;
        const matchesChannel = payload.kind === 'channel' && state.selectedType === 'channel' && Number(payload.channel_id) === Number(state.selectedId);
        const matchesDm = payload.kind === 'dm' && state.selectedType === 'dm' && (
          (Number(payload.sender_id) === Number(state.selectedId) && Number(payload.recipient_id) === Number(user.id)) ||
          (Number(payload.sender_id) === Number(user.id) && Number(payload.recipient_id) === Number(state.selectedId))
        );
        if (matchesChannel || matchesDm) {
          if (!state.messages.some((m) => m.id === msg.id)) {
            state.messages.push(msg);
            const activeInput = document.activeElement && document.activeElement.id === 'msg-input';
            const draft = activeInput ? document.activeElement.value : '';
            render();
            scrollFeedToBottom();
            if (activeInput) {
              const inp = container.querySelector('#msg-input');
              if (inp) { inp.value = draft; inp.focus(); }
            }
          }
        }
      } else if (eventName === 'message_changed') {
        applyMessageChange(payload);
      } else if (eventName === 'oc_request_update') {
        bootstrap(true);
      } else if (eventName === 'presence') {
        const onlineSet = new Set(payload.online_user_ids || []);
        state.directory = state.directory.map((m) => ({ ...m, is_online: onlineSet.has(m.id) }));
        // Update dots without resetting input focus
        container.querySelectorAll('[data-open-dm]').forEach((btn) => {
          const dot = btn.querySelector('.dot');
          if (dot) dot.classList.toggle('online', onlineSet.has(Number(btn.dataset.openDm)));
        });
      }
    }
  };
}
