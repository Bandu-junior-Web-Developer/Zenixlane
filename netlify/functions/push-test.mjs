import { json, verifyUser, readRecord, writeRecord, sendPush, configureWebPush } from './lib/shared.mjs';

// Send one test notification to the signed-in user's own devices, so delivery
// can be checked in seconds instead of waiting for the 15-minute schedule.
// Returns counts and push-service status codes only (no endpoints).
export default async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'method_not_allowed' });
  const user = await verifyUser(req).catch(() => null);
  if (!user) return json(401, { error: 'unauthorized' });
  if (!(await configureWebPush())) return json(503, { error: 'not_configured' });
  const record = await readRecord(user.uid);
  const now = Date.now();
  if (now - (record.lastTestAt || 0) < 60e3) return json(429, { error: 'too_soon' });
  if (!record.subscriptions.length) return json(409, { error: 'no_subscription', subscriptions: 0, reminders: record.reminders.length });
  record.lastTestAt = now;
  const payload = JSON.stringify({ title: 'Student Life test', body: 'Closed-app notifications are working on this device.', url: '/#notifications', tag: 'student-life-test' });
  let delivered = 0; const errors = [];
  for (const sub of [...record.subscriptions]) {
    const result = await sendPush(sub, payload, 3600);
    if (result === 'delivered') delivered++;
    else {
      errors.push(result === 'gone' ? 410 : result);
      if (result === 'gone') record.subscriptions = record.subscriptions.filter(s => s.endpoint !== sub.endpoint);
    }
  }
  if (!delivered && errors.every(code => code !== 410)) record.lastTestAt = 0; // transient: allow immediate retry
  await writeRecord(user.uid, record);
  console.log('push-test', JSON.stringify({ delivered, failed: errors.length, errors }));
  return json(200, { ok: delivered > 0, delivered, failed: errors.length, errors, subscriptions: record.subscriptions.length, reminders: record.reminders.length });
};
