
import crypto from 'node:crypto';
// @netlify/blobs and web-push are imported lazily so the pure helpers below
// (token verification, validation) can be unit-tested without node_modules.
let webpushModule = null;
async function webpush() { return webpushModule ??= (await import('web-push')).default; }

export const PROJECT_ID = 'student-management-app-820f8';
const CERT_URL = 'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
let certCache = { at: 0, certs: null };

export const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
let storeOverride = null;
export function _setStoreForTests(store) { storeOverride = store; }
export function _setWebPushForTests(module) { webpushModule = module; }
// Strong consistency is essential: Blobs defaults to eventual, so a
// subscribe write followed by a reminders read could see the old empty
// record and delete the just-saved subscription (the original bug).
export async function store() {
  if (storeOverride) return storeOverride;
  const { getStore } = await import('@netlify/blobs');
  return getStore('push', { consistency: 'strong' });
}

export async function readRecord(uid) {
  // Never swallow a store error as "empty record": the caller would then
  // write that empty record back over the real subscriptions/reminders.
  const data = await (await store()).get(uid, { type: 'json' });
  return data && typeof data === 'object'
    ? { subscriptions: Array.isArray(data.subscriptions) ? data.subscriptions : [], reminders: Array.isArray(data.reminders) ? data.reminders : [], sentIds: Array.isArray(data.sentIds) ? data.sentIds : [], lastTestAt: Number.isFinite(data.lastTestAt) ? data.lastTestAt : 0 }
    : { subscriptions: [], reminders: [], sentIds: [], lastTestAt: 0 };
}
export async function writeRecord(uid, record, { deleteIfEmpty = true } = {}) {
  const blobs = await store();
  if (!record.subscriptions.length && deleteIfEmpty) { await blobs.delete(uid); return; }
  await blobs.setJSON(uid, { ...record, sentIds: record.sentIds.slice(-500), updatedAt: Date.now() });
}

async function certs() {
  if (certCache.certs && Date.now() - certCache.at < 3600e3) return certCache.certs;
  let res = await fetch(CERT_URL).catch(() => null);
  if (!res?.ok) res = await fetch(CERT_URL); // one retry on transient failure
  if (!res.ok) throw new Error('certs');
  certCache = { at: Date.now(), certs: await res.json() };
  return certCache.certs;
}
const b64url = s => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');

// Verify a Firebase ID token (RS256) without the Admin SDK.
export function verifyToken(token, certsByKid, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (!token || token.length > 8192) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  let header, payload;
  try { header = JSON.parse(b64url(parts[0])); payload = JSON.parse(b64url(parts[1])); } catch { return null; }
  if (header.alg !== 'RS256' || !header.kid) return null;
  const now = nowSeconds;
  if (payload.aud !== PROJECT_ID) return null;
  if (payload.iss !== `https://securetoken.google.com/${PROJECT_ID}`) return null;
  if (!payload.sub || typeof payload.sub !== 'string' || payload.sub.length > 128) return null;
  if (!(payload.exp > now) || !(payload.iat <= now + 300)) return null;
  if (payload.email_verified !== true) return null;
  const pem = certsByKid?.[header.kid];
  if (!pem) return null;
  let ok = false;
  try { ok = crypto.verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), pem, b64url(parts[2])); } catch { return null; }
  return ok ? { uid: payload.sub } : null;
}
export async function verifyUser(req) {
  const auth = req.headers.get('authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!token) return null;
  return verifyToken(token, await certs());
}

const PUSH_HOSTS = ['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com'];
const PUSH_HOST_SUFFIXES = ['.notify.windows.com', '.push.apple.com'];
const normalizeKey = value => value.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export function validSubscription(sub) {
  if (!sub || typeof sub !== 'object') return null;
  const { endpoint, keys } = sub;
  if (typeof endpoint !== 'string' || endpoint.length > 2048) return null;
  let url; try { url = new URL(endpoint); } catch { return null; }
  if (url.protocol !== 'https:') return null;
  // Only real push services: the server POSTs to this URL with a VAPID
  // Authorization header, so arbitrary hosts would be an SSRF/abuse vector.
  if (!PUSH_HOSTS.includes(url.hostname) && !PUSH_HOST_SUFFIXES.some(suffix => url.hostname.endsWith(suffix))) return null;
  if (!keys || typeof keys.p256dh !== 'string' || typeof keys.auth !== 'string') return null;
  if (keys.p256dh.length > 256 || keys.auth.length > 128) return null;
  if (!/^[A-Za-z0-9_+\/-]+={0,2}$/.test(keys.p256dh) || !/^[A-Za-z0-9_+\/-]+={0,2}$/.test(keys.auth)) return null;
  // Some browsers emit padded/standard base64; normalize to base64url and
  // validate decoded shape (65-byte uncompressed point, 16-byte auth secret)
  // so a malformed key is rejected here instead of failing at send time.
  const p256dh = normalizeKey(keys.p256dh), auth = normalizeKey(keys.auth);
  const point = b64url(p256dh), secret = b64url(auth);
  if (point.length !== 65 || point[0] !== 4 || secret.length < 16) return null;
  return { endpoint, keys: { p256dh, auth } };
}

export function validReminders(input) {
  if (!Array.isArray(input) || input.length > 200) return null;
  const now = Date.now(), horizon = now + 2 * 365 * 86400e3, out = [];
  for (const r of input) {
    if (!r || typeof r.id !== 'string' || !r.id || r.id.length > 128) return null;
    if (typeof r.title !== 'string' || !r.title.trim() || r.title.length > 200) return null;
    if (!Number.isFinite(r.dueAt) || !Number.isFinite(r.sendAt)) return null;
    if (r.dueAt < now - 2 * 86400e3 || r.dueAt > horizon || r.sendAt > horizon) return null;
    out.push({ id: r.id, title: r.title.trim(), dueAt: Math.round(r.dueAt), sendAt: Math.round(r.sendAt) });
  }
  return out;
}

// Send one push, retrying once on transient push-service failure (5xx or
// network). Returns 'delivered', 'gone' (404/410: prune), or the status code.
export async function sendPush(sub, payload, ttl = 86400) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await (await webpush()).sendNotification(sub, payload, { TTL: ttl, urgency: 'high' });
      return 'delivered';
    } catch (error) {
      const code = error?.statusCode || 0;
      if (code === 404 || code === 410) return 'gone';
      if (attempt === 0 && (code === 0 || code >= 500)) {
        await new Promise(resolve => setTimeout(resolve, 1000));
        continue;
      }
      return code;
    }
  }
  return 0;
}
export async function configureWebPush() {
  const { VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT } = process.env;
  if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY || !VAPID_SUBJECT) return false;
  // Subject must be a mailto: or https: URL or web-push rejects it.
  if (!/^(mailto:|https:\/\/)/.test(VAPID_SUBJECT)) return false;
  try { (await webpush()).setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY); return true; }
  catch { return false; }
}
// Dedupe key includes dueAt: editing an assignment to a new date must
// notify again, which a bare id in sentIds would block forever.
export const sentKey = reminder => `${reminder.id}:${reminder.dueAt}`;
