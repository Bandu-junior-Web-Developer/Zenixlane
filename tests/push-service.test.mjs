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

const { createPushService, PUSH_MESSAGES } = await import('../js/services/push-service.js');
const ok = body => ({ ok: true, status: 200, json: async () => body });
const assignments = [{ id: 'a1', title: 'Essay', status: 'Not Started', deadline: new Date(Date.now() + 864e5).toISOString() }];

// Heal re-saves the existing subscription and reminders on the server.
{
  const calls = [];
  globalThis.fetch = async url => { calls.push(url); return ok({}); };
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
  globalThis.fetch = async () => { attempts++; if (attempts === 1) throw new TypeError('Failed to fetch'); return ok({}); };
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

console.log('push-service tests passed');
