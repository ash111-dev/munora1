import { api } from './api.js';
import { esc, formatClock, formatTimestamp, roleLabel, showToast, openModal } from './utils.js';

export function createAdminView(container, { user, onInspectCommittee }) {
  let state = {
    data: null,
    activeTab: 'committees', // committees | accounts | activity
    destroyed: false
  };

  async function loadOverview() {
    try {
      const data = await api.get('/api/admin/overview');
      if (state.destroyed) return;
      state.data = data;
      render();
    } catch (err) {
      if (!state.destroyed) {
        container.innerHTML = `<div class="card"><div class="form-error">${esc(err.message)}</div></div>`;
      }
    }
  }

  function statusBadge(status) {
    if (status === 'Active') return 'badge-green';
    if (status === 'On Break') return 'badge-amber';
    return 'badge-muted';
  }

  function confirmAndDelete(url, question, doneMessage) {
    if (!window.confirm(question)) return;
    api.del(url)
      .then(() => {
        showToast(doneMessage, 'success');
        loadOverview();
      })
      .catch((err) => showToast(err.message, 'error'));
  }

  // "original" is what the form showed; the server refuses if someone changed it since.
  async function saveEdit(url, payload, original) {
    try {
      await api.patch(url, { ...payload, base: original });
    } catch (err) {
      if (!err.data || !err.data.conflict) throw err;
      if (!window.confirm(`${err.message}\n\nPress OK to replace their changes with yours, or Cancel to go back.`)) {
        loadOverview();
        throw new Error('Not saved. Close this form and open it again to see their changes.');
      }
      await api.patch(url, payload);
    }
  }

  function openCommitteeModal(committee = null) {
    openModal(
      committee ? `Edit ${committee.code}` : 'Create Committee',
      `
        <form id="new-committee-form">
          <div class="grid-equal" style="gap:12px;">
            <div class="form-field">
              <label for="nc-code">Short Code</label>
              <input id="nc-code" name="code" type="text" class="input" placeholder="e.g. DISEC" required>
            </div>
            <div class="form-field">
              <label for="nc-room">Room</label>
              <input id="nc-room" name="room" type="text" class="input" placeholder="e.g. Room 302">
            </div>
          </div>
          <div class="form-field">
            <label for="nc-name">Full Committee Name</label>
            <input id="nc-name" name="name" type="text" class="input" placeholder="e.g. Disarmament and International Security Committee" required>
          </div>
          <div class="form-field">
            <label for="nc-agenda">Agenda / Topic</label>
            <textarea id="nc-agenda" name="agenda" class="textarea" rows="2" placeholder="Enter committee agenda..."></textarea>
          </div>
          <div class="grid-equal" style="gap:12px;">
            <div class="form-field">
              <label for="nc-sessions">Total Sessions</label>
              <input id="nc-sessions" name="total_sessions" type="number" min="1" max="20" value="4" class="input">
            </div>
            <div class="form-field">
              <label for="nc-spk">Default Speaker Time (s)</label>
              <input id="nc-spk" name="default_speaking_time" type="number" min="15" max="600" value="60" class="input">
            </div>
          </div>
          <div class="modal-actions">
            <button type="button" class="btn btn-secondary" id="nc-cancel">Cancel</button>
            <button type="submit" class="btn btn-primary">${committee ? 'Save Changes' : 'Create Committee'}</button>
          </div>
        </form>
      `,
      (modalEl, close) => {
        modalEl.querySelector('#nc-cancel').addEventListener('click', close);
        if (committee) {
          const form = modalEl.querySelector('#new-committee-form');
          for (const key of ['code', 'room', 'name', 'agenda', 'total_sessions', 'default_speaking_time']) {
            form.elements[key].value = committee[key];
          }
        }
        modalEl.querySelector('#new-committee-form').addEventListener('submit', async (e) => {
          e.preventDefault();
          const f = e.currentTarget.elements;
          try {
            const payload = {
              code: f.code.value.trim(),
              room: f.room.value.trim(),
              name: f.name.value.trim(),
              agenda: f.agenda.value.trim(),
              total_sessions: Number(f.total_sessions.value),
              default_speaking_time: Number(f.default_speaking_time.value)
            };
            if (committee) await saveEdit(`/api/admin/committees/${committee.id}`, payload, committee);
            else await api.post('/api/admin/committees', payload);
            showToast(committee ? 'Committee updated.' : 'Committee and EB chat channel created.', 'success');
            close();
            loadOverview();
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
      }
    );
  }

  function openUserModal(account = null) {
    const committees = state.data.committees || [];
    openModal(
      account ? `Edit ${account.username}` : 'Create Conference Account',
      `
        <form id="new-user-form">
          <div class="form-field">
            <label for="nu-fullname">Full Name</label>
            <input id="nu-fullname" name="full_name" type="text" class="input" placeholder="e.g. Anisha Adhikari" required>
          </div>
          <div class="grid-equal" style="gap:12px;">
            <div class="form-field">
              <label for="nu-username">Username</label>
              <input id="nu-username" name="username" type="text" class="input" placeholder="e.g. chair.disec" required>
            </div>
            <div class="form-field">
              <label for="nu-password">${account ? 'New Password' : 'Password'}</label>
              <input id="nu-password" name="password" type="text" class="input" placeholder="${account ? 'Leave empty to keep' : 'Min 6 characters'}" minlength="6" ${account ? '' : 'required'}>
            </div>
          </div>
          <div class="grid-equal" style="gap:12px;">
            <div class="form-field">
              <label for="nu-role">Role</label>
              <select id="nu-role" name="role" class="select">
                <option value="chair">Chair (Assigned Committee)</option>
                <option value="vice_chair">Vice-Chair (Assigned Committee)</option>
                <option value="director">Director (Assigned Committee)</option>
                <option value="oc_logistics">OC Logistics (Messaging Only)</option>
                <option value="secretariat">Secretary-General / Secretariat (Full Oversight)</option>
                <option value="admin">Head of IT / Admin</option>
              </select>
            </div>
            <div class="form-field">
              <label for="nu-title">Display Title</label>
              <input id="nu-title" name="title" type="text" class="input" placeholder="e.g. Chair">
            </div>
          </div>
          <div class="form-field" id="nu-comm-wrap">
            <label for="nu-committee">Assigned Committee</label>
            <select id="nu-committee" name="committee_id" class="select">
              <option value="">None</option>
              ${committees.map((c) => `<option value="${c.id}">${esc(c.code)} - ${esc(c.name)}</option>`).join('')}
            </select>
          </div>
          ${account ? `
            <div class="form-field">
              <label for="nu-active">Account Status</label>
              <select id="nu-active" name="is_active" class="select">
                <option value="1">Active</option>
                <option value="0">Disabled (cannot sign in)</option>
              </select>
            </div>
          ` : ''}
          <div class="modal-actions">
            <button type="button" class="btn btn-secondary" id="nu-cancel">Cancel</button>
            <button type="submit" class="btn btn-primary">${account ? 'Save Changes' : 'Create Account'}</button>
          </div>
        </form>
      `,
      (modalEl, close) => {
        modalEl.querySelector('#nu-cancel').addEventListener('click', close);
        const roleSel = modalEl.querySelector('#nu-role');
        const commWrap = modalEl.querySelector('#nu-comm-wrap');
        if (account) {
          const form = modalEl.querySelector('#new-user-form');
          for (const key of ['full_name', 'username', 'role', 'title']) {
            form.elements[key].value = account[key] || '';
          }
          form.elements.committee_id.value = account.committee_id || '';
          form.elements.is_active.value = account.is_active ? '1' : '0';
        }
        const toggleComm = () => {
          const needsComm = ['chair', 'vice_chair', 'director'].includes(roleSel.value);
          commWrap.style.display = needsComm ? 'block' : 'none';
        };
        roleSel.addEventListener('change', toggleComm);
        toggleComm();

        modalEl.querySelector('#new-user-form').addEventListener('submit', async (e) => {
          e.preventDefault();
          const f = e.currentTarget.elements;
          try {
            const payload = {
              full_name: f.full_name.value.trim(),
              username: f.username.value.trim(),
              password: f.password.value,
              role: f.role.value,
              title: f.title.value.trim(),
              committee_id: f.committee_id.value ? Number(f.committee_id.value) : null
            };
            if (account) {
              payload.is_active = f.is_active.value === '1';
              await saveEdit(`/api/admin/users/${account.id}`, payload, account);
            } else {
              await api.post('/api/admin/users', payload);
            }
            showToast(account ? 'Account updated.' : 'Conference account created.', 'success');
            close();
            loadOverview();
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
      }
    );
  }

  function renderCommitteesTab() {
    const { committees } = state.data;
    return `
      <div class="card-header" style="border-bottom:none;padding-bottom:0;margin-bottom:14px;">
        <div>
          <h2 style="margin:0;color:var(--navy);">Committees & Assigned Chairs</h2>
          <p>Click "Inspect Desk" on any committee to review roll call, speakers, motions, and notes.</p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="btn btn-primary btn-sm" id="add-committee-btn">+ New Committee</button>
          <a href="/api/admin/export" class="btn btn-secondary btn-sm" style="text-decoration:none;">Export JSON Backup</a>
        </div>
      </div>

      ${committees.length === 0 ? '<div class="card"><div class="empty-state">No committees yet. Use "+ New Committee" to create the first one.</div></div>' : ''}
      <div class="committee-grid">
        ${committees.map((c) => `
          <div class="comm-card">
            <div class="comm-card-head">
              <div>
                <h3 class="comm-card-code">${esc(c.code)}</h3>
                <p class="comm-card-name">${esc(c.name)}</p>
              </div>
              <span class="badge ${statusBadge(c.session_status)}">
                <span class="dot ${c.session_status === 'Active' ? 'live' : ''}"></span>
                ${esc(c.session_status)}
              </span>
            </div>

            <div style="font-size:13px;color:var(--ink-secondary);font-family:var(--font-mono-num);">
              Room: ${esc(c.room || 'TBD')} | Session ${c.session_number} of ${c.total_sessions} (${formatClock(c.session_elapsed_seconds)})
            </div>

            <div class="comm-metrics">
              <div><strong>${c.present_delegates}/${c.total_delegates}</strong>Present</div>
              <div><strong>${c.total_speeches}</strong>Speeches</div>
              <div><strong>${c.passed_motions}/${c.total_motions}</strong>Motions</div>
            </div>

            <div style="font-size:13px;">
              <strong>Assigned Board:</strong>
              ${c.chairs.length === 0 ? '<span style="color:var(--ink-muted);">None assigned</span>' : c.chairs.map((ch) => `
                <span style="display:inline-flex;align-items:center;gap:4px;margin-right:8px;">
                  <span class="dot ${ch.is_online ? 'online' : ''}"></span>
                  ${esc(ch.full_name)} (${esc(ch.title)})
                </span>
              `).join('')}
            </div>

            ${c.last_activity ? `
              <div style="font-size:12px;color:var(--ink-muted);border-top:1px solid var(--border);padding-top:8px;">
                Latest: ${esc(c.last_activity.summary)}
              </div>
            ` : ''}

            <div style="display:flex;justify-content:space-between;align-items:center;margin-top:auto;padding-top:6px;">
              ${c.open_requests > 0 ? `<span class="badge badge-red">${c.open_requests} Open Call${c.open_requests > 1 ? 's' : ''}</span>` : '<span></span>'}
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                <a class="btn btn-secondary btn-sm" style="text-decoration:none;" href="/api/committees/${c.id}/export.csv" download>Results</a>
                <button type="button" class="btn btn-secondary btn-sm" data-edit-comm="${c.id}">Edit</button>
                <button type="button" class="btn btn-danger btn-sm" data-del-comm="${c.id}">Delete</button>
                <button type="button" class="btn btn-primary btn-sm" data-inspect-comm="${c.id}">Inspect Desk</button>
              </div>
            </div>
          </div>
        `).join('')}
      </div>
    `;
  }

  function renderAccountsTab() {
    const { users, committees } = state.data;
    return `
      <div class="card">
        <div class="card-header">
          <div>
            <h2>Conference Staff Accounts (${users.length})</h2>
            <p>Manage Chair assignments, OC Logistics messaging-only accounts, and Secretariat logins.</p>
          </div>
          <button type="button" class="btn btn-primary btn-sm" id="add-user-btn">+ Create Account</button>
        </div>
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Username</th>
                <th>Role / Portal</th>
                <th>Assigned Committee</th>
                <th>Status</th>
                <th>Reassign</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              ${users.map((u) => {
                const isBoard = ['chair', 'vice_chair', 'director'].includes(u.role);
                return `
                  <tr>
                    <td>
                      <span style="display:inline-flex;align-items:center;gap:6px;">
                        <span class="dot ${u.is_online ? 'online' : ''}" title="${u.is_online ? 'Online' : 'Offline'}"></span>
                        <strong>${esc(u.full_name)}</strong>
                      </span>
                      <div style="font-size:12px;color:var(--ink-muted);">${esc(u.title)}</div>
                    </td>
                    <td style="font-family:var(--font-mono-num);font-size:13px;">${esc(u.username)}</td>
                    <td>
                      <span class="badge ${u.role === 'oc_logistics' ? 'badge-amber' : u.role === 'admin' || u.role === 'secretariat' ? 'badge-navy' : 'badge-green'}">
                        ${esc(roleLabel(u.role))}
                      </span>
                    </td>
                    <td>${isBoard ? esc(u.committee_code || 'Unassigned') : u.role === 'oc_logistics' ? 'Messaging Only' : 'All Committees'}</td>
                    <td><span class="badge ${u.is_active ? 'badge-green' : 'badge-red'}">${u.is_active ? 'Active' : 'Disabled'}</span></td>
                    <td>
                      ${isBoard ? `
                        <select class="select" style="padding:5px 8px;font-size:13px;min-width:120px;" data-reassign-user="${u.id}">
                          <option value="">Unassigned</option>
                          ${committees.map((c) => `
                            <option value="${c.id}" ${Number(u.committee_id) === Number(c.id) ? 'selected' : ''}>${esc(c.code)}</option>
                          `).join('')}
                        </select>
                      ` : '<span style="color:var(--ink-muted);font-size:13px;">N/A</span>'}
                    </td>
                    <td style="white-space:nowrap;">
                      <button type="button" class="btn btn-secondary btn-sm" data-edit-user="${u.id}">Edit</button>
                      ${u.id === user.id ? '' : `<button type="button" class="btn btn-danger btn-sm" data-del-user="${u.id}">Delete</button>`}
                    </td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  function renderActivityTab() {
    const { audit_logs, open_requests } = state.data;
    return `
      <div class="grid-2">
        <div class="card">
          <div class="card-header">
            <h3>Audit Log</h3>
          </div>
          <ul class="activity-list">
            ${audit_logs.map((a) => `
              <li class="activity-item">
                <div class="activity-meta">${esc(a.actor_name)} | ${esc(a.action)} | ${esc(formatTimestamp(a.created_at))}</div>
                <div><strong>${esc(a.target)}</strong> ${a.details ? `: ${esc(a.details)}` : ''}</div>
              </li>
            `).join('')}
          </ul>
        </div>
        <div class="card">
          <div class="card-header">
            <h3>Open Room Requests (${open_requests.length})</h3>
          </div>
          ${open_requests.length === 0 ? `<div class="empty-state">No open OC Logistics requests.</div>` : `
            <ul class="activity-list">
              ${open_requests.map((r) => `
                <li class="activity-item">
                  <div class="activity-meta">
                    <span class="badge ${r.priority === 'Urgent' ? 'badge-red' : 'badge-amber'}">${esc(r.priority)}</span>
                    ${esc(r.committee_code || 'General')} | ${esc(r.room)} | ${esc(r.status)}
                  </div>
                  <strong>${esc(r.category)}</strong>
                  ${r.note ? `<div style="color:var(--ink-secondary);">${esc(r.note)}</div>` : ''}
                </li>
              `).join('')}
            </ul>
          `}
        </div>
      </div>
    `;
  }

  function render() {
    if (state.destroyed || !state.data) return;
    const { stats } = state.data;
    container.innerHTML = `
      <section class="committee-banner">
        <div class="banner-top">
          <div>
            <div class="banner-kicker">
              <span class="badge badge-navy">${esc(user.title || roleLabel(user.role))}</span>
              <span>Conference administration</span>
            </div>
            <h1 class="banner-title">Secretariat &amp; IT Oversight Panel</h1>
            <p class="banner-agenda">
              Monitor every committee room, check assigned chairs, manage conference accounts, and download backups in one place.
            </p>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
            <a href="/api/admin/export" class="btn btn-secondary btn-sm" style="text-decoration:none;">Download Backup</a>
            <button type="button" class="btn btn-primary btn-sm" id="admin-refresh-btn">Refresh Overview</button>
          </div>
        </div>
      </section>

      <section class="stats-strip">
        <div class="stat-card">
          <div class="stat-label">Committees</div>
          <div class="stat-value">${stats.committees}</div>
          <div class="stat-sub">${stats.active_committees} currently active</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Present Delegates</div>
          <div class="stat-value">${stats.present_delegates} / ${stats.total_delegates}</div>
          <div class="stat-sub">Across all committees</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Staff Online</div>
          <div class="stat-value">${stats.online_now} / ${stats.staff_accounts}</div>
          <div class="stat-sub">EB, Secretariat &amp; OC</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Open OC Calls</div>
          <div class="stat-value">${stats.open_requests}</div>
          <div class="stat-sub">${stats.messages_sent} total messages stored</div>
        </div>
      </section>

      <nav class="sub-tabs" aria-label="Admin tabs">
        <button type="button" class="sub-tab ${state.activeTab === 'committees' ? 'active' : ''}" data-atab="committees">Committees Overview</button>
        <button type="button" class="sub-tab ${state.activeTab === 'accounts' ? 'active' : ''}" data-atab="accounts">Chairs &amp; Accounts</button>
        <button type="button" class="sub-tab ${state.activeTab === 'activity' ? 'active' : ''}" data-atab="activity">Activity &amp; Calls</button>
      </nav>

      <div>
        ${state.activeTab === 'committees' ? renderCommitteesTab() : state.activeTab === 'accounts' ? renderAccountsTab() : renderActivityTab()}
      </div>
    `;

    container.querySelector('#admin-refresh-btn').addEventListener('click', loadOverview);
    container.querySelectorAll('[data-atab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.activeTab = btn.dataset.atab;
        render();
      });
    });
    const addCommBtn = container.querySelector('#add-committee-btn');
    if (addCommBtn) addCommBtn.addEventListener('click', () => openCommitteeModal());

    const addUserBtn = container.querySelector('#add-user-btn');
    if (addUserBtn) addUserBtn.addEventListener('click', () => openUserModal());

    const findCommittee = (id) => state.data.committees.find((c) => c.id === Number(id));
    const findUser = (id) => state.data.users.find((u) => u.id === Number(id));
    container.querySelectorAll('[data-edit-comm]').forEach((btn) => {
      btn.addEventListener('click', () => openCommitteeModal(findCommittee(btn.dataset.editComm)));
    });
    container.querySelectorAll('[data-del-comm]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const c = findCommittee(btn.dataset.delComm);
        confirmAndDelete(
          `/api/admin/committees/${c.id}`,
          `Delete ${c.code}? Its delegates, motions, caucuses, notes and committee chat are erased for good. Chair accounts stay, unassigned.`,
          'Committee deleted.'
        );
      });
    });
    container.querySelectorAll('[data-edit-user]').forEach((btn) => {
      btn.addEventListener('click', () => openUserModal(findUser(btn.dataset.editUser)));
    });
    container.querySelectorAll('[data-del-user]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const u = findUser(btn.dataset.delUser);
        confirmAndDelete(
          `/api/admin/users/${u.id}`,
          `Delete ${u.username}? Their messages and room requests are erased too. To keep the history, use Edit and disable the account instead.`,
          'Account deleted.'
        );
      });
    });

    container.querySelectorAll('[data-inspect-comm]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (onInspectCommittee) onInspectCommittee(Number(btn.dataset.inspectComm));
      });
    });

    container.querySelectorAll('[data-reassign-user]').forEach((sel) => {
      sel.addEventListener('change', async () => {
        try {
          await api.patch(`/api/admin/users/${sel.dataset.reassignUser}`, {
            committee_id: sel.value ? Number(sel.value) : null
          });
          showToast('Chair committee assignment updated.', 'success');
          loadOverview();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
  }

  loadOverview();

  return {
    destroy() {
      state.destroyed = true;
    },
    handleLiveEvent(eventName) {
      if (state.destroyed) return;
      if (['admin_update', 'committee_update', 'oc_request_update', 'presence'].includes(eventName)) {
        loadOverview();
      }
    }
  };
}
