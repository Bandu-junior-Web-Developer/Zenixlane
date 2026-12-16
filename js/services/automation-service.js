import { parseDateValue, localDayKey } from '../core/datetime.js';

const DONE_ASSIGNMENT_STATUSES = new Set(['Submitted', 'Completed', 'Graded']);

export function createAutomationService({ storage, repository }) {
  let running = null;
  async function run() {
    if (running) return running;
    running = (async () => {
      const settings = (await repository.automationSettings.list())[0] || { assignments: true, tasks: true, habits: true, goals: true, followups: true, daysBefore: 1 };
      const [assignments, tasks, habits, goals, applications, existing] = await Promise.all([repository.assignments.list(), storage.tasks.list(), repository.habits.list(), repository.generalGoals.list(), repository.jobApplications.list(), repository.notifications.list()]);
      const today = localDayKey();
      const now = parseDateValue(today);
      const assignmentById = new Map(assignments.map(item => [item.id, item]));

      // Remove exact duplicates and stale assignment alerts left by old
      // deadline values or assignments that are now done/missing.
      const keptByKey = new Map();
      for (const item of existing) {
        let stale = false;
        if (item.category === 'assignment' && item.sourceId) {
          const assignment = assignmentById.get(item.sourceId);
          const currentKey = assignment?.deadline ? `assignment:${assignment.id}:${localDayKey(assignment.deadline)}:deadline` : '';
          stale = !assignment || DONE_ASSIGNMENT_STATUSES.has(assignment.status) || item.eventKey !== currentKey;
        }
        if (stale) {
          await repository.notifications.remove(item.id);
          continue;
        }
        if (item.eventKey && keptByKey.has(item.eventKey)) {
          await repository.notifications.remove(item.id);
          continue;
        }
        if (item.eventKey) keptByKey.set(item.eventKey, item);
      }

      const seen = new Set(keptByKey.keys());
      const candidates = [];
      const candidateKeys = new Set();
      const add = (enabled, category, sourceId, title, date, type) => {
        if (!enabled || !date) return;
        const dueDate = parseDateValue(date);
        if (!dueDate) return;
        const keyDate = localDayKey(dueDate);
        const delta = Math.ceil((parseDateValue(keyDate) - now) / 86400000);
        if (delta > Number(settings.daysBefore ?? 1)) return;
        const eventKey = `${category}:${sourceId}:${keyDate}:${type}`;
        if (candidateKeys.has(eventKey)) return;
        candidateKeys.add(eventKey);
        candidates.push({ eventKey, title, type, sourceId, category });
      };

      assignments.filter(item => !DONE_ASSIGNMENT_STATUSES.has(item.status) && !item.deletedAt).forEach(item => add(settings.assignments, 'assignment', item.id, item.title, item.deadline, 'deadline'));
      tasks.filter(item => !item.done && !item.deletedAt).forEach(item => add(settings.tasks, 'task', item.id, item.title, item.dueDate, 'deadline'));
      habits.filter(item => !item.archived && !item.deletedAt).forEach(item => { const weekday = now.toLocaleDateString('en-US', { weekday: 'short' }).toLowerCase(); const scheduled = item.frequency === 'Daily' || (item.selectedDays || []).some(day => day.slice(0, 3).toLowerCase() === weekday); if (scheduled && !(item.checkIns || []).includes(today)) add(settings.habits, 'habit', item.id, item.title, today, 'check-in'); });
      goals.filter(item => !item.archived && item.status !== 'Completed' && !item.deletedAt).forEach(item => add(settings.goals, 'goal', item.id, item.title, item.targetDate, 'deadline'));
      applications.filter(item => item.nextFollowUpDate && item.status !== 'Rejected' && !item.deletedAt).forEach(item => add(settings.followups, 'job-followup', item.id, `Follow up: ${item.company}`, item.nextFollowUpDate, 'follow-up'));

      let generated = 0;
      for (const candidate of candidates) {
        if (seen.has(candidate.eventKey)) continue;
        await repository.notifications.create({ ...candidate, read: false, createdAt: new Date().toISOString() });
        seen.add(candidate.eventKey);
        generated += 1;
      }
      return { generated };
    })();
    try { return await running; } finally { running = null; }
  }
  return { run, isRunning: () => Boolean(running) };
}
