import { api, connectLiveStream, disconnectLiveStream } from './api.js';
import { esc, roleLabel, showToast } from './utils.js';
import { renderLogin } from './login.js';
import { createChairView } from './chair.js';
import { createAdminView } from './admin.js';
import { createMessagingView } from './messaging.js';

const appEl = document.getElementById('app');

let currentUser = null;
let currentPage = 'home'; // 'committee' | 'admin' | 'messaging'
let inspectedCommitteeId = null;
let activeViewController = null;
let openRequestBadge = 0;

function isAdmin(user) {
  return user && (user.role === 'admin' || user.role === 'secretariat');
}

function isOC(user) {
  return user && user.role === 'oc_logistics';
}

function destroyActiveView() {
  if (activeViewController && typeof activeViewController.destroy === 'function') {
    activeViewController.destroy();
  }
  activeViewController = null;
}

function updateBadgeCount(count) {
  openRequestBadge = Number(count) || 0;
  document.querySelectorAll('[data-msg-badge]').forEach((el) => {
    if (openRequestBadge > 0) {
      el.textContent = String(openRequestBadge);
      el.classList.remove('hidden');
    } else {
      el.classList.add('hidden');
    }
  });
}

async function refreshRequestBadge() {
  try {
    const data = await api.get('/api/messaging/bootstrap');
    const openCount = (data.requests || []).filter((r) => r.status === 'Open').length;
    updateBadgeCount(openCount);
  } catch (_) {
    // Ignore silently
  }
}

function iconSvg(kind) {
  if (kind === 'committee') {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 6h16M4 12h16M4 18h10"/></svg>';
  }
  if (kind === 'admin') {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/></svg>';
  }
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';
}

function renderShell() {
  const oc = isOC(currentUser);
  const admin = isAdmin(currentUser);
  const navItems = [];

  if (oc) {
    navItems.push({ id: 'messaging', label: 'Messaging', icon: 'messaging', badge: true });
  } else if (admin) {
    navItems.push({ id: 'admin', label: 'Admin Panel', icon: 'admin' });
    navItems.push({ id: 'messaging', label: 'Messaging', icon: 'messaging', badge: true });
  } else {
    navItems.push({
      id: 'committee',
      label: currentUser.committee_code ? `${currentUser.committee_code} Desk` : 'My Committee',
      icon: 'committee'
    });
    navItems.push({ id: 'messaging', label: 'Messaging', icon: 'messaging', badge: true });
  }

  appEl.innerHTML = `
    <div class="shell">
      <header class="topbar">
        <div class="topbar-left">
          <button type="button" class="brand-link" id="brand-home-btn">
            <img src="/images/munora-logo.png" alt="Munora Logo" class="brand-logo">
            <span class="brand-text">
              <span class="brand-name">Munora</span>
              <span class="brand-sub">${oc ? 'OC Logistics' : admin ? 'Secretariat' : esc(currentUser.committee_code || 'Chair Desk')}</span>
            </span>
          </button>

          <nav class="top-nav" aria-label="Main navigation">
            ${navItems.map((item) => `
              <button
                type="button"
                class="nav-btn ${currentPage === item.id || (currentPage === 'inspect' && item.id === 'admin') ? 'active' : ''}"
                data-nav="${item.id}"
              >
                ${esc(item.label)}
                ${item.badge ? `<span class="nav-count ${openRequestBadge > 0 ? '' : 'hidden'}" data-msg-badge>${openRequestBadge}</span>` : ''}
              </button>
            `).join('')}
          </nav>
        </div>

        <div class="topbar-right">
          <div class="user-pill">
            <strong>${esc(currentUser.full_name)}</strong>
            <span>${esc(currentUser.title || roleLabel(currentUser.role))}</span>
          </div>
          <button type="button" class="btn btn-secondary btn-sm" id="logout-btn">Sign Out</button>
        </div>
      </header>

      <main id="page-root" class="main-container ${currentPage === 'messaging' ? 'messaging-container' : ''}"></main>

      <nav class="bottom-nav" aria-label="Mobile navigation">
        ${navItems.map((item) => `
          <button
            type="button"
            class="bottom-nav-btn ${currentPage === item.id || (currentPage === 'inspect' && item.id === 'admin') ? 'active' : ''}"
            data-nav="${item.id}"
          >
            ${iconSvg(item.icon)}
            <span>${esc(item.label)}</span>
          </button>
        `).join('')}
      </nav>
    </div>
  `;

  appEl.querySelector('#brand-home-btn').addEventListener('click', () => {
    navigate(oc ? 'messaging' : admin ? 'admin' : 'committee');
  });

  appEl.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.addEventListener('click', () => navigate(btn.dataset.nav));
  });

  appEl.querySelector('#logout-btn').addEventListener('click', async () => {
    try {
      await api.post('/api/auth/logout');
    } catch (_) {
      // Clear local session regardless
    }
    destroyActiveView();
    disconnectLiveStream();
    currentUser = null;
    showLogin();
  });

  mountPage();
}

function mountPage() {
  destroyActiveView();
  const root = document.getElementById('page-root');
  if (!root) return;

  if (currentPage === 'messaging' || isOC(currentUser)) {
    activeViewController = createMessagingView(root, {
      user: currentUser,
      onUnreadCountChange: updateBadgeCount
    });
  } else if (currentPage === 'admin' && isAdmin(currentUser)) {
    activeViewController = createAdminView(root, {
      user: currentUser,
      onInspectCommittee: (cid) => {
        inspectedCommitteeId = cid;
        currentPage = 'inspect';
        renderShell();
      }
    });
  } else if (currentPage === 'inspect' && isAdmin(currentUser) && inspectedCommitteeId) {
    activeViewController = createChairView(root, {
      user: currentUser,
      committeeId: inspectedCommitteeId,
      onBackToAdmin: () => {
        inspectedCommitteeId = null;
        navigate('admin');
      }
    });
  } else {
    activeViewController = createChairView(root, {
      user: currentUser,
      committeeId: currentUser.committee_id
    });
  }
}

function navigate(page) {
  if (isOC(currentUser) && page !== 'messaging') {
    currentPage = 'messaging';
  } else {
    currentPage = page;
  }
  renderShell();
}

function startAuthenticatedSession(user) {
  currentUser = user;
  if (isOC(user)) {
    currentPage = 'messaging';
  } else if (isAdmin(user)) {
    currentPage = 'admin';
  } else {
    currentPage = 'committee';
  }

  connectLiveStream({
    new_message: (payload) => {
      if (activeViewController && activeViewController.handleLiveEvent) {
        activeViewController.handleLiveEvent('new_message', payload);
      }
      if (currentPage !== 'messaging' && payload.message && Number(payload.message.sender_id) !== Number(currentUser.id)) {
        showToast(`${payload.message.sender_name}: ${payload.message.body.slice(0, 60)}`);
      }
    },
    message_changed: (payload) => {
      if (activeViewController && activeViewController.handleLiveEvent) {
        activeViewController.handleLiveEvent('message_changed', payload);
      }
    },
    oc_request_update: (payload) => {
      refreshRequestBadge();
      if (activeViewController && activeViewController.handleLiveEvent) {
        activeViewController.handleLiveEvent('oc_request_update', payload);
      }
      if (payload.action === 'created' && payload.request && Number(payload.request.requested_by_id) !== Number(currentUser.id)) {
        showToast(`New ${payload.request.priority} call: ${payload.request.category} (${payload.request.room})`, 'info');
      }
    },
    committee_update: (payload) => {
      if (activeViewController && activeViewController.handleLiveEvent) {
        activeViewController.handleLiveEvent('committee_update', payload);
      }
    },
    timer_update: (payload) => {
      if (activeViewController && activeViewController.handleLiveEvent) {
        activeViewController.handleLiveEvent('timer_update', payload);
      }
    },
    admin_update: (payload) => {
      if (activeViewController && activeViewController.handleLiveEvent) {
        activeViewController.handleLiveEvent('admin_update', payload);
      }
    },
    presence: (payload) => {
      if (activeViewController && activeViewController.handleLiveEvent) {
        activeViewController.handleLiveEvent('presence', payload);
      }
    }
  });

  refreshRequestBadge();
  renderShell();
}

function showLogin() {
  renderLogin(appEl, {
    onLogin: (user) => {
      showToast(`Welcome, ${user.full_name}.`, 'success');
      startAuthenticatedSession(user);
    }
  });
}

async function boot() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
  try {
    const res = await api.get('/api/auth/session');
    if (res && res.authenticated && res.user) {
      startAuthenticatedSession(res.user);
    } else {
      showLogin();
    }
  } catch (_) {
    showLogin();
  }
}

boot();
