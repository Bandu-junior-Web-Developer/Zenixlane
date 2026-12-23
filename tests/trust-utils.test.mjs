import assert from 'node:assert/strict';
import { budgetStatus, calendarEventOverlapsDay, calendarMonthGrid, canonicalNotificationKey, financePeriodTitle, formatStudyDuration, habitWeeklyTarget, isUrgentAssignment, mergeNotificationDuplicates } from '../js/core/trust-utils.js';
import { formatDisplayDate, formatDisplayTime } from '../js/core/datetime.js';

assert.equal(formatStudyDuration(0), '0 min');
assert.equal(formatStudyDuration(7), '7 sec');
assert.equal(formatStudyDuration(65), '1 min 5 sec');
assert.equal(formatStudyDuration(3600), '1 hr');
assert.equal(financePeriodTitle('today'), "Today's money");
assert.equal(financePeriodTitle('week'), "This week's money");
assert.equal(habitWeeklyTarget({ targetPerWeek: 5 }), 5);
assert.equal(habitWeeklyTarget({ selectedDays: ['Mon', 'Wed'] }), 2);

assert.deepEqual(budgetStatus(799, 1000), { state: 'normal', label: '', percent: 79.9, remaining: 201, overBy: 0 });
assert.equal(budgetStatus(800, 1000).label, 'Near budget limit');
assert.equal(budgetStatus(999, 1000).label, 'Near budget limit');
assert.deepEqual(budgetStatus(1000, 1000), { state: 'reached', label: 'Budget limit reached', percent: 100, remaining: 0, overBy: 0 });
assert.deepEqual(budgetStatus(1100, 1000), { state: 'over', label: 'Over budget', percent: 110, remaining: -100, overBy: 100 });
const decemberGrid = calendarMonthGrid('2026-12');
assert.equal(decemberGrid.length, 42);
assert.equal(decemberGrid.find(cell => cell.key === '2026-12-12')?.day, 12);
assert.equal(decemberGrid.find(cell => cell.key === '2026-12-16')?.day, 16);
assert.equal(decemberGrid.filter(cell => cell.inMonth).length, 31);
assert.equal(calendarEventOverlapsDay({ start: '2026-12-16T18:00', end: '2026-12-18T09:00' }, '2026-12-17'), true);
assert.equal(calendarEventOverlapsDay({ start: '2026-12-16T18:00', end: '2026-12-18T09:00' }, '2026-12-19'), false);
const now = new Date('2026-12-16T09:00:00+06:30');
assert.equal(isUrgentAssignment({ deadline: '2026-12-17T20:00:00+06:30', priority: 'high' }, now), true);
assert.equal(isUrgentAssignment({ deadline: '2026-12-20T20:00:00+06:30', priority: 'high' }, now), false);
assert.equal(canonicalNotificationKey({ eventKey: 'assignment:a1:2026-12-20:deadline' }), 'assignment:a1:2026-12-20:due');
assert.equal(canonicalNotificationKey({ eventKey: 'browser-reminder:due:a1:2026-12-20T09:00', sourceId: 'a1', category: 'assignment' }), 'assignment:a1:2026-12-20:due');
assert.equal(canonicalNotificationKey({ eventKey: 'browser-reminder:3-day:Assignment-a1:2026-12-20', sourceId: 'a1', category: 'assignment' }), 'assignment:a1:2026-12-20:advance');
const merged = mergeNotificationDuplicates([
  { id: 'old', eventKey: 'assignment:a1:2026-12-20:deadline', read: true, createdAt: '2026-12-20T01:00:00Z' },
  { id: 'dismissed', eventKey: 'browser-reminder:due:a1:2026-12-20T09:00', sourceId: 'a1', category: 'assignment', read: true, dismissedAt: '2026-12-20T02:00:00Z', createdAt: '2026-12-20T02:00:00Z' }
]);
assert.equal(merged.keep.length, 1);
assert.equal(merged.keep[0].dismissedAt, '2026-12-20T02:00:00Z');
assert.deepEqual(merged.removeIds, ['old']);
assert.match(formatDisplayDate('2026-12-16', 'local'), /2026/);
assert.equal(formatDisplayDate('2026-12-16', 'iso'), '2026-12-16');
assert.match(formatDisplayTime('2026-12-16T15:04:00', '24'), /15:04/);
const { calendarChipTimeLabel } = await import('../js/core/trust-utils.js');
const fmt = v => String(v).slice(11, 16);
assert.equal(calendarChipTimeLabel({ start: '2026-12-23T09:00:00', end: '2026-12-24T10:00:00' }, '2026-12-23', fmt), '09:00');
assert.equal(calendarChipTimeLabel({ start: '2026-12-23T09:00:00', end: '2026-12-24T10:00:00' }, '2026-12-24', fmt), '\u2192 10:00');
assert.equal(calendarChipTimeLabel({ start: '2026-12-23T09:00:00', end: '2026-12-25T10:00:00' }, '2026-12-24', fmt), 'continues');
console.log('trust-utils tests passed');

const { createAutomationService } = await import('../js/services/automation-service.js');
const day = offset => { const date = new Date(); date.setDate(date.getDate() + offset); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`; };
let notifications = [
  { id: 'advance-old', eventKey: `assignment:a1:${day(1)}:deadline`, category: 'assignment', sourceId: 'a1', title: 'Essay', read: false, createdAt: new Date().toISOString() },
  { id: 'advance-browser', eventKey: `browser-reminder:3-day:Assignment-a1:${day(1)}`, category: 'assignment', sourceId: 'a1', title: 'Essay is due in 1 day', read: false, createdAt: new Date().toISOString() },
  { id: 'due-dismissed', eventKey: `assignment:a2:${day(0)}:due`, category: 'assignment', sourceId: 'a2', title: 'Quiz is due today', read: true, dismissedAt: new Date().toISOString(), createdAt: new Date().toISOString() },
  { id: 'orphan', eventKey: `assignment:missing:${day(0)}:due`, category: 'assignment', sourceId: 'missing', title: 'TEST old', read: false, createdAt: new Date().toISOString() }
];
const collection = rows => ({ list: async () => rows, create: async item => { const created = { id: `created-${notifications.length}`, ...item }; notifications.push(created); return created; }, update: async (id, patch) => { notifications = notifications.map(item => item.id === id ? { ...item, ...patch } : item); }, remove: async id => { notifications = notifications.filter(item => item.id !== id); } });
const empty = { list: async () => [] };
const service = createAutomationService({
  storage: { tasks: empty },
  repository: {
    automationSettings: { list: async () => [{ assignments: true, tasks: true, habits: true, goals: true, followups: true, daysBefore: 3 }] },
    assignments: { list: async () => [{ id: 'a1', title: 'Essay', deadline: `${day(1)}T09:00:00`, status: 'Not Started' }, { id: 'a2', title: 'Quiz', deadline: `${day(0)}T09:00:00`, status: 'Not Started' }] },
    habits: empty, generalGoals: empty, jobApplications: empty, reminders: empty, calendarEvents: empty,
    notifications: collection(notifications)
  }
});
await service.run();
assert.equal(notifications.some(item => item.id === 'orphan'), false);
assert.equal(notifications.filter(item => item.eventKey === `assignment:a1:${day(1)}:advance`).length, 1);
assert.equal(notifications.filter(item => item.eventKey === `assignment:a2:${day(0)}:due`).length, 1);
assert.equal(notifications.find(item => item.id === 'due-dismissed')?.dismissedAt !== undefined, true);
console.log('automation reminder tests passed');
