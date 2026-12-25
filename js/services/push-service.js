import { assignmentPushReminders } from '../core/push-utils.js';

const FN = '/.netlify/functions';
// Plain Burmese messages: users should never see raw browser errors such as
// "Failed to fetch". Every failure leaving this service carries one of these.
export const PUSH_MESSAGES = {
  network: 'အင်တာနက် ဆက်သွယ်မှု ပြတ်သွားပါတယ်။ ခဏစောင့်ပြီး ထပ်နှိပ်ကြည့်ပါ။',
  notConfigured: 'Notification စနစ် server မှာ မပြင်ဆင်ရသေးပါဘူး။ နောက်မှ ထပ်စမ်းကြည့်ပါ။',
  failed: 'အဆင်မပြေသွားပါဘူး။ ခဏစောင့်ပြီး ထပ်နှိပ်ကြည့်ပါ။',
  loginFirst: 'အရင် login ဝင်ပြီး email verify လုပ်ထားဖို့ လိုပါတယ်။',
  unsupported: 'ဒီ browser က notification မရနိုင်ပါဘူး။ iPhone ဆိုရင် Student Life ကို Home Screen မှာ အရင်ထည့်ပြီး အဲဒီကဖွင့်ပါ။',
  permissionDenied: 'Notification ခွင့်ပြုချက် မရသေးပါဘူး။ Allow နှိပ်ပေးမှ noti ကျလာမှာပါ။',
};
function pushError(message, code) { const error = new Error(message); error.code = code; return error; }
function asPushError(error) {
  if (error?.code && Object.values(PUSH_MESSAGES).includes(error.message)) return error;
  // fetch() rejects with a TypeError ("Failed to fetch") on network failure.
  if (error instanceof TypeError) return pushError(PUSH_MESSAGES.network, 'network');
  return pushError(PUSH_MESSAGES.failed, 'failed');
}
function urlBase64ToUint8Array(base64) {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, c => c.charCodeAt(0));
}

export function createPushService({ getIdToken }) {
  const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  async function api(path, options = {}) {
    const token = await getIdToken().catch(() => null);
    if (!token) throw pushError(PUSH_MESSAGES.loginFirst, 'login_first');
    let res;
    try {
      res = await fetch(`${FN}/${path}`, { ...options, headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` } });
    } catch (error) { throw asPushError(error); }
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      const error = pushError(res.status === 503 ? PUSH_MESSAGES.notConfigured : PUSH_MESSAGES.failed, body.error || 'failed');
      error.status = res.status;
      throw error;
    }
    return body;
  }
  async function registration() { return navigator.serviceWorker.ready; }
  async function currentSubscription() {
    const reg = await registration().catch(() => null);
    return reg ? reg.pushManager.getSubscription().catch(() => null) : null;
  }
  return {
    supported,
    async status() {
      if (!supported()) return 'unsupported';
      const sub = await currentSubscription();
      return sub ? 'enabled' : (Notification.permission === 'denied' ? 'blocked' : 'disabled');
    },
    // One tap: permission (Allow once) + subscribe + save on the server.
    // Resolves only after the server confirms, so success shown to the user
    // means the server really has the subscription.
    async enable(assignments) {
      try {
        if (!supported()) throw pushError(PUSH_MESSAGES.unsupported, 'unsupported');
        let configRes;
        try { configRes = await fetch(`${FN}/push-config`); } catch (error) { throw asPushError(error); }
        if (!configRes.ok) throw pushError(PUSH_MESSAGES.notConfigured, 'not_configured');
        const { publicKey } = await configRes.json();
        const permission = await Notification.requestPermission();
        if (permission !== 'granted') throw pushError(PUSH_MESSAGES.permissionDenied, 'permission_denied');
        const reg = await registration();
        let sub = await reg.pushManager.getSubscription();
        if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(publicKey) });
        await api('push-subscribe', { method: 'POST', body: JSON.stringify({ subscription: sub.toJSON() }) });
        // Reminders syncing is best-effort here: the subscription is saved,
        // and heal() re-syncs reminders on the next app open if this fails.
        await this.syncReminders(assignments).catch(() => {});
        return 'enabled';
      } catch (error) { throw asPushError(error); }
    },
    async disable() {
      if (!supported()) return 'unsupported';
      const sub = await currentSubscription();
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
    // Auto-heal: if this device already has permission and a subscription,
    // silently re-save both on the server. Fixes a subscription the server
    // never stored (e.g. the save request hit a network drop) with no user
    // action. Never throws; retries once after a short delay on network
    // failure. The verified-email gate still applies via getIdToken.
    async heal(assignments) {
      try {
        if (!supported() || Notification.permission !== 'granted') return false;
        const sub = await currentSubscription();
        if (!sub) return false;
        const attempt = async () => {
          await api('push-subscribe', { method: 'POST', body: JSON.stringify({ subscription: sub.toJSON() }) });
          await api('push-reminders', { method: 'POST', body: JSON.stringify({ reminders: assignmentPushReminders(assignments) }) });
        };
        try { await attempt(); } catch (error) {
          if (error?.code !== 'network') return false;
          await new Promise(resolve => setTimeout(resolve, 3000));
          await attempt();
        }
        return true;
      } catch { return false; }
    },
  };
}
