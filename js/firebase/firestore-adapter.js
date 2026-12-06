import { getFirebaseAuth, getFirestore, loadFirestoreModule } from './firebase-runtime.js';

const COLLECTIONS = new Set(['tasks', 'courses', 'assignments', 'studySessions', 'notes', 'transactions', 'goals', 'habits', 'calendarEvents']);
const ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const SYSTEM_FIELDS = new Set(['id', 'ownerUid', 'schemaVersion', 'version', 'baseVersion', 'createdAt', 'updatedAt', 'deletedAt']);

function validatePath(collection, id) {
  if (!COLLECTIONS.has(collection)) throw new Error(`Unsupported Firestore collection: ${collection}`);
  if (id !== undefined && (typeof id !== 'string' || !ID_PATTERN.test(id))) throw new Error('Invalid Firestore document ID.');
}

function conflictError(collection, id, expectedVersion, actualVersion) {
  const error = new Error(`Firestore version conflict for ${collection}/${id}.`);
  error.code = 'conflict'; error.reason = 'stale-version'; error.collection = collection; error.documentId = id;
  error.expectedVersion = expectedVersion; error.actualVersion = actualVersion;
  return error;
}

function applicationPayload(record = {}) {
  const source = record.payload && typeof record.payload === 'object' ? record.payload : Object.fromEntries(Object.entries(record).filter(([field]) => field !== 'id'));
  for (const field of SYSTEM_FIELDS) if (Object.prototype.hasOwnProperty.call(source, field)) throw new Error(`System field cannot be included in payload: ${field}`);
  return { ...source };
}

export function createFirestoreAdapter(dependencies = { getFirebaseAuth, getFirestore, loadFirestoreModule }) {
  async function context(collection, id) {
    validatePath(collection, id);
    const auth = await dependencies.getFirebaseAuth(); const uid = auth.currentUser?.uid;
    if (!uid) throw new Error('Authentication is required for database access.');
    const firestore = await dependencies.getFirestore(); const sdk = await dependencies.loadFirestoreModule();
    return { uid, firestore, sdk, reference: id === undefined ? null : sdk.doc(firestore, 'users', uid, collection, id) };
  }
  return {
    async list(collection, options = {}) {
      const { uid, firestore, sdk } = await context(collection); const reference = sdk.collection(firestore, 'users', uid, collection);
      const snapshot = await sdk.getDocs(options.query ? options.query(reference, sdk) : reference);
      return snapshot.docs.filter(document => !document.data().deletedAt).map(document => ({ id: document.id, ...document.data().payload }));
    },
    async get(collection, id) {
      const { reference, sdk } = await context(collection, id); const snapshot = await sdk.getDoc(reference);
      if (!snapshot.exists() || snapshot.data().deletedAt) return null;
      return { id: snapshot.id, ...snapshot.data().payload };
    },
    async create(collection, record = {}) {
      const id = record.id || crypto.randomUUID(); const { uid, reference, sdk } = await context(collection, id); const payload = applicationPayload(record);
      await sdk.setDoc(reference, { ownerUid: uid, schemaVersion: 1, version: 1, payload, createdAt: sdk.serverTimestamp(), updatedAt: sdk.serverTimestamp(), deletedAt: null });
      return { id, ...payload, ownerUid: uid, schemaVersion: 1, version: 1, deletedAt: null };
    },
    async update(collection, id, changes = {}, options = {}) {
      const { uid, firestore, reference, sdk } = await context(collection, id); const baseVersion = options.baseVersion;
      if (!Number.isInteger(baseVersion) || baseVersion < 1) throw new Error('A valid baseVersion is required for update.');
      const payload = applicationPayload(changes); let result;
      await sdk.runTransaction(firestore, async transaction => {
        const snapshot = await transaction.get(reference); if (!snapshot.exists() || snapshot.data().deletedAt) throw new Error('Cannot update a missing or deleted Firestore document.');
        const current = snapshot.data(); if (current.ownerUid !== uid || current.version !== baseVersion) throw conflictError(collection, id, baseVersion, current.version);
        const nextVersion = current.version + 1; transaction.update(reference, { ownerUid: uid, schemaVersion: current.schemaVersion, version: nextVersion, payload, updatedAt: sdk.serverTimestamp(), deletedAt: null });
        result = { id, ...payload, ownerUid: uid, schemaVersion: current.schemaVersion, version: nextVersion, deletedAt: null };
      }); return result;
    },
    async remove(collection, id, options = {}) {
      const { uid, firestore, reference, sdk } = await context(collection, id); const baseVersion = options.baseVersion;
      if (!Number.isInteger(baseVersion) || baseVersion < 1) throw new Error('A valid baseVersion is required for remove.');
      let result;
      await sdk.runTransaction(firestore, async transaction => {
        const snapshot = await transaction.get(reference); if (!snapshot.exists()) throw new Error('Cannot tombstone a missing Firestore document.');
        const current = snapshot.data(); if (current.ownerUid !== uid || current.version !== baseVersion) throw conflictError(collection, id, baseVersion, current.version);
        const nextVersion = current.version + 1; transaction.update(reference, { ownerUid: uid, schemaVersion: current.schemaVersion, version: nextVersion, updatedAt: sdk.serverTimestamp(), deletedAt: sdk.serverTimestamp() });
        result = { id, ownerUid: uid, version: nextVersion, deleted: true, tombstone: true };
      }); return result;
    }
  };
}

export const firestoreAdapter = createFirestoreAdapter();
