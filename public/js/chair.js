import { api } from './api.js';
import { esc, formatClock, formatTimestamp, showToast } from './utils.js';
import { openQuickCallModal } from './messaging.js';

// Notes that could not be saved because of a clash, kept while you visit other screens.
const unsavedNotes = new Map();

export function createChairView(container, { user, committeeId = null, onBackToAdmin = null }) {
  let state = {
    data: null,
    activeTab: 'rollcall', // rollcall | speakers | caucuses | motions | notes
    search: '',
    destroyed: false,
    // Speaker countdown timer state
    speakerRunning: false,
    speakerRemaining: 60,
    speakerTotal: 60,
    speakerTargetId: null,
    // Active caucus timer state
    caucusRunning: false,
    caucusRemaining: 0,
    caucusSpeakerRemaining: 0,
    caucusId: null,
    lastTick: Date.now(),
    notesDraft: null,
    notesBase: null, // the saved notes your draft started from
    notesClash: null, // what someone else saved, until you choose which to keep
    timerVersion: 0,
    stale: false
  };

  const TIMER_KEYS = ['speakerRunning', 'speakerRemaining', 'speakerTotal', 'speakerTargetId',
    'caucusRunning', 'caucusRemaining', 'caucusSpeakerRemaining', 'caucusId'];
  let notesTimer = null;
  let notesSaving = Promise.resolve();
  let pendingPushes = 0;
  let loadSeq = 0;
  let ticks = 0;

  // Timers live on the server, so both chairs of a committee see the same countdown.
  // Call this after every button press that starts, stops or resets a timer.
  async function pushTimers() {
    if (!state.data) return;
    const timers = {};
    for (const k of TIMER_KEYS) timers[k] = state[k];
    pendingPushes += 1;
    try {
      const res = await api.put(`/api/committees/${state.data.committee.id}/timers`, {
        state: timers,
        elapsed_ms: Date.now() - state.lastTick
      });
      state.timerVersion = Math.max(state.timerVersion, res.version);
    } catch (err) {
      showToast(`Timer not shared with the other desk: ${err.message}`, 'error');
    } finally {
      pendingPushes -= 1;
    }
  }

  function applyTimers(shared) {
    // Ignore an answer older than what this desk already has, or one that raced our own change.
    if (!shared || !shared.state || pendingPushes > 0 || shared.version < state.timerVersion) return;
    const isNew = shared.version > state.timerVersion;
    state.timerVersion = shared.version;
    for (const k of TIMER_KEYS) state[k] = shared.state[k];
    state.lastTick = Date.now() - shared.age_ms;
    advanceTimers(!isNew);
  }

  async function syncTimers() {
    if (!state.data) return;
    try {
      const shared = await api.get(`/api/committees/${state.data.committee.id}/timers`);
      if (state.destroyed) return;
      applyTimers(shared);
      updateSpeakerClockDom();
      updateCaucusClockDom();
    } catch (_) {
      // Offline for a moment; the next sync catches up.
    }
  }

  // Count down by real elapsed time, because background tabs run intervals late.
  function advanceTimers(quiet = false) {
    const passed = Math.floor((Date.now() - state.lastTick + 100) / 1000);
    if (passed < 1) return;
    state.lastTick += passed * 1000;
    if (state.speakerRunning) {
      state.speakerRemaining = Math.max(0, state.speakerRemaining - passed);
      if (state.speakerRemaining === 0) {
        state.speakerRunning = false;
        if (!quiet) showToast('Speaking time has elapsed.', 'info');
      }
    }
    if (state.caucusRunning) {
      state.caucusRemaining = Math.max(0, state.caucusRemaining - passed);
      state.caucusSpeakerRemaining = Math.max(0, state.caucusSpeakerRemaining - passed);
      if (state.caucusRemaining === 0) {
        state.caucusRunning = false;
        if (!quiet) showToast('Caucus time has elapsed.', 'info');
      }
    }
  }

  // Notes save themselves shortly after typing stops. Saves run one at a time, so a
  // slow save is never mistaken for somebody else's change.
  function saveNotes() {
    clearTimeout(notesTimer);
    notesSaving = notesSaving.then(async () => {
      const notes = state.notesDraft;
      if (notes === null || !state.data || state.notesClash !== null) return;
      const id = state.data.committee.id;
      try {
        await api.patch(`/api/committees/${id}/notes`, { notes, base: state.notesBase });
        state.data.committee.notes = notes;
        state.notesBase = notes;
        if (state.notesDraft === notes) state.notesDraft = null;
        unsavedNotes.delete(id);
      } catch (err) {
        if (err.status === 409) {
          state.notesClash = err.data.current.notes;
          unsavedNotes.set(id, { draft: state.notesDraft, base: state.notesBase });
          showNotesClash();
          showToast('Your notes are not saved yet. Open Notes & Scoring and choose which to keep.', 'error');
        } else {
          showToast(`Notes not saved yet: ${err.message}`, 'error');
        }
      }
    });
    return notesSaving;
  }

  function setNotesDraft(text) {
    if (state.notesDraft === null) state.notesBase = state.data.committee.notes ?? '';
    state.notesDraft = text;
  }

  // Filled in place, so the box you are typing in is not redrawn.
  function showNotesClash() {
    const box = container.querySelector('#notes-clash');
    if (!box) return;
    if (state.notesClash === null) {
      box.innerHTML = '';
      return;
    }
    box.innerHTML = `
      <div class="form-error" style="margin-bottom:10px;">
        <strong>Someone else saved these notes while you were typing.</strong> Yours are in the box below; theirs are:
        <div style="white-space:pre-wrap;max-height:120px;overflow:auto;margin:8px 0;padding:8px;background:#fff;color:var(--ink);border-radius:6px;">${esc(state.notesClash) || '(empty)'}</div>
        <button type="button" class="btn btn-primary btn-sm" id="keep-mine-btn">Keep mine</button>
        <button type="button" class="btn btn-secondary btn-sm" id="use-theirs-btn">Use theirs</button>
      </div>
    `;
    box.querySelector('#keep-mine-btn').addEventListener('click', async () => {
      setNotesDraft(container.querySelector('#chair-notes-textarea').value);
      state.notesBase = state.notesClash;
      state.notesClash = null;
      showNotesClash();
      await saveNotes();
      if (state.notesDraft === null) showToast('Your notes were saved.', 'success');
    });
    box.querySelector('#use-theirs-btn').addEventListener('click', () => {
      state.data.committee.notes = state.notesClash;
      state.notesClash = null;
      state.notesDraft = null;
      unsavedNotes.delete(state.data.committee.id);
      render();
    });
  }

  // Saves typed numbers, and asks before replacing what somebody else saved in the meantime.
  async function saveChecked(url, body, base, describe) {
    try {
      return await api.patch(url, { ...body, base });
    } catch (err) {
      if (err.status !== 409 || !err.data || !err.data.conflict) throw err;
      const replace = window.confirm(
        `${err.message}\n\nTheirs: ${describe(err.data.current)}\n\nPress OK to replace it with yours, or Cancel to keep theirs.`
      );
      if (replace) return api.patch(url, body);
      await loadCommittee();
      return null;
    }
  }

  let tickInterval = null;

  async function loadCommittee() {
    const seq = ++loadSeq;
    try {
      const url = committeeId ? `/api/committees/${committeeId}` : '/api/committees/mine';
      const data = await api.get(url);
      const shared = await api.get(`/api/committees/${data.committee.id}/timers`);
      // A newer reload has started since; let that one draw the screen.
      if (state.destroyed || seq !== loadSeq) return;
      if (!state.data && unsavedNotes.has(data.committee.id)) {
        const kept = unsavedNotes.get(data.committee.id);
        state.notesDraft = kept.draft;
        state.notesBase = kept.base;
        if (data.committee.notes !== kept.base) state.notesClash = data.committee.notes;
      }
      state.data = data;
      state.stale = false;
      applyTimers(shared);

      // Keep speaker timer aligned with top speaker in queue
      const topSpeaker = data.speakers && data.speakers[0];
      if (topSpeaker && topSpeaker.id !== state.speakerTargetId) {
        state.speakerTargetId = topSpeaker.id;
        state.speakerTotal = Number(topSpeaker.duration_seconds) || data.committee.default_speaking_time || 60;
        state.speakerRemaining = state.speakerTotal;
        state.speakerRunning = false;
      } else if (!topSpeaker) {
        state.speakerTargetId = null;
        state.speakerTotal = Number(data.committee.default_speaking_time) || 60;
        state.speakerRemaining = state.speakerTotal;
        state.speakerRunning = false;
      }

      // Sync active caucus timer
      const activeCaucus = (data.caucuses || []).find((c) => c.status === 'Active');
      if (activeCaucus && activeCaucus.id !== state.caucusId) {
        state.caucusId = activeCaucus.id;
        state.caucusRemaining = Math.max(0, Number(activeCaucus.total_seconds) - Number(activeCaucus.elapsed_seconds || 0));
        state.caucusSpeakerRemaining = Number(activeCaucus.speaker_seconds) || 0;
        state.caucusRunning = false;
      } else if (!activeCaucus) {
        state.caucusId = null;
        state.caucusRunning = false;
      }

      render();
    } catch (err) {
      if (!state.destroyed) {
        container.innerHTML = `<div class="card"><div class="form-error">${esc(err.message)}</div></div>`;
      }
    }
  }

  function getSessionElapsedSeconds() {
    const c = state.data && state.data.committee;
    if (!c) return 0;
    let total = Number(c.session_elapsed_seconds || 0);
    if (c.session_status === 'Active' && c.session_started_at) {
      const startedMs = new Date(c.session_started_at).getTime();
      if (!Number.isNaN(startedMs)) {
        total += Math.max(0, Math.floor((Date.now() - startedMs) / 1000));
      }
    }
    return total;
  }

  function startTickLoop() {
    if (tickInterval) clearInterval(tickInterval);
    tickInterval = setInterval(() => {
      if (state.destroyed || !state.data) return;

      // Live session stopwatch update (DOM direct update avoids re-rendering inputs)
      const sessionEl = container.querySelector('#live-session-clock');
      if (sessionEl) {
        sessionEl.textContent = formatClock(getSessionElapsedSeconds());
      }

      advanceTimers();
      updateSpeakerClockDom();
      updateCaucusClockDom();
      // Backstop in case a live update was missed, for example after the network dropped.
      ticks += 1;
      if (ticks % 5 === 0) syncTimers();
    }, 1000);
  }

  function updateSpeakerClockDom() {
    const clock = container.querySelector('#speaker-clock-digits');
    const bar = container.querySelector('#speaker-progress-bar');
    const btn = container.querySelector('#speaker-toggle-btn');
    if (clock) {
      clock.textContent = formatClock(state.speakerRemaining);
      clock.classList.toggle('warning', state.speakerRemaining <= 15 && state.speakerRemaining > 5);
      clock.classList.toggle('danger', state.speakerRemaining <= 5);
    }
    if (bar && state.speakerTotal > 0) {
      const pct = Math.max(0, Math.min(100, (state.speakerRemaining / state.speakerTotal) * 100));
      bar.style.width = `${pct}%`;
      bar.classList.toggle('warning', state.speakerRemaining <= 15 && state.speakerRemaining > 5);
      bar.classList.toggle('danger', state.speakerRemaining <= 5);
    }
    if (btn) {
      btn.textContent = state.speakerRunning ? 'Pause Timer' : 'Start Timer';
    }
  }

  function updateCaucusClockDom() {
    const totalEl = container.querySelector('#caucus-total-digits');
    const spkEl = container.querySelector('#caucus-speaker-digits');
    const btn = container.querySelector('#caucus-toggle-btn');
    if (totalEl) totalEl.textContent = formatClock(state.caucusRemaining);
    if (spkEl) spkEl.textContent = formatClock(state.caucusSpeakerRemaining);
    if (btn) btn.textContent = state.caucusRunning ? 'Pause Caucus' : 'Resume / Start';
  }

  function statusBadgeClass(status) {
    if (status === 'Active' || status === 'Passed') return 'badge-green';
    if (status === 'On Break' || status === 'Pending') return 'badge-amber';
    if (status === 'Failed' || status === 'Urgent') return 'badge-red';
    return 'badge-muted';
  }

  function renderRollCallTab() {
    const { committee, delegates, quorum } = state.data;
    const filtered = delegates.filter((d) =>
      `${d.country} ${d.delegate_name}`.toLowerCase().includes(state.search.toLowerCase())
    );
    return `
      <div class="card">
        <div class="card-header">
          <div>
            <h2>Roll Call & Attendance</h2>
            <p>Simple Majority: <strong>${quorum.simple_majority}</strong> votes | Two-Thirds Majority: <strong>${quorum.two_thirds}</strong> votes</p>
          </div>
          <input
            type="search"
            id="delegate-search"
            class="input"
            style="max-width:240px;"
            placeholder="Search country or delegate..."
            value="${esc(state.search)}"
          >
        </div>

        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Delegation</th>
                <th>Delegate</th>
                <th>Status</th>
                <th>Speeches</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              ${filtered.length === 0 ? `
                <tr><td colspan="5" class="empty-state">No delegations match your filter.</td></tr>
              ` : filtered.map((d) => `
                <tr>
                  <td><strong>${esc(d.country)}</strong></td>
                  <td>${esc(d.delegate_name || 'Unassigned')}</td>
                  <td>
                    <div class="att-group" role="group" aria-label="Attendance for ${esc(d.country)}">
                      <button type="button" class="att-btn ${d.attendance === 'Present and Voting' ? 'active-pv' : ''}" data-att="Present and Voting" data-did="${d.id}">P&amp;V</button>
                      <button type="button" class="att-btn ${d.attendance === 'Present' ? 'active-p' : ''}" data-att="Present" data-did="${d.id}">P</button>
                      <button type="button" class="att-btn ${d.attendance === 'Absent' ? 'active-a' : ''}" data-att="Absent" data-did="${d.id}">Absent</button>
                    </div>
                  </td>
                  <td style="font-family:var(--font-mono-num);">${d.speeches_count} (${formatClock(d.total_speaking_seconds)})</td>
                  <td style="text-align:right;">
                    <button type="button" class="btn btn-secondary btn-sm" data-quick-gsl="${d.id}" title="Add to Speakers List">+ GSL</button>
                    <button type="button" class="btn btn-danger btn-sm" data-del-delegate="${d.id}" title="Remove delegation">Remove</button>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h3>Add Delegation to ${esc(committee.code)}</h3>
            <p>Saved immediately to your local Munora database.</p>
          </div>
        </div>
        <form id="add-delegate-form" class="inline-form">
          <div class="form-field">
            <label for="new-country">Country / Portfolio</label>
            <input id="new-country" name="country" type="text" class="input" placeholder="e.g. Switzerland" required>
          </div>
          <div class="form-field">
            <label for="new-delegate-name">Delegate Name</label>
            <input id="new-delegate-name" name="delegate_name" type="text" class="input" placeholder="Optional">
          </div>
          <div class="form-field" style="max-width:190px;">
            <label for="new-attendance">Initial Status</label>
            <select id="new-attendance" name="attendance" class="select">
              <option value="Present and Voting">Present and Voting</option>
              <option value="Present">Present</option>
              <option value="Absent">Absent</option>
            </select>
          </div>
          <button type="submit" class="btn btn-primary">Add Delegation</button>
        </form>
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h3>Bulk Import</h3>
            <p>One country per line. To add a name too, write: Country | Delegate name. Two columns copied from a spreadsheet also work.</p>
          </div>
        </div>
        <form id="bulk-delegate-form">
          <div class="form-field">
            <label for="bulk-list">Delegations</label>
            <textarea id="bulk-list" name="list" class="textarea" rows="6" placeholder="Nepal | Sita Sharma&#10;India&#10;Japan" required>${esc(state.bulkDraft || '')}</textarea>
          </div>
          <div class="inline-form">
            <div class="form-field" style="max-width:220px;">
              <label for="bulk-attendance">Initial Status</label>
              <select id="bulk-attendance" name="attendance" class="select">
                <option value="Absent">Absent</option>
                <option value="Present">Present</option>
                <option value="Present and Voting">Present and Voting</option>
              </select>
            </div>
            <button type="submit" class="btn btn-primary">Import All</button>
          </div>
        </form>
      </div>
    `;
  }

  function renderSpeakersTab() {
    const { committee, delegates, speakers } = state.data;
    const current = speakers[0] || null;
    const pct = state.speakerTotal > 0 ? Math.max(0, Math.min(100, (state.speakerRemaining / state.speakerTotal) * 100)) : 0;

    return `
      <div class="grid-2">
        <div class="card">
          <div class="card-header">
            <div>
              <h2>General Speakers List</h2>
              <p>Default speaking time: ${committee.default_speaking_time} seconds per speaker</p>
            </div>
          </div>

          <div class="speaker-stage">
            ${current ? `
              <div class="badge badge-navy">Now Speaking</div>
              <div class="speaker-stage-country">${esc(current.country)}</div>
              <div style="color:var(--ink-muted);font-size:14px;margin-bottom:8px;">${esc(current.delegate_name || 'Delegation')}</div>
              <div id="speaker-clock-digits" class="timer-digits-lg ${state.speakerRemaining <= 5 ? 'danger' : state.speakerRemaining <= 15 ? 'warning' : ''}">
                ${formatClock(state.speakerRemaining)}
              </div>
              <div class="progress-track">
                <div id="speaker-progress-bar" class="progress-fill ${state.speakerRemaining <= 5 ? 'danger' : state.speakerRemaining <= 15 ? 'warning' : ''}" style="width:${pct}%;"></div>
              </div>
              <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;">
                <button type="button" class="btn btn-primary" id="speaker-toggle-btn">${state.speakerRunning ? 'Pause Timer' : 'Start Timer'}</button>
                <button type="button" class="btn btn-secondary" id="speaker-reset-btn">Reset</button>
                <button type="button" class="btn btn-success" id="speaker-finish-btn">Finish & Next Speaker</button>
              </div>
            ` : `
              <div class="empty-state">
                The Speakers List queue is empty.<br>
                Add a delegation on the right to begin timing speeches.
              </div>
            `}
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <h3>Queue (${speakers.length})</h3>
          </div>
          <form id="add-speaker-form" style="margin-bottom:16px;">
            <div class="inline-form">
              <div class="form-field">
                <label for="spk-delegate">Delegation</label>
                <select id="spk-delegate" name="delegate_id" class="select" required>
                  <option value="">Select delegation...</option>
                  ${delegates.map((d) => `
                    <option value="${d.id}">${esc(d.country)} (${esc(d.attendance)})</option>
                  `).join('')}
                </select>
              </div>
              <div class="form-field" style="max-width:110px;">
                <label for="spk-seconds">Seconds</label>
                <input id="spk-seconds" name="duration_seconds" type="number" min="15" max="600" class="input" value="${committee.default_speaking_time}">
              </div>
              <button type="submit" class="btn btn-primary">Add</button>
            </div>
          </form>

          ${speakers.length === 0 ? `
            <div class="empty-state">No waiting speakers.</div>
          ` : `
            <ul class="queue-list">
              ${speakers.map((s, idx) => `
                <li class="queue-item ${idx === 0 ? 'current' : ''}">
                  <div>
                    <span class="queue-pos">${idx + 1}</span>
                    <strong>${esc(s.country)}</strong>
                    <span style="color:var(--ink-muted);font-size:13px;font-family:var(--font-mono-num);margin-left:6px;">${s.duration_seconds}s</span>
                  </div>
                  <button type="button" class="btn btn-danger btn-sm" data-del-speaker="${s.id}">Remove</button>
                </li>
              `).join('')}
            </ul>
          `}
        </div>
      </div>
    `;
  }

  function renderCaucusesTab() {
    const { caucuses, delegates } = state.data;
    const active = caucuses.find((c) => c.status === 'Active') || null;
    const history = caucuses.filter((c) => c.status !== 'Active');

    return `
      <div class="grid-2">
        <div class="card">
          <div class="card-header">
            <div>
              <h2>Active Caucus</h2>
              <p>Run a timed Moderated or Unmoderated caucus smoothly.</p>
            </div>
          </div>

          ${active ? `
            <div class="speaker-stage">
              <span class="badge badge-green">${esc(active.type)} Caucus</span>
              <h3 style="margin:10px 0 4px;font-size:22px;color:var(--navy);">${esc(active.topic)}</h3>
              <p style="margin:0 0 14px;color:var(--ink-muted);font-size:14px;">
                Proposed by ${esc(active.proposed_by || 'Delegate')} | Total: ${Math.round(active.total_seconds / 60)} min
                ${active.speaker_seconds ? ` | Speaker: ${active.speaker_seconds}s` : ''}
              </p>

              <div class="stat-label">Total Time Remaining</div>
              <div id="caucus-total-digits" class="timer-digits-lg">${formatClock(state.caucusRemaining)}</div>

              ${active.type === 'Moderated' && active.speaker_seconds > 0 ? `
                <div style="margin:14px auto;max-width:260px;padding:10px;background:#ffffff;border:1px solid var(--border);border-radius:var(--radius-sm);">
                  <div class="stat-label">Current Speaker</div>
                  <div id="caucus-speaker-digits" class="timer-digits">${formatClock(state.caucusSpeakerRemaining)}</div>
                  <button type="button" class="btn btn-secondary btn-sm" id="caucus-next-speaker-btn" style="margin-top:6px;">Reset Speaker Timer</button>
                </div>
              ` : ''}

              <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;margin-top:16px;">
                <button type="button" class="btn btn-primary" id="caucus-toggle-btn">${state.caucusRunning ? 'Pause Caucus' : 'Resume / Start'}</button>
                <button type="button" class="btn btn-success" id="caucus-end-btn">End & Log Caucus</button>
              </div>
            </div>
          ` : `
            <form id="start-caucus-form">
              <div class="grid-equal" style="gap:12px;">
                <div class="form-field">
                  <label for="caucus-type">Caucus Type</label>
                  <select id="caucus-type" name="type" class="select">
                    <option value="Moderated">Moderated Caucus</option>
                    <option value="Unmoderated">Unmoderated Caucus</option>
                  </select>
                </div>
                <div class="form-field">
                  <label for="caucus-proposer">Proposed By</label>
                  <select id="caucus-proposer" name="proposed_by" class="select">
                    <option value="">Select delegation...</option>
                    ${delegates.map((d) => `<option value="${esc(d.country)}">${esc(d.country)}</option>`).join('')}
                  </select>
                </div>
              </div>
              <div class="form-field">
                <label for="caucus-topic">Topic / Purpose</label>
                <input id="caucus-topic" name="topic" type="text" class="input" placeholder="e.g. Regional Maritime Patrol Standards" required>
              </div>
              <div class="grid-equal" style="gap:12px;">
                <div class="form-field">
                  <label for="caucus-total-min">Total Time (minutes)</label>
                  <input id="caucus-total-min" name="total_minutes" type="number" min="1" max="120" value="10" class="input" required>
                </div>
                <div class="form-field" id="caucus-spk-wrap">
                  <label for="caucus-spk-sec">Speaking Time (seconds)</label>
                  <input id="caucus-spk-sec" name="speaker_seconds" type="number" min="15" max="300" value="60" class="input">
                </div>
              </div>
              <button type="submit" class="btn btn-primary">Start Caucus</button>
            </form>
          `}
        </div>

        <div class="card">
          <div class="card-header">
            <h3>Caucus History (${history.length})</h3>
          </div>
          ${history.length === 0 ? `
            <div class="empty-state">Completed caucuses will be archived here automatically.</div>
          ` : `
            <ul class="activity-list">
              ${history.map((c) => `
                <li class="activity-item">
                  <div class="activity-meta">
                    <span class="badge badge-muted">${esc(c.type)}</span>
                    ${Math.round(c.total_seconds / 60)} min${c.speaker_seconds ? ` / ${c.speaker_seconds}s` : ''} | ${esc(c.proposed_by || 'Delegation')}
                  </div>
                  <strong>${esc(c.topic)}</strong>
                  ${c.notes ? `<div style="color:var(--ink-secondary);margin-top:3px;">${esc(c.notes)}</div>` : ''}
                </li>
              `).join('')}
            </ul>
          `}
        </div>
      </div>
    `;
  }

  function renderMotionsTab() {
    const { motions, delegates } = state.data;
    return `
      <div class="card">
        <div class="card-header">
          <div>
            <h2>Log a Motion or Draft Resolution</h2>
            <p>Record proposals and tally procedural or substantive votes in real time.</p>
          </div>
        </div>
        <form id="add-motion-form">
          <div class="grid-equal" style="gap:12px;">
            <div class="form-field">
              <label for="motion-type">Type</label>
              <select id="motion-type" name="motion_type" class="select">
                <option>Moderated Caucus</option>
                <option>Unmoderated Caucus</option>
                <option>Draft Resolution</option>
                <option>Amendment</option>
                <option>Extension of Time</option>
                <option>Close Debate</option>
                <option>Adjourn Session</option>
              </select>
            </div>
            <div class="form-field">
              <label for="motion-majority">Required Majority</label>
              <select id="motion-majority" name="majority_type" class="select">
                <option value="Simple Majority">Simple Majority</option>
                <option value="Two-Thirds">Two-Thirds Majority</option>
              </select>
            </div>
          </div>
          <div class="grid-equal" style="gap:12px;">
            <div class="form-field">
              <label for="motion-title">Motion Title</label>
              <input id="motion-title" name="title" type="text" class="input" placeholder="e.g. Moderated Caucus on Safeguards (10 min / 60s)" required>
            </div>
            <div class="form-field">
              <label for="motion-proposer">Proposed By</label>
              <select id="motion-proposer" name="proposed_by" class="select">
                <option value="">Select delegation...</option>
                ${delegates.map((d) => `<option value="${esc(d.country)}">${esc(d.country)}</option>`).join('')}
              </select>
            </div>
          </div>
          <button type="submit" class="btn btn-primary">Record Motion</button>
        </form>
      </div>

      <div class="card">
        <div class="card-header">
          <h3>Motions & Voting Record (${motions.length})</h3>
        </div>
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Motion</th>
                <th>Type</th>
                <th>Majority</th>
                <th>Tally (For / Ag. / Abs.)</th>
                <th>Status</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              ${motions.length === 0 ? `
                <tr><td colspan="6" class="empty-state">No motions recorded yet.</td></tr>
              ` : motions.map((m) => `
                <tr>
                  <td>
                    <strong>${esc(m.title)}</strong>
                    <div style="font-size:13px;color:var(--ink-muted);">By ${esc(m.proposed_by || 'Delegation')}</div>
                  </td>
                  <td style="font-size:14px;">${esc(m.motion_type)}</td>
                  <td style="font-size:13px;font-family:var(--font-mono-num);">${esc(m.majority_type)}</td>
                  <td>
                    <div style="display:flex;gap:4px;align-items:center;">
                      <input type="number" min="0" value="${m.votes_for}" class="input score-input" data-vfor="${m.id}" aria-label="Votes for">
                      <input type="number" min="0" value="${m.votes_against}" class="input score-input" data-vagn="${m.id}" aria-label="Votes against">
                      <input type="number" min="0" value="${m.votes_abstain}" class="input score-input" data-vabs="${m.id}" aria-label="Abstentions">
                    </div>
                  </td>
                  <td><span class="badge ${statusBadgeClass(m.status)}">${esc(m.status)}</span></td>
                  <td style="text-align:right;white-space:nowrap;">
                    <button type="button" class="btn btn-primary btn-sm" data-tally-motion="${m.id}">Tally Vote</button>
                    <button type="button" class="btn btn-danger btn-sm" data-del-motion="${m.id}">Delete</button>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  function renderNotesTab() {
    const { committee, delegates, logs } = state.data;
    return `
      <div class="grid-2">
        <div class="card">
          <div class="card-header">
            <div>
              <h2>Chair Session Notes</h2>
              <p>Keep running notes, bloc updates, and reminders for your next session.</p>
            </div>
            <button type="button" class="btn btn-primary btn-sm" id="save-notes-btn">Save Notes</button>
          </div>
          <div id="notes-clash"></div>
          <textarea id="chair-notes-textarea" class="textarea" style="min-height:170px;">${esc(state.notesDraft ?? committee.notes ?? '')}</textarea>
        </div>

        <div class="card">
          <div class="card-header">
            <h3>Recent Session Log</h3>
          </div>
          <ul class="activity-list" style="max-height:220px;overflow-y:auto;">
            ${logs.length === 0 ? `<li class="empty-state">No log entries yet.</li>` : logs.slice(0, 10).map((l) => `
              <li class="activity-item">
                <div class="activity-meta">Session ${l.session_number} | ${esc(l.entry_type)} | ${esc(l.actor_name)} | ${esc(formatTimestamp(l.created_at))}</div>
                <div>${esc(l.summary)}</div>
              </li>
            `).join('')}
          </ul>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h2>Delegate Evaluation & Remarks</h2>
            <p>Score Diplomacy, Content, and Participation out of 10. Press Save on a row before downloading.</p>
          </div>
          <a class="btn btn-secondary btn-sm" style="text-decoration:none;" href="/api/committees/${committee.id}/export.csv" download>Download Results (spreadsheet)</a>
        </div>
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Delegation</th>
                <th>Speeches</th>
                <th>Diplomacy</th>
                <th>Content</th>
                <th>Participation</th>
                <th>Total</th>
                <th>Remarks</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              ${delegates.map((d) => {
                const total = Number(d.score_diplomacy) + Number(d.score_content) + Number(d.score_participation);
                return `
                  <tr>
                    <td><strong>${esc(d.country)}</strong><div style="font-size:12px;color:var(--ink-muted);">${esc(d.delegate_name)}</div></td>
                    <td style="font-family:var(--font-mono-num);">${d.speeches_count}</td>
                    <td><input type="number" min="0" max="10" class="input score-input" data-sdip="${d.id}" value="${d.score_diplomacy}"></td>
                    <td><input type="number" min="0" max="10" class="input score-input" data-scon="${d.id}" value="${d.score_content}"></td>
                    <td><input type="number" min="0" max="10" class="input score-input" data-spar="${d.id}" value="${d.score_participation}"></td>
                    <td style="font-family:var(--font-mono-num);font-weight:700;color:var(--navy);">${total}/30</td>
                    <td><input type="text" class="input" style="min-width:170px;padding:6px 8px;font-size:14px;" data-srem="${d.id}" value="${esc(d.remarks || '')}"></td>
                    <td><button type="button" class="btn btn-secondary btn-sm" data-save-score="${d.id}">Save</button></td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  function render() {
    if (state.destroyed || !state.data) return;
    const { committee, board, quorum, motions } = state.data;
    const passedCount = motions.filter((m) => m.status === 'Passed').length;
    const activeTabHtml =
      state.activeTab === 'rollcall' ? renderRollCallTab() :
      state.activeTab === 'speakers' ? renderSpeakersTab() :
      state.activeTab === 'caucuses' ? renderCaucusesTab() :
      state.activeTab === 'motions' ? renderMotionsTab() :
      renderNotesTab();

    container.innerHTML = `
      ${onBackToAdmin ? `
        <div style="margin-bottom:12px;">
          <button type="button" class="btn btn-secondary btn-sm" id="back-to-admin-btn">Back to Admin Overview</button>
        </div>
      ` : ''}

      <section class="committee-banner">
        <div class="banner-top">
          <div>
            <div class="banner-kicker">
              <span class="badge badge-navy">${esc(committee.code)}</span>
              <span>${esc(committee.room || 'Room TBD')}</span>
              <span class="badge ${statusBadgeClass(committee.session_status)}">
                <span class="dot ${committee.session_status === 'Active' ? 'live' : ''}"></span>
                ${esc(committee.session_status)}
              </span>
            </div>
            <h1 class="banner-title">${esc(committee.name)}</h1>
            <p class="banner-agenda"><strong>Agenda:</strong> ${esc(committee.agenda || 'To be announced')}</p>
            <p style="margin:6px 0 0;font-size:13px;color:var(--ink-muted);font-family:var(--font-mono-num);">
              Executive Board: ${board.map((b) => `${esc(b.full_name)} (${esc(b.title)})`).join(', ') || 'Assigned Chair'}
            </p>
          </div>

          <div class="session-control-box">
            <div class="session-timer-row">
              <span class="session-label">Session ${committee.session_number} of ${committee.total_sessions}</span>
              <span id="live-session-clock" class="timer-digits">${formatClock(getSessionElapsedSeconds())}</span>
            </div>
            <div class="session-actions">
              ${committee.session_status !== 'Active' ? `
                <button type="button" class="btn btn-primary btn-sm" data-session-action="${committee.session_status === 'On Break' ? 'resume' : 'start'}">
                  ${committee.session_status === 'On Break' ? 'Resume Session' : 'Start Session'}
                </button>
              ` : `
                <button type="button" class="btn btn-secondary btn-sm" data-session-action="pause">Pause / Break</button>
              `}
              <button type="button" class="btn btn-secondary btn-sm" data-session-action="next_session">Next Session</button>
              <button type="button" class="btn btn-gold btn-sm" id="chair-call-oc-btn">Call OC</button>
            </div>
          </div>
        </div>
      </section>

      <section class="stats-strip">
        <div class="stat-card">
          <div class="stat-label">Present Delegates</div>
          <div class="stat-value">${quorum.present} / ${quorum.total}</div>
          <div class="stat-sub">${quorum.present_and_voting} Present &amp; Voting</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Simple Majority</div>
          <div class="stat-value">${quorum.simple_majority}</div>
          <div class="stat-sub">Two-Thirds: ${quorum.two_thirds} votes</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Speakers Queue</div>
          <div class="stat-value">${state.data.speakers.length}</div>
          <div class="stat-sub">${committee.default_speaking_time}s default time</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Motions Passed</div>
          <div class="stat-value">${passedCount}</div>
          <div class="stat-sub">${motions.length} total recorded</div>
        </div>
      </section>

      <nav class="sub-tabs" aria-label="Committee workspace tabs">
        <button type="button" class="sub-tab ${state.activeTab === 'rollcall' ? 'active' : ''}" data-ctab="rollcall">Roll Call</button>
        <button type="button" class="sub-tab ${state.activeTab === 'speakers' ? 'active' : ''}" data-ctab="speakers">Speakers List</button>
        <button type="button" class="sub-tab ${state.activeTab === 'caucuses' ? 'active' : ''}" data-ctab="caucuses">Caucuses</button>
        <button type="button" class="sub-tab ${state.activeTab === 'motions' ? 'active' : ''}" data-ctab="motions">Motions &amp; Voting</button>
        <button type="button" class="sub-tab ${state.activeTab === 'notes' ? 'active' : ''}" data-ctab="notes">Notes &amp; Scoring</button>
      </nav>

      <div id="chair-tab-content">${activeTabHtml}</div>
    `;

    bindEvents();
    showNotesClash();
  }

  function bindEvents() {
    const cid = state.data.committee.id;

    const backBtn = container.querySelector('#back-to-admin-btn');
    if (backBtn && onBackToAdmin) backBtn.addEventListener('click', onBackToAdmin);

    container.querySelectorAll('[data-ctab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.activeTab = btn.dataset.ctab;
        render();
        if (state.stale) loadCommittee();
      });
    });

    container.querySelector('#chair-call-oc-btn').addEventListener('click', () => {
      openQuickCallModal({
        user: { ...user, committee_id: cid, committee_room: state.data.committee.room },
        committees: [state.data.committee]
      });
    });

    container.querySelectorAll('[data-session-action]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const action = btn.dataset.sessionAction;
        try {
          state.data = await api.patch(`/api/committees/${cid}/session`, { action });
          showToast(`Session updated (${state.data.committee.session_status}).`, 'success');
          render();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });

    // Roll call bindings
    const searchInput = container.querySelector('#delegate-search');
    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        state.search = e.target.value;
        const pos = e.target.selectionStart;
        render();
        const nextInp = container.querySelector('#delegate-search');
        if (nextInp) {
          nextInp.focus();
          nextInp.setSelectionRange(pos, pos);
        }
      });
    }

    container.querySelectorAll('[data-att]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          state.data = await api.patch(`/api/committees/${cid}/delegates/${btn.dataset.did}`, {
            attendance: btn.dataset.att
          });
          render();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });

    container.querySelectorAll('[data-quick-gsl]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          state.data = await api.post(`/api/committees/${cid}/speakers`, {
            delegate_id: Number(btn.dataset.quickGsl),
            duration_seconds: state.data.committee.default_speaking_time
          });
          showToast('Added to General Speakers List.', 'success');
          render();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });

    container.querySelectorAll('[data-del-delegate]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          state.data = await api.del(`/api/committees/${cid}/delegates/${btn.dataset.delDelegate}`);
          showToast('Delegation removed.');
          render();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });

    const addDelForm = container.querySelector('#add-delegate-form');
    if (addDelForm) {
      addDelForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          state.data = await api.post(`/api/committees/${cid}/delegates`, {
            country: addDelForm.country.value.trim(),
            delegate_name: addDelForm.delegate_name.value.trim(),
            attendance: addDelForm.attendance.value
          });
          showToast('Delegation added.', 'success');
          render();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    }

    const bulkForm = container.querySelector('#bulk-delegate-form');
    if (bulkForm) {
      bulkForm.elements.list.addEventListener('input', (e) => {
        state.bulkDraft = e.target.value;
      });
      bulkForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const res = await api.post(`/api/committees/${cid}/delegates/bulk`, {
            list: bulkForm.elements.list.value,
            attendance: bulkForm.elements.attendance.value
          });
          state.data = res.snapshot;
          state.bulkDraft = '';
          const skipped = res.skipped.length ? ` Skipped ${res.skipped.length} already listed.` : '';
          showToast(`Imported ${res.added} delegations.${skipped}`, 'success');
          render();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    }

    // Speakers bindings
    const spkToggle = container.querySelector('#speaker-toggle-btn');
    if (spkToggle) {
      spkToggle.addEventListener('click', () => {
        state.speakerRunning = !state.speakerRunning;
        updateSpeakerClockDom();
        pushTimers();
      });
    }
    const spkReset = container.querySelector('#speaker-reset-btn');
    if (spkReset) {
      spkReset.addEventListener('click', () => {
        state.speakerRunning = false;
        state.speakerRemaining = state.speakerTotal;
        updateSpeakerClockDom();
        pushTimers();
      });
    }
    const spkFinish = container.querySelector('#speaker-finish-btn');
    if (spkFinish) {
      spkFinish.addEventListener('click', async () => {
        const top = state.data.speakers[0];
        if (!top) return;
        const spoken = Math.max(1, state.speakerTotal - state.speakerRemaining);
        state.speakerRunning = false;
        try {
          state.data = await api.post(`/api/committees/${cid}/speakers/${top.id}/complete`, {
            spoken_seconds: spoken
          });
          const next = state.data.speakers[0];
          state.speakerTargetId = next ? next.id : null;
          state.speakerTotal = next ? Number(next.duration_seconds) : state.data.committee.default_speaking_time;
          state.speakerRemaining = state.speakerTotal;
          state.speakerRunning = false;
          pushTimers();
          showToast(`Logged speech for ${top.country} (${spoken}s).`, 'success');
          render();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    }
    const addSpkForm = container.querySelector('#add-speaker-form');
    if (addSpkForm) {
      addSpkForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          state.data = await api.post(`/api/committees/${cid}/speakers`, {
            delegate_id: Number(addSpkForm.delegate_id.value),
            duration_seconds: Number(addSpkForm.duration_seconds.value)
          });
          if (!state.speakerTargetId && state.data.speakers[0]) {
            state.speakerTargetId = state.data.speakers[0].id;
            state.speakerTotal = Number(state.data.speakers[0].duration_seconds);
            state.speakerRemaining = state.speakerTotal;
          }
          showToast('Added to Speakers List.', 'success');
          render();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    }
    container.querySelectorAll('[data-del-speaker]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          state.data = await api.del(`/api/committees/${cid}/speakers/${btn.dataset.delSpeaker}`);
          render();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });

    // Caucus bindings
    const caucusTypeSel = container.querySelector('#caucus-type');
    if (caucusTypeSel) {
      const spkWrap = container.querySelector('#caucus-spk-wrap');
      caucusTypeSel.addEventListener('change', () => {
        if (spkWrap) spkWrap.style.display = caucusTypeSel.value === 'Unmoderated' ? 'none' : 'block';
      });
    }
    const startCaucusForm = container.querySelector('#start-caucus-form');
    if (startCaucusForm) {
      startCaucusForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          state.data = await api.post(`/api/committees/${cid}/caucuses`, {
            type: startCaucusForm.type.value,
            proposed_by: startCaucusForm.proposed_by.value,
            topic: startCaucusForm.topic.value.trim(),
            total_minutes: Number(startCaucusForm.total_minutes.value),
            speaker_seconds: Number(startCaucusForm.speaker_seconds.value || 0)
          });
          const active = state.data.caucuses.find((c) => c.status === 'Active');
          if (active) {
            state.caucusId = active.id;
            state.caucusRemaining = Number(active.total_seconds);
            state.caucusSpeakerRemaining = Number(active.speaker_seconds || 0);
            state.caucusRunning = true;
            pushTimers();
          }
          showToast('Caucus started.', 'success');
          render();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    }
    const caucusToggle = container.querySelector('#caucus-toggle-btn');
    if (caucusToggle) {
      caucusToggle.addEventListener('click', () => {
        state.caucusRunning = !state.caucusRunning;
        updateCaucusClockDom();
        pushTimers();
      });
    }
    const caucusNextSpk = container.querySelector('#caucus-next-speaker-btn');
    if (caucusNextSpk) {
      caucusNextSpk.addEventListener('click', () => {
        const active = state.data.caucuses.find((c) => c.status === 'Active');
        if (active) {
          state.caucusSpeakerRemaining = Number(active.speaker_seconds || 60);
          updateCaucusClockDom();
          pushTimers();
        }
      });
    }
    const caucusEnd = container.querySelector('#caucus-end-btn');
    if (caucusEnd) {
      caucusEnd.addEventListener('click', async () => {
        const active = state.data.caucuses.find((c) => c.status === 'Active');
        if (!active) return;
        state.caucusRunning = false;
        try {
          state.data = await api.patch(`/api/committees/${cid}/caucuses/${active.id}`, {
            status: 'Completed',
            elapsed_seconds: Math.max(0, Number(active.total_seconds) - state.caucusRemaining)
          });
          state.caucusId = null;
          pushTimers();
          showToast('Caucus logged to history.', 'success');
          render();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    }

    // Motions bindings
    const addMotionForm = container.querySelector('#add-motion-form');
    if (addMotionForm) {
      addMotionForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          state.data = await api.post(`/api/committees/${cid}/motions`, {
            motion_type: addMotionForm.motion_type.value,
            majority_type: addMotionForm.majority_type.value,
            title: addMotionForm.title.value.trim(),
            proposed_by: addMotionForm.proposed_by.value
          });
          showToast('Motion recorded.', 'success');
          render();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    }
    container.querySelectorAll('[data-tally-motion]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const mid = btn.dataset.tallyMotion;
        const inputs = ['vfor', 'vagn', 'vabs'].map((k) => container.querySelector(`[data-${k}="${mid}"]`));
        const pack = (read) => ({
          votes_for: Number(read(inputs[0])) || 0,
          votes_against: Number(read(inputs[1])) || 0,
          votes_abstain: Number(read(inputs[2])) || 0
        });
        try {
          const saved = await saveChecked(
            `/api/committees/${cid}/motions/${mid}`,
            { ...pack((el) => el.value), auto_tally: true },
            pack((el) => el.defaultValue),
            (m) => `For ${m.votes_for}, Against ${m.votes_against}, Abstain ${m.votes_abstain}`
          );
          if (!saved) return;
          state.data = saved;
          showToast('Vote tally saved.', 'success');
          render();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
    container.querySelectorAll('[data-del-motion]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          state.data = await api.del(`/api/committees/${cid}/motions/${btn.dataset.delMotion}`);
          render();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });

    // Notes & scoring bindings
    const notesBox = container.querySelector('#chair-notes-textarea');
    if (notesBox) {
      notesBox.addEventListener('input', () => {
        setNotesDraft(notesBox.value);
        clearTimeout(notesTimer);
        notesTimer = setTimeout(saveNotes, 800);
      });
    }
    const saveNotesBtn = container.querySelector('#save-notes-btn');
    if (saveNotesBtn) {
      saveNotesBtn.addEventListener('click', async () => {
        setNotesDraft(notesBox.value);
        await saveNotes();
        if (state.notesDraft === null) showToast('Session notes saved.', 'success');
      });
    }
    container.querySelectorAll('[data-save-score]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const did = btn.dataset.saveScore;
        const inputs = ['sdip', 'scon', 'spar', 'srem'].map((k) => container.querySelector(`[data-${k}="${did}"]`));
        const pack = (read) => ({
          score_diplomacy: Number(read(inputs[0])) || 0,
          score_content: Number(read(inputs[1])) || 0,
          score_participation: Number(read(inputs[2])) || 0,
          remarks: read(inputs[3])
        });
        try {
          const saved = await saveChecked(
            `/api/committees/${cid}/delegates/${did}`,
            pack((el) => el.value),
            pack((el) => el.defaultValue), // what was on screen before you typed
            (d) => `Diplomacy ${d.score_diplomacy}, Content ${d.score_content}, Participation ${d.score_participation}, Remarks: ${d.remarks || '(none)'}`
          );
          if (!saved) return;
          state.data = saved;
          showToast('Evaluation saved.', 'success');
          render();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
  }

  startTickLoop();
  loadCommittee();

  return {
    destroy() {
      saveNotes();
      state.destroyed = true;
      if (tickInterval) clearInterval(tickInterval);
    },
    handleLiveEvent(eventName, payload) {
      if (state.destroyed || !state.data) return;
      if (eventName === 'timer_update' && Number(payload.committee_id) === Number(state.data.committee.id)) {
        if (payload.version > state.timerVersion) syncTimers();
        return;
      }
      if (eventName === 'committee_update' && Number(payload.committee_id) === Number(state.data.committee.id)) {
        // Skip silent reload while typing notes
        if (document.activeElement && ['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) {
          state.stale = true;
          return;
        }
        loadCommittee();
      }
    }
  };
}
