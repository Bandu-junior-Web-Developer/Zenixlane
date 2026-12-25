import webpush from 'web-push';
import { json, verifyUser, readRecord, writeRecord } from './lib/shared.mjs';

// Send one test notification to the signed-in user's own devices, so delivery
// can be checked in seconds instead of waiting for the 15-minute schedule.
// Returns counts and push-service status codes only (no endpoints).
export default async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'method_not_allowed' });
  const user = await verifyUser(req).catch(() => null);
  if (!user) return json(401, { error: 'unauthorized' });
  const { VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT } = process.env;
  if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY || !VAPID_SUBJECT) return json(503, { error: 'not_configured' });
  const record = await readRecord(user.uid);
  const now = Date.now();
  if (now - (record.lastTestAt || 0) < 60e3) return json(429, { error: 'too_soon' });
  if (!record.subscriptions.length) return json(409, { error: 'no_subscription', subscriptions: 0, reminders: record.reminders.length });
  try { webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY); }
  catch { return json(503, { error: 'bad_vapid_config' }); }
  record.lastTestAt = now;
  const payload = JSON.stringify({ title: 'Student Life test', body: 'Closed-app notifications are working on this device.', url: '/#notifications', tag: 'student-life-test' });
  let delivered = 0; const errors = [];
  for (const sub of [...record.subscriptions]) {
    try { await webpush.sendNotification(sub, payload, { TTL: 3600 }); delivered++; }
    catch (error) {
      errors.push(error?.statusCode || 0);
      if (error?.statusCode === 404 || error?.statusCode === 410) record.subscriptions = record.subscriptions.filter(s => s.endpoint !== sub.endpoint);
    }
  }
  await writeRecord(user.uid, record);
  console.log('push-test', JSON.stringify({ delivered, failed: errors.length, errors }));
  return json(200, { ok: delivered > 0, delivered, failed: errors.length, errors, subscriptions: record.subscriptions.length, reminders: record.reminders.length });
};
