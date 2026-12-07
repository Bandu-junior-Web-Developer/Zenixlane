const todayKey = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };

export function createAutomationService({ storage, repository }) {
  let running = null;
  async function run() {
    if (running) return running;
    running = (async () => {
      const settings = (await repository.automationSettings.list())[0] || { assignments: true, tasks: true, habits: true, goals: true, followups: true, daysBefore: 1 };
      const [assignments, tasks, habits, goals, applications, existing] = await Promise.all([repository.assignments.list(), storage.tasks.list(), repository.habits.list(), repository.generalGoals.list(), repository.jobApplications.list(), repository.notifications.list()]);
      const seen = new Set(existing.map(item => item.eventKey).filter(Boolean)); const today = todayKey(); const now = new Date(`${today}T00:00:00`); const candidates = [];
      const add = (enabled, category, sourceId, title, date, type) => { if (!enabled || !date) return; const keyDate = String(date).slice(0, 10); const due = new Date(`${keyDate}T00:00:00`); const delta = Math.ceil((due - now) / 86400000); if (delta <= Number(settings.daysBefore ?? 1)) candidates.push({ eventKey: `${category}:${sourceId}:${keyDate}:${type}`, title, type, sourceId, category }); };
      assignments.filter(item => item.status !== 'Graded' && !item.deletedAt).forEach(item => add(settings.assignments, 'assignment', item.id, item.title, item.deadline, 'deadline'));
      tasks.filter(item => !item.done && !item.deletedAt).forEach(item => add(settings.tasks, 'task', item.id, item.title, item.dueDate, 'deadline'));
      habits.filter(item => !item.archived && !item.deletedAt).forEach(item => { const weekday = now.toLocaleDateString('en-US', { weekday: 'short' }).toLowerCase(); const scheduled = item.frequency === 'Daily' || (item.selectedDays || []).some(day => day.slice(0, 3).toLowerCase() === weekday); if (scheduled && !(item.checkIns || []).includes(today)) add(settings.habits, 'habit', item.id, item.title, today, 'check-in'); });
      goals.filter(item => !item.archived && item.status !== 'Completed' && !item.deletedAt).forEach(item => add(settings.goals, 'goal', item.id, item.title, item.targetDate, 'deadline'));
      applications.filter(item => item.nextFollowUpDate && item.status !== 'Rejected' && !item.deletedAt).forEach(item => add(settings.followups, 'job-followup', item.id, `Follow up: ${item.company}`, item.nextFollowUpDate, 'follow-up'));
      for (const candidate of candidates) if (!seen.has(candidate.eventKey)) await repository.notifications.create({ ...candidate, read: false, createdAt: new Date().toISOString() });
      return { generated: candidates.filter(item => !seen.has(item.eventKey)).length };
    })();
    try { return await running; } finally { running = null; }
  }
  return { run, isRunning: () => Boolean(running) };
}
