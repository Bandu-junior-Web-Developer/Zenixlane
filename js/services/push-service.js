import { assignmentPushReminders } from '../core/push-utils.js';

const FN = '/.netlify/functions';
// Plain Burmese messages: users should never see raw browser errors such as
// "Failed to fetch". Every failure leaving this service carries one of these.
export const PUSH_MESSAGES = {
  network: 'အင်တာနက် ဆက်သွယ်မှု ပြတ်သွားပါတယ်။ ခဏစောင့်ပြီး ထပ်နှိပ်ကြည့်ပါ။',
  notConfigured: 'Notification စနစ် server မှာ မပြင်ဆင်ရသေးပါဘူး။ နောက်မှ ထပ်စမ်းကြည့်ပါ။',
  failed: 'အဆင်မပြေသွားပါဘူး။ ခဏစောင့်ပြီး ထပ်နှိပ်ကြည့်ပါ။',
  loginFirst: 'အရင် login ဝင်ပြီး email verify လုပ်ထားဖို့ လိုပါတယ်။',
  unsupported: 'ဒီ browser က notification မရနိုင်ပါဘူး။ Chrome နဲ့ စမ်းကြည့်ပါ။',
  iosInstall: 'iPhone မှာ အရင် Share → Add to Home Screen လုပ်ပြီး အဲဒီ icon ကနေ ဖွင့်ပါ။',
  permissionDenied: 'Notification ပိတ်ထားပါတယ်။ Browser settings → Notifications မှာ Student Life ကို Allow ပေးပါ။',
};
function pushError(message, code) { const error = new Error(message); error.code = code; return error; }
function asPushError(error) {
  if (error?.code && Object.values(PUSH_MESSAGES).includes(error.message)) return error;
  // TypeError = fetch network failure; AbortError = push service (FCM)
  // unreachable during subscribe, common on filtered/flaky networks.
  if (error instanceof TypeError || error?.name === 'AbortError') return pushError(PUSH_MESSAGES.network, 'network');
  return pushError(PUSH_MESSAGES.failed, 'failed');
}
export function urlBase64ToUint8Array(base64) {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, c => c.charCodeAt(0));
}
export function keyMatches(subscription, publicKeyBytes) {
  const existing = subscription?.options?.applicationServerKey;
  if (!existing) return true; // cannot tell; server save will surface real errors
  const bytes = new Uint8Array(existing);
  return bytes.length === publicKeyBytes.length && bytes.every((b, i) => b === publicKeyBytes[i]);
}
export function isIosNotInstalled(nav = globalThis.navigator, win = globalThis.window) {
  const ua = nav?.userAgent || '';
  const ios = /iPhone|iPad|iPod/.test(ua) || (nav?.platform === 'MacIntel' && nav?.maxTouchPoints > 1);
  if (!ios) return false;
  const standalone = nav?.standalone === true || win?.matchMedia?.('(display-mode: standalone)')?.matches;
  return !standalone;
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export function createPushService({ getIdToken }) {
  const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  let serverConfirmed = false;
  let lastAssignments = null;
  let healQueued = false;
  let healInFlight = null;

  async function fetchWithRetry(url, options, retries = 2) {
    let lastError;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const res = await fetch(url, options);
        if (![500, 502, 504].includes(res.status) || attempt === retries) return res;
        lastError = pushError(PUSH_MESSAGES.failed, 'failed');
      } catch (error) {
        lastError = asPushError(error);
        if (attempt === retries) throw lastError;
      }
      await sleep(800 * (attempt + 1));
    }
    throw lastError;
  }
  async function api(path, options = {}) {
    let token = await getIdToken().catch(() => null);
    if (!token) throw pushError(PUSH_MESSAGES.loginFirst, 'login_first');
    for (let authAttempt = 0; authAttempt < 2; authAttempt++) {
      const { retries, ...fetchOptions } = options;
      const res = await fetchWithRetry(`${FN}/${path}`, { ...fetchOptions, headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` } }, retries);
      const body = await res.json().catch(() => ({}));
      if (res.ok) return body;
      // Expired ID token: force-refresh once and retry.
      if (res.status === 401 && authAttempt === 0) {
        token = await getIdToken(true).catch(() => null);
        if (token) continue;
        throw pushError(PUSH_MESSAGES.loginFirst, 'login_first');
      }
      const error = pushError(res.status === 503 ? PUSH_MESSAGES.notConfigured : PUSH_MESSAGES.failed, body.error || 'failed');
      error.status = res.status;
      throw error;
    }
    throw pushError(PUSH_MESSAGES.failed, 'failed');
  }
  async function publicKeyBytes() {
    const res = await fetchWithRetry(`${FN}/push-config`, undefined);
    if (!res.ok) throw pushError(PUSH_MESSAGES.notConfigured, 'not_configured');
    const { publicKey } = await res.json().catch(() => ({}));
    let bytes;
    try { bytes = urlBase64ToUint8Array(publicKey || ''); } catch { bytes = new Uint8Array(); }
    if (bytes.length !== 65 || bytes[0] !== 4) throw pushError(PUSH_MESSAGES.notConfigured, 'not_configured');
    return bytes;
  }
  const registration = () => navigator.serviceWorker.ready;
  async function currentSubscription() {
    const reg = await registration().catch(() => null);
    return reg ? reg.pushManager.getSubscription().catch(() => null) : null;
  }
  // Return a subscription bound to the current VAPID key, replacing a stale
  // one created with a different key (which the push service would reject).
  async function ensureSubscription() {
    const key = await publicKeyBytes();
    const reg = await registration();
    let sub = await reg.pushManager.getSubscription();
    if (sub && !keyMatches(sub, key)) { await sub.unsubscribe().catch(() => {}); sub = null; }
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    return sub;
  }
  async function saveAll(sub, assignments) {
    await api('push-subscribe', { method: 'POST', body: JSON.stringify({ subscription: sub.toJSON() }) });
    serverConfirmed = true;
    if (assignments) await api('push-reminders', { method: 'POST', body: JSON.stringify({ reminders: assignmentPushReminders(assignments) }) });
  }

  const service = {
    supported,
    serverConfirmed: () => serverConfirmed,
    async status() {
      if (isIosNotInstalled()) return 'ios-install';
      if (!supported()) return 'unsupported';
      if (Notification.permission === 'denied') return 'blocked';
      const sub = await currentSubscription();
      // Truthful: On only when permission is granted AND a subscription exists.
      return sub && Notification.permission === 'granted' ? 'enabled' : 'disabled';
    },
    // One tap: permission (Allow once) + subscribe + save on the server.
    // Resolves only after the server confirms the subscription.
    async enable(assignments) {
      try {
        if (isIosNotInstalled()) throw pushError(PUSH_MESSAGES.iosInstall, 'ios_install');
        if (!supported()) throw pushError(PUSH_MESSAGES.unsupported, 'unsupported');
        if (Notification.permission === 'denied') throw pushError(PUSH_MESSAGES.permissionDenied, 'permission_denied');
        const permission = await Notification.requestPermission();
        if (permission !== 'granted') throw pushError(PUSH_MESSAGES.permissionDenied, 'permission_denied');
        const sub = await ensureSubscription();
        await api('push-subscribe', { method: 'POST', body: JSON.stringify({ subscription: sub.toJSON() }) });
        serverConfirmed = true;
        lastAssignments = assignments;
        await this.syncReminders(assignments).catch(() => {}); // heal covers later
        return 'enabled';
      } catch (error) { throw asPushError(error); }
    },
    async disable() {
      serverConfirmed = false;
      if (!supported()) return 'unsupported';
      const sub = await currentSubscription();
      if (sub) {
        await api('push-subscribe', { method: 'DELETE', body: JSON.stringify({ subscription: sub.toJSON() }) }).catch(() => {});
        await sub.unsubscribe().catch(() => {});
      }
      return 'disabled';
    },
    // Remove this account's whole server record (account deletion).
    async clearServer() {
      serverConfirmed = false;
      await api('push-subscribe', { method: 'DELETE', body: JSON.stringify({ all: true }) }).catch(() => {});
    },
    async sendTest() {
      // No network retry: if the first attempt delivered but the response
      // was lost, a retry would hit the 60s rate limit and look like failure.
      return api('push-test', { method: 'POST', body: '{}', retries: 0 });
    },
    async syncReminders(assignments) {
      if ((await this.status().catch(() => 'disabled')) !== 'enabled') return false;
      await api('push-reminders', { method: 'POST', body: JSON.stringify({ reminders: assignmentPushReminders(assignments) }) });
      return true;
    },
    // Auto-heal: silently re-save subscription + reminders on the server.
    // Fixes a subscription the server never stored, a rotated subscription,
    // a VAPID-key change, and account switches (endpoint re-associates to
    // the signed-in uid server-side). Never throws.
    async heal(assignments) {
      if (assignments) lastAssignments = assignments;
      if (healInFlight) return healInFlight; // one heal at a time: parallel heals race server read-modify-write
      healInFlight = (async () => {
        try {
          if (!supported() || Notification.permission !== 'granted') return false;
          const existing = await currentSubscription();
          if (!existing) return false;
          // If ensure fails after unsubscribing a stale-key subscription,
          // saving `existing` would store a dead endpoint. Fail instead;
          // online/visibility retry will heal when the network recovers.
          const sub = await ensureSubscription();
          await saveAll(sub, lastAssignments);
          return true;
        } catch { return false; } finally { healInFlight = null; }
      })();
      return healInFlight;
    },
  };

  // Retry heal when connectivity returns or the app comes back to front.
  if (typeof window !== 'undefined' && window.addEventListener) {
    const queueHeal = () => {
      if (healQueued) return; // heal with no assignments still re-saves the subscription
      healQueued = true;
      setTimeout(() => { healQueued = false; service.heal(lastAssignments).catch(() => {}); }, 500);
    };
    window.addEventListener('online', queueHeal);
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') queueHeal(); });
    // Service worker rotated the subscription: re-save it right away.
    navigator.serviceWorker?.addEventListener?.('message', event => {
      if (event.data?.type === 'push-subscription-changed') queueHeal();
    });
  }
  return service;
}
