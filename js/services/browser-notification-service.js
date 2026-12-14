function localDateKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function dueForReminder(reminder, now) {
  if (!reminder.date || !reminder.time) return null;
  const date = new Date(`${reminder.date}T${reminder.time}`);
  if (Number.isNaN(date.getTime())) return null;
  if (reminder.repeat === 'Daily' && date < now) date.setFullYear(now.getFullYear(), now.getMonth(), now.getDate());
  return date;
}

export function createBrowserNotificationService({ repository, storage, intervalMs = 30000 } = {}) {
  let timer = null;
  let checking = false;
  let audioContext = null;

  function unlockSound() {
    if (typeof window === 'undefined' || !window.AudioContext) return;
    audioContext ||= new window.AudioContext();
    if (audioContext.state === 'suspended') audioContext.resume().catch(() => {});
  }

  function playAlarm() {
    if (!audioContext || audioContext.state !== 'running') return;
    try {
      const oscillator = audioContext.createOscillator();
      const gain = audioContext.createGain();
      oscillator.type = 'sine'; oscillator.frequency.value = 880;
      gain.gain.setValueAtTime(0.0001, audioContext.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.12, audioContext.currentTime + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, audioContext.currentTime + 0.45);
      oscillator.connect(gain).connect(audioContext.destination); oscillator.start(); oscillator.stop(audioContext.currentTime + 0.5);
    } catch { /* notification remains useful without sound */ }
  }

  async function checkDueReminders() {
    if (checking) return;
    checking = true;
    try {
      const [reminders, notifications, calendarEvents, assignments, tasks, goals, applications] = await Promise.all([
        repository.reminders.list(), repository.notifications.list(), repository.calendarEvents.list(), repository.assignments.list(),
        storage?.tasks?.list?.() || Promise.resolve([]), repository.generalGoals.list(), repository.jobApplications.list()
      ]);
      const now = new Date();
      const existing = new Set(notifications.map(item => item.eventKey).filter(Boolean));
      const candidates = reminders.filter(item => !item.deletedAt && item.enabled !== false).map(item => ({ reminder: item, due: dueForReminder(item, now) }));
      const addDateCandidate = (item, date, type, title, time = '09:00') => {
        if (!date || item.deletedAt) return;
        const reminder = { id: `${type}-${item.id}`, title, type, date: String(date).slice(0, 10), time, repeat: 'Once' };
        candidates.push({ reminder, due: dueForReminder(reminder, now) });
      };
      calendarEvents.filter(item => item.reminder && !item.deletedAt).forEach(item => addDateCandidate(item, item.start, 'Calendar event', item.title, String(item.start).slice(11, 16) || '09:00'));
      assignments.filter(item => item.status !== 'Graded' && !item.deletedAt).forEach(item => addDateCandidate(item, item.deadline, 'Assignment', item.title));
      tasks.filter(item => !item.done && !item.deletedAt).forEach(item => addDateCandidate(item, item.dueDate, 'Task', item.title));
      goals.filter(item => !item.archived && item.status !== 'Completed' && !item.deletedAt).forEach(item => addDateCandidate(item, item.targetDate, 'Goal', item.title));
      applications.filter(item => item.nextFollowUpDate && item.status !== 'Rejected' && !item.deletedAt).forEach(item => addDateCandidate(item, item.nextFollowUpDate, 'Job follow-up', `Follow up: ${item.company}`));
      for (const { reminder, due } of candidates) {
        if (!due || due.getTime() - now.getTime() > 3 * 86400000 || now.getTime() - due.getTime() > 2 * 60 * 60 * 1000) continue;
        const dueKey = `${localDateKey(due)}T${reminder.time}`;
        const dueEventKey = `browser-reminder:due:${reminder.id}:${dueKey}`;
        const todayStart = new Date(`${localDateKey(now)}T00:00:00`);
        const dueStart = new Date(`${localDateKey(due)}T00:00:00`);
        const daysUntil = Math.round((dueStart.getTime() - todayStart.getTime()) / 86400000);
        const preEventKey = `browser-reminder:3-day:${reminder.id}:${localDateKey(due)}`;
        const alerts = daysUntil >= 1 && daysUntil <= 3 ? [{ eventKey: preEventKey, title: `${reminder.title} is due in ${daysUntil} day${daysUntil === 1 ? '' : 's'}`, body: `${reminder.type || 'Reminder'} · ${dueKey}` }] : due <= now ? [{ eventKey: dueEventKey, title: reminder.title, body: `${reminder.type || 'Reminder'} · Due now` }] : [];
        for (const alert of alerts) {
          if (existing.has(alert.eventKey)) continue;
          await repository.notifications.create({ id: alert.eventKey, eventKey: alert.eventKey, title: alert.title, type: reminder.type || 'Reminder', sourceId: reminder.relatedRecordId || reminder.id, read: false, createdAt: new Date().toISOString() });
          existing.add(alert.eventKey); playAlarm();
          if (typeof Notification !== 'undefined' && Notification.permission === 'granted') { try { new Notification(alert.title, { body: alert.body, tag: alert.eventKey }); } catch { /* in-app history remains available */ } }
        }
      }
    } finally { checking = false; }
  }

  function start() {
    if (timer) return;
    checkDueReminders().catch(() => {});
    timer = setInterval(() => checkDueReminders().catch(() => {}), intervalMs);
    document.addEventListener('visibilitychange', checkDueReminders);
  }

  function stop() {
    if (timer) clearInterval(timer);
    timer = null;
    document.removeEventListener('visibilitychange', checkDueReminders);
  }

  return { start, stop, checkDueReminders, unlockSound };
}
