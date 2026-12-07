import { storage } from './core/storage.js';
import { initRouter } from './router.js';
import { authService } from './services/auth-factory.js';
import { localRepository } from './services/local-repository.js';
import { DatabaseService } from './services/database-service.js';
import { firestoreAdapter } from './firebase/firestore-adapter.js';
import { SyncService } from './services/sync-service.js';

const $ = selector => document.querySelector(selector);
const DEFAULT_TIMER_SECONDS = 25 * 60;
let timerState = { status: 'ready', remainingSeconds: DEFAULT_TIMER_SECONDS, endsAt: null };
let timerInterval;
const syncService = new SyncService({ storage, databaseService: new DatabaseService(firestoreAdapter) });
let syncRequestActive = false;

function toast(message) {
  const element = $('#toast');
  element.textContent = message;
  element.classList.add('show');
  clearTimeout(toast.timeout);
  toast.timeout = setTimeout(() => element.classList.remove('show'), 2400);
}

function escapeHtml(value) { const div = document.createElement('div'); div.textContent = value; return div.innerHTML; }

async function renderTasks() {
  const tasks = await storage.tasks.list();
  const list = $('#task-list');
  $('.empty-state').hidden = tasks.length > 0;
  list.innerHTML = tasks.map(task => `<li class="task-item ${task.done ? 'done' : ''}" data-id="${escapeHtml(task.id)}"><input type="checkbox" ${task.done ? 'checked' : ''} aria-label="Mark ${escapeHtml(task.title)} complete"><span>${escapeHtml(task.title)}</span><button class="task-edit" aria-label="Edit ${escapeHtml(task.title)}">Edit</button><button class="task-delete" aria-label="Delete task">×</button></li>`).join('');
}

async function addTask() {
  const title = window.prompt('What would you like to work on?');
  if (!title?.trim()) return;
  await localRepository.tasks.create({ id: crypto.randomUUID(), title: title.trim(), done: false, createdAt: new Date().toISOString() });
  await renderTasks();
  toast('Task added to your day');
}

function setTimerRemaining() {
  if (timerState.status === 'running' && timerState.endsAt) {
    timerState.remainingSeconds = Math.max(0, Math.ceil((timerState.endsAt - Date.now()) / 1000));
    if (!timerState.remainingSeconds) {
      timerState.status = 'complete'; timerState.endsAt = null;
      storage.settings.set('focusTimer', timerState);
      toast('Lovely work. Take a short break.');
    }
  }
  $('#timer').textContent = `${String(Math.floor(timerState.remainingSeconds / 60)).padStart(2, '0')}:${String(timerState.remainingSeconds % 60).padStart(2, '0')}`;
  $('.ring-progress').style.strokeDashoffset = String(490 * (1 - timerState.remainingSeconds / DEFAULT_TIMER_SECONDS));
  const button = $('#timer-button');
  if (timerState.status === 'running') {
    button.innerHTML = 'Pause session <span>Ⅱ</span>'; $('#timer-caption').textContent = 'You’re in the zone';
  } else if (timerState.status === 'paused') {
    button.innerHTML = 'Resume focusing <span>→</span>'; $('#timer-caption').textContent = 'Paused';
  } else if (timerState.status === 'complete') {
    button.innerHTML = 'Start again <span>→</span>'; $('#timer-caption').textContent = 'Session complete';
  } else {
    button.innerHTML = 'Start focusing <span>→</span>'; $('#timer-caption').textContent = 'Ready when you are';
  }
  if (timerState.status === 'running' && !timerInterval) timerInterval = setInterval(setTimerRemaining, 250);
  if (timerState.status !== 'running' && timerInterval) { clearInterval(timerInterval); timerInterval = undefined; }
}

async function toggleTimer() {
  if (timerState.status === 'running') {
    setTimerRemaining();
    if (timerState.status === 'complete') return;
    timerState.status = 'paused'; timerState.endsAt = null;
  } else {
    if (timerState.status === 'complete') timerState.remainingSeconds = DEFAULT_TIMER_SECONDS;
    timerState.status = 'running'; timerState.endsAt = Date.now() + timerState.remainingSeconds * 1000;
  }
  await storage.settings.set('focusTimer', timerState);
  setTimerRemaining();
}

function setMenuOpen(open) {
  const sidebar = $('#sidebar');
  const mobile = window.matchMedia('(max-width: 760px)').matches;
  $('#menu-button').setAttribute('aria-expanded', String(open));
  $('#menu-button').setAttribute('aria-label', open ? 'Close navigation' : 'Open navigation');
  sidebar.classList.toggle('open', open);
  sidebar.setAttribute('aria-hidden', String(mobile && !open));
  sidebar.inert = mobile && !open;
  $('#nav-backdrop').hidden = !mobile || !open;
  if (open) sidebar.querySelector('.nav-item.active')?.focus();
  else $('#menu-button').focus();
}

function setAuthMessage(message, isError = false) {
  const element = $('#auth-message'); element.textContent = message; element.classList.toggle('error', isError);
}

function setAuthBusy(busy) {
  const button = $('#auth-submit'); button.disabled = busy; button.textContent = busy ? 'Please wait…' : (button.dataset.mode === 'register' ? 'Create account' : 'Log in');
}

function showAuthModal() { $('#auth-modal').hidden = false; $('#auth-email').focus(); }
function closeAuthModal() { $('#auth-modal').hidden = true; $('#account-button').focus(); }

function setAuthMode(mode) {
  const register = mode === 'register';
  $('#login-tab').classList.toggle('active', !register); $('#register-tab').classList.toggle('active', register);
  $('#login-tab').setAttribute('aria-selected', String(!register)); $('#register-tab').setAttribute('aria-selected', String(register));
  $('#auth-submit').dataset.mode = mode; $('#auth-submit').textContent = register ? 'Create account' : 'Log in';
  $('#forgot-password').hidden = register; $('#auth-password').autocomplete = register ? 'new-password' : 'current-password';
  setAuthMessage('');
}

async function updateAuthProfile(user) {
  const authenticated = Boolean(user);
  if (authenticated) await syncService.start(user.uid); else await syncService.stop();
  await storage.setActiveOwnerScope(authenticated ? user.uid : 'local');
  await renderTasks();
  $('#profile-status').textContent = authenticated ? (user.emailVerified ? 'Cloud account' : 'Verify your email') : 'Local-only mode';
  $('#profile-name').textContent = authenticated ? (user.email || 'Account') : 'Student';
  $('#profile-avatar').textContent = authenticated ? (user.email?.[0] || 'A').toUpperCase() : 'S';
  $('#auth-form').hidden = authenticated; $('#forgot-password').hidden = authenticated || $('#register-tab').classList.contains('active');
  $('.auth-tabs').hidden = authenticated; $('#auth-user').hidden = !authenticated;
  if (authenticated) {
    $('#auth-user-email').textContent = user.email || '';
    $('#auth-provider-status').textContent = `Provider: ${user.providerData?.map(provider => provider.providerId).join(', ') || 'Not reported'}`;
    $('#auth-verification-status').textContent = user.emailVerified ? 'Email verified.' : 'Email not verified.';
    if (navigator.onLine) requestSync();
  }
}

async function initAuth() {
  await updateAuthProfile(null);
  setAuthMode('login');
  $('#profile-button').addEventListener('click', showAuthModal); $('#account-button').addEventListener('click', showAuthModal); $('#auth-close').addEventListener('click', closeAuthModal);
  $('#login-tab').addEventListener('click', () => setAuthMode('login')); $('#register-tab').addEventListener('click', () => setAuthMode('register'));
  $('#auth-form').addEventListener('submit', async event => {
    event.preventDefault(); setAuthBusy(true); setAuthMessage('');
    try { const method = $('#auth-submit').dataset.mode === 'register' ? authService.register : authService.login; const result = await method.call(authService, $('#auth-email').value.trim(), $('#auth-password').value); await updateAuthProfile(result.user); setAuthMessage('Authentication successful. Your local data remains on this device.'); }
    catch (error) { setAuthMessage(error.message || 'Authentication is unavailable. Local-only mode remains active.', true); }
    finally { setAuthBusy(false); }
  });
  $('#forgot-password').addEventListener('click', async () => { const email = $('#auth-email').value.trim(); if (!email) { setAuthMessage('Enter your email first.', true); return; } try { await authService.sendPasswordReset(email); setAuthMessage('Password reset instructions requested.'); } catch (error) { setAuthMessage(error.message, true); } });
  $('#verify-email').addEventListener('click', async () => { try { await authService.sendEmailVerification(); setAuthMessage('Verification email requested. Check your inbox and spam folder.'); } catch (error) { setAuthMessage(error.code === 'auth/too-many-requests' ? 'Too many verification requests. Please wait before trying again.' : error.message, true); } });
  $('#refresh-verification').addEventListener('click', async () => { try { const user = await authService.reloadCurrentUser(); await updateAuthProfile(user); setAuthMessage(user.emailVerified ? 'Email verification confirmed.' : 'Email is still not verified.'); } catch (error) { setAuthMessage(error.message, true); } });
  $('#logout-button').addEventListener('click', async () => { try { await authService.logout(); await updateAuthProfile(null); setAuthMessage('Signed out. Local-only mode remains available.'); } catch (error) { setAuthMessage(error.message, true); } });
  document.addEventListener('keydown', event => { if (event.key === 'Escape' && !$('#auth-modal').hidden) closeAuthModal(); });
  try { await authService.onAuthStateChanged(user => updateAuthProfile(user).catch(error => setAuthMessage(error.message || 'Sync session could not be initialized.', true))); } catch (error) { await syncService.stop(); setAuthMessage('Cloud authentication is not configured. Local-only mode is active.'); }
}

function updateSyncUi(status) {
  const button = $('#sync-button'); const label = $('#sync-status'); if (!button || !label) return;
  const offline = !navigator.onLine;
  label.textContent = offline ? 'Offline' : (status.state === 'syncing' ? 'Syncing…' : status.state === 'synced' ? 'Synced' : status.state === 'failed' ? 'Sync error' : status.state === 'pending' ? 'Ready to sync' : 'Local-only');
  button.disabled = offline || status.state === 'syncing' || !status.ownerUid;
}
async function requestSync() {
  if (syncRequestActive || !navigator.onLine || !syncService.ownerUid) return;
  syncRequestActive = true; updateSyncUi({ ...syncService.getStatus(), state: 'syncing' });
  try { await syncService.syncAll(); } catch (error) { toast(error.message || 'Sync could not complete.'); } finally { syncRequestActive = false; updateSyncUi(syncService.getStatus()); }
}

async function init() {
  const now = new Date();
  $('#today-date').textContent = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' }).format(now);
  $('#long-date').textContent = new Intl.DateTimeFormat(undefined, { month: 'long', day: 'numeric' }).format(now).toUpperCase();
  const hour = now.getHours();
  $('#greeting').textContent = hour < 12 ? 'YOUR SPACE, YOUR PACE' : hour < 18 ? 'A GOOD DAY TO MAKE PROGRESS' : 'WIND DOWN, YOU DID ENOUGH';
  try {
    await storage.migrateLegacyTasks();
    const savedTimer = await storage.settings.get('focusTimer');
    if (savedTimer && ['ready', 'running', 'paused', 'complete'].includes(savedTimer.status) && Number.isFinite(savedTimer.remainingSeconds)) timerState = { ...timerState, ...savedTimer };
    if (timerState.status === 'running') setTimerRemaining(); else setTimerRemaining();
    await renderTasks();
  } catch (error) { toast(`Could not open local data: ${error.message}`); }

  initRouter(page => toast(`${page[0].toUpperCase() + page.slice(1)} is coming soon`));
  const desktopNav = window.matchMedia('(min-width: 761px)');
  const syncDesktopNav = () => {
    if (desktopNav.matches) { $('#sidebar').removeAttribute('aria-hidden'); $('#sidebar').inert = false; $('#nav-backdrop').hidden = true; }
    else if ($('#menu-button').getAttribute('aria-expanded') !== 'true') { $('#sidebar').setAttribute('aria-hidden', 'true'); $('#sidebar').inert = true; }
  };
  desktopNav.addEventListener('change', syncDesktopNav);
  syncDesktopNav();
  await initAuth();
  syncService.onStatusChanged(updateSyncUi); updateSyncUi(syncService.getStatus());
  $('#sync-button').addEventListener('click', () => requestSync());
  window.addEventListener('online', () => { updateSyncUi(syncService.getStatus()); requestSync(); });
  window.addEventListener('offline', () => updateSyncUi(syncService.getStatus()));
  ['#quick-add', '#task-add', '#empty-add'].forEach(selector => $(selector).addEventListener('click', () => addTask().catch(error => toast(error.message))));
  $('#view-all').addEventListener('click', () => toast('Your overview is up to date'));
  $('#task-list').addEventListener('change', async event => {
    if (!event.target.matches('input[type=checkbox]')) return;
    const task = (await storage.tasks.list()).find(item => item.id === event.target.closest('.task-item').dataset.id);
    if (task) { task.done = event.target.checked; await localRepository.tasks.update(task.id, task); await renderTasks(); }
  });
  $('#task-list').addEventListener('click', async event => {
    if (event.target.matches('.task-edit')) {
      const row = event.target.closest('.task-item');
      const task = (await storage.tasks.list()).find(item => item.id === row.dataset.id);
      if (!task) return;
      const title = window.prompt('Edit this task', task.title);
      if (title?.trim()) { task.title = title.trim(); await localRepository.tasks.update(task.id, { title: title.trim() }); await renderTasks(); }
      return;
    }
    if (!event.target.matches('.task-delete')) return;
    await localRepository.tasks.remove(event.target.closest('.task-item').dataset.id); await renderTasks();
  });
  $('#menu-button').addEventListener('click', () => setMenuOpen($('#menu-button').getAttribute('aria-expanded') !== 'true'));
  $('#nav-backdrop').addEventListener('click', () => setMenuOpen(false));
  document.addEventListener('keydown', event => { if (event.key === 'Escape' && $('#menu-button').getAttribute('aria-expanded') === 'true') setMenuOpen(false); });
  document.querySelectorAll('.nav-item').forEach(item => item.addEventListener('click', () => setMenuOpen(false)));
  $('#timer-button').addEventListener('click', () => toggleTimer().catch(error => toast(error.message)));
  $('#timer-reset').addEventListener('click', async () => {
    timerState = { status: 'ready', remainingSeconds: DEFAULT_TIMER_SECONDS, endsAt: null };
    await storage.settings.set('focusTimer', timerState);
    setTimerRemaining();
  });
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('./service-worker.js').catch(() => {});
}

init().catch(error => toast(`App could not start: ${error.message}`));
