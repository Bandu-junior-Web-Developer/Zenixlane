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

export function createBrowserNotificationService({ repository, intervalMs = 30000 } = {}) {
  let timer = null;
  let checking = false;

  async function checkDueReminders() {
    if (checking) return;
    checking = true;
    try {
      const [reminders, notifications] = await Promise.all([repository.reminders.list(), repository.notifications.list()]);
      const now = new Date();
      const existing = new Set(notifications.map(item => item.eventKey).filter(Boolean));
      for (const reminder of reminders) {
        if (reminder.deletedAt || reminder.enabled === false) continue;
        const due = dueForReminder(reminder, now);
        if (!due || due > now || now.getTime() - due.getTime() > 2 * 60 * 60 * 1000) continue;
        const dueKey = `${localDateKey(due)}T${reminder.time}`;
        const eventKey = `browser-reminder:${reminder.id}:${dueKey}`;
        if (existing.has(eventKey)) continue;
        const notification = { id: eventKey, eventKey, title: reminder.title, type: reminder.type || 'Reminder', sourceId: reminder.relatedRecordId || reminder.id, read: false, createdAt: new Date().toISOString() };
        await repository.notifications.create(notification);
        existing.add(eventKey);
        if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
          try { new Notification(reminder.title, { body: `${reminder.type || 'Reminder'} · ${reminder.time}`, tag: eventKey }); } catch { /* in-app history remains available */ }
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

  return { start, stop, checkDueReminders };
}
