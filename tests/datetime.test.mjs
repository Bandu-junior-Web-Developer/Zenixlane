import assert from 'node:assert/strict';
import {
  localDateTimeInputToIso,
  localDayKey,
  parseDateValue,
  toLocalDateTimeInput
} from '../js/core/datetime.js';

// Run with: TZ=Asia/Rangoon node tests/datetime.test.mjs
const entered = '2026-12-18T10:00';
const stored = localDateTimeInputToIso(entered);
assert.equal(stored, '2026-12-18T03:30:00.000Z');
assert.equal(toLocalDateTimeInput(stored), entered);
assert.equal(localDayKey(stored), '2026-12-18');

// Repeated edit/save cycles must not drift by the UTC offset.
let value = entered;
for (let i = 0; i < 5; i += 1) {
  value = toLocalDateTimeInput(localDateTimeInputToIso(value));
  assert.equal(value, entered);
}

// Naive calendar-event values are local wall-clock values, not UTC.
assert.equal(toLocalDateTimeInput('2026-12-18T10:00'), entered);
assert.equal(parseDateValue('2026-12-18').getHours(), 0);

console.log('datetime tests passed');
