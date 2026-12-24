
import { assignmentPushReminders } from '../core/push-utils.js';

const FN = '/.netlify/functions';
function urlBase64ToUint8Array(base64) {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, c => c.charCodeAt(0));
}

export function createPushService({ getIdToken }) {
  const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  async function api(path, options = {}) {
    const token = await getIdToken();
    if (!token) throw new Error('Log in with a verified email first.');
    const res = await fetch(`${FN}/${path}`, { ...options, headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` } });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) { const error = new Error(res.status === 503 ? 'Push notifications are not set up on the server yet.' : 'Push notification request failed. Please try again.'); error.code = body.error || ''; error.status = res.status; throw error; }
    return body;
  }
  async function registration() { return navigator.serviceWorker.ready; }
  return {
    supported,
    async status() {
      if (!supported()) return 'unsupported';
      const reg = await registration().catch(() => null);
      const sub = reg ? await reg.pushManager.getSubscription().catch(() => null) : null;
      return sub ? 'enabled' : (Notification.permission === 'denied' ? 'blocked' : 'disabled');
    },
    async enable(assignments) {
      if (!supported()) throw new Error('This browser does not support push notifications. On iPhone, add Student Life to the Home Screen first.');
      const configRes = await fetch(`${FN}/push-config`);
      if (!configRes.ok) throw new Error('Push notifications are not set up on the server yet.');
      const { publicKey } = await configRes.json();
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') throw new Error('Notification permission was not granted.');
      const reg = await registration();
      let sub = await reg.pushManager.getSubscription();
      if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(publicKey) });
      await api('push-subscribe', { method: 'POST', body: JSON.stringify({ subscription: sub.toJSON() }) });
      await this.syncReminders(assignments);
      return 'enabled';
    },
    async disable() {
      if (!supported()) return 'unsupported';
      const reg = await registration().catch(() => null);
      const sub = reg ? await reg.pushManager.getSubscription().catch(() => null) : null;
      if (sub) {
        await api('push-subscribe', { method: 'DELETE', body: JSON.stringify({ subscription: sub.toJSON() }) }).catch(() => {});
        await sub.unsubscribe().catch(() => {});
      }
      return 'disabled';
    },
    async sendTest() {
      return api('push-test', { method: 'POST', body: '{}' });
    },
    async syncReminders(assignments) {
      if ((await this.status().catch(() => 'disabled')) !== 'enabled') return false;
      await api('push-reminders', { method: 'POST', body: JSON.stringify({ reminders: assignmentPushReminders(assignments) }) });
      return true;
    },
  };
}
