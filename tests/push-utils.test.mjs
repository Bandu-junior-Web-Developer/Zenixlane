
import assert from 'node:assert/strict';
import { assignmentPushReminders } from '../js/core/push-utils.js';

// Due tomorrow 23:59, now today -> send tomorrow 08:00 local
let now = new Date(2026, 11, 23, 10, 0);
let r = assignmentPushReminders([{ id: 'a1', title: 'Essay', status: 'Not Started', deadline: new Date(2026, 11, 24, 23, 59).toISOString() }], now);
assert.equal(r.length, 1);
assert.equal(r[0].sendAt, new Date(2026, 11, 24, 8, 0).getTime());

// Due today 23:59, enabled at 10:00 (after 08:00) -> send now
r = assignmentPushReminders([{ id: 'a2', title: 'Quiz', status: 'In Progress', deadline: new Date(2026, 11, 23, 23, 59).toISOString() }], now);
assert.equal(r[0].sendAt, now.getTime());

// Due today, enabled before 08:00 -> 08:00 today
now = new Date(2026, 11, 23, 6, 30);
r = assignmentPushReminders([{ id: 'a3', title: 'Lab', status: 'Not Started', deadline: new Date(2026, 11, 23, 17, 0).toISOString() }], now);
assert.equal(r[0].sendAt, new Date(2026, 11, 23, 8, 0).getTime());

// Submitted / past due / no deadline excluded
now = new Date(2026, 11, 23, 10, 0);
r = assignmentPushReminders([
  { id: 's', title: 'Done', status: 'Submitted', deadline: new Date(2026, 11, 24, 9, 0).toISOString() },
  { id: 'p', title: 'Old', status: 'Not Started', deadline: new Date(2026, 11, 22, 9, 0).toISOString() },
  { id: 'n', title: 'None', status: 'Not Started', deadline: null },
  { id: 'd', title: 'Deleted', status: 'Not Started', deletedAt: 1, deadline: new Date(2026, 11, 24, 9, 0).toISOString() },
], now);
assert.equal(r.length, 0);

// Timezone-proof: 08:00 Asia/Rangoon regardless of device timezone.
// Due 2026-12-24T17:00Z = 23:30 Rangoon Dec 24 -> send Dec 24 01:30Z.
now = new Date('2026-12-23T00:00:00Z');
r = assignmentPushReminders([{ id: 'tz', title: 'TZ', status: 'Not Started', deadline: '2026-12-24T17:00:00Z' }], now);
assert.equal(r[0].sendAt, Date.UTC(2026, 11, 24, 1, 30));
// Due earlier today (Rangoon) still alerts once, immediately.
now = new Date('2026-12-24T10:00:00Z'); // 16:30 Rangoon
r = assignmentPushReminders([{ id: 'late', title: 'Late', status: 'Not Started', deadline: '2026-12-24T08:00:00Z' }], now);
assert.equal(r.length, 1);
assert.equal(r[0].sendAt, now.getTime());
console.log('push-utils tests passed');
