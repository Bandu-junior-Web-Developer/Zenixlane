import { parseDateValue, localDayKey } from '../core/datetime.js';
import { canonicalNotificationKey, mergeNotificationDuplicates } from '../core/trust-utils.js';

const DONE_ASSIGNMENT_STATUSES = new Set(['Submitted', 'Completed', 'Graded']);

export function createAutomationService({ storage, repository }) {
  let running = null;
  async function run() {
    if (running) return running;
    running = (async () => {
      const settings = (await repository.automationSettings.list())[0] || { assignments: true, tasks: true, habits: true, goals: true, followups: true, daysBefore: 1 };
      const [assignments, tasks, habits, goals, applications, reminders, calendarEvents, existing] = await Promise.all([
        repository.assignments.list(), storage.tasks.list(), repository.habits.list(), repository.generalGoals.list(),
        repository.jobApplications.list(), repository.reminders.list(), repository.calendarEvents.list(), repository.notifications.list()
      ]);
      const today = localDayKey();
      const now = parseDateValue(today);
      const byId = items => new Map(items.map(item => [item.id, item]));
      const sources = {
        assignment: byId(assignments), task: byId(tasks), habit: byId(habits), goal: byId(goals),
        followup: byId(applications), reminder: byId(reminders), calendar: byId(calendarEvents)
      };

      const isStale = item => {
        const key = canonicalNotificationKey(item);
        const parts = key.split(':');
        if (parts.length < 4) return false;
        const [kind, sourceId, day] = parts;
        const source = sources[kind]?.get(sourceId) || sources[kind]?.get(item.sourceId);
        if (!source || source.deletedAt) return true;
        if (kind === 'assignment') return DONE_ASSIGNMENT_STATUSES.has(source.status) || !source.deadline || localDayKey(source.deadline) !== day;
        if (kind === 'task') return Boolean(source.done) || !source.dueDate || localDayKey(source.dueDate) !== day;
        if (kind === 'habit') return Boolean(source.archived) || day !== today || (source.checkIns || []).includes(today);
        if (kind === 'goal') return Boolean(source.archived) || source.status === 'Completed' || !source.targetDate || localDayKey(source.targetDate) !== day;
        if (kind === 'followup') return source.status === 'Rejected' || !source.nextFollowUpDate || localDayKey(source.nextFollowUpDate) !== day;
        if (kind === 'calendar') return !source.reminder || !source.start || localDayKey(source.start) !== day;
        if (kind === 'reminder') {
          if (source.relatedRecordId && !sources.calendar.has(source.relatedRecordId)) return true;
          return source.enabled === false || !source.date || (source.repeat !== 'Daily' && source.date !== day);
        }
        return false;
      };

      const live = [];
      for (const item of existing) {
        if (isStale(item)) await repository.notifications.remove(item.id);
        else live.push(item);
      }
      const merged = mergeNotificationDuplicates(live);
      for (const update of merged.updates) await repository.notifications.update(update.id, update.patch);
      for (const id of merged.removeIds) await repository.notifications.remove(id);

      const seen = new Set(merged.keep.map(item => canonicalNotificationKey(item)));
      const candidates = [];
      const candidateKeys = new Set();
      const add = (enabled, category, sourceId, title, date, type) => {
        if (!enabled || !date) return;
        const dueDate = parseDateValue(date);
        if (!dueDate) return;
        const keyDate = localDayKey(dueDate);
        const delta = Math.ceil((parseDateValue(keyDate) - now) / 86400000);
        if (delta > Number(settings.daysBefore ?? 1)) return;
        const trigger = delta > 0 ? 'advance' : 'due';
        const eventKey = `${category}:${sourceId}:${keyDate}:${trigger}`;
        if (candidateKeys.has(eventKey)) return;
        candidateKeys.add(eventKey);
        const displayTitle = category === 'habit' ? `Check in: ${title}` : delta > 0 ? `${title} is due in ${delta} day${delta === 1 ? '' : 's'}` : delta === 0 ? `${title} is due today` : `${title} is overdue`;
        candidates.push({ eventKey, title: displayTitle, type, sourceId, category });
      };

      assignments.filter(item => !DONE_ASSIGNMENT_STATUSES.has(item.status) && !item.deletedAt).forEach(item => add(settings.assignments, 'assignment', item.id, item.title, item.deadline, 'Assignment'));
      tasks.filter(item => !item.done && !item.deletedAt).forEach(item => add(settings.tasks, 'task', item.id, item.title, item.dueDate, 'Task'));
      habits.filter(item => !item.archived && !item.deletedAt).forEach(item => { const weekday = now.toLocaleDateString('en-US', { weekday: 'short' }).toLowerCase(); const scheduled = item.frequency === 'Daily' || (item.selectedDays || []).some(day => day.slice(0, 3).toLowerCase() === weekday); if (scheduled && !(item.checkIns || []).includes(today)) add(settings.habits, 'habit', item.id, item.title, today, 'Habit'); });
      goals.filter(item => !item.archived && item.status !== 'Completed' && !item.deletedAt).forEach(item => add(settings.goals, 'goal', item.id, item.title, item.targetDate, 'Goal'));
      applications.filter(item => item.nextFollowUpDate && item.status !== 'Rejected' && !item.deletedAt).forEach(item => add(settings.followups, 'followup', item.id, `Follow up: ${item.company}`, item.nextFollowUpDate, 'Job follow-up'));

      let generated = 0;
      for (const candidate of candidates) {
        if (seen.has(candidate.eventKey)) continue;
        await repository.notifications.create({ ...candidate, read: false, createdAt: new Date().toISOString() });
        seen.add(candidate.eventKey);
        generated += 1;
      }
      return { generated, removed: existing.length - live.length + merged.removeIds.length };
    })();
    try { return await running; } finally { running = null; }
  }
  return { run, isRunning: () => Boolean(running) };
}
