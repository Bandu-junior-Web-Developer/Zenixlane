
import { store, readRecord, writeRecord, sendPush, configureWebPush, sentKey } from './lib/shared.mjs';

export default async () => {
  if (!(await configureWebPush())) { console.log('push-send not configured'); return new Response('not configured', { status: 503 }); }
  const now = Date.now(); let users = 0, due = 0, deliveredCount = 0; const errors = [];
  const { blobs } = await (await store()).list().catch(error => { console.log('push-send list failed', error?.message); return { blobs: [] }; });
  for (const blob of blobs) {
    const uid = blob.key;
    let record; try { record = await readRecord(uid); } catch (error) { console.log('push-send read failed', error?.message); continue; }
    if (!record.subscriptions.length) continue; users++;
    let changed = false;
    const sent = new Set(record.sentIds);
    for (const reminder of record.reminders) {
      if (sent.has(sentKey(reminder)) || reminder.sendAt > now) continue; due++;
      if (reminder.dueAt < now - 2 * 86400e3) continue; // stale, never send
      const time = new Date(reminder.dueAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Rangoon' });
      const payload = JSON.stringify({ title: 'Assignment due today', body: `${reminder.title} — due ${time}`, url: '/#academic', tag: `assignment-${reminder.id}` });
      let delivered = false;
      for (const sub of [...record.subscriptions]) {
        const result = await sendPush(sub, payload, 86400);
        if (result === 'delivered') { delivered = true; deliveredCount++; }
        else {
          errors.push(result === 'gone' ? 410 : result);
          if (result === 'gone') {
            record.subscriptions = record.subscriptions.filter(s => s.endpoint !== sub.endpoint);
            changed = true;
          }
        }
      }
      if (delivered) { sent.add(sentKey(reminder)); changed = true; }
    }
    const before = record.reminders.length;
    record.reminders = record.reminders.filter(r => r.dueAt >= now - 2 * 86400e3);
    record.sentIds = [...sent].filter(key => record.reminders.some(r => sentKey(r) === key)).slice(-500);
    if (changed || record.reminders.length !== before) await writeRecord(uid, record).catch(error => console.log('push-send write failed', error?.message));
  }
  console.log('push-send', JSON.stringify({ users, due, delivered: deliveredCount, errors }));
  return new Response('ok');
};
export const config = { schedule: '*/15 * * * *' };
