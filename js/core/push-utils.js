// Due-date-day only: notify at 08:00 Asia/Rangoon on the assignment due
// date, whatever timezone the device is set to. If 08:00 already passed,
// send as soon as possible (sendAt = now). Assignments due earlier today
// (Rangoon) are still included so a late-created one alerts once; older
// past-due and submitted assignments are excluded.
const RANGOON_OFFSET_MS = 6.5 * 3600e3; // UTC+06:30, no DST
export function rangoonDayStartMs(ms) {
  const shifted = new Date(ms + RANGOON_OFFSET_MS);
  return Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()) - RANGOON_OFFSET_MS;
}
export function assignmentPushReminders(assignments, now = new Date()) {
  const out = [];
  const nowMs = now.getTime();
  const todayStart = rangoonDayStartMs(nowMs);
  for (const a of assignments || []) {
    if (!a || a.deletedAt || ['Submitted', 'Completed', 'Graded'].includes(a.status)) continue;
    const due = a.deadline ? new Date(a.deadline) : null;
    if (!due || Number.isNaN(due.getTime()) || !a.id || !String(a.title || '').trim()) continue;
    if (due.getTime() < todayStart) continue; // due before today (Rangoon)
    const sendAt = rangoonDayStartMs(due.getTime()) + 8 * 3600e3; // 08:00 Rangoon
    out.push({ id: String(a.id), title: String(a.title).trim().slice(0, 200), dueAt: due.getTime(), sendAt: sendAt > nowMs ? sendAt : nowMs });
  }
  return out.sort((x, y) => x.sendAt - y.sendAt).slice(0, 200);
}
