
import { json, verifyUser, validReminders, readRecord, writeRecord } from './lib/shared.mjs';
export default async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'method_not_allowed' });
  const user = await verifyUser(req).catch(() => null);
  if (!user) return json(401, { error: 'unauthorized' });
  let body; try { body = await req.json(); } catch { return json(400, { error: 'bad_request' }); }
  const reminders = validReminders(body?.reminders);
  if (!reminders) return json(400, { error: 'bad_request' });
  const record = await readRecord(user.uid);
  record.reminders = reminders; // sentIds retained for dedupe
  await writeRecord(user.uid, record);
  return json(200, { ok: true, reminders: reminders.length, subscribed: record.subscriptions.length > 0 });
};
