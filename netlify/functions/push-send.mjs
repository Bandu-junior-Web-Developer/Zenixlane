
import webpush from 'web-push';
import { store, readRecord, writeRecord } from './lib/shared.mjs';

export default async () => {
  const { VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT } = process.env;
  if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY || !VAPID_SUBJECT) { console.log('push-send not configured'); return new Response('not configured', { status: 503 }); }
  webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
  const now = Date.now(); let users = 0, due = 0, deliveredCount = 0; const errors = [];
  const { blobs } = await store().list().catch(() => ({ blobs: [] }));
  for (const blob of blobs) {
    const uid = blob.key;
    const record = await readRecord(uid);
    if (!record.subscriptions.length) continue; users++;
    let changed = false;
    const sent = new Set(record.sentIds);
    for (const reminder of record.reminders) {
      if (sent.has(reminder.id) || reminder.sendAt > now) continue; due++;
      if (reminder.dueAt < now - 2 * 86400e3) continue; // stale, never send
      const time = new Date(reminder.dueAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Rangoon' });
      const payload = JSON.stringify({ title: 'Assignment due today', body: `${reminder.title} — due ${time}`, url: '/#academic', tag: `assignment-${reminder.id}` });
      let delivered = false;
      for (const sub of [...record.subscriptions]) {
        try { await webpush.sendNotification(sub, payload, { TTL: 86400 }); delivered = true; deliveredCount++; }
        catch (error) {
          errors.push(error?.statusCode || 0);
          if (error?.statusCode === 404 || error?.statusCode === 410) {
            record.subscriptions = record.subscriptions.filter(s => s.endpoint !== sub.endpoint);
            changed = true;
          }
        }
      }
      if (delivered) { sent.add(reminder.id); changed = true; }
    }
    const before = record.reminders.length;
    record.reminders = record.reminders.filter(r => r.dueAt >= now - 2 * 86400e3);
    record.sentIds = [...sent].filter(id => record.reminders.some(r => r.id === id) || sent.has(id)).slice(-500);
    if (changed || record.reminders.length !== before) await writeRecord(uid, record);
  }
  console.log('push-send', JSON.stringify({ users, due, delivered: deliveredCount, errors }));
  return new Response('ok');
};
export const config = { schedule: '*/15 * * * *' };
