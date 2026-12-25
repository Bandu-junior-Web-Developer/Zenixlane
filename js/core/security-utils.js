// Security helpers: HTML escaping, backup validation/encryption, auth errors.
// Pure and dependency-free so they can be unit-tested in Node.

export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function authErrorMessage(error) {
  const code = error?.code || '';
  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
    case 'auth/invalid-email':
      return 'Email or password is incorrect. Check them and try again.';
    case 'auth/email-already-in-use':
      return 'An account with this email may already exist. Try logging in instead.';
    case 'auth/weak-password':
      return 'Choose a stronger password with at least 8 characters.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a while before trying again.';
    case 'auth/network-request-failed':
      return 'Could not reach the account service. Check your connection and try again.';
    case 'auth/requires-recent-login':
      return 'For security, please log in again and retry.';
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return 'Google sign-in was cancelled. You can try again or use email and password.';
    case 'auth/popup-blocked':
      return 'Your browser blocked the Google sign-in window. Allow popups for this site and try again.';
    case 'auth/account-exists-with-different-credential':
      return 'An account with this email already exists with a different sign-in method. Try logging in with email and password.';
    case 'auth/operation-not-allowed':
      return 'Google sign-in is not available yet. Please use email and password.';
    case 'auth/user-disabled':
      return 'This account is unavailable. You can keep using Student Life on this device.';
    default:
      return 'Account action could not be completed. You can keep using Student Life on this device.';
  }
}

// ---- Backup validation (S4) ----
// Only these stores may be imported. Sync-internal stores
// (pendingOperations/conflicts/syncMetadata) are stripped so a crafted
// backup cannot inject sync operations that would push to the cloud.
export const BACKUP_IMPORT_STORES = ['tasks', 'settings', 'records', 'tombstones', 'migrationJournal'];
export const BACKUP_MAX_BYTES = 10 * 1024 * 1024;
const MAX_ROWS = 20000;
const MAX_STRING = 100000;
const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

// Field whitelist per store (union of fields the app itself writes).
const TASK_FIELDS = new Set(['id', 'storageId', 'logicalId', 'ownerScope', 'title', 'done', 'createdAt', 'updatedAt', 'version', 'deletedAt', 'syncState']);
const SETTINGS_FIELDS = new Set(['key', 'logicalKey', 'value', 'ownerScope']);
const RECORD_FIELDS = new Set([
  'id', 'storageId', 'logicalId', 'ownerScope', 'collection', 'version', 'createdAt', 'updatedAt', 'deletedAt', 'syncState',
  'title', 'name', 'code', 'instructor', 'term', 'credits', 'archived', 'courseId', 'courseName', 'deadline', 'status',
  'priority', 'estimatedHours', 'notes', 'startedAt', 'endedAt', 'duration', 'content', 'category', 'tags', 'pinned',
  'word', 'meaning', 'example', 'language', 'programmingLanguage', 'description', 'url', 'amount', 'type', 'date',
  'note', 'month', 'limit', 'targetAmount', 'currentAmount', 'targetDate', 'progress', 'frequency', 'selectedDays',
  'startDate', 'checkIns', 'start', 'end', 'eventType', 'allDay', 'remind', 'reminderMinutes', 'assignmentId',
  'provider', 'level', 'organization', 'issueDate', 'expiryDate', 'credentialUrl', 'company', 'role', 'location',
  'appliedDate', 'applicationDeadline', 'followUpDate', 'fullName', 'professionalTitle', 'email', 'phone', 'summary',
  'skills', 'links', 'daysBefore', 'time', 'repeat', 'sourceType', 'sourceId', 'read', 'dismissedAt', 'message',
  'assignments', 'tasks', 'habits', 'goals', 'followups', 'enabled', 'sound', 'dailyGoal', 'weeklyGoal'
]);
const TOMBSTONE_FIELDS = new Set(['id', 'ownerScope', 'collection', 'recordId', 'storageId', 'logicalId', 'version', 'deletedAt', 'createdAt', 'updatedAt', 'syncState', 'ownerUid', 'schemaVersion']);
const JOURNAL_FIELDS = new Set(['id', 'status', 'completedAt', 'failedAt', 'message', 'ownerScope']);
const STORE_FIELDS = { tasks: TASK_FIELDS, settings: SETTINGS_FIELDS, records: RECORD_FIELDS, tombstones: TOMBSTONE_FIELDS, migrationJournal: JOURNAL_FIELDS };

function validScalar(value, depth = 0) {
  if (value === null || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value) && Math.abs(value) <= 1e15;
  if (typeof value === 'string') return value.length <= MAX_STRING;
  if (Array.isArray(value)) return value.length <= 1000 && value.every(item => validScalar(item, depth + 1) && typeof item !== 'object');
  if (typeof value === 'object' && depth < 2) {
    const entries = Object.entries(value);
    return entries.length <= 50 && entries.every(([k, v]) => !DANGEROUS_KEYS.has(k) && k.length <= 100 && validScalar(v, depth + 1));
  }
  return false;
}

export function sanitizeBackup(backup, activeOwnerScope) {
  if (!backup || typeof backup !== 'object' || Array.isArray(backup)) throw new Error('Invalid backup file.');
  if (backup.formatVersion !== 1) throw new Error('Unsupported backup version.');
  if (backup.ownerScope !== activeOwnerScope) throw new Error('This backup belongs to a different on-device space and cannot be imported here.');
  if (!backup.collections || typeof backup.collections !== 'object' || Array.isArray(backup.collections)) throw new Error('Invalid backup file.');
  const clean = {};
  let totalRows = 0;
  for (const store of BACKUP_IMPORT_STORES) {
    const rows = backup.collections[store];
    if (rows === undefined) { clean[store] = []; continue; }
    if (!Array.isArray(rows)) throw new Error('Invalid backup file.');
    totalRows += rows.length;
    if (totalRows > MAX_ROWS) throw new Error('Backup file is too large to import safely.');
    const allowed = STORE_FIELDS[store];
    clean[store] = rows.map(row => {
      if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error('Invalid backup record.');
      const keyField = store === 'settings' ? 'key' : 'id';
      if (typeof row[keyField] !== 'string' || !row[keyField] || row[keyField].length > 512) throw new Error('Invalid backup record.');
      if ((row.ownerScope || 'local') !== activeOwnerScope) throw new Error('Backup contains records from a different on-device space.');
      const out = {};
      for (const [field, value] of Object.entries(row)) {
        if (DANGEROUS_KEYS.has(field)) throw new Error('Invalid backup record.');
        if (!allowed.has(field)) continue; // strip unknown fields
        if (!validScalar(value)) throw new Error('Invalid backup record value.');
        out[field] = value;
      }
      return out;
    });
  }
  return clean;
}

// Remove sync-internal stores and deleted payloads before export.
export function sanitizeExport(collections) {
  const out = {};
  for (const store of BACKUP_IMPORT_STORES) {
    const rows = Array.isArray(collections?.[store]) ? collections[store] : [];
    out[store] = store === 'tombstones'
      ? rows.map(row => ({ id: row.id, ownerScope: row.ownerScope, collection: row.collection, recordId: row.recordId, version: row.version, deletedAt: row.deletedAt || null }))
      : rows;
  }
  return out;
}

// ---- Optional password-encrypted backup (AES-GCM + PBKDF2) ----
const enc = new TextEncoder();
const dec = new TextDecoder();
const toB64 = bytes => { const view = new Uint8Array(bytes); let text = ''; for (let i = 0; i < view.length; i += 32768) text += String.fromCharCode(...view.subarray(i, i + 32768)); return btoa(text); };
const fromB64 = text => Uint8Array.from(atob(text), c => c.charCodeAt(0));

async function deriveKey(password, salt) {
  const material = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 210000, hash: 'SHA-256' },
    material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']
  );
}

export async function encryptBackup(backup, password) {
  if (!password || password.length < 8) throw new Error('Use a backup password of at least 8 characters.');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(password, salt);
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(backup)));
  return { formatVersion: 2, encrypted: true, kdf: 'PBKDF2-SHA256-210000', salt: toB64(salt), iv: toB64(iv), data: toB64(cipher) };
}

export async function decryptBackup(file, password) {
  if (!file?.encrypted) return file;
  if (!password) throw new Error('Enter the backup password in Settings, then import again.');
  try {
    const key = await deriveKey(password, fromB64(file.salt));
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(file.iv) }, key, fromB64(file.data));
    return JSON.parse(dec.decode(plain));
  } catch {
    throw new Error('Could not decrypt this backup. Check the backup password.');
  }
}
