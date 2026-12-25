
import { json, verifyUser, validSubscription, readRecord, writeRecord, store } from './lib/shared.mjs';
export default async (req) => {
  const user = await verifyUser(req).catch(() => null);
  if (!user) return json(401, { error: 'unauthorized' });
  let body; try { body = await req.json(); } catch { return json(400, { error: 'bad_request' }); }
  if (req.method === 'DELETE' && body?.all === true) {
    await (await store()).delete(user.uid); // account deletion: whole record gone
    return json(200, { ok: true, subscriptions: 0 });
  }
  const sub = validSubscription(body?.subscription);
  if (!sub) return json(400, { error: 'bad_request' });
  const record = await readRecord(user.uid);
  if (req.method === 'POST') {
    // Same device, new account: move the endpoint so the old account's
    // reminders stop arriving on this device.
    const { blobs } = await (await store()).list().catch(() => ({ blobs: [] }));
    for (const blob of blobs) {
      if (blob.key === user.uid) continue;
      const other = await readRecord(blob.key);
      if (other.subscriptions.some(s => s.endpoint === sub.endpoint)) {
        other.subscriptions = other.subscriptions.filter(s => s.endpoint !== sub.endpoint);
        await writeRecord(blob.key, other);
      }
    }
    record.subscriptions = record.subscriptions.filter(s => s.endpoint !== sub.endpoint);
    record.subscriptions.push(sub);
    record.subscriptions = record.subscriptions.slice(-10);
  } else if (req.method === 'DELETE') {
    record.subscriptions = record.subscriptions.filter(s => s.endpoint !== sub.endpoint);
  } else return json(405, { error: 'method_not_allowed' });
  await writeRecord(user.uid, record);
  return json(200, { ok: true, subscriptions: record.subscriptions.length });
};
