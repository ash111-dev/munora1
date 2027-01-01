import { api } from './api.js';
import { esc } from './utils.js';

const PORTAL_INFO = {
  eb: {
    label: 'Chair / EB',
    heading: 'Executive Board Sign In',
    hint: 'Chairs, Vice-Chairs, and Directors are assigned to a specific committee. Signing in opens your designated committee directly.'
  },
  oc: {
    label: 'OC Logistics',
    heading: 'OC Logistics Sign In',
    hint: 'Messaging-only portal for Organizing Committee logistics members. View conference chats, reply to chairs, and handle room requests.'
  },
  admin: {
    label: 'Secretariat / IT',
    heading: 'Secretariat & IT Admin Sign In',
    hint: 'For the Secretary-General, Under-Secretary-General, and Head of IT to oversee every committee, manage accounts, and export backups.'
  }
};

export function renderLogin(container, { onLogin }) {
  let activePortal = 'eb';
  let errorMessage = '';

  function draw() {
    const info = PORTAL_INFO[activePortal];
    container.innerHTML = `
      <div class="login-page">
        <aside class="login-editorial">
          <div>
            <div class="login-crest-row">
              <div class="login-crest-badge">
                <img src="/images/munora-logo.png" alt="Munora Emblem">
              </div>
              <div>
                <p class="login-brand-name">Munora</p>
                <p class="login-brand-tag">Conference Chairing Desk</p>
              </div>
            </div>

            <div class="login-editorial-copy">
              <h1>Calm, dependable tools for every committee room.</h1>
              <p>
                Munora brings roll call, speakers lists, caucuses, voting tallies,
                Secretariat oversight, and live team messaging together in one clear workspace.
              </p>
              <ul class="login-pillars">
                <li>
                  <span class="login-pillar-mark">1</span>
                  <span>Each Chair opens their assigned committee immediately upon signing in, with no extra setup steps.</span>
                </li>
                <li>
                  <span class="login-pillar-mark">2</span>
                  <span>Built-in conference messaging links every Chair, Vice-Chair, Secretary-General, and OC Logistics member.</span>
                </li>
                <li>
                  <span class="login-pillar-mark">3</span>
                  <span>OC Logistics members sign in to a dedicated messaging-only desk to respond swiftly to room calls.</span>
                </li>
              </ul>
            </div>
          </div>

        </aside>

        <main class="login-panel-wrap">
          <div class="login-card">
            <div class="login-mobile-brand">
              <img src="/images/munora-logo.png" alt="Munora Emblem">
              <div>
                <strong style="font-size:22px;color:var(--navy);display:block;line-height:1.1;">Munora</strong>
                <span style="font-size:12px;color:var(--ink-muted);font-family:var(--font-mono-num);">Model United Nations Desk</span>
              </div>
            </div>

            <h2>${esc(info.heading)}</h2>
            <p class="login-card-sub">Choose your role tab and enter your conference credentials.</p>

            <div class="portal-tabs" role="tablist" aria-label="Login role">
              ${Object.entries(PORTAL_INFO).map(([key, item]) => `
                <button
                  type="button"
                  role="tab"
                  aria-selected="${activePortal === key}"
                  class="portal-tab ${activePortal === key ? 'active' : ''}"
                  data-portal="${key}"
                >${esc(item.label)}</button>
              `).join('')}
            </div>

            <div class="portal-hint">${esc(info.hint)}</div>

            ${errorMessage ? `<div class="form-error" role="alert">${esc(errorMessage)}</div>` : ''}

            <form id="login-form" novalidate>
              <div class="form-field">
                <label for="login-username">Username</label>
                <input
                  id="login-username"
                  name="username"
                  type="text"
                  class="input"
                  placeholder="Your username"
                  autocomplete="username"
                  required
                >
              </div>
              <div class="form-field">
                <label for="login-password">Password</label>
                <input
                  id="login-password"
                  name="password"
                  type="password"
                  class="input"
                  placeholder="Enter your password"
                  autocomplete="current-password"
                  required
                >
              </div>
              <button type="submit" class="btn btn-primary btn-block" id="login-submit-btn">
                Sign In to ${esc(info.label)}
              </button>
            </form>

          </div>
        </main>
      </div>
    `;

    container.querySelectorAll('[data-portal]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activePortal = btn.dataset.portal;
        errorMessage = '';
        draw();
      });
    });

    const form = container.querySelector('#login-form');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const username = form.username.value.trim();
      const password = form.password.value;
      const submitBtn = form.querySelector('#login-submit-btn');
      submitBtn.disabled = true;
      submitBtn.textContent = 'Signing in...';
      try {
        const res = await api.post('/api/auth/login', {
          username,
          password,
          portal: activePortal
        });
        onLogin(res.user);
      } catch (err) {
        errorMessage = err.message || 'Unable to sign in.';
        draw();
        const u = container.querySelector('#login-username');
        if (u) u.value = username;
      }
    });
  }

  draw();
}
