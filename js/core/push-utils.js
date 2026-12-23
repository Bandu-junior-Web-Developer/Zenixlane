
// Due-date-day only: notify at 08:00 local time on the assignment due date.
// If that moment already passed today (enabled/created later), send as soon
// as possible (sendAt = now). Past-due and submitted assignments are excluded.
export function assignmentPushReminders(assignments, now = new Date()) {
  const out = [];
  for (const a of assignments || []) {
    if (!a || a.deletedAt || ['Submitted', 'Completed', 'Graded'].includes(a.status)) continue;
    const due = a.deadline ? new Date(a.deadline) : null;
    if (!due || Number.isNaN(due.getTime()) || !a.id || !String(a.title || '').trim()) continue;
    const send = new Date(due.getFullYear(), due.getMonth(), due.getDate(), 8, 0, 0, 0);
    const sameDay = due.getFullYear() === now.getFullYear() && due.getMonth() === now.getMonth() && due.getDate() === now.getDate();
    if (due.getTime() < now.getTime() && !sameDay) continue;
    if (due.getTime() < now.getTime()) continue; // already past the deadline itself
    out.push({ id: String(a.id), title: String(a.title).trim().slice(0, 200), dueAt: due.getTime(), sendAt: send.getTime() > now.getTime() ? send.getTime() : now.getTime() });
  }
  return out.sort((x, y) => x.sendAt - y.sendAt).slice(0, 200);
}
