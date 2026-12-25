import { storage } from './core/storage.js';
import { parseDateValue, localDayKey, toLocalDateTimeInput, localDateTimeInputToIso, formatDisplayDate, formatDisplayDateTime, formatDisplayTime } from './core/datetime.js';
import { initRouter } from './router.js';
import { authService } from './services/auth-factory.js';
import { localRepository } from './services/local-repository.js';
import { DatabaseService } from './services/database-service.js';
import { firestoreAdapter } from './firebase/firestore-adapter.js';
import { SyncService } from './services/sync-service.js';
import { createAutomationService } from './services/automation-service.js';
import { createBrowserNotificationService } from './services/browser-notification-service.js';
import { createPushService } from './services/push-service.js';
import { escapeHtml, authErrorMessage, sanitizeBackup, sanitizeExport, encryptBackup, decryptBackup, BACKUP_MAX_BYTES } from './core/security-utils.js';
import { budgetStatus, calendarChipTimeLabel, calendarEventOverlapsDay, calendarMonthGrid, financePeriodTitle, formatStudyDuration, habitWeeklyTarget, isUrgentAssignment } from './core/trust-utils.js';

const $ = selector => document.querySelector(selector);
const DEFAULT_TIMER_SECONDS = 25 * 60;
let timerState = { status: 'ready', mode: 'focus', durationSeconds: DEFAULT_TIMER_SECONDS, remainingSeconds: DEFAULT_TIMER_SECONDS, elapsedSeconds: 0, endsAt: null, sessionRecorded: false };
let timerInterval;
const syncService = new SyncService({ storage, databaseService: new DatabaseService(firestoreAdapter) });
const automationService = createAutomationService({ storage, repository: localRepository });
const browserNotificationService = createBrowserNotificationService({ repository: localRepository, storage });
const pushService = createPushService({ getIdToken: async forceRefresh => { const user = await authService.getCurrentUser().catch(() => null); return user?.emailVerified ? user.getIdToken(forceRefresh) : null; } });
// Heal silently re-saves this device's subscription + reminders on the
// server, so a subscription the server never stored fixes itself on app
// open / auth restore / assignment change — no user action needed.
async function syncPushReminders() { try { await pushService.heal(await localRepository.assignments.list()); } catch { /* push is optional; never block the app */ } }
async function renderPushStatus() {
  const el = $('#push-status'); if (!el) return;
  const enableBtn = $('#push-enable'), disableBtn = $('#push-disable'), testBtn = $('#push-test');
  if (!activeAuthUser) { el.textContent = 'Log in first.'; enableBtn.disabled = true; disableBtn.hidden = true; if (testBtn) testBtn.hidden = true; return; }
  if (!activeAuthUser.emailVerified) { el.textContent = 'Verify your email first — then you can turn this on.'; enableBtn.disabled = true; disableBtn.hidden = true; if (testBtn) testBtn.hidden = true; return; }
  const status = await pushService.status().catch(() => 'disabled');
  if (status === 'enabled') { el.textContent = pushService.serverConfirmed() ? 'On — due-date alert at 8:00 AM.' : 'On — connecting to server…'; enableBtn.disabled = true; disableBtn.hidden = false; if (testBtn) testBtn.hidden = false; }
  else if (status === 'blocked') { el.textContent = 'Notification ပိတ်ထားပါတယ်။ Browser settings → Notifications မှာ Allow ပေးပါ။'; enableBtn.disabled = false; disableBtn.hidden = true; if (testBtn) testBtn.hidden = true; }
  else if (status === 'ios-install') { el.textContent = 'iPhone: Share → Add to Home Screen လုပ်ပြီး အဲဒီ icon ကနေ ဖွင့်ပါ။'; enableBtn.disabled = true; disableBtn.hidden = true; if (testBtn) testBtn.hidden = true; }
  else if (status === 'unsupported') { el.textContent = 'ဒီ browser က notification မရနိုင်ပါဘူး။ Chrome နဲ့ စမ်းကြည့်ပါ။'; enableBtn.disabled = true; disableBtn.hidden = true; if (testBtn) testBtn.hidden = true; }
  else { el.textContent = 'Off.'; enableBtn.disabled = false; disableBtn.hidden = true; if (testBtn) testBtn.hidden = true; }
}
let syncRequestActive = false;
let verificationEmailBusy = false;
let verificationRefreshBusy = false;
let activeAuthUser = null;
let authProfileTransition = 0;
let deferredInstallPrompt = null;
let displayFormat = { dateFormat: 'iso', timeFormat: '12' };
let financePeriod = 'month';
let financeReportInitialized = false;
let clearDataBindingDone = false;
let lastFocusMinutes = 25;

function toast(message, variant = '', action = null) {
  const element = $('#toast');
  element.textContent = '';
  const text = document.createElement('span');
  text.textContent = message;
  element.append(text);
  if (action?.label && typeof action.onClick === 'function') {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'toast-action';
    button.textContent = action.label;
    button.addEventListener('click', async () => {
      clearTimeout(toast.timeout);
      element.classList.remove('show');
      try { await action.onClick(); } catch (error) { toast(error.message || 'Could not undo.'); }
    });
    element.append(button);
  }
  element.classList.toggle('success', variant === 'success');
  element.classList.add('show');
  clearTimeout(toast.timeout);
  toast.timeout = setTimeout(() => element.classList.remove('show'), action ? 6000 : 2400);
}
function undoableDelete(message, restore) {
  toast(message, '', { label: 'Undo', onClick: restore });
}
const snapshotForRestore = record => {
  const { id, storageId, logicalId, ownerScope, collection, version, deletedAt, syncState, ...safe } = record || {};
  return safe;
};

function confirmDelete(button, label = 'this item') {
  if (!button) return true;
  if (button.dataset.confirmDelete === 'true') return true;
  button.dataset.confirmDelete = 'true';
  button.dataset.originalText = button.textContent;
  button.textContent = 'Confirm delete';
  button.classList.add('confirm-delete');
  button.setAttribute('aria-label', `Confirm delete ${label}`);
  toast(`Tap Confirm delete to remove ${label}.`);
  clearTimeout(button._confirmTimer);
  button._confirmTimer = setTimeout(() => { delete button.dataset.confirmDelete; button.textContent = button.dataset.originalText || 'Delete'; button.classList.remove('confirm-delete'); }, 5000);
  return false;
}
const formatMonth = value => { if (!value) return ''; const date = parseDateValue(`${value}-01`); return displayFormat.dateFormat === 'local' && date ? date.toLocaleDateString(undefined, { month: 'short', year: 'numeric' }) : value; };

function emptyState(title) {
  return `<li class="teaching-empty"><strong>${escapeHtml(title)}</strong></li>`;
}

const isAssignmentDone = assignment => ['Submitted', 'Completed', 'Graded'].includes(assignment?.status);
const formatDateTime = value => formatDisplayDateTime(value, displayFormat);
const formatDateOnly = value => formatDisplayDate(value, displayFormat.dateFormat);
async function refreshSessionCourses(selectedValue) {
  const select = $('#session-course');
  if (!select) return;
  const current = selectedValue ?? select.value;
  const courses = await localRepository.courses.list().catch(() => []);
  select.innerHTML = `<option value="">General study</option>${courses.filter(course => !course.archived && !course.deletedAt).map(course => `<option value="${escapeHtml(course.id)}">${escapeHtml(course.name)}</option>`).join('')}`;
  select.value = [...select.options].some(option => option.value === current) ? current : '';
}

function displayLabel(value) {
  const labels = {
    'Not Started': 'Not started',
    'In Progress': 'In progress',
    medium: 'Medium',
    high: 'High',
    low: 'Low',
    Interview: 'Interviewing',
    Offer: 'Offer received'
  };
  return labels[value] || value || '';
}

async function updateNotificationDot() {
  const dot = $('#notifications-dot');
  if (!dot) return 0;
  try {
    await automationService.run().catch(() => {});
    const notifications = await localRepository.notifications.list();
    const unread = notifications.filter(item => !item.read && !item.deletedAt && !item.dismissedAt && !item.dismissed).length;
    dot.hidden = unread === 0;
    const button = $('#notifications-button');
    if (button) button.setAttribute('aria-label', unread ? `Notifications, ${unread} unread` : 'Notifications');
    return unread;
  } catch {
    dot.hidden = true;
    return 0;
  }
}

const FIELD_LABELS = {
  'course-name': ['Course name', '', 'e.g. Biology 101'],
  'course-code': ['Course code (optional)', '', 'e.g. BIO101'],
  'course-instructor': ['Instructor (optional)', '', 'e.g. Dr. Aye'],
  'course-term': ['Term (optional)', '', 'e.g. Term 1'],
  'course-color': ['Label color', ''],
  'assignment-title': ['Assignment title', '', 'e.g. Biology essay — first draft'],
  'assignment-course': ['Course', ''],
  'assignment-deadline': ['Due date and time'],
  'assignment-priority': ['Priority'],
  'assignment-workload': ['Estimated hours (optional)', '', 'e.g. 3'],
  'assignment-status': ['Status'],
  'assignment-notes': ['Notes (optional)', '', 'Anything you need to remember?'],
  'assignment-filter-status': ['Show'],
  'note-title': ['Note title', '', 'e.g. Biology — Chapter 3 summary'],
  'note-category': ['Category'],
  'note-tags': ['Tags (optional)', 'Separate tags with commas.', 'e.g. biology, exam, week 3'],
  'note-content': ['Your note', '', 'Write your note…'],
  'note-search': ['Search notes', '', 'Search by title, tag, or keyword'],
  'vocabulary-word': ['Word or phrase', '', 'e.g. photosynthesis'],
  'vocabulary-meaning': ['Meaning', '', 'What it means in your own words'],
  'vocabulary-example': ['Example (optional)', '', 'e.g. Plants use photosynthesis to make food.'],
  'vocabulary-language': ['Language (optional)', '', 'e.g. English'],
  'vocabulary-status': ['Review status'],
  'vocabulary-search': ['Search vocabulary', '', 'Search words or meanings'],
  'vocabulary-filter': ['Show'],
  'snippet-title': ['Snippet title', '', 'e.g. Fetch JSON safely'],
  'snippet-language': ['Programming language (optional)', '', 'e.g. JavaScript'],
  'snippet-code': ['Code', '', 'Paste your code…'],
  'snippet-description': ['Description (optional)', '', 'What does this code do?'],
  'snippet-search': ['Search code snippets', '', 'Search titles, languages, or code'],
  'resource-title': ['Resource title', '', 'e.g. Biology revision videos'],
  'resource-url': ['Link (URL)', '', 'https://example.com'],
  'resource-category': ['Category (optional)', '', 'e.g. Biology'],
  'resource-description': ['Description (optional)', '', 'Why is this useful?'],
  'resource-search': ['Search resources', '', 'Search titles or categories'],
  'transaction-title': ['Entry title', '', 'e.g. Groceries or part-time job'],
  'transaction-amount': ['Amount (MMK)', '', 'e.g. 5000'],
  'transaction-type': ['Type'],
  'transaction-category': ['Category', '', 'e.g. Food'],
  'transaction-date': ['Date'],
  'transaction-payment': ['Payment method (optional)', '', 'e.g. Cash or mobile money'],
  'transaction-note': ['Notes (optional)', '', 'Anything to remember?'],
  'transaction-search': ['Search entries', '', 'Search titles or categories'],
  'report-from': ['From'],
  'report-to': ['To'],
  'budget-category': ['Budget for', '', 'e.g. Food'],
  'budget-month': ['Month'],
  'budget-limit': ['Monthly limit (MMK)', '', 'e.g. 100000'],
  'savings-title': ['Savings goal', '', 'e.g. New laptop'],
  'savings-target': ['Target amount (MMK)', '', 'e.g. 1500000'],
  'savings-current': ['Saved so far (MMK)', '', 'e.g. 200000'],
  'savings-deadline': ['Target date (optional)'],
  'savings-note': ['Note (optional)', '', 'Anything to remember?'],
  'general-goal-title': ['What do you want to achieve?', '', 'e.g. Pass Biology with a B'],
  'general-goal-description': ['Description (optional)', '', 'Why does this matter to you?'],
  'general-goal-category': ['Category'],
  'general-goal-date': ['By when? (optional)'],
  'general-goal-priority': ['Priority'],
  'general-goal-status': ['Status'],
  'general-goal-progress': ['Progress (%)', ''],
  'general-goal-filter-category': ['Show category'],
  'general-goal-filter-status': ['Show status'],
  'habit-title': ['Small action to repeat', '', 'e.g. Review flashcards'],
  'habit-description': ['Description (optional)', '', 'Keep it small and specific.'],
  'habit-category': ['Category (optional)', '', 'e.g. Study'],
  'habit-frequency': ['How often?'],
  'habit-days': ['Selected weekdays', 'Use this only for selected weekdays.', 'e.g. Mon, Wed, Fri'],
  'habit-start': ['Start date (required)', 'Defaults to today.'],
  'habit-target': ['How many times a week? (optional)', '', 'e.g. 5'],
  'habit-history-date': ['Habit date'],
  'skill-name': ['Skill name', '', 'e.g. JavaScript'],
  'skill-category': ['Category', '', 'e.g. Programming'],
  'skill-level': ['Level'],
  'skill-progress': ['Learning progress (%)', '', 'e.g. 40'],
  'skill-notes': ['Notes (optional)', '', 'What are you learning next?'],
  'skill-search': ['Search skills', '', 'Search skills or categories'],
  'career-course-name': ['Course name', '', 'e.g. Web development basics'],
  'career-course-provider': ['Provider (optional)', '', 'e.g. Coursera'],
  'career-course-category': ['Category (optional)', '', 'e.g. Programming'],
  'career-course-start': ['Start date (optional)'],
  'career-course-completion': ['Completion date (optional)'],
  'career-course-status': ['Status'],
  'career-course-notes': ['Notes (optional)', '', 'Anything to remember?'],
  'certificate-name': ['Certificate name', '', 'e.g. Google IT Support'],
  'certificate-org': ['Issuing organization', '', 'e.g. Google'],
  'certificate-issued': ['Issue date'],
  'certificate-expiry': ['Expiry date (optional)'],
  'certificate-id': ['Credential ID (optional)', '', 'e.g. ABC123'],
  'certificate-url': ['Credential link (optional)', '', 'https://example.com/certificate'],
  'project-name': ['Project name', '', 'e.g. Student Life'],
  'project-description': ['Description (optional)', '', 'What did you build?'],
  'project-tech': ['Technologies (optional)', '', 'e.g. HTML, CSS, JavaScript'],
  'project-role': ['Your role (optional)', '', 'e.g. Frontend developer'],
  'project-start': ['Start date (optional)'],
  'project-end': ['End date (optional)'],
  'project-status': ['Status'],
  'project-url': ['Project link (optional)', '', 'https://example.com'],
  'project-search': ['Search projects', '', 'Search projects or technologies'],
  'application-company': ['Company or organization', '', 'e.g. ABC Company'],
  'application-position': ['Role you’re applying for', '', 'e.g. Marketing intern'],
  'application-location': ['Location (optional)', '', 'e.g. Yangon or remote'],
  'application-date': ['Application date (optional)', ''],
  'application-deadline': ['Deadline (optional)'],
  'application-url': ['Job link (optional)', '', 'https://example.com/job'],
  'application-status': ['Status'],
  'application-followup': ['Next follow-up date (optional)'],
  'application-notes': ['Notes (optional)', '', 'Anything to remember?'],
  'profile-full-name': ['Full name', '', 'e.g. Ban Du Zaw'],
  'profile-title': ['Professional title (optional)', '', 'e.g. Junior web developer'],
  'profile-email': ['Email (optional)', '', 'you@example.com'],
  'profile-phone': ['Phone (optional)', '', 'e.g. 09xxxxxxxxx'],
  'profile-location': ['Location (optional)', '', 'e.g. Yangon'],
  'profile-summary': ['Professional summary (optional)', '', 'A short introduction about you.'],
  'profile-skills': ['Skills (optional)', '', 'e.g. HTML, CSS, JavaScript'],
  'profile-education': ['Education (optional)', '', 'School, degree, and years.'],
  'profile-experience': ['Experience (optional)', '', 'Jobs, internships, or volunteer work.'],
  'profile-projects': ['Projects (optional)', '', 'Projects you want to highlight.'],
  'profile-certificates': ['Certificates (optional)', '', 'Certificates you have earned.'],
  'reminder-title': ['Reminder title', '', 'e.g. Submit Biology essay'],
  'reminder-date': ['Date'],
  'reminder-time': ['Time'],
  'reminder-repeat': ['Repeat'],
  'reminder-type': ['Type'],
  'auto-days': ['Days before due date', ''],
  'calendar-title': ['Event title', '', 'e.g. Biology class'],
  'calendar-description': ['Description (optional)', '', 'Anything to remember?'],
  'calendar-type': ['Event type', ''],
  'calendar-start': ['Start date and time'],
  'calendar-end': ['End date and time (optional)'],
  'calendar-date': ['Agenda date'],
  'session-course': ['Course (optional)'],
  'timer-mode': ['Session'],
  'timer-duration': ['Focus minutes']
};

function enhanceFormLabels(root = document) {
  root.querySelectorAll('input[id], select[id], textarea[id]').forEach(field => {
    const config = FIELD_LABELS[field.id];
    if (!config || field.type === 'hidden' || field.type === 'file' || field.type === 'checkbox' || field.type === 'radio') return;
    const [labelText, helperText, placeholder] = config;
    if (placeholder && 'placeholder' in field) field.placeholder = placeholder;
    field.setAttribute('aria-label', labelText.replace(/\s*\(optional\)\s*$/, ''));
    const existingLabel = field.closest('label');
    if (existingLabel) {
      if (helperText && !existingLabel.querySelector('.field-helper')) {
        const helper = document.createElement('small');
        helper.className = 'field-helper';
        helper.textContent = helperText;
        existingLabel.append(helper);
      }
      return;
    }
    const label = document.createElement('label');
    label.className = 'field-label';
    label.htmlFor = field.id;
    const span = document.createElement('span');
    span.textContent = labelText;
    field.parentNode.insertBefore(label, field);
    label.append(span, field);
    if (helperText) {
      const helper = document.createElement('small');
      helper.className = 'field-helper';
      helper.textContent = helperText;
      label.append(helper);
    }
  });
}

async function getStudyGoals() {
  const daily = Number(await storage.settings.get('dailyStudyGoalMinutes'));
  const weekly = Number(await storage.settings.get('weeklyStudyGoalMinutes'));
  return {
    daily: Number.isFinite(daily) && daily > 0 ? daily : 60,
    weekly: Number.isFinite(weekly) && weekly > 0 ? weekly : 300
  };
}

function syncStudyGoalInputs(goals) {
  const values = {
    'daily-study-goal': goals.daily,
    'weekly-study-goal': goals.weekly,
    'setting-daily-study-goal': goals.daily,
    'setting-weekly-study-goal': goals.weekly
  };
  Object.entries(values).forEach(([id, value]) => {
    const input = document.getElementById(id);
    if (input && document.activeElement !== input && input.dataset.dirty !== 'true') input.value = String(Math.round(Number(value) || 0));
  });
}

function setupCareerPanels() {
  const grids = document.querySelectorAll('.career-grid');
  if (!grids.length || grids[0].dataset.collapsibleReady) return;
  grids.forEach(grid => { grid.dataset.collapsibleReady = 'true'; });
  const applications = document.getElementById('applications-panel');
  if (applications) grids[0].prepend(applications);
  document.querySelectorAll('.career-grid .panel').forEach(panel => {
    const heading = panel.querySelector('h3');
    if (!heading) return;
    const body = document.createElement('div');
    body.className = 'panel-body';
    [...panel.children].filter(child => child !== heading).forEach(child => body.append(child));
    panel.append(body);
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'panel-toggle';
    const expanded = panel.id === 'applications-panel';
    body.hidden = !expanded;
    toggle.setAttribute('aria-expanded', String(expanded));
    toggle.setAttribute('aria-label', `${expanded ? 'Collapse' : 'Expand'} ${heading.textContent.trim()} section`);
    toggle.textContent = expanded ? 'Collapse' : 'Expand';
    toggle.addEventListener('click', () => {
      body.hidden = !body.hidden;
      toggle.setAttribute('aria-expanded', String(!body.hidden));
      toggle.textContent = body.hidden ? 'Expand' : 'Collapse';
      toggle.setAttribute('aria-label', `${body.hidden ? 'Expand' : 'Collapse'} ${heading.textContent.trim()} section`);
    });
    heading.append(toggle);
  });
}
function setupDeviceNoticeDetails() {
  const notice = $('#device-notice');
  const summary = notice?.querySelector('.sync-summary');
  const actions = notice?.querySelector('.device-notice-actions');
  if (!notice || !summary || !actions || $('#device-notice-details')) return;
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.id = 'device-notice-details';
  toggle.className = 'text-button';
  toggle.textContent = 'Hide details';
  toggle.setAttribute('aria-expanded', 'true');
  toggle.addEventListener('click', () => {
    summary.hidden = !summary.hidden;
    summary.dataset.userToggled = 'true';
    toggle.textContent = summary.hidden ? 'Details' : 'Hide details';
    toggle.setAttribute('aria-expanded', String(!summary.hidden));
  });
  actions.prepend(toggle);
}
async function updateHomeGuidance(taskCount) {
  const starter = $('#starter-card');
  const assignments = await localRepository.assignments.list().catch(() => []);
  const hasData = taskCount > 0 || assignments.some(item => !item.deletedAt);
  if (starter && starter.dataset.dismissed !== 'true') starter.hidden = hasData;
  const summary = document.querySelector('#device-notice .sync-summary');
  if (summary && hasData && !summary.dataset.userToggled) summary.hidden = true;
  const toggle = $('#device-notice-details');
  if (toggle && summary) toggle.textContent = summary.hidden ? 'Details' : 'Hide details';
}
async function renderTasks() {
  const tasks = await storage.tasks.list();
  updateHomeGuidance(tasks.length).catch(() => {});
  const list = $('#task-list');
  $('.empty-state').hidden = tasks.length > 0 || !$('#task-form').hidden;
  list.innerHTML = tasks.map(task => `<li class="task-item ${task.done ? 'done' : ''}" data-id="${escapeHtml(task.id)}"><input type="checkbox" ${task.done ? 'checked' : ''} aria-label="Mark ${escapeHtml(task.title)} complete"><span>${escapeHtml(task.title)}</span><button class="task-edit" aria-label="Edit ${escapeHtml(task.title)}">Edit</button><button class="task-delete" aria-label="Delete task">×</button></li>`).join('');
  const habits = await localRepository.habits.list();
  const activeHabits = habits.filter(habit => !habit.archived && !habit.deletedAt);
  const today = dayKey();
  const completedHabits = activeHabits.filter(habit => (habit.checkIns || []).includes(today)).length;
  const habitsCount = $('#home-habits-count');
  if (habitsCount) habitsCount.textContent = activeHabits.length ? `${completedHabits}/${activeHabits.length}` : '0';
  const habitsStatus = $('#home-habits-status');
  if (habitsStatus) habitsStatus.textContent = activeHabits.length ? `${completedHabits} completed today` : 'No habits yet';
  const habitsTrack = $('#home-habits-track');
  if (habitsTrack) habitsTrack.style.width = `${activeHabits.length ? Math.round(completedHabits / activeHabits.length * 100) : 0}%`;
  await renderAcademicSummary();
  await renderHomeStudySummary();
}
async function renderHomeStudySummary() {
  const sessions = await localRepository.studySessions.list();
  const goals = await getStudyGoals(); const goal = goals.daily; syncStudyGoalInputs(goals);
  const today = dayKey();
  const seconds = sessions.filter(s => dayKey(s.startedAt) === today).reduce((sum, s) => sum + Number(s.duration || 0), 0);
  const value = $('#home-study-time'); if (value) value.textContent = formatStudyDuration(seconds);
  const label = $('#home-study-goal-label'); if (label) label.textContent = `of today’s ${goal}-minute study goal`;
  const track = $('#home-study-track'); if (track) track.style.width = `${Math.min(100, seconds / Math.max(60, goal * 60) * 100)}%`;
}
async function renderAcademicSummary() { const assignments = await localRepository.assignments.list(); const now = Date.now(); const active = assignments.filter(a => !isAssignmentDone(a) && !a.deletedAt); const overdue = active.filter(a => a.deadline && parseDateValue(a.deadline)?.getTime() < now); const dueToday = active.filter(a => a.deadline && dayKey(a.deadline) === dayKey()); const urgent = active.filter(a => isUrgentAssignment(a, new Date(now))); const count = $('#home-assignments-count'); if (count) count.textContent = urgent.length || dueToday.length; const label = $('#home-assignments-label'); if (label) label.textContent = overdue.length ? 'overdue / due soon' : urgent.length ? 'due soon' : 'due today'; const status = $('#home-assignments-status'); if (status) status.textContent = overdue.length ? `${overdue.length} overdue — start with one` : urgent.length ? `${urgent.length} due soon` : 'Nothing urgent right now'; const track = $('#home-assignments-track'); if (track) track.style.width = `${active.length ? Math.min(100, urgent.length / active.length * 100) : 0}%`; $('#overdue-count').textContent = `${overdue.length} overdue`; $('#assignment-summary-list').innerHTML = active.filter(a => a.deadline).sort((a,b) => parseDateValue(a.deadline) - parseDateValue(b.deadline)).slice(0, 5).map(a => `<li><strong>${escapeHtml(a.title)}</strong><small>${escapeHtml(formatDateTime(a.deadline))}${overdue.includes(a) ? ' · Overdue' : ''}</small></li>`).join('') || emptyState('No upcoming assignments.', 'Add the next thing due — even a rough due date helps.'); }
async function renderAcademic() { const courses = await localRepository.courses.list(); const assignments = await localRepository.assignments.list(); $('#academic-view').hidden = false; $('#course-list').innerHTML = courses.length ? courses.map(c => `<li data-id="${escapeHtml(c.id)}"><strong>${escapeHtml(c.name)}</strong> <small>${escapeHtml(c.code || '')}</small><button class="academic-edit-course" type="button">Edit</button><button class="academic-archive" type="button">${c.archived ? 'Restore' : 'Archive'}</button><button class="academic-delete-course" type="button" aria-label="Delete course">Delete</button></li>`).join('') : emptyState('No courses yet.', 'Add your first class or subject, then link assignments to it.'); const courseSelect = $('#assignment-course'); const selectedCourseId = courseSelect.value; courseSelect.innerHTML = `<option value="">No course</option>${courses.map(c => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}${c.archived ? ' (archived)' : ''}</option>`).join('')}`; courseSelect.value = [...courseSelect.options].some(option => option.value === selectedCourseId) ? selectedCourseId : ''; const courseById = new Map(courses.map(course => [course.id, course])); const filter = $('#assignment-filter-status').value; const now = Date.now(); const visibleAssignments = assignments.filter(a => !filter || a.status === filter); $('#assignment-list').innerHTML = visibleAssignments.map(a => { const overdue = a.deadline && parseDateValue(a.deadline)?.getTime() < now && !isAssignmentDone(a); const courseName = courseById.get(a.courseId)?.name; return `<li data-id="${escapeHtml(a.id)}"><div class="knowledge-copy"><strong>${escapeHtml(a.title)}</strong><small>${escapeHtml(displayLabel(a.status))} · ${escapeHtml(displayLabel(a.priority || 'medium'))} priority${courseName ? ` · ${escapeHtml(courseName)}` : ''}${a.deadline ? ` · Due ${escapeHtml(formatDateTime(a.deadline))}` : ''}${overdue ? ' · Overdue' : a.deadline && !isAssignmentDone(a) ? ' · Upcoming' : ''}</small></div><button class="academic-edit-assignment" type="button">Edit</button>${isAssignmentDone(a) ? '' : '<button class="academic-complete" type="button">Mark submitted</button>'}<button class="academic-delete" type="button">Delete</button></li>`; }).join('') || (assignments.length ? emptyState('No assignments with this status.', 'Try another status above.') : emptyState('No assignments yet.', 'Add the next thing due — even a rough due date helps.')); await renderAcademicSummary(); }
async function renderStudy() {
  await refreshSessionCourses();
  const [sessions, courses] = await Promise.all([localRepository.studySessions.list(), localRepository.courses.list()]);
  const courseById = new Map(courses.map(course => [course.id, course.name]));
  const now = new Date(); const day = new Date(now); day.setHours(0, 0, 0, 0); const week = new Date(day); week.setDate(day.getDate() - day.getDay());
  const today = sessions.filter(s => new Date(s.startedAt) >= day).reduce((sum, s) => sum + Number(s.duration || 0), 0);
  const weekly = sessions.filter(s => new Date(s.startedAt) >= week).reduce((sum, s) => sum + Number(s.duration || 0), 0);
  const goals = await getStudyGoals(); const goal = goals.daily; syncStudyGoalInputs(goals);
  $('#study-today').textContent = formatStudyDuration(today);
  $('#study-week').textContent = formatStudyDuration(weekly);
  const percent = Math.min(100, today / Math.max(60, goal * 60) * 100);
  $('#study-goal-progress').textContent = `${percent > 0 && percent < 1 ? '<1' : Math.round(percent)}%`;
  $('#study-session-list').innerHTML = sessions.sort((a, b) => new Date(b.startedAt) - new Date(a.startedAt)).slice(0, 10).map(s => `<li data-id="${escapeHtml(s.id)}"><div class="knowledge-copy"><strong>${formatStudyDuration(s.duration)} · ${escapeHtml(courseById.get(s.courseId) || 'General study')}</strong><small>${escapeHtml(formatDateTime(s.startedAt))}${s.notes ? ` · ${escapeHtml(s.notes)}` : ''}</small></div><button class="study-session-delete" type="button" aria-label="Delete study session">Delete</button></li>`).join('') || emptyState('No sessions yet.', 'Start your first 25-minute session above.');
  $('#study-view').hidden = false;
}

async function renderKnowledge() {
  const [notes, vocabulary, snippets, resources] = await Promise.all([localRepository.notes.list(), localRepository.vocabulary.list(), localRepository.codeSnippets.list(), localRepository.resources.list()]);
  const value = id => ($(id).value || '').trim().toLowerCase();
  const matches = (item, fields, query) => !query || fields.some(field => String(item[field] || '').toLowerCase().includes(query));
  const safeUrl = raw => { try { const url = new URL(raw); return ['http:', 'https:'].includes(url.protocol) ? escapeHtml(url.href) : ''; } catch { return ''; } };
  const noteQuery = value('#note-search');
  $('#note-list').innerHTML = notes.filter(item => matches(item, ['title', 'content', 'category', 'tags'], noteQuery)).sort((a, b) => Number(b.pinned) - Number(a.pinned) || new Date(b.updatedAt) - new Date(a.updatedAt)).map(item => `<li data-id="${escapeHtml(item.id)}"><div class="knowledge-copy"><strong>${escapeHtml(item.title)}</strong><small>${escapeHtml(item.category || 'General')}${item.pinned ? ' · Pinned' : ''}${item.tags ? ` · ${escapeHtml(item.tags)}` : ''}</small><p>${escapeHtml(item.content).slice(0, 180)}</p></div><button class="knowledge-edit" type="button" data-kind="note">Edit</button><button class="knowledge-delete" type="button" data-kind="note" aria-label="Delete note">×</button></li>`).join('') || (noteQuery ? emptyState('No notes match your search.', 'Try a different word or tag.') : emptyState('No notes yet.', 'Capture one idea from today’s class. Future you will thank you.'));
  const vocabularyQuery = value('#vocabulary-search'); const vocabularyFilter = $('#vocabulary-filter').value;
  $('#vocabulary-list').innerHTML = vocabulary.filter(item => (!vocabularyFilter || item.status === vocabularyFilter) && matches(item, ['word', 'meaning', 'example', 'language'], vocabularyQuery)).map(item => `<li data-id="${escapeHtml(item.id)}"><div class="knowledge-copy"><strong>${escapeHtml(item.word)}</strong><small>${escapeHtml(item.status || 'New')} · ${escapeHtml(item.language || '')}</small><p>${escapeHtml(item.meaning)}</p>${item.example ? `<p class="vocabulary-example">Example: ${escapeHtml(item.example)}</p>` : ''}</div><button class="knowledge-edit" type="button" data-kind="vocabulary">Edit</button><button class="knowledge-delete" type="button" data-kind="vocabulary" aria-label="Delete vocabulary entry">×</button></li>`).join('') || ((vocabularyQuery || vocabularyFilter) ? emptyState('No words match your search.', 'Try another word or status.') : emptyState('No words yet.', 'Save one new word from today’s class.'));
  const snippetQuery = value('#snippet-search');
  $('#snippet-list').innerHTML = snippets.filter(item => matches(item, ['title', 'programmingLanguage', 'code', 'description'], snippetQuery)).map(item => `<li data-id="${escapeHtml(item.id)}"><div class="knowledge-copy"><strong>${escapeHtml(item.title)}</strong><small>${escapeHtml(item.programmingLanguage || 'Text')}</small><pre class="snippet-preview">${escapeHtml(item.code)}</pre>${item.description ? `<p>${escapeHtml(item.description)}</p>` : ''}</div><button class="knowledge-copy-button" type="button">Copy</button><button class="knowledge-edit" type="button" data-kind="snippet">Edit</button><button class="knowledge-delete" type="button" data-kind="snippet" aria-label="Delete code snippet">×</button></li>`).join('') || (snippetQuery ? emptyState('No snippets match your search.', 'Try another title, language, or keyword.') : emptyState('No code snippets yet.', 'Save a small piece of code you want to reuse.'));
  const resourceQuery = value('#resource-search');
  $('#resource-list').innerHTML = resources.filter(item => matches(item, ['title', 'url', 'description', 'category'], resourceQuery)).map(item => { const url = safeUrl(item.url); const domain = url ? new URL(url).hostname : ''; return `<li data-id="${escapeHtml(item.id)}"><div class="knowledge-copy"><strong>${escapeHtml(item.title)}</strong><small>${escapeHtml(item.category || 'Resource')}${domain ? ` · ${escapeHtml(domain)}` : ''}</small>${url ? `<p class="resource-url">${escapeHtml(url)}</p>` : ''}<p>${escapeHtml(item.description || '')}</p></div>${url ? `<a class="knowledge-open" href="${url}" target="_blank" rel="noopener noreferrer">Open</a>` : '<small>Invalid URL</small>'}<button class="knowledge-edit" type="button" data-kind="resource">Edit</button><button class="knowledge-delete" type="button" data-kind="resource" aria-label="Delete resource">×</button></li>`; }).join('') || (resourceQuery ? emptyState('No resources match your search.', 'Try another title or category.') : emptyState('No resources yet.', 'Save one helpful link so you can find it again.'));
  $('#knowledge-view').hidden = false;
}

const money = amount => `${new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(Number(amount) || 0)} MMK`;
async function renderFinance() {
  const [transactions, budgets, goals] = await Promise.all([localRepository.transactions.list(), localRepository.budgets.list(), localRepository.savingsGoals.list()]);
  const active = transactions.filter(item => !item.deletedAt && Number(item.amount) > 0);
  const income = active.filter(item => item.type === 'Income').reduce((sum, item) => sum + Number(item.amount), 0);
  const expenses = active.filter(item => item.type === 'Expense').reduce((sum, item) => sum + Number(item.amount), 0);
  $('#finance-income').textContent = money(income); $('#finance-expenses').textContent = money(expenses); $('#finance-balance').textContent = money(income - expenses);
  if (!financeReportInitialized) { const now = new Date(); const first = new Date(now.getFullYear(), now.getMonth(), 1); const last = new Date(now.getFullYear(), now.getMonth() + 1, 0); $('#report-from').value = dayKey(first); $('#report-to').value = dayKey(last); financeReportInitialized = true; } document.querySelectorAll('[data-finance-period]').forEach(button => { const activePeriod = button.dataset.financePeriod === financePeriod; button.classList.toggle('active', activePeriod); button.setAttribute('aria-pressed', String(activePeriod)); }); const from = $('#report-from').value; const to = $('#report-to').value; const reportRows = active.filter(item => (!from || item.date >= from) && (!to || item.date <= to)); const reportIncome = reportRows.filter(item => item.type === 'Income').reduce((sum, item) => sum + Number(item.amount), 0); const reportExpenses = reportRows.filter(item => item.type === 'Expense').reduce((sum, item) => sum + Number(item.amount), 0); const periodLabel = from && to ? `${formatDateOnly(from)} to ${formatDateOnly(to)}` : from ? `From ${formatDateOnly(from)}` : to ? `Up to ${formatDateOnly(to)}` : 'All time'; const reportTitle = $('#finance-report-title'); if (reportTitle) reportTitle.textContent = financePeriodTitle(financePeriod); const categoryList = $('#finance-categories'); if (categoryList) { const defaults = ['Food','Transport','Books and supplies','Rent','Phone and internet','Fun','Other']; const categories = [...new Set([...defaults, ...active.map(item => item.category).filter(Boolean), ...budgets.map(item => item.category).filter(Boolean)])]; categoryList.innerHTML = categories.map(category => `<option value="${escapeHtml(category)}"></option>`).join(''); } const reportPeriod = $('#finance-report-period'); if (reportPeriod) reportPeriod.textContent = `${periodLabel} · MMK`; $('#report-summary').textContent = `${periodLabel} · Income ${money(reportIncome)} · Expenses ${money(reportExpenses)} · Balance ${money(reportIncome - reportExpenses)}`;
  const search = ($('#transaction-search').value || '').trim().toLowerCase();
  $('#transaction-list').innerHTML = active.filter(item => !search || [item.title, item.category, item.type, item.note].some(value => String(value || '').toLowerCase().includes(search))).sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || String(b.createdAt || b.updatedAt || '').localeCompare(String(a.createdAt || a.updatedAt || ''))).slice(0, 30).map(item => `<li data-id="${escapeHtml(item.id)}"><div class="knowledge-copy"><strong>${escapeHtml(item.title)}</strong><small>${escapeHtml(item.type)} · ${escapeHtml(item.category)} · <span class="finance-date">${escapeHtml(formatDateOnly(item.date))}</span></small>${item.note ? `<p>${escapeHtml(item.note)}</p>` : ''}</div><strong class="finance-amount ${item.type === 'Income' ? 'finance-positive' : 'finance-negative'}">${item.type === 'Income' ? '+' : '-'}${money(item.amount)}</strong><button class="finance-edit" type="button">Edit</button><button class="finance-delete" type="button" aria-label="Delete transaction">×</button></li>`).join('') || (search ? emptyState('No entries match your search.', 'Try another title or category.') : emptyState('No entries yet this month.', 'Add your first expense and we’ll show where your money goes.'));
  $('#budget-list').innerHTML = budgets.sort((a, b) => String(b.month).localeCompare(String(a.month))).map(item => { const spent = active.filter(t => t.type === 'Expense' && t.category === item.category && String(t.date || '').startsWith(item.month)).reduce((sum, t) => sum + Number(t.amount), 0); const status = budgetStatus(spent, item.limit); const balanceText = status.state === 'over' ? `${money(status.overBy)} over` : status.state === 'reached' ? '0 MMK remaining' : `${money(status.remaining)} remaining`; return `<li data-id="${escapeHtml(item.id)}"><div class="knowledge-copy"><strong>${escapeHtml(item.category)} · ${escapeHtml(formatMonth(item.month))}</strong><small>${money(spent)} of ${money(item.limit)} · ${status.percent}% · ${balanceText}${status.label ? ` · <span class="budget-warning budget-${status.state}">${status.label}</span>` : ''}</small><div class="budget-progress" role="progressbar" aria-label="${escapeHtml(item.category)} budget used" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.min(100, status.percent)}"><i style="width:${Math.min(100, status.percent)}%"></i></div></div><button class="finance-edit-budget" type="button">Edit</button><button class="finance-delete-budget" type="button" aria-label="Delete ${escapeHtml(item.category)} budget">Delete</button></li>`; }).join('') || emptyState('No budgets yet.', 'Set a monthly limit for one category, like Food or Transport.');
  $('#savings-list').innerHTML = goals.map(item => { const percent = Math.min(100, Math.round(Number(item.currentAmount) / Math.max(0.01, Number(item.targetAmount)) * 100)); return `<li data-id="${escapeHtml(item.id)}"><div class="knowledge-copy"><strong>${escapeHtml(item.title)}</strong><small>${money(item.currentAmount)} of ${money(item.targetAmount)} · ${percent}%${item.deadline ? ` · By ${escapeHtml(formatDateOnly(item.deadline))}` : ''}</small><div class="budget-progress"><i style="width:${percent}%"></i></div></div><button class="finance-edit-goal" type="button">Edit</button><button class="finance-delete-goal" type="button" aria-label="Delete savings goal">×</button></li>`; }).join('') || emptyState('No savings goals yet.', 'Choose one thing to save for and start with a small amount.');
  $('#finance-view').hidden = false; $('#finance-report').classList.add('finance-visible');
}
const dayKey = value => localDayKey(value || new Date());
function applyDailyReminder() {
  const quotes = [
    ['Progress does not need to be loud. It just needs to continue.', 'တိုးတက်မှုက ကျယ်ကျယ်လောင်လောင် ဖြစ်စရာမလိုဘူး။ ဆက်သွားနေဖို့ပဲ လိုတယ်။'],
    ['Small progress is still progress. Keep going at your own pace.', 'တိုးတက်မှုသေးသေးလေးလည်း တိုးတက်မှုပါပဲ။ ကိုယ့်အရှိန်နဲ့ ဆက်သွားပါ။'],
    ['You’re doing better than you think. Keep going, one step at a time.', 'သင်ထင်ထားတာထက် ပိုကောင်းကောင်း လုပ်နေပါတယ်။ တစ်ဆင့်ချင်း ဆက်သွားပါ။'],
    ['One task. One breath. One step at a time.', 'အလုပ်တစ်ခု။ အသက်ရှူတစ်ချက်။ ခြေလှမ်းတစ်လှမ်းချင်းစီ။'],
    ['You do not need a perfect day. You only need a beginning.', 'ပြီးပြည့်စုံတဲ့နေ့ မလိုဘူး။ စတင်လိုက်ဖို့ပဲ လိုတယ်။'],
    ['Your pace is still progress.', 'မင်းရဲ့ အရှိန်နဲ့ သွားနေတာကလည်း တိုးတက်မှုပဲ။'],
    ['A habit is a promise you keep to your future self.', 'အလေ့အကျင့်ဆိုတာ အနာဂတ်က ကိုယ့်ကိုယ်ကို ပေးထားတဲ့ ကတိကို တည်တာပါ။']
  ];
  const now = new Date();
  const dayNumber = Math.floor(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86400000);
  const quote = quotes[Math.abs(dayNumber) % quotes.length];
  const text = $('#daily-reminder-quote') || document.querySelector('.upgrade-card p');
  if (text) text.innerHTML = `${escapeHtml(quote[0])}<br><span class="quote-myanmar" lang="my">${escapeHtml(quote[1])}</span>`;
}
const habitScheduled = (habit, date) => habit.frequency === 'Daily' || (habit.selectedDays || []).some(day => day.slice(0, 3).toLowerCase() === date.toLocaleDateString('en-US', { weekday: 'short' }).slice(0, 3).toLowerCase());
function habitStreaks(habit, today) { const checks = new Set(habit.checkIns || []); const start = new Date(`${habit.startDate || today}T00:00:00`); const cursor = new Date(`${today}T00:00:00`); let current = 0; let longest = 0; let run = 0; let currentOpen = true; while (cursor >= start) { const key = dayKey(cursor); if (habitScheduled(habit, cursor)) { if (checks.has(key)) { run += 1; if (currentOpen) current = run; longest = Math.max(longest, run); } else { run = 0; currentOpen = false; } } cursor.setDate(cursor.getDate() - 1); } return { current, longest }; }
async function renderGoals() {
  const goals = await localRepository.generalGoals.list(); const category = $('#general-goal-filter-category').value; const status = $('#general-goal-filter-status').value; const today = dayKey(); const overdue = g => g.targetDate && g.targetDate < today && g.status !== 'Completed' && !g.archived; const filtered = goals.filter(g => (!category || g.category === category) && (!status || (status === 'Archived' ? g.archived : status === 'Overdue' ? overdue(g) : g.status === status && !g.archived))); $('#general-goal-list').innerHTML = filtered.map(g => `<li data-id="${escapeHtml(g.id)}"><div class="knowledge-copy"><strong>${escapeHtml(g.title)}</strong><small>${escapeHtml(g.category)} · ${escapeHtml(displayLabel(g.status))} · ${Math.max(0, Math.min(100, Number(g.progress) || 0))}% complete${g.targetDate ? ` · By ${escapeHtml(formatDateOnly(g.targetDate))}` : ''}${g.archived ? ' · Archived' : ''}${overdue(g) ? ' · Overdue' : ''}</small><div class="budget-progress"><i style="width:${Math.max(0, Math.min(100, Number(g.progress) || 0))}%"></i></div></div><button class="goal-edit" type="button">Edit</button><button class="goal-archive" type="button">${g.archived ? 'Restore' : 'Archive'}</button><button class="goal-complete" type="button">Complete</button><button class="goal-delete" type="button" aria-label="Delete goal">×</button></li>`).join('') || (goals.length ? emptyState('No goals match these filters.', 'Try another category or status.') : emptyState('No goals yet.', 'Pick one thing that matters this term. Small and specific beats big and vague.'));
  const habits = await localRepository.habits.list(); const date = $('#habit-history-date').value || today; const scheduled = h => habitScheduled(h, new Date(`${date}T00:00:00`)); const completed = h => Array.isArray(h.checkIns) && h.checkIns.includes(date); const activeHabits = habits.filter(h => !h.archived); const scheduledToday = activeHabits.filter(scheduled); $('#habits-today-rate').textContent = `${scheduledToday.length ? Math.round(scheduledToday.filter(completed).length / scheduledToday.length * 100) : 0}%`; const weekDates = Array.from({ length: 7 }, (_, i) => { const d = new Date(`${date}T00:00:00`); d.setDate(d.getDate() - d.getDay() + i); return dayKey(d); }); $('#habit-list').innerHTML = habits.map(h => { const checked = completed(h); const streak = habitStreaks(h, date); return `<li data-id="${escapeHtml(h.id)}"><div class="knowledge-copy"><strong>${escapeHtml(h.title)}</strong><small>${escapeHtml(h.frequency)} · ${checked ? 'Completed' : 'Not completed'} on ${escapeHtml(formatDateOnly(date))} · This week ${(h.checkIns || []).filter(d => weekDates.includes(d)).length}/${habitWeeklyTarget(h)} · Current streak ${streak.current} · Longest ${streak.longest}${h.archived ? ' · Archived' : ''}</small></div><button class="habit-check" type="button">${checked ? 'Undo' : 'Complete'}</button><button class="habit-edit" type="button">Edit</button><button class="habit-archive" type="button">${h.archived ? 'Restore' : 'Archive'}</button><button class="habit-delete" type="button" aria-label="Delete habit">×</button></li>`; }).join('') || emptyState('No habits yet.', 'Start with one tiny habit you can do even on a busy day.');
  const weeklyScheduled = activeHabits.reduce((sum, h) => sum + habitWeeklyTarget(h), 0); const weeklyDone = activeHabits.reduce((sum, h) => sum + Math.min(habitWeeklyTarget(h), weekDates.filter(d => (h.checkIns || []).includes(d)).length), 0); $('#habits-week-summary').textContent = `Weekly habit progress: ${weeklyScheduled ? Math.round(weeklyDone / weeklyScheduled * 100) : 0}% (${weeklyDone}/${weeklyScheduled || 0})`; $('#habit-history-list').innerHTML = weekDates.map(d => `<li><strong>${escapeHtml(formatDateOnly(d))}</strong><small>${activeHabits.filter(h => (h.checkIns || []).includes(d)).length} completed check-ins</small></li>`).join(''); $('#goals-active-count').textContent = goals.filter(g => !g.archived && g.status !== 'Completed').length; $('#goals-completed-count').textContent = goals.filter(g => g.status === 'Completed' && !g.archived).length;
  $('#goals-view').hidden = false;
}
function applyTheme(theme = 'System') { const dark = theme === 'Dark' || (theme === 'System' && window.matchMedia?.('(prefers-color-scheme: dark)').matches); document.documentElement.dataset.theme = dark ? 'dark' : 'light'; }
async function renderSettings() {
  const [theme, dateFormat, timeFormat, displayName, goals, savedFocusMinutes] = await Promise.all([
    storage.settings.get('setting-theme'),
    storage.settings.get('setting-date-format'),
    storage.settings.get('setting-time-format'),
    storage.settings.get('displayName'),
    getStudyGoals(),
    storage.settings.get('setting-focus-minutes')
  ]);
  $('#setting-theme').value = theme || 'System';
  $('#setting-date-format').value = dateFormat || 'iso';
  $('#setting-time-format').value = timeFormat || '12';
  displayFormat = { dateFormat: dateFormat || 'iso', timeFormat: timeFormat || '12' };
  const nameInput = $('#setting-display-name');
  if (nameInput) nameInput.value = displayName || '';
  const emailInput = $('#setting-account-email');
  if (emailInput) emailInput.value = activeAuthUser?.email || '';
  syncStudyGoalInputs(goals);
  const focusInput = $('#setting-focus-minutes');
  if (focusInput) focusInput.value = Number(savedFocusMinutes) || Math.round((timerState.mode === 'focus' ? timerState.durationSeconds : DEFAULT_TIMER_SECONDS) / 60);
  if (theme) applyTheme(theme);
  const installButton = $('#install-app-button');
  if (installButton) installButton.hidden = !deferredInstallPrompt;
  $('#settings-view').hidden = false;
}
async function collectBackup() { return {formatVersion:1,createdAt:new Date().toISOString(),ownerScope:storage.getActiveOwnerScope(),collections:sanitizeExport(await storage.exportOwnerData())}; }
async function renderCareer() { const [skills, courses, certificates, projects, applications, profiles] = await Promise.all([localRepository.skills.list(), localRepository.careerCourses.list(), localRepository.certificates.list(), localRepository.projects.list(), localRepository.jobApplications.list(), localRepository.careerProfile.list()]); const text = id => ($(id).value || '').toLowerCase(); const button = (kind, id) => `<button class="career-edit" type="button" data-kind="${kind}">Edit</button><button class="career-delete" type="button" data-kind="${kind}" aria-label="Delete ${kind}">×</button>`; $('#career-skill-count').textContent = skills.length; $('#career-course-count').textContent = courses.length; $('#career-application-count').textContent = applications.length; $('#skill-list').innerHTML = skills.filter(s => !text('#skill-search') || `${s.name} ${s.category} ${s.level}`.toLowerCase().includes(text('#skill-search'))).map(s => `<li data-id="${escapeHtml(s.id)}"><div class="knowledge-copy"><strong>${escapeHtml(s.name)}</strong><small>${escapeHtml(s.category)} · ${escapeHtml(s.level)} · ${s.progress || 0}%</small></div>${button('skill', s.id)}</li>`).join('') || emptyState('No skills yet.', 'Add one skill you are learning or can already use.'); $('#career-course-list').innerHTML = courses.map(c => `<li data-id="${escapeHtml(c.id)}"><div class="knowledge-copy"><strong>${escapeHtml(c.name)}</strong><small>${escapeHtml(c.provider || '')} · ${escapeHtml(displayLabel(c.status))}${c.startDate ? ` · Started ${escapeHtml(formatDateOnly(c.startDate))}` : ''}${c.completionDate ? ` · Completed ${escapeHtml(formatDateOnly(c.completionDate))}` : ''}</small>${c.notes ? `<p>${escapeHtml(c.notes)}</p>` : ''}</div>${button('course', c.id)}</li>`).join('') || emptyState('No career courses yet.', 'Add a course that helps your next step.'); const now = dayKey(); $('#certificate-list').innerHTML = certificates.map(c => { const expired = c.expiryDate && c.expiryDate < now; return `<li data-id="${escapeHtml(c.id)}"><div class="knowledge-copy"><strong>${escapeHtml(c.name)}</strong><small>${escapeHtml(c.organization)} · Issued ${escapeHtml(formatDateOnly(c.issueDate))}${c.expiryDate ? ` · Expires ${escapeHtml(formatDateOnly(c.expiryDate))}` : ''}${expired ? ' · <span class="career-expired">Expired</span>' : ''}</small></div>${button('certificate', c.id)}</li>`; }).join('') || emptyState('No certificates yet.', 'Add a certificate when you earn one.'); $('#project-list').innerHTML = projects.filter(p => !text('#project-search') || `${p.name} ${p.technologies} ${p.status}`.toLowerCase().includes(text('#project-search'))).map(p => `<li data-id="${escapeHtml(p.id)}"><div class="knowledge-copy"><strong>${escapeHtml(p.name)}</strong><small>${escapeHtml(displayLabel(p.status))} · ${escapeHtml(p.technologies || '')}${p.startDate ? ` · ${escapeHtml(formatDateOnly(p.startDate))}` : ''}${p.endDate ? ` – ${escapeHtml(formatDateOnly(p.endDate))}` : ''}</small>${p.description ? `<p>${escapeHtml(p.description)}</p>` : ''}</div>${button('project', p.id)}</li>`).join('') || emptyState('No projects yet.', 'Add one project that shows what you can build.'); $('#application-list').innerHTML = applications.map(a => `<li data-id="${escapeHtml(a.id)}"><div class="knowledge-copy"><strong>${escapeHtml(a.company)} · ${escapeHtml(a.position)}</strong><small>${escapeHtml(displayLabel(a.status))}${a.location ? ` · ${escapeHtml(a.location)}` : ''}${a.applicationDate ? ` · Applied ${escapeHtml(formatDateOnly(a.applicationDate))}` : ''}${a.deadline ? ` · Deadline ${escapeHtml(formatDateOnly(a.deadline))}` : ''}${a.nextFollowUpDate ? ` · Follow up ${escapeHtml(formatDateOnly(a.nextFollowUpDate))}` : ''}</small>${a.notes ? `<details><summary>Notes</summary><p>${escapeHtml(a.notes)}</p></details>` : ''}</div>${button('application', a.id)}</li>`).join('') || emptyState('No applications yet.', 'Save the first opportunity you’re curious about. You don’t have to apply today.'); const profile = profiles[0]; if (profile) Object.entries({ 'profile-full-name':'fullName','profile-title':'professionalTitle','profile-email':'email','profile-phone':'phone','profile-location':'location','profile-summary':'summary','profile-skills':'skills','profile-education':'education','profile-experience':'experience','profile-projects':'projects','profile-certificates':'certificates' }).forEach(([id,key]) => { $( `#${id}`).value = profile[key] || ''; }); $('#career-view').hidden = false; }
const runAutomation = () => automationService.run();
function normalizeCalendarStart(value) { return toLocalDateTimeInput(value); }
function calendarEventTime(event) {
  if (event.allDay) return event.end && event.end.slice(0, 10) !== event.start.slice(0, 10) ? `${formatDateOnly(event.start)} – ${formatDateOnly(event.end)} · All day` : `${formatDateOnly(event.start)} · All day`;
  const start = normalizeCalendarStart(event.start);
  const end = event.end ? normalizeCalendarStart(event.end) : '';
  if (!end) return formatDateTime(start);
  return start.slice(0, 10) === end.slice(0, 10) ? `${formatDateTime(start)} – ${formatDisplayTime(end, displayFormat.timeFormat)}` : `${formatDateTime(start)} – ${formatDateTime(end)}`;
}
async function renderCalendar() {
  const [calendarEvents, assignments] = await Promise.all([localRepository.calendarEvents.list(), localRepository.assignments.list()]);
  const events = [
    ...calendarEvents.filter(event => !event.deletedAt).map(event => ({ ...event, allDay: /^\d{4}-\d{2}-\d{2}$/.test(String(event.start || '')), start: normalizeCalendarStart(event.start), end: event.end && normalizeCalendarStart(event.end) > normalizeCalendarStart(event.start) ? normalizeCalendarStart(event.end) : null })),
    ...assignments.filter(item => item.deadline && !isAssignmentDone(item) && !item.deletedAt).map(item => ({ id: `assignment-${item.id}`, assignmentId: item.id, title: item.title, description: 'Assignment deadline from Academic', eventType: 'Assignment deadline', start: normalizeCalendarStart(item.deadline), readOnly: true }))
  ].filter(event => event.start).sort((a, b) => a.start.localeCompare(b.start) || String(a.title).localeCompare(String(b.title)));
  const view = $('#calendar-view'); if (!view) return;
  const day = $('#calendar-date').value || dayKey(); $('#calendar-date').value = day;
  const actions = event => event.readOnly
    ? `<a class="calendar-academic-link" href="#academic" data-assignment-id="${escapeHtml(event.assignmentId)}" aria-label="Open assignment ${escapeHtml(event.title)} in Academic">From Academic</a>`
    : `<button class="calendar-edit" type="button" data-event-id="${escapeHtml(event.id)}" aria-label="Edit event ${escapeHtml(event.title)}">Edit</button><button class="calendar-delete" type="button" data-event-id="${escapeHtml(event.id)}" aria-label="Delete event ${escapeHtml(event.title)}">Delete</button>`;
  const listRow = event => `<li data-id="${escapeHtml(event.id)}"><div class="knowledge-copy"><strong>${escapeHtml(event.title)}</strong><small>${escapeHtml(event.eventType || 'Personal')} · ${escapeHtml(calendarEventTime(event))}</small>${event.description ? `<p>${escapeHtml(event.description)}</p>` : ''}</div>${actions(event)}</li>`;
  const selected = events.filter(event => calendarEventOverlapsDay(event, day));
  $('#calendar-agenda').innerHTML = selected.map(listRow).join('') || emptyState('Nothing scheduled yet.', 'Add your next class, deadline, or study block.');
  const month = day.slice(0, 7);
  const monthStart = `${month}-01`;
  const monthEndDate = new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0);
  const monthEnd = dayKey(monthEndDate);
  const monthEvents = events.filter(event => calendarEventOverlapsDay(event, monthStart) || calendarEventOverlapsDay(event, monthEnd) || (event.start.slice(0, 10) >= monthStart && event.start.slice(0, 10) <= monthEnd) || (String(event.end || event.start).slice(0, 10) >= monthStart && String(event.end || event.start).slice(0, 10) <= monthEnd));
  $('#calendar-month-list').innerHTML = monthEvents.map(listRow).join('') || emptyState('No events this month.', 'Add a class, deadline, or study block to plan ahead.');
  const weekStart = new Date(`${day}T00:00:00`); weekStart.setDate(weekStart.getDate() - weekStart.getDay());
  const weekDays = Array.from({ length: 7 }, (_, i) => { const date = new Date(weekStart); date.setDate(weekStart.getDate() + i); return dayKey(date); });
  const weekEvents = events.filter(event => weekDays.some(weekDay => calendarEventOverlapsDay(event, weekDay)));
  $('#calendar-week-list').innerHTML = weekEvents.map(listRow).join('') || emptyState('No events this week.', 'Add your next class, deadline, or study block.');
  const chip = event => event.readOnly
    ? `<a class="calendar-event-chip assignment" href="#academic" data-assignment-id="${escapeHtml(event.assignmentId)}" aria-label="Assignment deadline ${escapeHtml(event.title)} in Academic">${escapeHtml(event.title)}</a>`
    : `<button class="calendar-event-chip calendar-edit" type="button" data-event-id="${escapeHtml(event.id)}" aria-label="Edit event ${escapeHtml(event.title)}">${escapeHtml(event.title)}</button>`;
  const monthGrid = $('#calendar-month-grid');
  if (monthGrid) {
    monthGrid.innerHTML = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map(dayName => `<div class="calendar-grid-head">${dayName}</div>`).join('') + calendarMonthGrid(month).map(cell => {
      const dayEvents = events.filter(event => calendarEventOverlapsDay(event, cell.key));
      return `<div class="calendar-cell ${cell.inMonth ? '' : 'outside'} ${cell.key === day ? 'selected' : ''} ${cell.key === dayKey() ? 'today' : ''}" data-date="${cell.key}" aria-label="${escapeHtml(formatDateOnly(cell.key))}"><strong class="calendar-day-number">${cell.day}</strong>${dayEvents.slice(0, 3).map(chip).join('')}${dayEvents.length > 3 ? `<small>+${dayEvents.length - 3} more</small>` : ''}</div>`;
    }).join('');
  }
  const weekGrid = $('#calendar-week-grid');
  if (weekGrid) weekGrid.innerHTML = weekDays.map(key => {
    const date = parseDateValue(key);
    const dayEvents = events.filter(event => calendarEventOverlapsDay(event, key));
    const weekday = date ? date.toLocaleDateString(undefined, { weekday: 'short' }) : '';
    return `<div class="calendar-cell ${key === day ? 'selected' : ''} ${key === dayKey() ? 'today' : ''}" data-date="${key}"><strong class="calendar-day-number">${escapeHtml(weekday)} ${date ? date.getDate() : ''}</strong><small>${escapeHtml(formatDateOnly(key))}</small>${dayEvents.map(event => event.readOnly ? `<a class="calendar-event-chip assignment" href="#academic" data-assignment-id="${escapeHtml(event.assignmentId)}">${escapeHtml(calendarChipTimeLabel(event, key, value => formatDisplayTime(value, displayFormat.timeFormat)))} ${escapeHtml(event.title)}</a>` : `<button class="calendar-event-chip calendar-edit" type="button" data-event-id="${escapeHtml(event.id)}" aria-label="Edit event ${escapeHtml(event.title)}">${escapeHtml(calendarChipTimeLabel(event, key, value => formatDisplayTime(value, displayFormat.timeFormat)))} ${escapeHtml(event.title)}</button>`).join('') || '<small>—</small>'}</div>`;
  }).join('');
  view.hidden = false;
}
async function renderNotifications() { const today=dayKey(); const [tasks,assignments,habits,applications,notifications,reminders]=await Promise.all([storage.tasks.list(),localRepository.assignments.list(),localRepository.habits.list(),localRepository.jobApplications.list(),localRepository.notifications.list(),localRepository.reminders.list()]); const items=[...tasks.filter(t=>!t.done).map(t=>({id:`task-${t.id}`,title:t.title,type:'Task',done:false})),...assignments.filter(a=>!isAssignmentDone(a)).map(a=>({id:`assignment-${a.id}`,title:a.title,type:'Assignment',done:false})),...habits.filter(h=>!h.archived).map(h=>({id:`habit-${h.id}`,title:h.title,type:'Habit',done:(h.checkIns||[]).includes(today)})),...applications.filter(a=>a.nextFollowUpDate===today).map(a=>({id:`application-${a.id}`,title:`Follow up: ${a.company}`,type:'Job follow-up',done:false}))]; const done=items.filter(i=>i.done).length; $('#plan-progress').textContent=`${items.length?Math.round(done/items.length*100):0}%`; $('#upcoming-count').textContent=items.length; $('#daily-plan-list').innerHTML=items.map(i=>`<li><div class="knowledge-copy"><strong>${escapeHtml(i.title)}</strong><small>${escapeHtml(i.type)}</small></div><span>${i.done?'Done':'Pending'}</span></li>`).join('')||emptyState('Your plan is clear.', 'Add a task or assignment when you are ready.'); const visibleNotifications=notifications.filter(n=>!n.dismissedAt&&!n.dismissed&&!n.deletedAt).sort((a,b)=>String(b.createdAt||'').localeCompare(String(a.createdAt||''))); $('#notification-list').innerHTML=visibleNotifications.map(n=>`<li class="${n.read?'notification-read':'notification-unread'}" data-id="${escapeHtml(n.id)}"><div class="knowledge-copy"><strong>${escapeHtml(n.title)}</strong><small>${escapeHtml(n.type||'Reminder')} · ${escapeHtml(formatDateTime(n.createdAt))}${n.category==='calendar'?' · Calendar event reminder':''}</small></div><button class="notification-read-button" type="button">${n.read?'Unread':'Mark read'}</button><button class="notification-delete" type="button" aria-label="Dismiss notification">×</button></li>`).join('')||emptyState('All quiet for now.', 'Reminders about upcoming deadlines will appear here.'); const unreadNotifications=visibleNotifications.filter(n=>!n.read).length; $('#unread-count').textContent=unreadNotifications; const notificationDot=$('#notifications-dot'); if(notificationDot) notificationDot.hidden=unreadNotifications===0; const notificationButton=$('#notifications-button'); if(notificationButton) notificationButton.setAttribute('aria-label',unreadNotifications?`Notifications, ${unreadNotifications} unread`:'Notifications'); const automation=(await localRepository.automationSettings.list())[0]; if(automation){ $('#auto-assignments').checked=automation.assignments!==false; $('#auto-tasks').checked=automation.tasks!==false; $('#auto-habits').checked=automation.habits!==false; $('#auto-goals').checked=automation.goals!==false; $('#auto-followups').checked=automation.followups!==false; $('#auto-days').value=automation.daysBefore??1; } $('#reminder-list').innerHTML=reminders.map(r=>`<li data-id="${escapeHtml(r.id)}"><div class="knowledge-copy"><strong>${escapeHtml(r.title)}</strong><small>${escapeHtml(formatDateTime(`${r.date}T${r.time}`))} · ${escapeHtml(r.repeat)}</small></div><button class="reminder-delete" type="button" aria-label="Delete reminder">×</button></li>`).join('')||emptyState('No reminders yet.', 'Turn on reminders above and we’ll let you know before things are due.'); $('#notifications-view').hidden=false; renderPushStatus().catch(() => {}); }

async function addTask() {
  const form = $('#task-form');
  if (form) {
    delete form.dataset.editingId;
    form.reset();
    const heading = form.querySelector('h4'); if (heading) heading.textContent = 'Add a task';
    const submit = form.querySelector('button[type="submit"]'); if (submit) submit.textContent = 'Add task';
    form.hidden = false;
    const empty = $('.empty-state');
    if (empty) empty.hidden = true;
    form.scrollIntoView({ behavior: 'smooth', block: 'center' });
    $('#task-title-input').focus();
    return;
  }
  const title = window.prompt('What would you like to work on?');
  if (!title?.trim()) return;
  await localRepository.tasks.create({ id: crypto.randomUUID(), title: title.trim(), done: false, createdAt: new Date().toISOString() });
  await renderTasks();
  toast('Task added to your day');
}


function timerModeCopy() {
  if (timerState.mode === 'shortBreak') return { heading: 'Short break', badge: '5 MIN', ready: 'Ready for a short break', running: 'Rest your eyes', paused: 'Break paused', complete: 'Break complete', start: 'Start break', resume: 'Resume break', note: 'Step away, stretch, and breathe.' };
  if (timerState.mode === 'longBreak') return { heading: 'Long break', badge: '15 MIN', ready: 'Ready for a long break', running: 'Take your time', paused: 'Break paused', complete: 'Break complete', start: 'Start break', resume: 'Resume break', note: 'Rest properly. You have earned it.' };
  return { heading: 'Focus session', badge: `${Math.max(1, Math.round(timerState.durationSeconds / 60))} MIN`, ready: 'Ready when you are', running: 'You’re in the zone', paused: 'Paused', complete: 'Session complete', start: 'Start focusing', resume: 'Resume focusing', note: 'One thing at a time. Take a breath.' };
}

function bindClearLocalData() {
  if (clearDataBindingDone) return;
  const button = $('#clear-local-data');
  const panel = $('#clear-data-confirm');
  if (!button || !panel) return;
  clearDataBindingDone = true;
  const cancel = $('#clear-data-cancel');
  const confirm = $('#clear-data-confirm-button');
  button.addEventListener('click', () => {
    panel.hidden = false;
    button.hidden = true;
    cancel?.focus();
  });
  cancel?.addEventListener('click', () => {
    panel.hidden = true;
    button.hidden = false;
    button.focus();
    toast('Nothing was deleted.');
  });
  confirm?.addEventListener('click', async () => {
    const ownerScope = storage.getActiveOwnerScope();
    if (typeof ownerScope !== 'string' || !ownerScope.trim()) return toast('No on-device space is active.');
    confirm.disabled = true;
    try {
      await storage.clearOwnerData();
      panel.hidden = true;
      button.hidden = false;
      timerState = { status: 'ready', mode: 'focus', durationSeconds: DEFAULT_TIMER_SECONDS, remainingSeconds: DEFAULT_TIMER_SECONDS, elapsedSeconds: 0, endsAt: null, sessionRecorded: false };
      displayFormat = { dateFormat: 'iso', timeFormat: '12' };
      financePeriod = 'month';
      financeReportInitialized = false;
      applyTheme('System');
      const profileName = $('#profile-name'); if (profileName) profileName.textContent = activeAuthUser?.email || 'Student';
      const profileAvatar = $('#profile-avatar'); if (profileAvatar) profileAvatar.textContent = (activeAuthUser?.email?.[0] || 'S').toUpperCase();
      const starter = $('#starter-card'); if (starter) { starter.dataset.dismissed = 'false'; starter.hidden = false; }
      const deviceNotice = $('#device-notice'); if (deviceNotice && !activeAuthUser) { deviceNotice.dataset.dismissed = 'false'; deviceNotice.dataset.authHidden = 'false'; deviceNotice.hidden = false; }
      await renderTasks();
      await updateNotificationDot();
      if (window.location.hash) window.dispatchEvent(new Event('hashchange'));
      setTimerRemaining();
      toast('Data on this device cleared.');
    } catch (error) {
      toast(error.message || 'Could not clear local data.');
    } finally {
      confirm.disabled = false;
    }
  });
}

function setTimerRemaining() {
  const duration = Number(timerState.durationSeconds) > 0 ? Number(timerState.durationSeconds) : DEFAULT_TIMER_SECONDS;
  if (timerState.status === 'running' && timerState.endsAt) {
    timerState.remainingSeconds = Math.max(0, Math.ceil((timerState.endsAt - Date.now()) / 1000));
    timerState.elapsedSeconds = Math.max(0, duration - timerState.remainingSeconds);
    if (!timerState.remainingSeconds) {
      finishStudySession().catch(error => toast(error.message));
      toast('Lovely work. Take a short break.');
    }
  }
  $('#timer').textContent = `${String(Math.floor(timerState.remainingSeconds / 60)).padStart(2, '0')}:${String(timerState.remainingSeconds % 60).padStart(2, '0')}`;
  $('.ring-progress').style.strokeDashoffset = String(490 * (1 - timerState.remainingSeconds / duration));
  const button = $('#timer-button');
  const copy = timerModeCopy();
  const heading = document.querySelector('.focus-panel .panel-heading h3'); if (heading) heading.textContent = copy.heading;
  const badge = $('#timer-badge'); if (badge) badge.textContent = copy.badge;
  const note = document.querySelector('.focus-note'); if (note) note.textContent = copy.note;
  const durationLabel = document.querySelector('.timer-duration-label');
  if (durationLabel?.firstChild) durationLabel.firstChild.textContent = timerState.mode === 'focus' ? 'Focus minutes' : 'Break minutes';
  const durationInput = $('#timer-duration');
  if (durationInput) {
    durationInput.setAttribute('aria-label', timerState.mode === 'focus' ? 'Focus duration in minutes' : 'Break duration in minutes');
    if (document.activeElement !== durationInput && durationInput.dataset.dirty !== 'true') durationInput.value = String(Math.max(1, Math.round(duration / 60)));
  }
  if (timerState.status === 'running') {
    button.innerHTML = 'Pause session <span>Ⅱ</span>'; $('#timer-caption').textContent = copy.running;
  } else if (timerState.status === 'paused') {
    button.innerHTML = `${copy.resume} <span>→</span>`; $('#timer-caption').textContent = copy.paused;
  } else if (timerState.status === 'complete') {
    button.innerHTML = 'Start again <span>→</span>'; $('#timer-caption').textContent = copy.complete;
  } else {
    button.innerHTML = `${copy.start} <span>→</span>`; $('#timer-caption').textContent = copy.ready;
  }
  if (timerState.status === 'running' && !timerInterval) timerInterval = setInterval(setTimerRemaining, 250);
  if (timerState.status !== 'running' && timerInterval) { clearInterval(timerInterval); timerInterval = undefined; }
  if ($('#timer-finish')) $('#timer-finish').hidden = timerState.status !== 'running' && timerState.status !== 'paused';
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

async function finishStudySession() {
  if (timerState.status !== 'running' && timerState.status !== 'paused') return;
  if (timerState.status === 'running' && timerState.remainingSeconds > 0) setTimerRemaining();
  if (timerState.status === 'complete') return;
  const total = Number(timerState.durationSeconds) || DEFAULT_TIMER_SECONDS;
  const elapsed = Math.max(0, Math.floor(timerState.elapsedSeconds || (total - Number(timerState.remainingSeconds || total))));
  const duration = Math.min(total, Math.max(1, elapsed));
  const mode = timerState.mode;
  timerState.status = 'complete'; timerState.endsAt = null; timerState.elapsedSeconds = duration;
  if (mode === 'focus' && duration > 0 && !timerState.sessionRecorded) {
    timerState.sessionRecorded = true;
    await storage.settings.set('focusTimer', timerState);
    await localRepository.studySessions.create({ startedAt: new Date(Date.now() - duration * 1000).toISOString(), duration, courseId: document.querySelector('#session-course')?.value || '', notes: 'Focus session' });
    await renderStudy();
    await renderHomeStudySummary();
    toast(`Nice work — ${formatStudyDuration(duration)} saved. Small steps count.`);
  } else {
    await storage.settings.set('focusTimer', timerState);
    toast(mode === 'focus' ? 'Session finished.' : 'Break finished.');
  }
  setTimerRemaining();
}

function setMenuOpen(open) {
  const sidebar = $('#sidebar');
  const mobile = window.matchMedia('(max-width: 900px)').matches;
  $('#menu-button').setAttribute('aria-expanded', String(open));
  $('#menu-button').setAttribute('aria-label', open ? 'Close navigation' : 'Open navigation');
  sidebar.classList.toggle('open', open);
  sidebar.setAttribute('aria-hidden', String(mobile && !open));
  sidebar.inert = mobile && !open;
  $('#nav-backdrop').hidden = !mobile || !open;
  if (mobile && open) sidebar.querySelector('.nav-item.active')?.focus();
  else if (mobile) $('#menu-button').focus();
}

function setAuthMessage(message, isError = false) {
  const element = $('#auth-message'); element.textContent = message; element.classList.toggle('error', isError);
}

function setAuthBusy(busy) {
  const button = $('#auth-submit'); button.disabled = busy; button.textContent = busy ? 'Please wait…' : (button.dataset.mode === 'register' ? 'Create account' : 'Log in');
}

function showAuthModal() { $('#auth-modal').hidden = false; if (activeAuthUser?.uid) { $('#auth-form').hidden = true; $('#google-login').hidden = true; $('#auth-divider').hidden = true; $('#auth-user').hidden = false; $('#auth-user-email').textContent = activeAuthUser.email || ''; $('#auth-verification-status').textContent = activeAuthUser.emailVerified ? 'Email verified.' : 'Email not verified.'; $('#auth-sync-status').textContent = `Sync: ${syncService.getStatus().state}`; return; } $('#auth-email').focus(); }
function closeAuthModal() { $('#auth-modal').hidden = true; $('#account-button').focus(); }

function setAuthMode(mode) {
  const register = mode === 'register';
  $('#login-tab').classList.toggle('active', !register); $('#register-tab').classList.toggle('active', register);
  $('#login-tab').setAttribute('aria-selected', String(!register)); $('#register-tab').setAttribute('aria-selected', String(register));
  $('#auth-title').textContent = register ? 'Create your account' : 'Welcome back';
  $('#auth-intro').textContent = '';
  const nameLabel = $('#auth-name-label');
  if (nameLabel) nameLabel.hidden = !register;
  $('#auth-submit').dataset.mode = mode; $('#auth-submit').textContent = register ? 'Create account' : 'Log in';
  $('#forgot-password').hidden = register; $('#auth-password').autocomplete = register ? 'new-password' : 'current-password';
  if (register) $('#auth-password').minLength = 8; else $('#auth-password').removeAttribute('minlength');
  const pwHelper = $('#auth-password-helper'); if (pwHelper) pwHelper.textContent = register ? 'Use at least 8 characters.' : 'Enter your password.';
  setAuthMessage('');
}

async function updateAuthProfile(user, authKnown = true) {
  if (activeAuthUser?.uid && user?.uid === activeAuthUser.uid && activeAuthUser.emailVerified && !user.emailVerified) return false;
  if (activeAuthUser?.uid && !user) {
    const current = await authService.getCurrentUser().catch(() => null);
    if (current?.uid === activeAuthUser.uid) return false;
  }
  const transition = ++authProfileTransition;
  const authenticated = Boolean(user);
  const canSync = authenticated && user.emailVerified;
  if (canSync) await syncService.start(user.uid); else await syncService.stop();
  if (transition !== authProfileTransition) return false;
  await storage.setActiveOwnerScope(authenticated ? user.uid : 'local');
  if (transition !== authProfileTransition) return false;
  const deviceNotice = $('#device-notice');
  if (deviceNotice && authKnown) {
    const deviceNoticeDismissed = authenticated ? false : await storage.settings.get('deviceNoticeDismissed').catch(() => false);
    if (transition !== authProfileTransition) return false;
    deviceNotice.dataset.authHidden = authenticated ? 'true' : 'false';
    deviceNotice.dataset.dismissed = deviceNoticeDismissed ? 'true' : 'false';
    deviceNotice.hidden = authenticated || Boolean(deviceNoticeDismissed);
  }
  const [scopedTheme, scopedDateFormat, scopedTimeFormat, scopedFocus] = await Promise.all([storage.settings.get('setting-theme'), storage.settings.get('setting-date-format'), storage.settings.get('setting-time-format'), storage.settings.get('setting-focus-minutes')]);
  displayFormat = { dateFormat: scopedDateFormat || 'iso', timeFormat: scopedTimeFormat || '12' };
  if (Number(scopedFocus) > 0) lastFocusMinutes = Number(scopedFocus);
  if (scopedTheme) applyTheme(scopedTheme);
  await renderTasks();
  if (transition !== authProfileTransition) return false;
  // The router may have rendered the initial route before authentication restored
  // the owner scope. Re-run that route now that reads use the correct namespace.
  if (typeof window !== 'undefined' && window.location.hash) window.dispatchEvent(new Event('hashchange'));
  activeAuthUser = authenticated ? user : null;
  renderPushStatus().catch(() => {}); if (canSync) syncPushReminders();
  const accountIndicator = $('#account-indicator');
  if (accountIndicator) {
    accountIndicator.hidden = !authenticated;
    if (authenticated) {
      $('#account-indicator-name').textContent = user.email || 'Authenticated account';
      $('#account-plan-badge').textContent = 'FREE';
    }
  }
  const savedDisplayName = await storage.settings.get('displayName').catch(() => '');
  const displayName = savedDisplayName || user?.displayName || '';
  $('#profile-status').textContent = authenticated ? (user.emailVerified ? 'Cloud account' : 'Verify your email') : 'On this device only';
  $('#profile-name').textContent = displayName || (authenticated ? (user.email || 'Account') : 'Student');
  $('#profile-avatar').textContent = (displayName?.[0] || (authenticated ? (user.email?.[0] || 'A') : 'S')).toUpperCase();
  const settingsEmail = $('#setting-account-email'); if (settingsEmail) settingsEmail.value = authenticated ? (user.email || '') : '';
  const deletePanel = $('#delete-account-panel'); if (deletePanel) { deletePanel.hidden = !authenticated; const pwLabel = deletePanel.querySelector('label'); if (pwLabel?.firstChild) { const ids = (user?.providerData || []).map(p => p.providerId); pwLabel.firstChild.textContent = (ids.includes('google.com') && !ids.includes('password')) ? 'Leave blank — you will confirm with Google' : 'Confirm with your password'; } }
  $('#account-button').textContent = authenticated ? 'Account' : 'Log in';
  const greetingTitle = $('#greeting-title'); if (greetingTitle?.dataset.greeting) greetingTitle.innerHTML = `${escapeHtml(greetingTitle.dataset.greeting)}${displayName ? `, ${escapeHtml(displayName)}` : ''}<span class="wave">✳</span>`;
  $('#auth-form').hidden = authenticated; $('#google-login').hidden = authenticated; $('#auth-divider').hidden = authenticated; $('#forgot-password').hidden = authenticated || $('#register-tab').classList.contains('active');
  $('.auth-tabs').hidden = authenticated; $('#auth-user').hidden = !authenticated;
  if (authenticated) {
    $('#auth-user-email').textContent = user.email || '';
    $('#auth-provider-status').textContent = `Provider: ${user.providerData?.map(provider => provider.providerId).join(', ') || 'Not reported'}`;
    $('#auth-verification-status').textContent = user.emailVerified ? 'Email verified.' : 'Email not verified.';
    $('#auth-sync-status').textContent = user.emailVerified ? `Sync: ${syncService.getStatus().state}` : 'Sync is paused until you verify your email. Your entries stay on this device.';
    if (user.emailVerified && navigator.onLine) requestSync();
  }
  return true;
}

async function initAuth() {
  await updateAuthProfile(null, false);
  setAuthMode('login');
  $('#profile-button').addEventListener('click', showAuthModal); $('#account-button').addEventListener('click', showAuthModal); $('#auth-close').addEventListener('click', closeAuthModal);
  $('#auth-modal').addEventListener('click', event => { if (event.target === $('#auth-modal')) closeAuthModal(); });
  $('#login-tab').addEventListener('click', () => setAuthMode('login')); $('#register-tab').addEventListener('click', () => setAuthMode('register'));
  $('#auth-form').addEventListener('submit', async event => {
    event.preventDefault(); setAuthBusy(true); setAuthMessage('');
    try { const registering = $('#auth-submit').dataset.mode === 'register'; const method = registering ? authService.register : authService.login; await method.call(authService, $('#auth-email').value.trim(), $('#auth-password').value); const user = await authService.getCurrentUser(); if (!user) throw new Error('Firebase did not establish an authenticated session.'); await updateAuthProfile(user); if (registering && $('#auth-name')?.value.trim()) { await storage.settings.set('displayName', $('#auth-name').value.trim()); await updateAuthProfile(user); } if (activeAuthUser?.uid !== user.uid) throw new Error('Authenticated session could not be applied to this device.'); if (registering) await authService.sendEmailVerification().catch(() => {});
      setAuthMessage(registering ? 'Account created. Verify your email to start syncing.' : (user.emailVerified ? 'Welcome back. Sync is on.' : 'Welcome back. Verify your email to start syncing.')); toast(`${registering ? '✓ Account Created' : '✓ Login Successful'} — ${user.email || 'Account'}`, 'success'); closeAuthModal(); }
    catch (error) { setAuthMessage(authErrorMessage(error), true); }
    finally { setAuthBusy(false); }
  });
  $('#forgot-password').addEventListener('click', async () => { const email = $('#auth-email').value.trim(); if (!email) { setAuthMessage('Enter your email first.', true); return; } try { await authService.sendPasswordReset(email); setAuthMessage('Password reset instructions requested.'); } catch (error) { setAuthMessage('If an account exists for that email, password reset instructions have been requested.'); } });
  $('#google-login').addEventListener('click', async () => { const btn = $('#google-login'); btn.disabled = true; setAuthMessage(''); try { await authService.loginWithGoogle(); const user = await authService.getCurrentUser(); if (!user) throw new Error('Firebase did not establish an authenticated session.'); await updateAuthProfile(user); if (activeAuthUser?.uid !== user.uid) throw new Error('Authenticated session could not be applied to this device.'); setAuthMessage(user.emailVerified ? 'Welcome. Your tasks, assignments, notes, and study progress can now sync across devices.' : 'Welcome. Verify your email to start syncing; entries stay on this device until then.'); toast(`✓ Login Successful — ${user.email || 'Account'}`, 'success'); closeAuthModal(); } catch (error) { setAuthMessage(authErrorMessage(error), true); } finally { btn.disabled = false; } });
  $('#verify-email').addEventListener('click', async () => { if (verificationEmailBusy) return; verificationEmailBusy = true; $('#verify-email').disabled = true; try { await authService.sendEmailVerification(); setAuthMessage('Verification email requested. Check your inbox and spam folder.'); } catch (error) { setAuthMessage(authErrorMessage(error), true); } finally { verificationEmailBusy = false; $('#verify-email').disabled = false; } });
  $('#refresh-verification').addEventListener('click', async () => { if (verificationRefreshBusy) return; verificationRefreshBusy = true; $('#refresh-verification').disabled = true; try { await authService.reloadCurrentUser(); const user = await authService.getCurrentUser(); if (!user) throw new Error('Your session has expired. Please log in again.'); if (!user.emailVerified) { setAuthMessage('Email is still not verified. Check your email, then try again.'); return; } const applied = await updateAuthProfile(user); if (!applied || !activeAuthUser?.uid || activeAuthUser.uid !== user.uid || !activeAuthUser.emailVerified || syncService.ownerUid !== user.uid || storage.getActiveOwnerScope() !== user.uid) throw new Error('Your authenticated session could not be applied. Please try again.'); setAuthMessage('Email verification confirmed. You are now logged in.'); closeAuthModal(); $('#auth-modal').hidden = true; } catch (error) { setAuthMessage(authErrorMessage(error), true); } finally { verificationRefreshBusy = false; $('#refresh-verification').disabled = false; } });
  $('#logout-button').addEventListener('click', async () => { try { await authService.logout(); await updateAuthProfile(null); setAuthMessage('Logged out. You can keep using Student Life on this device.'); } catch (error) { setAuthMessage(authErrorMessage(error), true); } });
  document.addEventListener('keydown', event => { if (event.key === 'Escape' && !$('#auth-modal').hidden) closeAuthModal(); });
  let initialStateResolved = false;
  let resolveInitialState;
  const initialState = new Promise(resolve => { resolveInitialState = resolve; });
  try {
    await authService.onAuthStateChanged(user => updateAuthProfile(user).catch(error => setAuthMessage(error.message || 'Sync session could not be initialized.', true)).finally(() => {
      if (!initialStateResolved) { initialStateResolved = true; resolveInitialState(); }
    }));
    await initialState;
  } catch (error) {
    await updateAuthProfile(null).catch(() => {});
    await syncService.stop();
    setAuthMessage('Cloud authentication is not configured. You can keep using Student Life on this device.');
    if (!initialStateResolved) { initialStateResolved = true; resolveInitialState(); }
  }
}

function updateSyncUi(status) {
  const button = $('#sync-button'); const label = $('#sync-status'); if (!button || !label) return;
  const offline = !navigator.onLine;
  label.textContent = (activeAuthUser && !activeAuthUser.emailVerified) ? 'Verify email to sync' : offline ? 'Offline' : (status.state === 'syncing' ? 'Syncing…' : status.state === 'synced' ? 'Synced' : status.state === 'failed' ? 'Sync error' : status.state === 'pending' ? 'Ready to sync' : 'On this device only');
  const accountSync = $('#auth-sync-status'); if (accountSync) accountSync.textContent = `Sync: ${status.state}`;
  button.disabled = status.ownerUid ? (offline || status.state === 'syncing') : false;
  button.setAttribute('aria-label', status.ownerUid ? 'Sync now' : 'View device-only and sync details');
  button.title = status.ownerUid ? 'Sync now' : 'View device-only and sync details';
}
async function requestSync() {
  if (syncRequestActive || !navigator.onLine || !syncService.ownerUid) return;
  syncRequestActive = true; updateSyncUi({ ...syncService.getStatus(), state: 'syncing' });
  try { await syncService.syncAll(); } catch (error) { const offline = error.code === 'unavailable' || error.code === 'failed-precondition' || /Firestore|backend|offline|network/i.test(error.message || ''); toast(offline ? 'Cloud sync is temporarily unavailable. Your local data is safe.' : (error.message || 'Sync could not complete.')); } finally { syncRequestActive = false; updateSyncUi(syncService.getStatus()); }
}

async function init() {
  window.addEventListener('beforeinstallprompt', event => { event.preventDefault(); deferredInstallPrompt = event; const button = $('#install-app-button'); if (button) button.hidden = false; });
  window.addEventListener('appinstalled', () => { deferredInstallPrompt = null; $('#install-app-button')?.setAttribute('hidden', ''); toast('Student Life installed.'); });
  const now = new Date();
  applyDailyReminder();
  enhanceFormLabels();
  bindClearLocalData();
  $('#today-date').textContent = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' }).format(now);
  $('#long-date').textContent = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric' }).format(now).toUpperCase();
  const hour = now.getHours();
  $('#greeting').textContent = hour < 12 ? 'YOUR SPACE, YOUR PACE' : hour < 18 ? 'A GOOD DAY TO MAKE PROGRESS' : 'WIND DOWN, YOU DID ENOUGH';
  const greetingTitle = $('#greeting-title');
  if (greetingTitle) { greetingTitle.dataset.greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'; greetingTitle.innerHTML = `${greetingTitle.dataset.greeting}<span class="wave">✳</span>`; }
  try {
  await storage.migrateLegacyTasks();
    if (!$('#install-app-button')) { const button = document.createElement('button'); button.id = 'install-app-button'; button.className = 'primary-button'; button.type = 'button'; button.textContent = 'Install for Android'; button.hidden = !deferredInstallPrompt; $('#settings-view')?.querySelector('article.panel')?.append(button); button.addEventListener('click', async () => { if (!deferredInstallPrompt) return toast('Install is available from your browser menu when supported.'); deferredInstallPrompt.prompt(); const choice = await deferredInstallPrompt.userChoice; if (choice.outcome === 'accepted') deferredInstallPrompt = null; button.hidden = true; }); }
    const [initialTheme, initialDateFormat, initialTimeFormat] = await Promise.all([storage.settings.get('setting-theme'), storage.settings.get('setting-date-format'), storage.settings.get('setting-time-format')]);
    displayFormat = { dateFormat: initialDateFormat || 'iso', timeFormat: initialTimeFormat || '12' };
    if (initialTheme) applyTheme(initialTheme); else applyTheme('System');
    const savedTimer = await storage.settings.get('focusTimer');
    if (savedTimer && ['ready', 'running', 'paused', 'complete'].includes(savedTimer.status) && Number.isFinite(savedTimer.remainingSeconds)) timerState = { ...timerState, ...savedTimer };
    if (timerState.status === 'running') setTimerRemaining(); else setTimerRemaining();
    const [starterDismissed, deviceNoticeDismissed, displayName] = await Promise.all([storage.settings.get('starterDismissed'), storage.settings.get('deviceNoticeDismissed'), storage.settings.get('displayName')]);
    if (starterDismissed && $('#starter-card')) { $('#starter-card').dataset.dismissed = 'true'; $('#starter-card').hidden = true; }
    if (deviceNoticeDismissed && $('#device-notice')) { $('#device-notice').dataset.dismissed = 'true'; $('#device-notice').hidden = true; }
    if (displayName && greetingTitle?.dataset.greeting) greetingTitle.innerHTML = `${escapeHtml(greetingTitle.dataset.greeting)}, ${escapeHtml(displayName)}<span class="wave">✳</span>`;
    await renderTasks();
    await updateNotificationDot();
  } catch (error) { toast(`Could not open your data on this device: ${error.message}`); }

  const timerPanel = document.querySelector('.focus-panel');
  const studyView = $('#study-view');
  const studyHeading = studyView?.querySelector('.section-heading');
  if (timerPanel && studyHeading && timerPanel.parentElement !== studyView) studyHeading.after(timerPanel);
  if (timerPanel && !$('#timer-duration')) {
    const durationLabel = document.createElement('label'); durationLabel.className = 'timer-duration-label'; durationLabel.textContent = 'Focus minutes';
    const durationInput = document.createElement('input'); durationInput.id = 'timer-duration'; durationInput.type = 'number'; durationInput.min = '1'; durationInput.max = '240'; durationInput.step = '1'; durationInput.value = String(Math.round((timerState.durationSeconds || DEFAULT_TIMER_SECONDS) / 60)); durationInput.setAttribute('aria-label', timerState.mode === 'focus' ? 'Focus duration in minutes' : 'Break duration in minutes'); durationInput.addEventListener('input', () => { durationInput.dataset.dirty = 'true'; if (timerState.mode === 'focus') lastFocusMinutes = Math.min(240, Math.max(1, Number(durationInput.value) || lastFocusMinutes)); });
    durationLabel.append(durationInput); timerPanel.querySelector('.timer-mode-label')?.after(durationLabel);
    const finishButton = document.createElement('button'); finishButton.id = 'timer-finish'; finishButton.className = 'timer-reset'; finishButton.type = 'button'; finishButton.textContent = 'Finish session'; finishButton.hidden = true; timerPanel.querySelector('#timer-reset')?.before(finishButton);
    durationInput.addEventListener('change', () => { if (timerState.status !== 'ready' && timerState.status !== 'complete') return; const minutes = Math.min(240, Math.max(1, Number(durationInput.value) || 25)); durationInput.value = String(minutes); timerState.durationSeconds = minutes * 60; timerState.remainingSeconds = timerState.durationSeconds; timerState.elapsedSeconds = 0; storage.settings.set('focusTimer', timerState).catch(error => toast(error.message)); if (timerState.mode === 'focus') { lastFocusMinutes = minutes; delete durationInput.dataset.dirty; storage.settings.set('setting-focus-minutes', minutes).catch(error => toast(error.message)); } setTimerRemaining(); });
    finishButton.addEventListener('click', () => finishStudySession().catch(error => toast(error.message)));
  }
  if (!$('#calendar-view')) {
    const calendarNav = document.createElement('a'); calendarNav.className = 'nav-item'; calendarNav.href = '#calendar'; calendarNav.dataset.page = 'calendar'; calendarNav.innerHTML = '<span class="nav-icon">◫</span>Calendar'; document.querySelector('.primary-nav')?.insertBefore(calendarNav, document.querySelector('[data-page="notifications"]'));
    const calendar = document.createElement('section'); calendar.id = 'calendar-view'; calendar.className = 'calendar-view'; calendar.hidden = true; calendar.innerHTML = '<div class="section-heading"><div><p class="eyebrow">CALENDAR</p><h2>Calendar</h2></div></div><article class="panel"><h3 id="calendar-form-heading">Add an event</h3><form id="calendar-form" class="academic-form"><input id="calendar-title" required maxlength="200" placeholder="e.g. Biology class" aria-label="Event title"><textarea id="calendar-description" maxlength="1000" placeholder="Anything to remember?" aria-label="Description (optional)"></textarea><select id="calendar-type" aria-label="Event type"><option>Class</option><option>Study block</option><option>Exam</option><option>Deadline</option><option value="Assignment Deadline">Assignment deadline</option><option>Personal</option><option>Other</option></select><input id="calendar-start" required type="datetime-local" aria-label="Start date and time"><input id="calendar-end" type="datetime-local" aria-label="End date and time (optional)"><label><input id="calendar-reminder" type="checkbox"> Remind me</label><button class="primary-button" id="calendar-submit" type="submit">Add event</button><button id="calendar-cancel" class="text-button" type="button" hidden>Cancel edit</button></form></article><div class="calendar-grid"><article class="panel"><h3>Daily agenda</h3><input id="calendar-date" type="date" aria-label="Agenda date"><ul id="calendar-agenda" class="academic-list"></ul></article><article class="panel calendar-overview"><h3>Month view</h3><div id="calendar-month-grid" class="calendar-month-grid" aria-label="Month calendar"></div><ul id="calendar-month-list" class="academic-list"></ul><h3>Week view</h3><div id="calendar-week-grid" class="calendar-week-grid" aria-label="Week calendar"></div><ul id="calendar-week-list" class="academic-list"></ul></article></div>'; $('#app-content')?.append(calendar); enhanceFormLabels(calendar);
    $('#calendar-form').addEventListener('submit', async event => { event.preventDefault(); const data = { title: $('#calendar-title').value.trim(), description: $('#calendar-description').value.trim(), eventType: $('#calendar-type').value, start: $('#calendar-start').value, end: $('#calendar-end').value || null, reminder: $('#calendar-reminder').checked }; if (!data.title || !data.start) return toast('Event title and start time are required.'); if (data.end && data.end <= data.start) return toast('End time must be after the start time.'); try { const id = event.target.dataset.editingId || crypto.randomUUID(); if (event.target.dataset.editingId) await localRepository.calendarEvents.update(id, data); else await localRepository.calendarEvents.create({ ...data, id }); const reminders = await localRepository.reminders.list(); const reminderId = `calendar-${id}`; const reminderDate = data.start.slice(0, 10); const reminderTime = data.start.slice(11, 16) || '09:00'; const existingReminder = reminders.find(item => item.id === reminderId); if (data.reminder && existingReminder) await localRepository.reminders.update(reminderId, { title: data.title, date: reminderDate, time: reminderTime, repeat: 'Once', type: 'Calendar event', relatedRecordId: id, eventKey: reminderId }); else if (data.reminder) await localRepository.reminders.create({ id: reminderId, title: data.title, date: reminderDate, time: reminderTime, repeat: 'Once', type: 'Calendar event', relatedRecordId: id, eventKey: reminderId }); if (!data.reminder && existingReminder) await localRepository.reminders.remove(reminderId); const linkedNotifications = (await localRepository.notifications.list()).filter(item => !item.dismissedAt && !item.dismissed && (item.sourceId === id || item.relatedRecordId === id || String(item.eventKey || '').includes(`:${id}:`))); for (const item of linkedNotifications) await localRepository.notifications.remove(item.id); event.target.reset(); delete event.target.dataset.editingId; $('#calendar-cancel').hidden = true; $('#calendar-submit').textContent = 'Add event'; $('#calendar-form-heading').textContent = 'Add an event'; await runAutomation(); await renderCalendar(); await renderTasks(); await updateNotificationDot(); toast('Event saved.'); } catch (error) { toast(error.message || 'Could not save event.'); } });
    $('#calendar-cancel').addEventListener('click', () => { $('#calendar-form').reset(); delete $('#calendar-form').dataset.editingId; $('#calendar-cancel').hidden = true; $('#calendar-submit').textContent = 'Add event'; $('#calendar-form-heading').textContent = 'Add an event'; });
    $('#calendar-date').addEventListener('change', () => renderCalendar().catch(error => toast(error.message)));
    $('#calendar-view').addEventListener('click', async event => {
      const academicLink = event.target.closest('[data-assignment-id]');
      if (academicLink) {
        const assignmentId = academicLink.dataset.assignmentId;
        setTimeout(async () => {
          await renderAcademic().catch(() => {});
          const row = document.querySelector(`#assignment-list li[data-id="${CSS.escape(assignmentId)}"]`);
          if (row) { row.scrollIntoView({ behavior: 'smooth', block: 'center' }); row.classList.add('assignment-highlight'); setTimeout(() => row.classList.remove('assignment-highlight'), 2600); }
        }, 60);
        return;
      }
      const button = event.target.closest('.calendar-edit, .calendar-delete');
      if (!button) return;
      const id = button.dataset.eventId || button.closest('li')?.dataset.id;
      if (!id || id.startsWith('assignment-')) return;
      const item = (await localRepository.calendarEvents.list()).find(record => record.id === id);
      if (!item) { toast('That event is no longer available.'); await renderCalendar(); return; }
      if (button.matches('.calendar-delete')) {
        if (!confirmDelete(button, `event “${item.title}”`)) return;
        const eventSnapshot = snapshotForRestore(item);
        const linkedReminders = (await localRepository.reminders.list()).filter(entry => entry.id === `calendar-${item.id}` || entry.relatedRecordId === item.id).map(snapshotForRestore);
        await localRepository.calendarEvents.remove(item.id);
        for (const reminder of (await localRepository.reminders.list()).filter(entry => entry.id === `calendar-${item.id}` || entry.relatedRecordId === item.id)) await localRepository.reminders.remove(reminder.id);
        const notifications = await localRepository.notifications.list();
        for (const notification of notifications.filter(entry => !entry.dismissedAt && !entry.dismissed && (entry.sourceId === item.id || entry.relatedRecordId === item.id || String(entry.eventKey || '').includes(`:${item.id}:`)))) await localRepository.notifications.remove(notification.id);
        if ($('#calendar-form').dataset.editingId === item.id) $('#calendar-cancel').click();
        await runAutomation();
        await renderCalendar();
        await renderTasks();
        await updateNotificationDot();
        undoableDelete('Event deleted.', async () => {
          const restored = await localRepository.calendarEvents.create(eventSnapshot);
          for (const reminder of linkedReminders) await localRepository.reminders.create({ ...reminder, id: `calendar-${restored.id}`, relatedRecordId: restored.id });
          await runAutomation(); await renderCalendar(); await renderTasks(); await updateNotificationDot();
          toast('Event restored.', 'success');
        });
        return;
      }
      $('#calendar-title').value = item.title || '';
      $('#calendar-description').value = item.description || '';
      $('#calendar-type').value = [...$('#calendar-type').options].some(option => option.value === item.eventType) ? item.eventType : 'Personal';
      $('#calendar-start').value = toLocalDateTimeInput(item.start);
      $('#calendar-end').value = item.end ? toLocalDateTimeInput(item.end) : '';
      $('#calendar-reminder').checked = Boolean(item.reminder);
      $('#calendar-form').dataset.editingId = item.id;
      $('#calendar-cancel').hidden = false;
      $('#calendar-submit').textContent = 'Update event';
      $('#calendar-form-heading').textContent = 'Edit event';
      $('#calendar-form').scrollIntoView({ behavior: 'smooth', block: 'start' });
      $('#calendar-title').focus({ preventScroll: true });
    });
    window.addEventListener('calendar-route', () => renderCalendar().catch(error => toast(error.message)));
  }
  initRouter(page => { if(page==='settings') renderSettings().catch(error=>toast(error.message)); else $("#settings-view").hidden=true; if (page === 'notifications') { runAutomation().then(() => renderNotifications()).catch(error => toast(error.message)); } else $("#notifications-view").hidden = true;  if (page === 'career') renderCareer().catch(error => toast(error.message)); else $("#career-view").hidden = true; if (page === 'academic') renderAcademic().catch(error => toast(error.message)); else $('#academic-view').hidden = true; if (page === 'study') renderStudy().catch(error => toast(error.message)); else $('#study-view').hidden = true; if (page === 'notes') renderKnowledge().catch(error => toast(error.message)); else $('#knowledge-view').hidden = true; if (page === 'finance') renderFinance().catch(error => toast(error.message)); else { $('#finance-view').hidden = true; $('#finance-report').classList.remove('finance-visible'); } if (page === 'goals') renderGoals().catch(error => toast(error.message)); else $('#goals-view').hidden = true; });
  const desktopNav = window.matchMedia('(min-width: 901px)');
  const syncDesktopNav = () => {
    if (desktopNav.matches) { $('#sidebar').classList.remove('open'); $('#sidebar').removeAttribute('aria-hidden'); $('#sidebar').inert = false; $('#nav-backdrop').hidden = true; $('#menu-button').setAttribute('aria-expanded', 'false'); $('#menu-button').setAttribute('aria-label', 'Open navigation'); }
    else if ($('#menu-button').getAttribute('aria-expanded') !== 'true') { $('#sidebar').classList.remove('open'); $('#sidebar').setAttribute('aria-hidden', 'true'); $('#sidebar').inert = true; $('#nav-backdrop').hidden = true; }
  };
  desktopNav.addEventListener('change', syncDesktopNav);
  syncDesktopNav();
  const authInit = initAuth().catch(error => setAuthMessage(error.message || 'Authentication is unavailable. You can keep using Student Life on this device.', true));
  await Promise.race([authInit, new Promise(resolve => setTimeout(resolve, 8000))]);
  if (!$('#session-course')) { const select = document.createElement('select'); select.id = 'session-course'; select.setAttribute('aria-label', 'Course for study session'); select.innerHTML = '<option value="">General study</option>'; document.querySelector('.focus-panel .panel-heading')?.append(select); enhanceFormLabels(document.querySelector('.focus-panel')); await refreshSessionCourses(''); }
  syncService.onStatusChanged(updateSyncUi); updateSyncUi(syncService.getStatus());
  browserNotificationService.start();
  $('#delete-account-button')?.addEventListener('click', async () => {
    const password = $('#delete-account-password')?.value || '';
    if (!activeAuthUser) return toast('Log in first to delete your account.');
    const providerIds = (activeAuthUser.providerData || []).map(p => p.providerId);
    const googleOnly = providerIds.includes('google.com') && !providerIds.includes('password');
    if (!password && !googleOnly) return toast('Enter your password to confirm account deletion.');
    if (!window.confirm('Permanently delete your account, all cloud data, and data on this device for this account? This cannot be undone.')) return;
    const button = $('#delete-account-button'); button.disabled = true;
    try {
      await authService.reauthenticate(password);
      await pushService.clearServer().catch(() => {}); // delete push record too
      await syncService.stop();
      await firestoreAdapter.deleteAllForCurrentUser();
      await authService.deleteCurrentUser();
      await storage.clearOwnerData();
      await storage.setActiveOwnerScope('local');
      activeAuthUser = null;
      await updateAuthProfile(null);
      toast('Account and cloud data deleted.', 'success');
    } catch (error) { toast(authErrorMessage(error)); }
    finally { button.disabled = false; const pw = $('#delete-account-password'); if (pw) pw.value = ''; }
  });
  $('#sync-button').addEventListener('click', async () => {
    if (syncService.ownerUid) { requestSync(); return; }
    const notice = $('#device-notice');
    if (!notice) return;
    notice.dataset.authHidden = 'false';
    notice.dataset.dismissed = 'false';
    notice.hidden = false;
    await storage.settings.set('deviceNoticeDismissed', false).catch(() => {});
    if (window.location.hash && window.location.hash !== '#home') window.location.hash = '#home';
    requestAnimationFrame(() => notice.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  });
  window.addEventListener('online', () => { updateSyncUi(syncService.getStatus()); requestSync(); });
  window.addEventListener('offline', () => updateSyncUi(syncService.getStatus()));
  ['#quick-add', '#task-add', '#empty-add'].forEach(selector => $(selector).addEventListener('click', () => addTask().catch(error => toast(error.message))));
  $('#task-cancel')?.addEventListener('click', async () => { const form = $('#task-form'); form.reset(); delete form.dataset.editingId; form.hidden = true; const heading = form.querySelector('h4'); if (heading) heading.textContent = 'Add a task'; const submit = form.querySelector('button[type="submit"]'); if (submit) submit.textContent = 'Add task'; await renderTasks(); });
  $('#starter-dismiss')?.addEventListener('click', async () => { $('#starter-card').dataset.dismissed = 'true'; $('#starter-card').hidden = true; await storage.settings.set('starterDismissed', true); });
  $('#device-notice-dismiss')?.addEventListener('click', async () => { $('#device-notice').dataset.dismissed = 'true'; $('#device-notice').hidden = true; await storage.settings.set('deviceNoticeDismissed', true); });
  $('#device-export-backup')?.addEventListener('click', () => $('#export-backup')?.click());
  $('#auth-export-backup')?.addEventListener('click', () => $('#export-backup')?.click());
  document.querySelectorAll('[data-jump]').forEach(button => button.addEventListener('click', () => { const target = document.getElementById(button.dataset.jump); if (!target) return; const body = target.querySelector('.panel-body'); const toggle = target.querySelector('.panel-toggle'); if (body && body.hidden) { body.hidden = false; toggle?.setAttribute('aria-expanded', 'true'); } target.scrollIntoView({ behavior: 'smooth', block: 'start' }); }));
  setupCareerPanels();
  setupDeviceNoticeDetails();
  ['daily-study-goal','weekly-study-goal','setting-daily-study-goal','setting-weekly-study-goal'].forEach(id => document.getElementById(id)?.addEventListener('input', event => { event.target.dataset.dirty = 'true'; }));
  $('#study-session-list')?.addEventListener('click', async event => { if (!event.target.matches('.study-session-delete')) return; const id = event.target.closest('li')?.dataset.id; if (!id || !confirmDelete(event.target, 'this study session')) return; await localRepository.studySessions.remove(id); await renderStudy(); await renderTasks(); toast('Study session deleted.'); });
  $('#task-form').addEventListener('submit', async event => { event.preventDefault(); const title = $('#task-title-input').value.trim(); if (!title) return; try { const editingId = event.target.dataset.editingId; if (editingId) await localRepository.tasks.update(editingId, { title }); else await localRepository.tasks.create({ id: crypto.randomUUID(), title, done: false, createdAt: new Date().toISOString() }); event.target.reset(); delete event.target.dataset.editingId; event.target.hidden = true; const heading = event.target.querySelector('h4'); if (heading) heading.textContent = 'Add a task'; const submit = event.target.querySelector('button[type="submit"]'); if (submit) submit.textContent = 'Add task'; await renderTasks(); toast(editingId ? 'Task updated' : 'Task added to your day'); } catch (error) { toast(error.message || 'Could not save task.'); } });
  $('#notifications-button').addEventListener('click', () => { location.hash = '#notifications'; });
  $('#view-all').addEventListener('click', () => { location.hash = '#academic'; });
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
      const form = $('#task-form');
      form.dataset.editingId = task.id;
      form.hidden = false;
      const empty = $('.empty-state'); if (empty) empty.hidden = true;
      const heading = form.querySelector('h4'); if (heading) heading.textContent = 'Edit task';
      const submit = form.querySelector('button[type="submit"]'); if (submit) submit.textContent = 'Update task';
      $('#task-title-input').value = task.title;
      form.scrollIntoView({ behavior: 'smooth', block: 'center' });
      $('#task-title-input').focus();
      $('#task-title-input').select();
      return;
    }
    if (!event.target.matches('.task-delete')) return;
    if (!confirmDelete(event.target, 'this task')) return;
    const taskId = event.target.closest('.task-item').dataset.id;
    const taskSnapshot = snapshotForRestore((await storage.tasks.list()).find(task => task.id === taskId));
    await localRepository.tasks.remove(taskId); await renderTasks();
    undoableDelete('Task deleted.', async () => { await localRepository.tasks.create(taskSnapshot); await renderTasks(); toast('Task restored.', 'success'); });
  });
  const resetCourseForm = () => { const form = $('#course-form'); form.reset(); delete form.dataset.editingId; $('#course-color').value = '#6858d8'; const submit = form.querySelector('button[type="submit"]'); if (submit) submit.textContent = 'Add course'; const cancel = $('#course-cancel'); if (cancel) cancel.hidden = true; };
  $('#course-cancel')?.addEventListener('click', resetCourseForm);
  $('#course-form').addEventListener('submit', async event => { event.preventDefault(); const name = $('#course-name').value.trim(); if (!name) return; const data = { name, code: $('#course-code').value.trim(), instructor: $('#course-instructor').value.trim(), term: $('#course-term').value.trim(), color: $('#course-color').value }; try { const editingId = event.target.dataset.editingId; if (editingId) await localRepository.courses.update(editingId, data); else await localRepository.courses.create(data); resetCourseForm(); await renderAcademic(); await refreshSessionCourses(); await renderTasks(); toast(editingId ? 'Course updated' : 'Course added'); } catch (error) { toast(error.message || 'Could not save course.'); } });
  $('#course-list').addEventListener('click', async event => { const id = event.target.closest('li')?.dataset.id; if (!id) return; const course = (await localRepository.courses.list()).find(item => item.id === id); if (!course) return; if (event.target.matches('.academic-edit-course')) { const form = $('#course-form'); form.dataset.editingId = id; $('#course-name').value = course.name || ''; $('#course-code').value = course.code || ''; $('#course-instructor').value = course.instructor || ''; $('#course-term').value = course.term || ''; $('#course-color').value = course.color || '#6858d8'; const submit = form.querySelector('button[type="submit"]'); if (submit) submit.textContent = 'Update course'; const cancel = $('#course-cancel'); if (cancel) cancel.hidden = false; form.scrollIntoView({ behavior: 'smooth', block: 'center' }); $('#course-name').focus(); $('#course-name').select(); return; } if (event.target.matches('.academic-archive')) { await localRepository.courses.update(id, { archived: !course.archived }); await renderAcademic(); await refreshSessionCourses(); await renderTasks(); return; }
    if (event.target.matches('.academic-delete-course')) { if (!confirmDelete(event.target, `course “${course.name}”`)) return; const [assignments, sessions] = await Promise.all([localRepository.assignments.list(), localRepository.studySessions.list()]); await Promise.all([...assignments.filter(item => item.courseId === id).map(item => localRepository.assignments.update(item.id, { courseId: '' })), ...sessions.filter(item => item.courseId === id).map(item => localRepository.studySessions.update(item.id, { courseId: '' }))]); await localRepository.courses.remove(id); await renderAcademic(); await refreshSessionCourses(); await renderTasks(); toast('Course deleted. Linked assignments and sessions were kept.'); } });
  $('#assignment-form').addEventListener('submit', async event => { event.preventDefault(); const title = $('#assignment-title').value.trim(); if (!title) return toast('Assignment title is required.'); const data = { title, courseId: $('#assignment-course').value, deadline: $('#assignment-deadline').value ? localDateTimeInputToIso($('#assignment-deadline').value) : null, priority: $('#assignment-priority').value, workload: Number($('#assignment-workload').value) || 0, status: $('#assignment-status').value, notes: $('#assignment-notes').value.trim() }; if (!data.courseId) data.courseId = ''; const editing = event.target.dataset.editingId; try { if (editing) await localRepository.assignments.update(editing, data); else await localRepository.assignments.create(data); event.target.reset(); delete event.target.dataset.editingId; $('#assignment-submit').textContent = 'Add assignment'; $('#assignment-cancel').hidden = true; await runAutomation(); await renderAcademic(); await renderTasks(); await updateNotificationDot(); syncPushReminders(); } catch (error) { toast(error.message || 'Could not save assignment.'); } });
  $('#assignment-cancel').addEventListener('click', () => { $('#assignment-form').reset(); delete $('#assignment-form').dataset.editingId; $('#assignment-submit').textContent = 'Add assignment'; $('#assignment-cancel').hidden = true; });
  $('#assignment-filter-status').addEventListener('change', () => renderAcademic().catch(error => toast(error.message)));
  const transactionNote = $('#transaction-note');
  if (transactionNote) {
    transactionNote.placeholder = 'Anything to remember?';
    transactionNote.setAttribute('aria-label', 'Transaction notes');
    if (!transactionNote.closest('label')) {
      const noteLabel = document.createElement('label');
      noteLabel.className = 'finance-note-field';
      noteLabel.textContent = 'Notes (optional)';
      transactionNote.parentNode.insertBefore(noteLabel, transactionNote);
      noteLabel.append(transactionNote);
    }
  }
  $('#study-goal-form').addEventListener('submit', async event => { event.preventDefault(); const daily = Math.min(1440, Math.max(1, Number($('#daily-study-goal').value) || 60)); const weekly = Math.min(10080, Math.max(1, Number($('#weekly-study-goal').value) || 300)); await storage.settings.set('dailyStudyGoalMinutes', daily); await storage.settings.set('weeklyStudyGoalMinutes', weekly); document.querySelectorAll('#daily-study-goal,#weekly-study-goal,#setting-daily-study-goal,#setting-weekly-study-goal').forEach(input => delete input.dataset.dirty); syncStudyGoalInputs({ daily, weekly }); await renderStudy(); await renderHomeStudySummary(); toast('Study goals saved'); });
  $('#transaction-form').addEventListener('submit', async event => { event.preventDefault(); try { const amount = Number($('#transaction-amount').value); if (!Number.isFinite(amount) || amount <= 0) throw new Error('Enter a positive amount.'); const data = { title: $('#transaction-title').value.trim(), amount, type: $('#transaction-type').value, category: $('#transaction-category').value.trim(), date: $('#transaction-date').value, paymentMethod: $('#transaction-payment').value.trim(), note: $('#transaction-note').value.trim() }; if (!data.title || !data.category || !data.date) throw new Error('Title, category, and date are required.'); const id = event.target.dataset.editingId; if (id) await localRepository.transactions.update(id, data); else await localRepository.transactions.create(data); delete event.target.dataset.editingId; event.target.reset(); $('#transaction-date').value = dayKey(); $('#transaction-submit').textContent = 'Add entry'; $('#transaction-cancel').hidden = true; await renderFinance(); } catch (error) { toast(error.message); } });
  $('#transaction-search').addEventListener('input', () => renderFinance().catch(error => toast(error.message)));
  ['#report-from', '#report-to'].forEach(selector => $(selector).addEventListener('change', () => { financePeriod = 'custom'; financeReportInitialized = true; renderFinance().catch(error => toast(error.message)); }));
  document.querySelectorAll('[data-finance-period]').forEach(button => button.addEventListener('click', () => { financePeriod = button.dataset.financePeriod; financeReportInitialized = true; const now = new Date(); let from = ''; let to = ''; if (financePeriod === 'today') { from = dayKey(now); to = from; } else if (financePeriod === 'week') { const start = new Date(now); start.setDate(now.getDate() - now.getDay()); const end = new Date(start); end.setDate(start.getDate() + 6); from = dayKey(start); to = dayKey(end); } else if (financePeriod === 'month') { from = dayKey(new Date(now.getFullYear(), now.getMonth(), 1)); to = dayKey(new Date(now.getFullYear(), now.getMonth() + 1, 0)); } $('#report-from').value = from; $('#report-to').value = to; renderFinance().catch(error => toast(error.message)); }));
  $('#transaction-cancel').addEventListener('click', () => { $('#transaction-form').reset(); delete $('#transaction-form').dataset.editingId; $('#transaction-submit').textContent = 'Add entry'; $('#transaction-cancel').hidden = true; });
  $('#transaction-list').addEventListener('click', async event => { const row = event.target.closest('li'); if (!row) return; const item = (await localRepository.transactions.list()).find(record => record.id === row.dataset.id); if (!item) return; if (event.target.matches('.finance-delete')) { if (!confirmDelete(event.target, `entry “${item.title}”`)) return; const snapshot = snapshotForRestore(item); await localRepository.transactions.remove(item.id); await renderFinance(); undoableDelete('Entry deleted.', async () => { await localRepository.transactions.create(snapshot); await renderFinance(); toast('Entry restored.', 'success'); }); return; } if (event.target.matches('.finance-edit')) { const form = $('#transaction-form'); form.dataset.editingId = item.id; $('#transaction-title').value = item.title || ''; $('#transaction-amount').value = item.amount || ''; $('#transaction-type').value = item.type || 'Expense'; $('#transaction-category').value = item.category || ''; $('#transaction-date').value = item.date || ''; $('#transaction-payment').value = item.paymentMethod || ''; $('#transaction-note').value = item.note || ''; $('#transaction-submit').textContent = 'Update entry'; $('#transaction-cancel').hidden = false; $('#transaction-title').focus(); } await renderFinance(); });
  $('#budget-form').addEventListener('submit', async event => { event.preventDefault(); const data = { category: $('#budget-category').value.trim(), month: $('#budget-month').value, limit: Number($('#budget-limit').value) }; if (!data.category || !data.month || !Number.isFinite(data.limit) || data.limit <= 0) return toast('Enter a valid category, month, and positive limit.'); const editing = event.target.dataset.editingId; if (editing) await localRepository.budgets.update(editing, data); else await localRepository.budgets.create(data); event.target.reset(); delete event.target.dataset.editingId; $('#budget-submit').textContent = 'Add budget'; await renderFinance(); });
  $('#budget-list').addEventListener('click', async event => { const row = event.target.closest('li'); if (!row) return; const item = (await localRepository.budgets.list()).find(record => record.id === row.dataset.id); if (!item) return; if (event.target.matches('.finance-delete-budget')) { if (!confirmDelete(event.target, `the ${item.category} budget for ${formatMonth(item.month)}`)) return; await localRepository.budgets.remove(item.id); if ($('#budget-form').dataset.editingId === item.id) { $('#budget-form').reset(); delete $('#budget-form').dataset.editingId; $('#budget-submit').textContent = 'Add budget'; } await renderFinance(); toast('Budget deleted'); return; } if (!event.target.matches('.finance-edit-budget')) return; $('#budget-category').value = item.category; $('#budget-month').value = item.month; $('#budget-limit').value = item.limit; $('#budget-form').dataset.editingId = item.id; $('#budget-submit').textContent = 'Update budget'; $('#budget-category').focus(); });
  $('#savings-form').addEventListener('submit', async event => { event.preventDefault(); const target = Number($('#savings-target').value); const current = Number($('#savings-current').value); if (!$('#savings-title').value.trim() || !Number.isFinite(target) || target <= 0 || !Number.isFinite(current) || current < 0 || current > target) return toast('Enter valid savings amounts.'); const data = { title: $('#savings-title').value.trim(), targetAmount: target, currentAmount: current, deadline: $('#savings-deadline').value, note: $('#savings-note').value.trim() }; const editing = event.target.dataset.editingId; if (editing) await localRepository.savingsGoals.update(editing, data); else await localRepository.savingsGoals.create(data); event.target.reset(); delete event.target.dataset.editingId; $('#savings-submit').textContent = 'Add savings goal'; await renderFinance(); });
  $('#savings-list').addEventListener('click', async event => { const row = event.target.closest('li'); if (!row) return; const item = (await localRepository.savingsGoals.list()).find(record => record.id === row.dataset.id); if (!item) return; if (event.target.matches('.finance-delete-goal')) { if (!confirmDelete(event.target, `savings goal “${item.title}”`)) return; await localRepository.savingsGoals.remove(item.id); toast('Savings goal deleted.'); } if (event.target.matches('.finance-edit-goal')) { $('#savings-title').value = item.title; $('#savings-target').value = item.targetAmount; $('#savings-current').value = item.currentAmount; $('#savings-deadline').value = item.deadline || ''; $('#savings-note').value = item.note || ''; $('#savings-form').dataset.editingId = item.id; $('#savings-submit').textContent = 'Update savings goal'; $('#savings-title').focus(); } await renderFinance(); });
  $('#general-goal-form').addEventListener('submit', async event => { event.preventDefault(); const progress = Number($('#general-goal-progress').value); if (!Number.isInteger(progress) || progress < 0 || progress > 100) return toast('Progress must be between 0 and 100.'); const data = { title: $('#general-goal-title').value.trim(), description: $('#general-goal-description').value.trim(), category: $('#general-goal-category').value, targetDate: $('#general-goal-date').value, priority: $('#general-goal-priority').value, status: $('#general-goal-status').value, progress }; if (!data.title) return toast('Enter a goal title.'); const id = event.target.dataset.editingId; if (id) await localRepository.generalGoals.update(id, data); else await localRepository.generalGoals.create(data); event.target.reset(); delete event.target.dataset.editingId; event.target.querySelector('button[type="submit"]').textContent = 'Add goal'; await renderGoals(); await renderTasks(); });
  $('#general-goal-filter-status').insertAdjacentHTML('beforeend', '<option>Archived</option><option>Overdue</option>'); ['#general-goal-filter-category', '#general-goal-filter-status'].forEach(selector => $(selector).addEventListener('change', () => renderGoals().catch(error => toast(error.message))));
  $('#general-goal-list').addEventListener('click', async event => { const row = event.target.closest('li'); if (!row) return; const item = (await localRepository.generalGoals.list()).find(g => g.id === row.dataset.id); if (!item) return; if (event.target.matches('.goal-delete')) { if (!confirmDelete(event.target, `goal “${item.title}”`)) return; await localRepository.generalGoals.remove(item.id); } if (event.target.matches('.goal-archive')) await localRepository.generalGoals.update(item.id, { archived: !item.archived }); if (event.target.matches('.goal-complete')) await localRepository.generalGoals.update(item.id, { status: 'Completed', progress: 100 }); if (event.target.matches('.goal-edit')) { $('#general-goal-title').value = item.title; $('#general-goal-description').value = item.description || ''; $('#general-goal-category').value = item.category; $('#general-goal-date').value = item.targetDate || ''; $('#general-goal-priority').value = item.priority || 'Medium'; $('#general-goal-status').value = item.status || 'Not Started'; $('#general-goal-progress').value = item.progress || 0; $('#general-goal-form').dataset.editingId = item.id; $('#general-goal-form button[type="submit"]').textContent = 'Update goal'; $('#general-goal-title').focus(); } await renderGoals(); await renderTasks(); });
  $('#habit-history-date').value = dayKey(); $('#habit-form').noValidate = true; if (!$('#habit-start').value) $('#habit-start').value = dayKey(); $('#habit-start').addEventListener('change', () => { $('#habit-start-error').hidden = Boolean($('#habit-start').value); }); $('#habit-history-date').addEventListener('change', () => renderGoals().catch(error => toast(error.message))); $('#habit-history-today').addEventListener('click', () => { $('#habit-history-date').value = dayKey(); renderGoals().catch(error => toast(error.message)); });
  $('#habit-form').addEventListener('submit', async event => { event.preventDefault(); const data = { title: $('#habit-title').value.trim(), description: $('#habit-description').value.trim(), category: $('#habit-category').value.trim(), frequency: $('#habit-frequency').value, selectedDays: $('#habit-days').value.split(',').map(day => day.trim()).filter(Boolean), startDate: $('#habit-start').value, targetPerWeek: Number($('#habit-target').value) || null }; if (!data.startDate) { $('#habit-start-error').hidden = false; $('#habit-start').focus(); return toast('Choose a start date for this habit.'); } if (!data.title) return toast('Enter a habit title.'); const id = event.target.dataset.editingId; if (id) { const current = (await localRepository.habits.list()).find(h => h.id === id); await localRepository.habits.update(id, { ...data, checkIns: current?.checkIns || [] }); delete event.target.dataset.editingId; } else await localRepository.habits.create({ ...data, checkIns: [] }); event.target.reset(); $('#habit-start').value = dayKey(); $('#habit-start-error').hidden = true; event.target.querySelector('button[type="submit"]').textContent = 'Add habit'; await renderGoals(); await renderTasks(); });
  $('#habit-list').addEventListener('click', async event => { const row = event.target.closest('li'); if (!row) return; const item = (await localRepository.habits.list()).find(h => h.id === row.dataset.id); if (!item) return; const date = $('#habit-history-date').value || dayKey(); if (event.target.matches('.habit-check') && !item.archived) { const checkIns = new Set(item.checkIns || []); checkIns.has(date) ? checkIns.delete(date) : checkIns.add(date); await localRepository.habits.update(item.id, { checkIns: [...checkIns] }); } if (event.target.matches('.habit-delete')) { if (!confirmDelete(event.target, `habit “${item.title}”`)) return; await localRepository.habits.remove(item.id); } if (event.target.matches('.habit-edit')) { $('#habit-title').value = item.title; $('#habit-description').value = item.description || ''; $('#habit-category').value = item.category || ''; $('#habit-frequency').value = item.frequency || 'Daily'; $('#habit-days').value = (item.selectedDays || []).join(', '); $('#habit-start').value = item.startDate || ''; $('#habit-target').value = item.targetPerWeek || ''; $('#habit-form').dataset.editingId = item.id; $('#habit-form button[type="submit"]').textContent = 'Update habit'; $('#habit-title').focus(); } await renderGoals(); await renderTasks(); });
  $('#assignment-list').addEventListener('click', async event => { const id = event.target.closest('li')?.dataset.id; if (!id) return; const assignment = (await localRepository.assignments.list()).find(item => item.id === id); if (!assignment) return; if (event.target.matches('.academic-edit-assignment')) { await renderAcademic(); const form = $('#assignment-form'); form.dataset.editingId = id; $('#assignment-title').value = assignment.title || ''; $('#assignment-course').value = assignment.courseId || ''; $('#assignment-deadline').value = assignment.deadline ? toLocalDateTimeInput(assignment.deadline) : ''; $('#assignment-priority').value = assignment.priority || 'medium'; $('#assignment-workload').value = assignment.workload || ''; $('#assignment-status').value = assignment.status || 'Not Started'; $('#assignment-notes').value = assignment.notes || ''; $('#assignment-submit').textContent = 'Update assignment'; $('#assignment-cancel').hidden = false; form.scrollIntoView({ behavior: 'smooth', block: 'center' }); $('#assignment-title').focus(); return; } if (event.target.matches('.academic-complete')) await localRepository.assignments.update(id, { status: 'Submitted' }); if (event.target.matches('.academic-delete')) { if (!confirmDelete(event.target, `assignment “${assignment.title}”`)) return; await localRepository.assignments.remove(id); toast('Assignment deleted.'); } await runAutomation(); await renderAcademic(); await renderTasks(); await updateNotificationDot(); syncPushReminders(); });
  const knowledgeForms = {
    note: { form: '#note-form', repo: localRepository.notes, fields: () => ({ title: $('#note-title').value.trim(), category: $('#note-category').value, tags: $('#note-tags').value.trim(), pinned: $('#note-pinned').checked, content: $('#note-content').value.trim() }), reset: () => { $('#note-form').reset(); $('#note-submit').textContent = 'Add note'; $('#note-cancel').hidden = true; } },
    vocabulary: { form: '#vocabulary-form', repo: localRepository.vocabulary, fields: () => ({ word: $('#vocabulary-word').value.trim(), meaning: $('#vocabulary-meaning').value.trim(), example: $('#vocabulary-example').value.trim(), language: $('#vocabulary-language').value.trim(), status: $('#vocabulary-status').value }), reset: () => { $('#vocabulary-form').reset(); $('#vocabulary-submit').textContent = 'Add word'; $('#vocabulary-cancel').hidden = true; } },
    snippet: { form: '#snippet-form', repo: localRepository.codeSnippets, fields: () => ({ title: $('#snippet-title').value.trim(), programmingLanguage: $('#snippet-language').value.trim(), code: $('#snippet-code').value, description: $('#snippet-description').value.trim() }), reset: () => { $('#snippet-form').reset(); $('#snippet-submit').textContent = 'Add snippet'; $('#snippet-cancel').hidden = true; } },
    resource: { form: '#resource-form', repo: localRepository.resources, fields: () => ({ title: $('#resource-title').value.trim(), url: $('#resource-url').value.trim(), category: $('#resource-category').value.trim(), description: $('#resource-description').value.trim() }), reset: () => { $('#resource-form').reset(); $('#resource-submit').textContent = 'Add resource'; $('#resource-cancel').hidden = true; } }
  };
  for (const [kind, config] of Object.entries(knowledgeForms)) $(config.form).addEventListener('submit', async event => { event.preventDefault(); try { const data = config.fields(); if (kind === 'resource') { const parsed = new URL(data.url); if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('Use a valid http or https URL.'); data.url = parsed.href; } const id = event.target.dataset.editingId; if (id) await config.repo.update(id, data); else await config.repo.create(data); delete event.target.dataset.editingId; config.reset(); await renderKnowledge(); toast(`${kind === 'vocabulary' ? 'Word' : kind === 'snippet' ? 'Snippet' : kind === 'resource' ? 'Resource' : 'Note'} saved`); } catch (error) { toast(error.message); } });
  for (const kind of Object.keys(knowledgeForms)) $(`${knowledgeForms[kind].form.replace('-form', '-cancel')}`)?.addEventListener('click', () => { delete $(knowledgeForms[kind].form).dataset.editingId; knowledgeForms[kind].reset(); });
  ['#note-search', '#vocabulary-search', '#vocabulary-filter', '#snippet-search', '#resource-search'].forEach(selector => $(selector).addEventListener('input', () => renderKnowledge().catch(error => toast(error.message))));
  document.querySelectorAll('.knowledge-panel').forEach(panel => panel.addEventListener('click', async event => { const row = event.target.closest('li'); if (!row) return; const kind = event.target.dataset.kind; const config = knowledgeForms[kind]; if (event.target.matches('.knowledge-copy-button')) { const snippet = (await localRepository.codeSnippets.list()).find(item => item.id === row.dataset.id); if (snippet) try { await navigator.clipboard.writeText(snippet.code); toast('Snippet copied'); } catch { toast('Clipboard access is unavailable.'); } return; } if (!config) return; const item = (await config.repo.list()).find(record => record.id === row.dataset.id); if (!item) return; if (event.target.matches('.knowledge-delete')) { if (!confirmDelete(event.target, 'this entry')) return; const snapshot = snapshotForRestore(item); await config.repo.remove(item.id); await renderKnowledge(); undoableDelete('Entry deleted.', async () => { await config.repo.create(snapshot); await renderKnowledge(); toast('Entry restored.', 'success'); }); return; } if (event.target.matches('.knowledge-edit')) { const form = $(config.form); form.dataset.editingId = item.id; if (kind === 'note') { $('#note-title').value = item.title || ''; $('#note-category').value = item.category || 'General'; $('#note-tags').value = item.tags || ''; $('#note-pinned').checked = Boolean(item.pinned); $('#note-content').value = item.content || ''; $('#note-submit').textContent = 'Update note'; } if (kind === 'vocabulary') { $('#vocabulary-word').value = item.word || ''; $('#vocabulary-meaning').value = item.meaning || ''; $('#vocabulary-example').value = item.example || ''; $('#vocabulary-language').value = item.language || ''; $('#vocabulary-status').value = item.status || 'New'; $('#vocabulary-submit').textContent = 'Update word'; } if (kind === 'snippet') { $('#snippet-title').value = item.title || ''; $('#snippet-language').value = item.programmingLanguage || ''; $('#snippet-code').value = item.code || ''; $('#snippet-description').value = item.description || ''; $('#snippet-submit').textContent = 'Update snippet'; } if (kind === 'resource') { $('#resource-title').value = item.title || ''; $('#resource-url').value = item.url || ''; $('#resource-category').value = item.category || ''; $('#resource-description').value = item.description || ''; $('#resource-submit').textContent = 'Update resource'; } $(`${config.form.replace('-form', '-cancel')}`).hidden = false; $(config.form).querySelector('input,textarea,select').focus(); } }));
  $('#habit-list').addEventListener('click', async event => { if (!event.target.matches('.habit-archive')) return; const item = (await localRepository.habits.list()).find(h => h.id === event.target.closest('li')?.dataset.id); if (item) { await localRepository.habits.update(item.id, { archived: !item.archived }); await renderGoals(); await renderTasks(); } });
  $('#automation-form')?.addEventListener('submit', async event => { event.preventDefault(); const data = { assignments: $('#auto-assignments').checked, tasks: $('#auto-tasks').checked, habits: $('#auto-habits').checked, goals: $('#auto-goals').checked, followups: $('#auto-followups').checked, daysBefore: Math.min(30, Math.max(0, Number($('#auto-days').value) || 0)) }; const existing = (await localRepository.automationSettings.list())[0]; if (existing) await localRepository.automationSettings.update(existing.id, data); else await localRepository.automationSettings.create(data); await runAutomation(); await renderNotifications(); toast('Reminder settings saved'); });
  $('#reminder-form').addEventListener('submit', async event => { event.preventDefault(); const data={title:$('#reminder-title').value.trim(),date:$('#reminder-date').value,time:$('#reminder-time').value,repeat:$('#reminder-repeat').value,type:$('#reminder-type').value}; if(!data.title||!data.date||!data.time) return toast('Complete reminder details.'); await localRepository.reminders.create(data); event.target.reset(); await renderNotifications(); });
  $('#notification-list').addEventListener('click', async event => { const id=event.target.closest('li')?.dataset.id; if(!id) return; if(event.target.matches('.notification-delete')) await localRepository.notifications.update(id,{dismissedAt:new Date().toISOString(),read:true}); else if(event.target.matches('.notification-read-button')) { const item=(await localRepository.notifications.list()).find(n=>n.id===id); if(item) await localRepository.notifications.update(id,{read:!item.read}); } await renderNotifications(); await updateNotificationDot(); });
  $('#reminder-list').addEventListener('click', async event => { if(!event.target.matches('.reminder-delete')) return; if(!confirmDelete(event.target,'this reminder')) return; await localRepository.reminders.remove(event.target.closest('li').dataset.id); await runAutomation(); await renderNotifications(); await updateNotificationDot(); toast('Reminder deleted.'); });
  $('#push-enable')?.addEventListener('click', async () => { try { await pushService.enable(await localRepository.assignments.list()); toast('Notification ဖွင့်ပြီးပါပြီ — assignment due date မနက် ၈ နာရီမှာ noti ကျလာပါမယ်။'); } catch (error) { toast(error.message || 'အဆင်မပြေသွားပါဘူး။ ခဏစောင့်ပြီး ထပ်နှိပ်ကြည့်ပါ။'); } renderPushStatus().catch(() => {}); });
  $('#push-test')?.addEventListener('click', async () => {
    const showResult = r => toast(r.delivered ? 'Test notification ပို့ပြီးပါပြီ — ဒီ phone မှာ ကျလာလား ကြည့်ပါ။' : 'Test noti မကျလာပါဘူး။ ခဏစောင့်ပြီး ထပ်နှိပ်ကြည့်ပါ။');
    try { showResult(await pushService.sendTest()); } catch (error) {
      // Server lost this device's subscription: heal silently and retry
      // once, so the user never has to turn off / enable again by hand.
      if (error.code === 'no_subscription') {
        await syncPushReminders();
        try { showResult(await pushService.sendTest()); return; } catch (retryError) { error = retryError; }
      }
      toast(error.code === 'no_subscription' ? 'ဒီ device ကို server မှာ မှတ်မထားမိသေးပါဘူး။ Enable ကို တစ်ချက်နှိပ်ပေးပါ။' : error.code === 'too_soon' ? 'တစ်မိနစ်စောင့်ပြီးမှ ထပ်နှိပ်ပါ။' : (error.message || 'အဆင်မပြေသွားပါဘူး။ ခဏစောင့်ပြီး ထပ်နှိပ်ကြည့်ပါ။'));
    }
  });
  $('#push-disable')?.addEventListener('click', async () => { try { await pushService.disable(); toast('Notification ပိတ်ပြီးပါပြီ။'); } catch { toast('ပိတ်လို့ မရသေးပါဘူး။ ထပ်နှိပ်ကြည့်ပါ။'); } renderPushStatus().catch(() => {}); });
  $('#request-notification-permission').addEventListener('click', async () => { browserNotificationService.unlockSound(); if(!('Notification' in window)) return toast('Browser notifications are not supported.'); const result=await Notification.requestPermission(); toast(result==='granted'?'Browser notifications and reminder sounds enabled.':'Notifications remain available in-app.'); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') runAutomation().catch(error => toast(error.message)); });
  const careerForms = { skill: ['#skill-form', localRepository.skills, () => ({name:$('#skill-name').value.trim(),category:$('#skill-category').value.trim(),level:$('#skill-level').value,progress:Number($('#skill-progress').value)||0,notes:$('#skill-notes').value.trim()})], course: ['#career-course-form',localRepository.careerCourses,()=>({name:$('#career-course-name').value.trim(),provider:$('#career-course-provider').value.trim(),category:$('#career-course-category').value.trim(),startDate:$('#career-course-start').value,completionDate:$('#career-course-completion').value,status:$('#career-course-status').value,notes:$('#career-course-notes').value.trim()})], certificate:['#certificate-form',localRepository.certificates,()=>({name:$('#certificate-name').value.trim(),organization:$('#certificate-org').value.trim(),issueDate:$('#certificate-issued').value,expiryDate:$('#certificate-expiry').value,credentialId:$('#certificate-id').value.trim(),credentialUrl:$('#certificate-url').value.trim()})],project:['#project-form',localRepository.projects,()=>({name:$('#project-name').value.trim(),description:$('#project-description').value.trim(),technologies:$('#project-tech').value.trim(),role:$('#project-role').value.trim(),startDate:$('#project-start').value,endDate:$('#project-end').value,status:$('#project-status').value,url:$('#project-url').value.trim()})],application:['#application-form',localRepository.jobApplications,()=>({company:$('#application-company').value.trim(),position:$('#application-position').value.trim(),location:$('#application-location').value.trim(),applicationDate:$('#application-date').value,deadline:$('#application-deadline').value,jobUrl:$('#application-url').value.trim(),status:$('#application-status').value,nextFollowUpDate:$('#application-followup').value,notes:$('#application-notes').value.trim()})]};
  $('#certificate-form').addEventListener('submit', async event => {
    event.preventDefault(); event.stopImmediatePropagation();
    const data = careerForms.certificate[2]();
    if (!data.name || !data.organization || !data.issueDate) return toast('Certificate name, organization, and issue date are required.');
    if (data.expiryDate && data.expiryDate < data.issueDate) return toast('Expiry date must follow the issue date.');
    if (data.credentialUrl) { try { const url = new URL(data.credentialUrl); if (!['http:', 'https:'].includes(url.protocol)) throw new Error(); } catch { return toast('Use a valid http or https credential URL.'); } }
    try { const id = event.target.dataset.editingId; if (id) await localRepository.certificates.update(id, data); else await localRepository.certificates.create(data); event.target.reset(); delete event.target.dataset.editingId; event.target.querySelector('button[type="submit"]').textContent='Add certificate'; await renderCareer(); toast('Certificate saved.'); } catch (error) { toast(error.message || 'Could not save certificate.'); }
  }, true);
  const certificateForm = $('#certificate-form');
  if (certificateForm) certificateForm.noValidate = true;
  for (const [, [selector, repo, fields]] of Object.entries(careerForms)) $(selector).addEventListener('submit', async event => { event.preventDefault(); const data=fields(); if (!Object.values(data).some(v => typeof v === 'string' && v.trim())) return toast('Complete the required fields.'); for (const key of ['credentialUrl','url','jobUrl']) if (data[key]) { try { const url=new URL(data[key]); if (!['http:','https:'].includes(url.protocol)) throw new Error(); } catch { return toast('Use a valid http or https URL.'); } } if (data.issueDate && data.expiryDate && data.expiryDate < data.issueDate) return toast('Expiry date must follow the issue date.'); if (data.startDate && data.endDate && data.endDate < data.startDate) return toast('End date must follow the start date.'); const id=event.target.dataset.editingId; if(id) await repo.update(id,data); else await repo.create(data); const submitButton=event.target.querySelector('button[type="submit"]'); if(submitButton) submitButton.textContent=submitButton.textContent.replace(/^Update /, 'Add '); event.target.reset(); delete event.target.dataset.editingId; await renderCareer(); });
  $('#profile-form').addEventListener('submit', async event => { event.preventDefault(); const data={fullName:$('#profile-full-name').value.trim(),professionalTitle:$('#profile-title').value.trim(),email:$('#profile-email').value.trim(),phone:$('#profile-phone').value.trim(),location:$('#profile-location').value.trim(),summary:$('#profile-summary').value.trim(),skills:$('#profile-skills').value.trim(),education:$('#profile-education').value.trim(),experience:$('#profile-experience').value.trim(),projects:$('#profile-projects').value.trim(),certificates:$('#profile-certificates').value.trim()}; try { const existing=(await localRepository.careerProfile.list())[0]; if(existing) await localRepository.careerProfile.update(existing.id,data); else if (Object.values(data).some(Boolean)) await localRepository.careerProfile.create(data); else return toast('Enter at least one profile detail before saving.'); await renderCareer(); toast('CV profile saved.'); } catch (error) { toast(error.message || 'Could not save CV profile.'); } });
  document.querySelector('#career-view').addEventListener('click', async event => { const row=event.target.closest('li'); const kind=event.target.dataset.kind; if(!row||!kind) return; const [,repo]=careerForms[kind]; const item=(await repo.list()).find(record=>record.id===row.dataset.id); if(!item) return; if(event.target.matches('.career-delete')) { if(!confirmDelete(event.target,'this Career entry')) return; await repo.remove(item.id); toast('Career entry deleted.'); } if(event.target.matches('.career-edit')) { const map={skill:{'skill-name':'name','skill-category':'category','skill-level':'level','skill-progress':'progress','skill-notes':'notes'},course:{'career-course-name':'name','career-course-provider':'provider','career-course-category':'category','career-course-start':'startDate','career-course-completion':'completionDate','career-course-status':'status','career-course-notes':'notes'},certificate:{'certificate-name':'name','certificate-org':'organization','certificate-issued':'issueDate','certificate-expiry':'expiryDate','certificate-id':'credentialId','certificate-url':'credentialUrl'},project:{'project-name':'name','project-description':'description','project-tech':'technologies','project-role':'role','project-start':'startDate','project-end':'endDate','project-status':'status','project-url':'url'},application:{'application-company':'company','application-position':'position','application-location':'location','application-date':'applicationDate','application-deadline':'deadline','application-url':'jobUrl','application-status':'status','application-followup':'nextFollowUpDate','application-notes':'notes'}}[kind]; Object.entries(map).forEach(([id,key])=>{ if($( `#${id}`)) $( `#${id}`).value=item[key]||''; }); const [form]=careerForms[kind]; $(form).dataset.editingId=item.id; const submitButton=$(form).querySelector('button[type="submit"]'); if(submitButton) submitButton.textContent=submitButton.textContent.replace(/^Add /, 'Update '); $(form).querySelector('input,textarea,select')?.focus(); } await renderCareer(); });
  $('#setting-theme')?.addEventListener('change', async event => { applyTheme(event.target.value); await storage.settings.set('setting-theme', event.target.value).catch(() => {}); });
  $('#settings-form').addEventListener('submit', async event => {
    event.preventDefault();
    const theme = $('#setting-theme').value;
    const daily = Math.min(1440, Math.max(1, Number($('#setting-daily-study-goal').value) || 60));
    const weekly = Math.min(10080, Math.max(1, Number($('#setting-weekly-study-goal').value) || 300));
    const focusMinutes = Math.min(240, Math.max(1, Number($('#setting-focus-minutes').value) || 25));
    await Promise.all([
      storage.settings.set('setting-theme', theme),
      storage.settings.set('setting-date-format', $('#setting-date-format').value),
      storage.settings.set('setting-time-format', $('#setting-time-format').value),
      storage.settings.set('displayName', $('#setting-display-name').value.trim()),
      storage.settings.set('dailyStudyGoalMinutes', daily),
      storage.settings.set('weeklyStudyGoalMinutes', weekly),
      storage.settings.set('setting-focus-minutes', focusMinutes)
    ]);
    displayFormat = { dateFormat: $('#setting-date-format').value, timeFormat: $('#setting-time-format').value };
    document.querySelectorAll('#daily-study-goal,#weekly-study-goal,#setting-daily-study-goal,#setting-weekly-study-goal').forEach(input => delete input.dataset.dirty);
    syncStudyGoalInputs({ daily, weekly });
    lastFocusMinutes = focusMinutes; const settingsDurationInput = $('#timer-duration'); if (settingsDurationInput && timerState.mode === 'focus') { delete settingsDurationInput.dataset.dirty; settingsDurationInput.value = String(focusMinutes); }
    if ((timerState.status === 'ready' || timerState.status === 'complete') && timerState.mode === 'focus') {
      timerState.durationSeconds = focusMinutes * 60;
      timerState.remainingSeconds = timerState.durationSeconds;
      timerState.elapsedSeconds = 0;
      timerState.status = 'ready';
      timerState.sessionRecorded = false;
      const durationInput = $('#timer-duration');
      if (durationInput) durationInput.value = String(focusMinutes);
      await storage.settings.set('focusTimer', timerState);
      setTimerRemaining();
    }
    applyTheme(theme);
    const displayName = $('#setting-display-name').value.trim();
    $('#profile-name').textContent = displayName || (activeAuthUser?.email || 'Student');
    $('#profile-avatar').textContent = (displayName?.[0] || activeAuthUser?.email?.[0] || 'S').toUpperCase();
    const greetingTitle = $('#greeting-title');
    if (greetingTitle?.dataset.greeting) greetingTitle.innerHTML = `${escapeHtml(greetingTitle.dataset.greeting)}${displayName ? `, ${escapeHtml(displayName)}` : ''}<span class="wave">✳</span>`;
    await renderTasks();
    if (!$('#academic-view').hidden) await renderAcademic();
    if (!$('#study-view').hidden) await renderStudy();
    if (!$('#finance-view').hidden) await renderFinance();
    if (!$('#goals-view').hidden) await renderGoals();
    if (!$('#career-view').hidden) await renderCareer();
    if (!$('#notifications-view').hidden) await renderNotifications();
    if ($('#calendar-view') && !$('#calendar-view').hidden) await renderCalendar();
    toast('Settings saved.');
  });
  $('#import-backup').addEventListener('change', async event => { const file=event.target.files[0]; if(!file)return; try { if (file.size > BACKUP_MAX_BYTES) throw new Error('Backup file is too large to import safely.'); const parsed=JSON.parse(await file.text()); const backup=await decryptBackup(parsed, $('#backup-password')?.value || ''); const clean=sanitizeBackup(backup, storage.getActiveOwnerScope()); if(!window.confirm('Restore backup records without overwriting current data? Sync-internal records in the file are ignored.')) return; await storage.mergeOwnerData(clean); toast('Backup restored safely.'); await renderTasks(); } catch(error) { toast(error.message||'Backup rejected.'); } finally { event.target.value=''; } });
  $('#export-backup').addEventListener('click', async () => { try { const password = $('#backup-password')?.value || ''; const backup = await collectBackup(); const payload = password ? await encryptBackup(backup, password) : backup; if (!password && !window.confirm('This backup file is NOT encrypted. Anyone with the file can read your entries. Set a backup password above to encrypt it. Download anyway?')) return; const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }); const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = `student-life-backup-${dayKey()}${password ? '-encrypted' : ''}.json`; document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 0); toast(password ? 'Encrypted backup downloaded.' : 'Backup downloaded. Keep it somewhere private.'); } catch (error) { toast(error.message || 'Backup export failed.'); } });
  $('#menu-button').addEventListener('click', () => setMenuOpen($('#menu-button').getAttribute('aria-expanded') !== 'true'));
  $('#bottom-more')?.addEventListener('click', () => setMenuOpen(true));
  const quickMenu = $('#quick-add-menu'); const quickFab = $('#quick-add-fab');
  const setQuickMenu = open => { if (!quickMenu || !quickFab) return; quickMenu.hidden = !open; quickFab.setAttribute('aria-expanded', String(open)); };
  quickFab?.addEventListener('click', event => { event.stopPropagation(); setQuickMenu(quickMenu.hidden); });
  document.addEventListener('click', event => { if (!event.target.closest('.quick-add-wrap')) setQuickMenu(false); });
  document.addEventListener('keydown', event => { if (event.key === 'Escape') setQuickMenu(false); });
  quickMenu?.addEventListener('click', async event => {
    const kind = event.target.closest('[data-quick]')?.dataset.quick; if (!kind) return;
    setQuickMenu(false);
    if (kind === 'task') { location.hash = '#home'; setTimeout(() => addTask().catch(error => toast(error.message)), 60); }
    if (kind === 'assignment') { location.hash = '#academic'; setTimeout(() => { $('#assignment-form')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); $('#assignment-title')?.focus(); }, 60); }
    if (kind === 'note') { location.hash = '#notes'; setTimeout(() => { $('#note-form')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); $('#note-title')?.focus(); }, 60); }
  });
  $('#nav-backdrop').addEventListener('click', () => setMenuOpen(false));
  document.addEventListener('keydown', event => { if (event.key === 'Escape' && $('#menu-button').getAttribute('aria-expanded') === 'true') setMenuOpen(false); });
  document.querySelectorAll('.nav-item').forEach(item => item.addEventListener('click', () => { if (window.matchMedia('(max-width: 900px)').matches) setMenuOpen(false); }));
  $('#timer-button').addEventListener('click', () => toggleTimer().catch(error => toast(error.message)));
  $('#timer-reset').addEventListener('click', async () => {
    const resetMinutes = timerState.mode === 'focus' ? Math.min(240, Math.max(1, Number($('#timer-duration')?.value) || lastFocusMinutes)) : timerState.mode === 'shortBreak' ? 5 : 15; if (timerState.mode === 'focus') lastFocusMinutes = resetMinutes; timerState = { status: 'ready', mode: timerState.mode || 'focus', durationSeconds: resetMinutes * 60, remainingSeconds: resetMinutes * 60, elapsedSeconds: 0, endsAt: null, sessionRecorded: false }; const resetInput = $('#timer-duration'); if (resetInput) { delete resetInput.dataset.dirty; resetInput.value = String(resetMinutes); }
    await storage.settings.set('focusTimer', timerState);
    setTimerRemaining();
  });
  $('#timer-mode').addEventListener('change', event => { const mode = event.target.value; if (timerState.mode === 'focus') lastFocusMinutes = Math.min(240, Math.max(1, Number($('#timer-duration')?.value) || lastFocusMinutes)); const minutes = mode === 'shortBreak' ? 5 : mode === 'longBreak' ? 15 : lastFocusMinutes; timerState = { status: 'ready', mode, durationSeconds: minutes * 60, remainingSeconds: minutes * 60, elapsedSeconds: 0, endsAt: null, sessionRecorded: false }; const input = $('#timer-duration'); if (input) { delete input.dataset.dirty; input.value = String(minutes); } setTimerRemaining(); storage.settings.set('focusTimer', timerState).catch(error => toast(error.message)); });
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    const reloadKey = 'student-life-sw-reload-at';
    const previousReload = Number(sessionStorage.getItem(reloadKey) || 0);
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      const now = Date.now();
      if (now - Number(sessionStorage.getItem(reloadKey) || 0) < 10000) return;
      sessionStorage.setItem(reloadKey, String(now));
      window.location.reload();
    }, { once: true });
    if (previousReload && Date.now() - previousReload >= 10000) sessionStorage.removeItem(reloadKey);
    navigator.serviceWorker.register('./service-worker.js', { updateViaCache: 'none' }).then(registration => registration.update()).catch(() => {});
  }
  $('#startup-overlay')?.classList.add('is-ready');
  enhanceFormLabels();
  updateNotificationDot().catch(() => {});
  setInterval(() => updateNotificationDot().catch(() => {}), 30000);
}

init().catch(error => { $('#startup-overlay')?.classList.add('is-ready'); toast(`App could not start: ${error.message}`); });
