import assert from 'node:assert/strict';
import crypto from 'node:crypto';

// Full server-flow simulation: mock Blobs store, mock web-push, mocked
// Google cert endpoint, locally signed Firebase-shaped ID token.
const shared = await import('../netlify/functions/lib/shared.mjs');
const { _setStoreForTests, _setWebPushForTests, validSubscription, verifyToken, sentKey } = shared;

const blobs = new Map();
_setStoreForTests({
  get: async key => blobs.get(key) ?? null,
  setJSON: async (key, value) => { blobs.set(key, structuredClone(value)); },
  delete: async key => { blobs.delete(key); },
  list: async () => ({ blobs: [...blobs.keys()].map(key => ({ key })) }),
});
let sendResult = 'delivered'; const sentPayloads = [];
_setWebPushForTests({
  setVapidDetails: (subject) => { if (!/^(mailto:|https:\/\/)/.test(subject)) throw new Error('bad subject'); },
  sendNotification: async (sub, payload) => {
    if (sendResult === 'gone') { const e = new Error('gone'); e.statusCode = 410; throw e; }
    sentPayloads.push({ endpoint: sub.endpoint, payload: JSON.parse(payload) });
  },
});
process.env.VAPID_PUBLIC_KEY = 'pub'; process.env.VAPID_PRIVATE_KEY = 'priv';
process.env.VAPID_SUBJECT = 'mailto:test@example.com';

const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const pubPem = publicKey.export({ type: 'spki', format: 'pem' });
globalThis.fetch = async () => ({ ok: true, json: async () => ({ kid1: pubPem }) });
const b64u = value => Buffer.from(value).toString('base64url');
function makeToken(overrides = {}) {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: 'RS256', kid: 'kid1' };
  const payload = { aud: shared.PROJECT_ID, iss: `https://securetoken.google.com/${shared.PROJECT_ID}`, sub: 'user1', exp: now + 3600, iat: now, email_verified: true, ...overrides };
  const input = `${b64u(JSON.stringify(header))}.${b64u(JSON.stringify(payload))}`;
  return `${input}.${crypto.sign('RSA-SHA256', Buffer.from(input), privateKey).toString('base64url')}`;
}
const token = makeToken();
assert.deepEqual(verifyToken(token, { kid1: pubPem }), { uid: 'user1' });
assert.equal(verifyToken(makeToken({ email_verified: false }), { kid1: pubPem }), null);
assert.equal(verifyToken(makeToken({ exp: 1 }), { kid1: pubPem }), null);
assert.equal(verifyToken(`${token}x`, { kid1: pubPem }), null);
assert.equal(verifyToken(makeToken({ aud: 'other' }), { kid1: pubPem }), null);

const subscribe = (await import('../netlify/functions/push-subscribe.mjs')).default;
const remindersFn = (await import('../netlify/functions/push-reminders.mjs')).default;
const testFn = (await import('../netlify/functions/push-test.mjs')).default;
const sendFn = (await import('../netlify/functions/push-send.mjs')).default;
const req = (method, body, auth = token) => new Request('https://example.com/.netlify/functions/x', {
  method, headers: { 'content-type': 'application/json', authorization: `Bearer ${auth}` }, body: JSON.stringify(body),
});

// Realistic Chrome subscription, with padded standard-base64 keys.
const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
const subscription = {
  endpoint: 'https://fcm.googleapis.com/fcm/send/' + 'a'.repeat(140),
  keys: { p256dh: ecdh.getPublicKey().toString('base64'), auth: crypto.randomBytes(16).toString('base64') },
};
assert.ok(validSubscription(subscription), 'padded keys accepted');
assert.ok(!validSubscription(subscription).keys.p256dh.includes('='), 'keys normalized to base64url');
assert.equal(validSubscription({ ...subscription, endpoint: 'https://evil.example.com/x' }), null, 'non-push host rejected');
assert.equal(validSubscription({ ...subscription, keys: { p256dh: 'AAAA', auth: subscription.keys.auth } }), null, 'bad point rejected');

// Reminders before subscribe must not delete the record (eventual-consistency
// regression: subscribe write, then a stale reminders read erased it).
let res = await remindersFn(req('POST', { reminders: [{ id: 'a1', title: 'Essay', dueAt: Date.now() + 3600e3, sendAt: Date.now() - 1000 }] }));
assert.equal(res.status, 200);
assert.ok(blobs.has('user1'), 'record kept with reminders only');
res = await subscribe(req('POST', { subscription }));
assert.equal(res.status, 200);
assert.equal(blobs.get('user1').subscriptions.length, 1);
assert.equal(blobs.get('user1').reminders.length, 1, 'reminders survive subscribe');

// Test notification delivers, then rate-limits.
res = await testFn(req('POST', {}));
assert.deepEqual([(await res.json()).delivered], [1]);
res = await testFn(req('POST', {}));
assert.equal(res.status, 429);

// Scheduled send delivers due reminder once; dedupe key includes dueAt.
await sendFn();
assert.equal(sentPayloads.filter(p => p.payload.title === 'Assignment due today').length, 1);
assert.ok(blobs.get('user1').sentIds.includes(sentKey(blobs.get('user1').reminders[0])));
await sendFn();
assert.equal(sentPayloads.filter(p => p.payload.title === 'Assignment due today').length, 1, 'no resend');
// Editing the assignment to a new due date notifies again.
const edited = { ...blobs.get('user1').reminders[0], dueAt: Date.now() + 7200e3, sendAt: Date.now() - 1000 };
await remindersFn(req('POST', { reminders: [edited] }));
await sendFn();
assert.equal(sentPayloads.filter(p => p.payload.title === 'Assignment due today').length, 2, 'edited due date resends');

// Gone subscription is pruned and the empty record deleted.
sendResult = 'gone';
blobs.get('user1').lastTestAt = 0;
res = await testFn(req('POST', {}));
assert.equal((await res.json()).delivered, 0);
assert.equal(blobs.has('user1'), false, 'pruned record deleted');

// Unauthenticated requests are rejected.
res = await subscribe(req('POST', { subscription }, 'bad.token.here'));
assert.equal(res.status, 401);

console.log('push-server tests passed');
