export function formatStudyDuration(totalSeconds) {
  const seconds = Math.max(0, Math.round(Number(totalSeconds) || 0));
  if (seconds === 0) return '0 min';
  if (seconds < 60) return `${seconds} sec`;
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;
  if (hours) return minutes ? `${hours} hr ${minutes} min` : `${hours} hr`;
  return rest ? `${minutes} min ${rest} sec` : `${minutes} min`;
}

export function financePeriodTitle(period) {
  return ({ all: "All-time money", today: "Today's money", week: "This week's money", month: "This month's money", custom: 'Money in selected dates' })[period] || "This month's money";
}

export function isUrgentAssignment(item, now = new Date()) {
  if (!item?.deadline) return false;
  const deadline = new Date(item.deadline);
  if (Number.isNaN(deadline.getTime())) return false;
  const hours = (deadline - now) / 3600000;
  return hours <= 0 || hours <= 24 || (String(item.priority || '').toLowerCase() === 'high' && hours <= 48);
}

export function canonicalNotificationKey(item = {}) {
  const key = String(item.eventKey || '');
  const sourceId = item.sourceId || item.relatedRecordId || '';
  const category = String(item.category || item.sourceType || item.type || '').toLowerCase();
  let match = key.match(/^(assignment|task|goal|job-followup|followup|habit):([^:]+):(\d{4}-\d{2}-\d{2}):(deadline|advance|due|check-in|follow-up)$/);
  if (match) {
    const kind = match[1] === 'job-followup' ? 'followup' : match[1];
    let trigger = match[4] === 'advance' ? 'advance' : 'due';
    if (match[4] === 'deadline' && item.createdAt && String(item.createdAt).slice(0, 10) < match[3]) trigger = 'advance';
    return `${kind}:${match[2]}:${match[3]}:${trigger}`;
  }
  match = key.match(/^browser-reminder:(3-day|due):([^:]+):(\d{4}-\d{2}-\d{2})/);
  if (match && sourceId) {
    const kind = category.includes('assignment') ? 'assignment' : category.includes('task') ? 'task' : category.includes('goal') ? 'goal' : category.includes('follow') || category.includes('job') ? 'followup' : category.includes('calendar') ? 'calendar' : 'reminder';
    return `${kind}:${sourceId}:${match[3]}:${match[1] === 'due' ? 'due' : 'advance'}`;
  }
  match = key.match(/^(task|goal|followup|calendar|reminder|habit):([^:]+):(\d{4}-\d{2}-\d{2})(?::(due|advance|deadline))?/);
  if (match) return `${match[1]}:${match[2]}:${match[3]}:${match[4] === 'advance' ? 'advance' : 'due'}`;
  return key || `${category}:${sourceId}:${item.id || ''}`;
}

export function mergeNotificationDuplicates(items = []) {
  const groups = new Map();
  for (const item of items) {
    const key = canonicalNotificationKey(item);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  const keep = [];
  const removeIds = [];
  const updates = [];
  for (const [key, group] of groups) {
    const sorted = [...group].sort((a, b) => Number(Boolean(b.dismissedAt || b.dismissed)) - Number(Boolean(a.dismissedAt || a.dismissed)) || String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
    const winner = sorted[0];
    const dismissed = group.find(item => item.dismissedAt || item.dismissed);
    const unread = group.some(item => !item.read && !(item.dismissedAt || item.dismissed));
    const patch = { eventKey: key };
    if (dismissed) { patch.dismissedAt = dismissed.dismissedAt || new Date().toISOString(); patch.read = true; }
    else if (unread) patch.read = false;
    if (winner.eventKey !== key || patch.dismissedAt || (unread && winner.read)) updates.push({ id: winner.id, patch });
    keep.push({ ...winner, ...patch });
    removeIds.push(...sorted.slice(1).map(item => item.id));
  }
  return { keep, removeIds, updates };
}

export function habitWeeklyTarget(habit) {
  const target = Number(habit?.targetPerWeek);
  if (Number.isFinite(target) && target > 0) return Math.min(7, Math.max(1, Math.round(target)));
  const days = Array.isArray(habit?.selectedDays) ? habit.selectedDays.length : 0;
  return days ? Math.min(7, days) : 7;
}

export function budgetStatus(spentValue, limitValue) {
  const spent = Math.max(0, Number(spentValue) || 0);
  const limit = Math.max(0, Number(limitValue) || 0);
  const percent = limit > 0 ? Math.round((spent / limit) * 1000) / 10 : 0;
  const remaining = limit - spent;
  if (limit > 0 && spent > limit) return { state: 'over', label: 'Over budget', percent, remaining, overBy: spent - limit };
  if (limit > 0 && spent === limit) return { state: 'reached', label: 'Budget limit reached', percent: 100, remaining: 0, overBy: 0 };
  if (limit > 0 && spent >= limit * 0.8) return { state: 'near', label: 'Near budget limit', percent, remaining, overBy: 0 };
  return { state: 'normal', label: '', percent, remaining, overBy: 0 };
}

const pad2 = value => String(value).padStart(2, '0');
export function calendarMonthGrid(monthKey) {
  const match = String(monthKey || '').match(/^(\d{4})-(\d{2})$/);
  const now = new Date();
  const year = match ? Number(match[1]) : now.getFullYear();
  const month = match ? Number(match[2]) - 1 : now.getMonth();
  const first = new Date(year, month, 1);
  const gridStart = new Date(year, month, 1 - first.getDay());
  return Array.from({ length: 42 }, (_, index) => {
    const date = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + index);
    return {
      key: `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`,
      day: date.getDate(),
      weekday: date.getDay(),
      inMonth: date.getMonth() === month && date.getFullYear() === year
    };
  });
}

export function calendarEventOverlapsDay(event, day) {
  const start = String(event?.start || '').slice(0, 10);
  const end = String(event?.end || event?.start || '').slice(0, 10);
  return Boolean(start && day && start <= day && end >= day);
}

export function calendarChipTimeLabel(event, dayKeyValue, formatTime) {
  const startDay = String(event?.start || '').slice(0, 10);
  const endDay = String(event?.end || '').slice(0, 10);
  if (!startDay || !dayKeyValue || startDay >= dayKeyValue) return formatTime(event.start);
  if (endDay === dayKeyValue && event.end) return `\u2192 ${formatTime(event.end)}`;
  return 'continues';
}
