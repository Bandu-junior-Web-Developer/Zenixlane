import { storage } from './core/storage.js';
import { initRouter } from './router.js';
import { authService } from './services/auth-factory.js';
import { localRepository } from './services/local-repository.js';
import { DatabaseService } from './services/database-service.js';
import { firestoreAdapter } from './firebase/firestore-adapter.js';
import { SyncService } from './services/sync-service.js';

const $ = selector => document.querySelector(selector);
const DEFAULT_TIMER_SECONDS = 25 * 60;
let timerState = { status: 'ready', mode: 'focus', remainingSeconds: DEFAULT_TIMER_SECONDS, endsAt: null, sessionRecorded: false };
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
  await renderAcademicSummary();
}
async function renderAcademicSummary() { const assignments = await localRepository.assignments.list(); const now = Date.now(); const active = assignments.filter(a => a.status !== 'Graded'); const overdue = active.filter(a => a.deadline && new Date(a.deadline).getTime() < now); $('#overdue-count').textContent = `${overdue.length} overdue`; $('#assignment-summary-list').innerHTML = active.filter(a => a.deadline).sort((a,b) => new Date(a.deadline) - new Date(b.deadline)).slice(0, 5).map(a => `<li><strong>${escapeHtml(a.title)}</strong><small>${new Date(a.deadline).toLocaleDateString()}${overdue.includes(a) ? ' · Overdue' : ''}</small></li>`).join('') || '<li><small>No upcoming assignments.</small></li>'; }
async function renderAcademic() { const courses = await localRepository.courses.list(); const assignments = await localRepository.assignments.list(); $('#academic-view').hidden = false; $('#course-list').innerHTML = courses.map(c => `<li data-id="${escapeHtml(c.id)}"><strong>${escapeHtml(c.name)}</strong> <small>${escapeHtml(c.code || '')}</small><button class="academic-edit-course" type="button">Edit</button><button class="academic-archive" type="button">${c.archived ? 'Restore' : 'Archive'}</button></li>`).join(''); $('#assignment-course').innerHTML = `<option value="">No course</option>${courses.filter(c => !c.archived).map(c => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`).join('')}`; const filter = $('#assignment-filter-status').value; const now = Date.now(); $('#assignment-list').innerHTML = assignments.filter(a => !filter || a.status === filter).map(a => { const overdue = a.deadline && new Date(a.deadline).getTime() < now && a.status !== 'Graded'; return `<li data-id="${escapeHtml(a.id)}"><strong>${escapeHtml(a.title)}</strong><small>${escapeHtml(a.status)}${overdue ? ' · Overdue' : a.deadline ? ' · Upcoming' : ''}</small><button class="academic-edit-assignment" type="button">Edit</button><button class="academic-complete" type="button">Complete</button><button class="academic-delete" type="button">Delete</button></li>`; }).join(''); await renderAcademicSummary(); }
async function renderStudy() { const sessions = await localRepository.studySessions.list(); const now = new Date(); const day = new Date(now); day.setHours(0, 0, 0, 0); const week = new Date(day); week.setDate(day.getDate() - day.getDay()); const today = sessions.filter(s => new Date(s.startedAt) >= day).reduce((sum, s) => sum + Number(s.duration || 0), 0); const weekly = sessions.filter(s => new Date(s.startedAt) >= week).reduce((sum, s) => sum + Number(s.duration || 0), 0); const goal = Number((await storage.settings.get('dailyStudyGoalMinutes')) || 60); $('#daily-study-goal').value = goal; $('#weekly-study-goal').value = Number((await storage.settings.get('weeklyStudyGoalMinutes')) || 300); $('#study-today').textContent = `${Math.round(today / 60)}m`; $('#study-week').textContent = `${Math.round(weekly / 60)}m`; $('#study-goal-progress').textContent = `${Math.min(100, Math.round(today / Math.max(1, goal) * 100))}%`; $('#study-session-list').innerHTML = sessions.sort((a, b) => new Date(b.startedAt) - new Date(a.startedAt)).slice(0, 10).map(s => `<li><strong>${Math.round(s.duration / 60)} min</strong><small>${new Date(s.startedAt).toLocaleString()}${s.notes ? ` · ${escapeHtml(s.notes)}` : ''}</small></li>`).join('') || '<li><small>No completed study sessions yet.</small></li>'; $('#study-view').hidden = false; }

async function renderKnowledge() {
  const [notes, vocabulary, snippets, resources] = await Promise.all([localRepository.notes.list(), localRepository.vocabulary.list(), localRepository.codeSnippets.list(), localRepository.resources.list()]);
  const value = id => ($(id).value || '').trim().toLowerCase();
  const matches = (item, fields, query) => !query || fields.some(field => String(item[field] || '').toLowerCase().includes(query));
  const safeUrl = raw => { try { const url = new URL(raw); return ['http:', 'https:'].includes(url.protocol) ? escapeHtml(url.href) : ''; } catch { return ''; } };
  const noteQuery = value('#note-search');
  $('#note-list').innerHTML = notes.filter(item => matches(item, ['title', 'content', 'category', 'tags'], noteQuery)).sort((a, b) => Number(b.pinned) - Number(a.pinned) || new Date(b.updatedAt) - new Date(a.updatedAt)).map(item => `<li data-id="${escapeHtml(item.id)}"><div class="knowledge-copy"><strong>${escapeHtml(item.title)}</strong><small>${escapeHtml(item.category || 'General')}${item.pinned ? ' · Pinned' : ''}${item.tags ? ` · ${escapeHtml(item.tags)}` : ''}</small><p>${escapeHtml(item.content).slice(0, 180)}</p></div><button class="knowledge-edit" type="button" data-kind="note">Edit</button><button class="knowledge-delete" type="button" data-kind="note" aria-label="Delete note">×</button></li>`).join('') || '<li><small>No notes yet.</small></li>';
  const vocabularyQuery = value('#vocabulary-search'); const vocabularyFilter = $('#vocabulary-filter').value;
  $('#vocabulary-list').innerHTML = vocabulary.filter(item => (!vocabularyFilter || item.status === vocabularyFilter) && matches(item, ['word', 'meaning', 'example', 'language'], vocabularyQuery)).map(item => `<li data-id="${escapeHtml(item.id)}"><div class="knowledge-copy"><strong>${escapeHtml(item.word)}</strong><small>${escapeHtml(item.status || 'New')} · ${escapeHtml(item.language || '')}</small><p>${escapeHtml(item.meaning)}</p></div><button class="knowledge-edit" type="button" data-kind="vocabulary">Edit</button><button class="knowledge-delete" type="button" data-kind="vocabulary" aria-label="Delete vocabulary entry">×</button></li>`).join('') || '<li><small>No vocabulary entries yet.</small></li>';
  const snippetQuery = value('#snippet-search');
  $('#snippet-list').innerHTML = snippets.filter(item => matches(item, ['title', 'programmingLanguage', 'code', 'description'], snippetQuery)).map(item => `<li data-id="${escapeHtml(item.id)}"><div class="knowledge-copy"><strong>${escapeHtml(item.title)}</strong><small>${escapeHtml(item.programmingLanguage || 'Text')}</small><pre>${escapeHtml(item.code)}</pre></div><button class="knowledge-copy-button" type="button">Copy</button><button class="knowledge-edit" type="button" data-kind="snippet">Edit</button><button class="knowledge-delete" type="button" data-kind="snippet" aria-label="Delete code snippet">×</button></li>`).join('') || '<li><small>No code snippets yet.</small></li>';
  const resourceQuery = value('#resource-search');
  $('#resource-list').innerHTML = resources.filter(item => matches(item, ['title', 'url', 'description', 'category'], resourceQuery)).map(item => { const url = safeUrl(item.url); return `<li data-id="${escapeHtml(item.id)}"><div class="knowledge-copy"><strong>${escapeHtml(item.title)}</strong><small>${escapeHtml(item.category || 'Resource')}</small><p>${escapeHtml(item.description || '')}</p></div>${url ? `<a class="knowledge-open" href="${url}" target="_blank" rel="noopener noreferrer">Open</a>` : '<small>Invalid URL</small>'}<button class="knowledge-edit" type="button" data-kind="resource">Edit</button><button class="knowledge-delete" type="button" data-kind="resource" aria-label="Delete resource">×</button></li>`; }).join('') || '<li><small>No resources yet.</small></li>';
  $('#knowledge-view').hidden = false;
}

const money = amount => `${new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(Number(amount) || 0)} MMK`;
async function renderFinance() {
  const [transactions, budgets, goals] = await Promise.all([localRepository.transactions.list(), localRepository.budgets.list(), localRepository.savingsGoals.list()]);
  const active = transactions.filter(item => !item.deletedAt && Number(item.amount) > 0);
  const income = active.filter(item => item.type === 'Income').reduce((sum, item) => sum + Number(item.amount), 0);
  const expenses = active.filter(item => item.type === 'Expense').reduce((sum, item) => sum + Number(item.amount), 0);
  $('#finance-income').textContent = money(income); $('#finance-expenses').textContent = money(expenses); $('#finance-balance').textContent = money(income - expenses);
  const from = $('#report-from').value; const to = $('#report-to').value; const reportRows = active.filter(item => (!from || item.date >= from) && (!to || item.date <= to)); const reportIncome = reportRows.filter(item => item.type === 'Income').reduce((sum, item) => sum + Number(item.amount), 0); const reportExpenses = reportRows.filter(item => item.type === 'Expense').reduce((sum, item) => sum + Number(item.amount), 0); $('#report-summary').textContent = `${from || 'All time'} → ${to || 'Today'} · Income ${money(reportIncome)} · Expenses ${money(reportExpenses)} · Balance ${money(reportIncome - reportExpenses)}`;
  const search = ($('#transaction-search').value || '').trim().toLowerCase();
  $('#transaction-list').innerHTML = active.filter(item => !search || [item.title, item.category, item.type].some(value => String(value || '').toLowerCase().includes(search))).sort((a, b) => new Date(b.date) - new Date(a.date)).slice(0, 30).map(item => `<li data-id="${escapeHtml(item.id)}"><div class="knowledge-copy"><strong>${escapeHtml(item.title)}</strong><small>${escapeHtml(item.type)} · ${escapeHtml(item.category)} · <span class="finance-date">${escapeHtml(item.date || '')}</span></small></div><strong class="finance-amount ${item.type === 'Income' ? 'finance-positive' : 'finance-negative'}">${item.type === 'Income' ? '+' : '-'}${money(item.amount)}</strong><button class="finance-edit" type="button">Edit</button><button class="finance-delete" type="button" aria-label="Delete transaction">×</button></li>`).join('') || '<li><small>No transactions yet.</small></li>';
  $('#budget-list').innerHTML = budgets.sort((a, b) => String(b.month).localeCompare(String(a.month))).map(item => { const spent = active.filter(t => t.type === 'Expense' && t.category === item.category && String(t.date || '').startsWith(item.month)).reduce((sum, t) => sum + Number(t.amount), 0); const percent = Math.min(100, Math.round(spent / Math.max(0.01, Number(item.limit)) * 100)); return `<li data-id="${escapeHtml(item.id)}"><div class="knowledge-copy"><strong>${escapeHtml(item.category)} · ${escapeHtml(item.month)}</strong><small>${money(spent)} of ${money(item.limit)}${spent >= item.limit ? ' · <span class="budget-warning">Budget reached</span>' : ''}</small><div class="budget-progress"><i style="width:${percent}%"></i></div></div><button class="finance-edit-budget" type="button">Edit</button></li>`; }).join('') || '<li><small>No budgets yet.</small></li>';
  $('#savings-list').innerHTML = goals.map(item => { const percent = Math.min(100, Math.round(Number(item.currentAmount) / Math.max(0.01, Number(item.targetAmount)) * 100)); return `<li data-id="${escapeHtml(item.id)}"><div class="knowledge-copy"><strong>${escapeHtml(item.title)}</strong><small>${money(item.currentAmount)} of ${money(item.targetAmount)} · ${percent}%${item.deadline ? ` · ${escapeHtml(item.deadline)}` : ''}</small><div class="budget-progress"><i style="width:${percent}%"></i></div></div><button class="finance-edit-goal" type="button">Edit</button><button class="finance-delete-goal" type="button" aria-label="Delete savings goal">×</button></li>`; }).join('') || '<li><small>No savings goals yet.</small></li>';
  $('#finance-view').hidden = false; $('#finance-report').classList.add('finance-visible');
}
const dayKey = value => { const date = value instanceof Date ? value : new Date(value || Date.now()); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`; };
const habitScheduled = (habit, date) => habit.frequency === 'Daily' || (habit.selectedDays || []).some(day => day.slice(0, 3).toLowerCase() === date.toLocaleDateString('en-US', { weekday: 'short' }).slice(0, 3).toLowerCase());
function habitStreaks(habit, today) { const checks = new Set(habit.checkIns || []); const start = new Date(`${habit.startDate || today}T00:00:00`); const cursor = new Date(`${today}T00:00:00`); let current = 0; let longest = 0; let run = 0; let currentOpen = true; while (cursor >= start) { const key = dayKey(cursor); if (habitScheduled(habit, cursor)) { if (checks.has(key)) { run += 1; if (currentOpen) current = run; longest = Math.max(longest, run); } else { run = 0; currentOpen = false; } } cursor.setDate(cursor.getDate() - 1); } return { current, longest }; }
async function renderGoals() {
  const goals = await localRepository.generalGoals.list(); const category = $('#general-goal-filter-category').value; const status = $('#general-goal-filter-status').value; const today = dayKey(); const overdue = g => g.targetDate && g.targetDate < today && g.status !== 'Completed' && !g.archived; const filtered = goals.filter(g => (!category || g.category === category) && (!status || (status === 'Archived' ? g.archived : status === 'Overdue' ? overdue(g) : g.status === status && !g.archived))); $('#general-goal-list').innerHTML = filtered.map(g => `<li data-id="${escapeHtml(g.id)}"><div class="knowledge-copy"><strong>${escapeHtml(g.title)}</strong><small>${escapeHtml(g.category)} · ${escapeHtml(g.status)}${g.archived ? ' · Archived' : ''}${overdue(g) ? ' · Overdue' : ''}</small><div class="budget-progress"><i style="width:${Math.max(0, Math.min(100, Number(g.progress) || 0))}%"></i></div></div><button class="goal-edit" type="button">Edit</button><button class="goal-archive" type="button">${g.archived ? 'Restore' : 'Archive'}</button><button class="goal-complete" type="button">Complete</button><button class="goal-delete" type="button" aria-label="Delete goal">×</button></li>`).join('') || '<li><small>No matching goals.</small></li>';
  const habits = await localRepository.habits.list(); const date = $('#habit-history-date').value || today; const scheduled = h => habitScheduled(h, new Date(`${date}T00:00:00`)); const completed = h => Array.isArray(h.checkIns) && h.checkIns.includes(date); const activeHabits = habits.filter(h => !h.archived); const scheduledToday = activeHabits.filter(scheduled); $('#habits-today-rate').textContent = `${scheduledToday.length ? Math.round(scheduledToday.filter(completed).length / scheduledToday.length * 100) : 0}%`; $('#habit-list').innerHTML = habits.map(h => { const checked = completed(h); const streak = habitStreaks(h, date); return `<li data-id="${escapeHtml(h.id)}"><div class="knowledge-copy"><strong>${escapeHtml(h.title)}</strong><small>${escapeHtml(h.frequency)} · ${checked ? 'Completed' : 'Not completed'} on ${escapeHtml(date)} · Current streak ${streak.current} · Longest ${streak.longest}${h.archived ? ' · Archived' : ''}</small></div><button class="habit-check" type="button">${checked ? 'Undo' : 'Complete'}</button><button class="habit-edit" type="button">Edit</button><button class="habit-archive" type="button">${h.archived ? 'Restore' : 'Archive'}</button><button class="habit-delete" type="button" aria-label="Delete habit">×</button></li>`; }).join('') || '<li><small>No habits yet.</small></li>';
  const weekDates = Array.from({ length: 7 }, (_, i) => { const d = new Date(`${date}T00:00:00`); d.setDate(d.getDate() - d.getDay() + i); return dayKey(d); }); const weeklyScheduled = activeHabits.reduce((sum, h) => sum + weekDates.filter(d => habitScheduled(h, new Date(`${d}T00:00:00`))).length, 0); const weeklyDone = activeHabits.reduce((sum, h) => sum + weekDates.filter(d => habitScheduled(h, new Date(`${d}T00:00:00`)) && (h.checkIns || []).includes(d)).length, 0); $('#habits-week-summary').textContent = `Weekly habit progress: ${weeklyScheduled ? Math.round(weeklyDone / weeklyScheduled * 100) : 0}% (${weeklyDone}/${weeklyScheduled || 0})`; $('#habit-history-list').innerHTML = weekDates.map(d => `<li><strong>${escapeHtml(d)}</strong><small>${activeHabits.filter(h => (h.checkIns || []).includes(d)).length} completed check-ins</small></li>`).join(''); $('#goals-active-count').textContent = goals.filter(g => !g.archived && g.status !== 'Completed').length; $('#goals-completed-count').textContent = goals.filter(g => g.status === 'Completed' && !g.archived).length;
  $('#goals-view').hidden = false;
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
      if (timerState.mode === 'focus' && !timerState.sessionRecorded) { timerState.sessionRecorded = true; storage.settings.set('focusTimer', timerState); localRepository.studySessions.create({ startedAt: new Date(Date.now() - DEFAULT_TIMER_SECONDS * 1000).toISOString(), duration: DEFAULT_TIMER_SECONDS, courseId: document.querySelector('#session-course')?.value || '', notes: 'Focus session' }).then(() => renderStudy().catch(() => {})); }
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
    if (timerState.status === 'complete') { timerState.remainingSeconds = timerState.mode === 'shortBreak' ? 300 : timerState.mode === 'longBreak' ? 900 : DEFAULT_TIMER_SECONDS; timerState.sessionRecorded = false; }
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

  initRouter(page => { if (page === 'academic') renderAcademic().catch(error => toast(error.message)); else $('#academic-view').hidden = true; if (page === 'study') renderStudy().catch(error => toast(error.message)); else $('#study-view').hidden = true; if (page === 'notes') renderKnowledge().catch(error => toast(error.message)); else $('#knowledge-view').hidden = true; if (page === 'finance') renderFinance().catch(error => toast(error.message)); else { $('#finance-view').hidden = true; $('#finance-report').classList.remove('finance-visible'); } if (page === 'goals') renderGoals().catch(error => toast(error.message)); else $('#goals-view').hidden = true; });
  const desktopNav = window.matchMedia('(min-width: 761px)');
  const syncDesktopNav = () => {
    if (desktopNav.matches) { $('#sidebar').removeAttribute('aria-hidden'); $('#sidebar').inert = false; $('#nav-backdrop').hidden = true; }
    else if ($('#menu-button').getAttribute('aria-expanded') !== 'true') { $('#sidebar').setAttribute('aria-hidden', 'true'); $('#sidebar').inert = true; }
  };
  desktopNav.addEventListener('change', syncDesktopNav);
  syncDesktopNav();
  initAuth().catch(error => setAuthMessage(error.message || 'Authentication is unavailable. Local-only mode remains active.', true));
  if (!$('#session-course')) { const select = document.createElement('select'); select.id = 'session-course'; select.setAttribute('aria-label', 'Course for study session'); select.innerHTML = '<option value="">General study</option>'; document.querySelector('.focus-panel .panel-heading')?.append(select); const courses = await localRepository.courses.list(); select.innerHTML = `<option value="">General study</option>${courses.filter(c => !c.archived).map(c => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`).join('')}`; }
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
  $('#course-form').addEventListener('submit', async event => { event.preventDefault(); const name = $('#course-name').value.trim(); if (!name) return; await localRepository.courses.create({ name, code: $('#course-code').value.trim(), instructor: $('#course-instructor').value.trim(), term: $('#course-term').value.trim(), color: $('#course-color').value }); event.target.reset(); $('#course-color').value = '#6858d8'; await renderAcademic(); });
  $('#course-list').addEventListener('click', async event => { const id = event.target.closest('li')?.dataset.id; if (!id) return; const course = (await localRepository.courses.list()).find(item => item.id === id); if (!course) return; if (event.target.matches('.academic-archive')) await localRepository.courses.update(id, { archived: !course.archived }); if (event.target.matches('.academic-edit-course')) { const name = window.prompt('Course name', course.name); if (name?.trim()) await localRepository.courses.update(id, { name: name.trim() }); } await renderAcademic(); });
  $('#assignment-form').addEventListener('submit', async event => { event.preventDefault(); const title = $('#assignment-title').value.trim(); if (!title) return; const data = { title, courseId: $('#assignment-course').value, deadline: $('#assignment-deadline').value ? new Date($('#assignment-deadline').value).toISOString() : null, priority: $('#assignment-priority').value, workload: Number($('#assignment-workload').value) || 0, status: $('#assignment-status').value, notes: $('#assignment-notes').value.trim() }; const editing = event.target.dataset.editingId; if (editing) await localRepository.assignments.update(editing, data); else await localRepository.assignments.create(data); event.target.reset(); delete event.target.dataset.editingId; $('#assignment-submit').textContent = 'Add assignment'; $('#assignment-cancel').hidden = true; await renderAcademic(); });
  $('#assignment-cancel').addEventListener('click', () => { $('#assignment-form').reset(); delete $('#assignment-form').dataset.editingId; $('#assignment-submit').textContent = 'Add assignment'; $('#assignment-cancel').hidden = true; });
  $('#assignment-filter-status').addEventListener('change', () => renderAcademic().catch(error => toast(error.message)));
  $('#study-goal-form').addEventListener('submit', async event => { event.preventDefault(); await storage.settings.set('dailyStudyGoalMinutes', Number($('#daily-study-goal').value)); await storage.settings.set('weeklyStudyGoalMinutes', Number($('#weekly-study-goal').value)); await renderStudy(); toast('Study goals saved'); });
  $('#transaction-form').addEventListener('submit', async event => { event.preventDefault(); try { const amount = Number($('#transaction-amount').value); if (!Number.isFinite(amount) || amount <= 0) throw new Error('Enter a positive amount.'); const data = { title: $('#transaction-title').value.trim(), amount, type: $('#transaction-type').value, category: $('#transaction-category').value.trim(), date: $('#transaction-date').value, paymentMethod: $('#transaction-payment').value.trim(), note: $('#transaction-note').value.trim() }; if (!data.title || !data.category || !data.date) throw new Error('Title, category, and date are required.'); const id = event.target.dataset.editingId; if (id) await localRepository.transactions.update(id, data); else await localRepository.transactions.create(data); delete event.target.dataset.editingId; event.target.reset(); $('#transaction-date').value = new Date().toISOString().slice(0, 10); $('#transaction-submit').textContent = 'Save transaction'; $('#transaction-cancel').hidden = true; await renderFinance(); } catch (error) { toast(error.message); } });
  $('#transaction-search').addEventListener('input', () => renderFinance().catch(error => toast(error.message)));
  ['#report-from', '#report-to'].forEach(selector => $(selector).addEventListener('change', () => renderFinance().catch(error => toast(error.message))));
  $('#transaction-cancel').addEventListener('click', () => { $('#transaction-form').reset(); delete $('#transaction-form').dataset.editingId; $('#transaction-submit').textContent = 'Save transaction'; $('#transaction-cancel').hidden = true; });
  $('#transaction-list').addEventListener('click', async event => { const row = event.target.closest('li'); if (!row) return; const item = (await localRepository.transactions.list()).find(record => record.id === row.dataset.id); if (!item) return; if (event.target.matches('.finance-delete')) await localRepository.transactions.remove(item.id); if (event.target.matches('.finance-edit')) { const form = $('#transaction-form'); form.dataset.editingId = item.id; $('#transaction-title').value = item.title || ''; $('#transaction-amount').value = item.amount || ''; $('#transaction-type').value = item.type || 'Expense'; $('#transaction-category').value = item.category || ''; $('#transaction-date').value = item.date || ''; $('#transaction-payment').value = item.paymentMethod || ''; $('#transaction-note').value = item.note || ''; $('#transaction-submit').textContent = 'Update transaction'; $('#transaction-cancel').hidden = false; $('#transaction-title').focus(); } await renderFinance(); });
  $('#budget-form').addEventListener('submit', async event => { event.preventDefault(); const data = { category: $('#budget-category').value.trim(), month: $('#budget-month').value, limit: Number($('#budget-limit').value) }; if (!data.category || !data.month || !Number.isFinite(data.limit) || data.limit <= 0) return toast('Enter a valid category, month, and positive limit.'); const editing = event.target.dataset.editingId; if (editing) await localRepository.budgets.update(editing, data); else await localRepository.budgets.create(data); event.target.reset(); delete event.target.dataset.editingId; await renderFinance(); });
  $('#budget-list').addEventListener('click', async event => { if (!event.target.matches('.finance-edit-budget')) return; const item = (await localRepository.budgets.list()).find(record => record.id === event.target.closest('li').dataset.id); if (!item) return; $('#budget-category').value = item.category; $('#budget-month').value = item.month; $('#budget-limit').value = item.limit; $('#budget-form').dataset.editingId = item.id; });
  $('#savings-form').addEventListener('submit', async event => { event.preventDefault(); const target = Number($('#savings-target').value); const current = Number($('#savings-current').value); if (!$('#savings-title').value.trim() || !Number.isFinite(target) || target <= 0 || !Number.isFinite(current) || current < 0 || current > target) return toast('Enter valid savings amounts.'); const data = { title: $('#savings-title').value.trim(), targetAmount: target, currentAmount: current, deadline: $('#savings-deadline').value, note: $('#savings-note').value.trim() }; const editing = event.target.dataset.editingId; if (editing) await localRepository.savingsGoals.update(editing, data); else await localRepository.savingsGoals.create(data); event.target.reset(); delete event.target.dataset.editingId; await renderFinance(); });
  $('#savings-list').addEventListener('click', async event => { const row = event.target.closest('li'); if (!row) return; const item = (await localRepository.savingsGoals.list()).find(record => record.id === row.dataset.id); if (!item) return; if (event.target.matches('.finance-delete-goal')) await localRepository.savingsGoals.remove(item.id); if (event.target.matches('.finance-edit-goal')) { $('#savings-title').value = item.title; $('#savings-target').value = item.targetAmount; $('#savings-current').value = item.currentAmount; $('#savings-deadline').value = item.deadline || ''; $('#savings-note').value = item.note || ''; $('#savings-form').dataset.editingId = item.id; } await renderFinance(); });
  $('#general-goal-form').addEventListener('submit', async event => { event.preventDefault(); const progress = Number($('#general-goal-progress').value); if (!Number.isInteger(progress) || progress < 0 || progress > 100) return toast('Progress must be between 0 and 100.'); const data = { title: $('#general-goal-title').value.trim(), description: $('#general-goal-description').value.trim(), category: $('#general-goal-category').value, targetDate: $('#general-goal-date').value, priority: $('#general-goal-priority').value, status: $('#general-goal-status').value, progress }; if (!data.title) return toast('Enter a goal title.'); const id = event.target.dataset.editingId; if (id) await localRepository.generalGoals.update(id, data); else await localRepository.generalGoals.create(data); event.target.reset(); delete event.target.dataset.editingId; await renderGoals(); });
  $('#general-goal-filter-status').insertAdjacentHTML('beforeend', '<option>Archived</option><option>Overdue</option>'); ['#general-goal-filter-category', '#general-goal-filter-status'].forEach(selector => $(selector).addEventListener('change', () => renderGoals().catch(error => toast(error.message))));
  $('#general-goal-list').addEventListener('click', async event => { const row = event.target.closest('li'); if (!row) return; const item = (await localRepository.generalGoals.list()).find(g => g.id === row.dataset.id); if (!item) return; if (event.target.matches('.goal-delete')) await localRepository.generalGoals.remove(item.id); if (event.target.matches('.goal-archive')) await localRepository.generalGoals.update(item.id, { archived: !item.archived }); if (event.target.matches('.goal-complete')) await localRepository.generalGoals.update(item.id, { status: 'Completed', progress: 100 }); if (event.target.matches('.goal-edit')) { $('#general-goal-title').value = item.title; $('#general-goal-description').value = item.description || ''; $('#general-goal-category').value = item.category; $('#general-goal-date').value = item.targetDate || ''; $('#general-goal-priority').value = item.priority || 'Medium'; $('#general-goal-status').value = item.status || 'Not Started'; $('#general-goal-progress').value = item.progress || 0; $('#general-goal-form').dataset.editingId = item.id; } await renderGoals(); });
  $('#habit-history-date').value = dayKey(); $('#habit-history-date').addEventListener('change', () => renderGoals().catch(error => toast(error.message))); $('#habit-history-today').addEventListener('click', () => { $('#habit-history-date').value = dayKey(); renderGoals().catch(error => toast(error.message)); });
  $('#habit-form').addEventListener('submit', async event => { event.preventDefault(); const data = { title: $('#habit-title').value.trim(), description: $('#habit-description').value.trim(), category: $('#habit-category').value.trim(), frequency: $('#habit-frequency').value, selectedDays: $('#habit-days').value.split(',').map(day => day.trim()).filter(Boolean), startDate: $('#habit-start').value, targetPerWeek: Number($('#habit-target').value) || null }; if (!data.title || !data.startDate) return toast('Title and start date are required.'); const id = event.target.dataset.editingId; if (id) { const current = (await localRepository.habits.list()).find(h => h.id === id); await localRepository.habits.update(id, { ...data, checkIns: current?.checkIns || [] }); delete event.target.dataset.editingId; } else await localRepository.habits.create({ ...data, checkIns: [] }); event.target.reset(); await renderGoals(); });
  $('#habit-list').addEventListener('click', async event => { const row = event.target.closest('li'); if (!row) return; const item = (await localRepository.habits.list()).find(h => h.id === row.dataset.id); if (!item) return; const date = $('#habit-history-date').value || dayKey(); if (event.target.matches('.habit-check')) { const checkIns = new Set(item.checkIns || []); checkIns.has(date) ? checkIns.delete(date) : checkIns.add(date); await localRepository.habits.update(item.id, { checkIns: [...checkIns] }); } if (event.target.matches('.habit-delete')) await localRepository.habits.remove(item.id); if (event.target.matches('.habit-edit')) { $('#habit-title').value = item.title; $('#habit-description').value = item.description || ''; $('#habit-category').value = item.category || ''; $('#habit-frequency').value = item.frequency || 'Daily'; $('#habit-days').value = (item.selectedDays || []).join(', '); $('#habit-start').value = item.startDate || ''; $('#habit-target').value = item.targetPerWeek || ''; $('#habit-form').dataset.editingId = item.id; } await renderGoals(); });
  $('#assignment-list').addEventListener('click', async event => { const id = event.target.closest('li')?.dataset.id; if (!id) return; const assignment = (await localRepository.assignments.list()).find(item => item.id === id); if (!assignment) return; if (event.target.matches('.academic-complete')) await localRepository.assignments.update(id, { status: 'Submitted' }); if (event.target.matches('.academic-delete')) await localRepository.assignments.remove(id); if (event.target.matches('.academic-edit-assignment')) { const form = $('#assignment-form'); form.dataset.editingId = id; $('#assignment-title').value = assignment.title || ''; $('#assignment-course').value = assignment.courseId || ''; $('#assignment-deadline').value = assignment.deadline ? new Date(assignment.deadline).toISOString().slice(0, 16) : ''; $('#assignment-priority').value = assignment.priority || 'medium'; $('#assignment-workload').value = assignment.workload || ''; $('#assignment-status').value = assignment.status || 'Not Started'; $('#assignment-notes').value = assignment.notes || ''; $('#assignment-submit').textContent = 'Save assignment'; $('#assignment-cancel').hidden = false; $('#assignment-title').focus(); } await renderAcademic(); });
  const knowledgeForms = {
    note: { form: '#note-form', repo: localRepository.notes, fields: () => ({ title: $('#note-title').value.trim(), category: $('#note-category').value, tags: $('#note-tags').value.trim(), pinned: $('#note-pinned').checked, content: $('#note-content').value.trim() }), reset: () => { $('#note-form').reset(); $('#note-submit').textContent = 'Save note'; $('#note-cancel').hidden = true; } },
    vocabulary: { form: '#vocabulary-form', repo: localRepository.vocabulary, fields: () => ({ word: $('#vocabulary-word').value.trim(), meaning: $('#vocabulary-meaning').value.trim(), example: $('#vocabulary-example').value.trim(), language: $('#vocabulary-language').value.trim(), status: $('#vocabulary-status').value }), reset: () => { $('#vocabulary-form').reset(); $('#vocabulary-submit').textContent = 'Save word'; $('#vocabulary-cancel').hidden = true; } },
    snippet: { form: '#snippet-form', repo: localRepository.codeSnippets, fields: () => ({ title: $('#snippet-title').value.trim(), programmingLanguage: $('#snippet-language').value.trim(), code: $('#snippet-code').value, description: $('#snippet-description').value.trim() }), reset: () => { $('#snippet-form').reset(); $('#snippet-submit').textContent = 'Save snippet'; $('#snippet-cancel').hidden = true; } },
    resource: { form: '#resource-form', repo: localRepository.resources, fields: () => ({ title: $('#resource-title').value.trim(), url: $('#resource-url').value.trim(), category: $('#resource-category').value.trim(), description: $('#resource-description').value.trim() }), reset: () => { $('#resource-form').reset(); $('#resource-submit').textContent = 'Save resource'; $('#resource-cancel').hidden = true; } }
  };
  for (const [kind, config] of Object.entries(knowledgeForms)) $(config.form).addEventListener('submit', async event => { event.preventDefault(); try { const data = config.fields(); if (kind === 'resource') { const parsed = new URL(data.url); if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('Use a valid http or https URL.'); data.url = parsed.href; } const id = event.target.dataset.editingId; if (id) await config.repo.update(id, data); else await config.repo.create(data); delete event.target.dataset.editingId; config.reset(); await renderKnowledge(); toast(`${kind === 'vocabulary' ? 'Word' : kind === 'snippet' ? 'Snippet' : kind === 'resource' ? 'Resource' : 'Note'} saved`); } catch (error) { toast(error.message); } });
  for (const kind of Object.keys(knowledgeForms)) $(`${knowledgeForms[kind].form.replace('-form', '-cancel')}`)?.addEventListener('click', () => { delete $(knowledgeForms[kind].form).dataset.editingId; knowledgeForms[kind].reset(); });
  ['#note-search', '#vocabulary-search', '#vocabulary-filter', '#snippet-search', '#resource-search'].forEach(selector => $(selector).addEventListener('input', () => renderKnowledge().catch(error => toast(error.message))));
  document.querySelectorAll('.knowledge-panel').forEach(panel => panel.addEventListener('click', async event => { const row = event.target.closest('li'); if (!row) return; const kind = event.target.dataset.kind; const config = knowledgeForms[kind]; if (event.target.matches('.knowledge-copy-button')) { const snippet = (await localRepository.codeSnippets.list()).find(item => item.id === row.dataset.id); if (snippet) try { await navigator.clipboard.writeText(snippet.code); toast('Snippet copied'); } catch { toast('Clipboard access is unavailable.'); } return; } if (!config) return; const item = (await config.repo.list()).find(record => record.id === row.dataset.id); if (!item) return; if (event.target.matches('.knowledge-delete')) { await config.repo.remove(item.id); await renderKnowledge(); return; } if (event.target.matches('.knowledge-edit')) { const form = $(config.form); form.dataset.editingId = item.id; if (kind === 'note') { $('#note-title').value = item.title || ''; $('#note-category').value = item.category || 'General'; $('#note-tags').value = item.tags || ''; $('#note-pinned').checked = Boolean(item.pinned); $('#note-content').value = item.content || ''; $('#note-submit').textContent = 'Update note'; } if (kind === 'vocabulary') { $('#vocabulary-word').value = item.word || ''; $('#vocabulary-meaning').value = item.meaning || ''; $('#vocabulary-example').value = item.example || ''; $('#vocabulary-language').value = item.language || ''; $('#vocabulary-status').value = item.status || 'New'; $('#vocabulary-submit').textContent = 'Update word'; } if (kind === 'snippet') { $('#snippet-title').value = item.title || ''; $('#snippet-language').value = item.programmingLanguage || ''; $('#snippet-code').value = item.code || ''; $('#snippet-description').value = item.description || ''; $('#snippet-submit').textContent = 'Update snippet'; } if (kind === 'resource') { $('#resource-title').value = item.title || ''; $('#resource-url').value = item.url || ''; $('#resource-category').value = item.category || ''; $('#resource-description').value = item.description || ''; $('#resource-submit').textContent = 'Update resource'; } $(`${config.form.replace('-form', '-cancel')}`).hidden = false; $(config.form).querySelector('input,textarea,select').focus(); } }));
  $('#habit-list').addEventListener('click', async event => { if (!event.target.matches('.habit-archive')) return; const item = (await localRepository.habits.list()).find(h => h.id === event.target.closest('li')?.dataset.id); if (item) { await localRepository.habits.update(item.id, { archived: !item.archived }); await renderGoals(); } });
  $('#menu-button').addEventListener('click', () => setMenuOpen($('#menu-button').getAttribute('aria-expanded') !== 'true'));
  $('#nav-backdrop').addEventListener('click', () => setMenuOpen(false));
  document.addEventListener('keydown', event => { if (event.key === 'Escape' && $('#menu-button').getAttribute('aria-expanded') === 'true') setMenuOpen(false); });
  document.querySelectorAll('.nav-item').forEach(item => item.addEventListener('click', () => setMenuOpen(false)));
  $('#timer-button').addEventListener('click', () => toggleTimer().catch(error => toast(error.message)));
  $('#timer-reset').addEventListener('click', async () => {
    timerState = { status: 'ready', mode: timerState.mode || 'focus', remainingSeconds: DEFAULT_TIMER_SECONDS, endsAt: null, sessionRecorded: false };
    await storage.settings.set('focusTimer', timerState);
    setTimerRemaining();
  });
  $('#timer-mode').addEventListener('change', event => { const mode = event.target.value; timerState = { status: 'ready', mode, remainingSeconds: mode === 'shortBreak' ? 300 : mode === 'longBreak' ? 900 : DEFAULT_TIMER_SECONDS, endsAt: null }; setTimerRemaining(); storage.settings.set('focusTimer', timerState).catch(error => toast(error.message)); });
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('./service-worker.js').catch(() => {});
}

init().catch(error => toast(`App could not start: ${error.message}`));
