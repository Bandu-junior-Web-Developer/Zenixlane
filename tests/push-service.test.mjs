import assert from 'node:assert/strict';

// Minimal browser globals for the push service.
const subscription = { toJSON: () => ({ endpoint: 'https://push.example/sub', keys: { p256dh: 'x', auth: 'y' } }) };
let permission = 'granted';
globalThis.Notification = { get permission() { return permission; }, requestPermission: async () => permission };
globalThis.window = { PushManager: function PushManager() {}, Notification: globalThis.Notification };
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: {
    serviceWorker: {
      ready: Promise.resolve({ pushManager: { getSubscription: async () => subscription, subscribe: async () => subscription } }),
    },
  },
});

const { createPushService, PUSH_MESSAGES, keyMatches, isIosNotInstalled, urlBase64ToUint8Array } = await import('../js/services/push-service.js');
const PUBLIC_KEY = Buffer.concat([Buffer.from([4]), Buffer.alloc(64)]).toString('base64url');
const withConfig = handler => async (url, options) => url.endsWith('push-config') ? ok({ publicKey: PUBLIC_KEY }) : handler(url, options);
const ok = body => ({ ok: true, status: 200, json: async () => body });
const assignments = [{ id: 'a1', title: 'Essay', status: 'Not Started', deadline: new Date(Date.now() + 864e5).toISOString() }];

// Heal re-saves the existing subscription and reminders on the server.
{
  const calls = [];
  globalThis.fetch = withConfig(async url => { calls.push(url); return ok({}); });
  const service = createPushService({ getIdToken: async () => 'token' });
  assert.equal(await service.heal(assignments), true);
  assert.deepEqual(calls, ['/.netlify/functions/push-subscribe', '/.netlify/functions/push-reminders']);
}

// Heal does nothing without granted permission (Allow is still required once).
{
  permission = 'default';
  let fetched = false;
  globalThis.fetch = async () => { fetched = true; return ok({}); };
  const service = createPushService({ getIdToken: async () => 'token' });
  assert.equal(await service.heal(assignments), false);
  assert.equal(fetched, false);
  permission = 'granted';
}

// Heal retries once after a network failure, then succeeds silently.
{
  let attempts = 0;
  globalThis.fetch = withConfig(async () => { attempts++; if (attempts === 1) throw new TypeError('Failed to fetch'); return ok({}); });
  const service = createPushService({ getIdToken: async () => 'token' });
  assert.equal(await service.heal(assignments), true);
  assert.equal(attempts, 3); // failed subscribe, retried subscribe, reminders
}

// Enable network failure shows plain Burmese, never raw "Failed to fetch".
{
  globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
  const service = createPushService({ getIdToken: async () => 'token' });
  await assert.rejects(service.enable(assignments), error => {
    assert.equal(error.message, PUSH_MESSAGES.network);
    assert.equal(error.code, 'network');
    assert.ok(!error.message.includes('Failed to fetch'));
    return true;
  });
}

// Test-notification server errors keep their code for Burmese mapping in the UI.
{
  globalThis.fetch = async () => ({ ok: false, status: 409, json: async () => ({ error: 'no_subscription' }) });
  const service = createPushService({ getIdToken: async () => 'token' });
  await assert.rejects(service.sendTest(), error => error.code === 'no_subscription');
}


// Expired token: 401 forces one token refresh and retries.
{
  let fetches = 0; const tokenCalls = [];
  globalThis.fetch = async () => { fetches++; return fetches === 1 ? { ok: false, status: 401, json: async () => ({ error: 'unauthorized' }) } : ok({ delivered: 1 }); };
  const service = createPushService({ getIdToken: async force => { tokenCalls.push(Boolean(force)); return 'token'; } });
  assert.deepEqual(await service.sendTest(), { delivered: 1 });
  assert.deepEqual(tokenCalls, [false, true]);
}
// Status is truthful: subscription alone is not "enabled" when blocked.
{
  permission = 'denied';
  const service = createPushService({ getIdToken: async () => 'token' });
  assert.equal(await service.status(), 'blocked');
  permission = 'granted';
  assert.equal(await service.status(), 'enabled');
}
// VAPID key mismatch detection + iOS not-installed detection.
{
  const key = urlBase64ToUint8Array(PUBLIC_KEY);
  assert.equal(keyMatches({ options: { applicationServerKey: key.buffer } }, key), true);
  const other = new Uint8Array(65); other[0] = 4; other[1] = 9;
  assert.equal(keyMatches({ options: { applicationServerKey: other.buffer } }, key), false);
  assert.equal(isIosNotInstalled({ userAgent: 'iPhone', standalone: false }, { matchMedia: () => ({ matches: false }) }), true);
  assert.equal(isIosNotInstalled({ userAgent: 'iPhone', standalone: true }, {}), false);
  assert.equal(isIosNotInstalled({ userAgent: 'Android' }, {}), false);
}
console.log('push-service tests passed');
