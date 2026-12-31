export function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatClock(totalSeconds) {
  const sec = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const pad = (n) => String(n).padStart(2, '0');
  if (h > 0) return `${pad(h)}:${pad(m)}:${pad(s)}`;
  return `${pad(m)}:${pad(s)}`;
}

export function formatTimestamp(sqliteDate) {
  if (!sqliteDate) return '';
  const normalized = sqliteDate.includes('T') ? sqliteDate : sqliteDate.replace(' ', 'T') + 'Z';
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return sqliteDate;
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function roleLabel(role) {
  const map = {
    chair: 'Chair',
    vice_chair: 'Vice-Chair',
    director: 'Director',
    secretariat: 'Secretariat',
    admin: 'Head of IT',
    oc_logistics: 'OC Logistics'
  };
  return map[role] || role;
}

export function showToast(message, type = 'info') {
  const root = document.getElementById('toast-root');
  if (!root) return;
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  root.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 3400);
}

export function openModal(title, bodyHtml, onMount = null) {
  const root = document.getElementById('modal-root');
  if (!root) return;
  root.innerHTML = `
    <div class="modal-card">
      <div class="modal-head">
        <h3>${esc(title)}</h3>
        <button type="button" class="modal-close" id="modal-close-btn" aria-label="Close">&times;</button>
      </div>
      <div class="modal-body">${bodyHtml}</div>
    </div>
  `;
  root.classList.remove('hidden');

  const closeBtn = root.querySelector('#modal-close-btn');
  const backdropHandler = (e) => {
    if (e.target === root) closeModal();
  };
  closeBtn.addEventListener('click', closeModal);
  root.onclick = backdropHandler;
  if (onMount) onMount(root, closeModal);
}

export function closeModal() {
  const root = document.getElementById('modal-root');
  if (!root) return;
  root.classList.add('hidden');
  root.innerHTML = '';
}
