import { getFirebaseAuth, getFirestore, loadFirestoreModule } from './firebase-runtime.js';

const COLLECTIONS = new Set(['tasks', 'courses', 'assignments', 'studySessions', 'notes', 'transactions', 'goals', 'calendarEvents']);
export const SYNC_COLLECTIONS = [...COLLECTIONS];
const ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const SYSTEM_FIELDS = new Set(['id', 'ownerUid', 'schemaVersion', 'version', 'baseVersion', 'createdAt', 'updatedAt', 'deletedAt', 'lastOperationId']);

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

function operationReuseError(collection, id, operationId) {
  const error = conflictError(collection, id, null, null);
  error.reason = 'operation-id-reuse';
  error.operationId = operationId;
  error.message = `Firestore operation ID was already used for ${collection}/${id}.`;
  return error;
}

function validateOperationId(operationId) {
  if (typeof operationId !== 'string' || !ID_PATTERN.test(operationId)) throw new Error('A valid operationId is required.');
}

function samePayload(left, right) {
  return JSON.stringify(left || {}) === JSON.stringify(right || {});
}

function applicationPayload(record = {}) {
  const source = record.payload && typeof record.payload === 'object' ? record.payload : Object.fromEntries(Object.entries(record).filter(([field]) => field !== 'id'));
  for (const field of SYSTEM_FIELDS) if (Object.prototype.hasOwnProperty.call(source, field)) throw new Error(`System field cannot be included in payload: ${field}`);
  return { ...source };
}

function assertSession(auth, uid) {
  if (auth.currentUser?.uid !== uid) throw new Error('Authentication session changed during database operation.');
}

export function createFirestoreAdapter(dependencies = { getFirebaseAuth, getFirestore, loadFirestoreModule }) {
  async function context(collection, id) {
    validatePath(collection, id);
    const auth = await dependencies.getFirebaseAuth(); const uid = auth.currentUser?.uid;
    if (!uid) throw new Error('Authentication is required for database access.');
    const firestore = await dependencies.getFirestore(); const sdk = await dependencies.loadFirestoreModule();
    return { uid, auth, firestore, sdk, reference: id === undefined ? null : sdk.doc(firestore, 'users', uid, collection, id) };
  }
  return {
    async list(collection, options = {}) {
      const { uid, auth, firestore, sdk } = await context(collection); const reference = sdk.collection(firestore, 'users', uid, collection);
      const snapshot = await sdk.getDocs(options.query ? options.query(reference, sdk) : reference);
      assertSession(auth, uid);
      return snapshot.docs.filter(document => !document.data().deletedAt).map(document => ({ id: document.id, ...document.data().payload }));
    },
    async listPage(collection, options = {}) {
      const { uid, auth, firestore, sdk } = await context(collection); const reference = sdk.collection(firestore, 'users', uid, collection);
      const pageSize = Number.isInteger(options.pageSize) && options.pageSize > 0 ? Math.min(options.pageSize, 100) : 25;
      const constraints = [sdk.orderBy('updatedAt', 'asc'), sdk.orderBy('__name__', 'asc')];
      const toTimestamp = value => value && typeof value === 'string' && sdk.Timestamp?.fromDate ? sdk.Timestamp.fromDate(new Date(value)) : value;
      if (options.lowerBoundaryUpdatedAt) constraints.unshift(sdk.where('updatedAt', '>=', toTimestamp(options.lowerBoundaryUpdatedAt)));
      if (options.upperBoundaryUpdatedAt) constraints.push(sdk.where('updatedAt', '<=', toTimestamp(options.upperBoundaryUpdatedAt)));
      if (options.cursorUpdatedAt !== undefined && options.cursorDocumentId) constraints.push(sdk.startAfter(options.cursorUpdatedAt, options.cursorDocumentId));
      constraints.push(sdk.limit(pageSize));
      const snapshot = await sdk.getDocs(sdk.query(reference, ...constraints));
      assertSession(auth, uid);
      const records = snapshot.docs.map(document => ({ id: document.id, ...document.data().payload, version: document.data().version, updatedAt: document.data().updatedAt, deletedAt: document.data().deletedAt || null, ownerUid: document.data().ownerUid, schemaVersion: document.data().schemaVersion }));
      const last = snapshot.docs.at(-1); const lastData = last?.data();
      return { records, hasMore: snapshot.docs.length === pageSize, nextCursor: last ? { cursorUpdatedAt: lastData.updatedAt, cursorDocumentId: last.id } : null };
    },
    async get(collection, id) {
      const { auth, uid, reference, sdk } = await context(collection, id); const snapshot = await sdk.getDoc(reference);
      assertSession(auth, uid);
      if (!snapshot.exists() || snapshot.data().deletedAt) return null;
      return { id: snapshot.id, ...snapshot.data().payload };
    },
    async create(collection, record = {}, options = {}) {
      const id = record.id || crypto.randomUUID(); const { uid, auth, firestore, reference, sdk } = await context(collection, id); const payload = applicationPayload(record); const operationId = options.operationId || record.operationId;
      validateOperationId(operationId);
      let result;
      await sdk.runTransaction(firestore, async transaction => {
        const snapshot = await transaction.get(reference);
        if (snapshot.exists()) {
          const current = snapshot.data();
          assertSession(auth, uid);
          if (current.ownerUid === uid && current.lastOperationId === operationId && current.version === 1 && !current.deletedAt && samePayload(current.payload, payload)) { result = { id, ...current.payload, ownerUid: current.ownerUid, schemaVersion: current.schemaVersion, version: current.version, deletedAt: current.deletedAt, lastOperationId: current.lastOperationId }; return; }
          throw conflictError(collection, id, 0, current.version);
        }
        assertSession(auth, uid);
        transaction.set(reference, { ownerUid: uid, schemaVersion: 1, version: 1, payload, createdAt: sdk.serverTimestamp(), updatedAt: sdk.serverTimestamp(), deletedAt: null, lastOperationId: operationId });
        result = { id, ...payload, ownerUid: uid, schemaVersion: 1, version: 1, deletedAt: null, lastOperationId: operationId };
      }); assertSession(auth, uid); return result;
    },
    async update(collection, id, changes = {}, options = {}) {
      const { uid, auth, firestore, reference, sdk } = await context(collection, id); const baseVersion = options.baseVersion; const operationId = options.operationId;
      if (!Number.isInteger(baseVersion) || baseVersion < 1) throw new Error('A valid baseVersion is required for update.');
      validateOperationId(operationId);
      const payload = applicationPayload(changes); let result;
      await sdk.runTransaction(firestore, async transaction => {
        const snapshot = await transaction.get(reference); if (!snapshot.exists() || snapshot.data().deletedAt) throw new Error('Cannot update a missing or deleted Firestore document.');
        const current = snapshot.data(); if (current.ownerUid !== uid) throw conflictError(collection, id, baseVersion, current.version);
        assertSession(auth, uid);
        if (current.lastOperationId === operationId) {
          if (samePayload(current.payload, payload)) { result = { id, ...current.payload, ownerUid: uid, schemaVersion: current.schemaVersion, version: current.version, deletedAt: current.deletedAt, lastOperationId: operationId }; return; }
          throw operationReuseError(collection, id, operationId);
        }
        if (current.version !== baseVersion) { const error = conflictError(collection, id, baseVersion, current.version); error.remoteRecord = { id, ...current.payload, ...current }; throw error; }
        const nextVersion = current.version + 1; transaction.update(reference, { ownerUid: uid, schemaVersion: current.schemaVersion, version: nextVersion, payload, updatedAt: sdk.serverTimestamp(), deletedAt: null, lastOperationId: operationId });
        result = { id, ...payload, ownerUid: uid, schemaVersion: current.schemaVersion, version: nextVersion, deletedAt: null, lastOperationId: operationId };
      }); assertSession(auth, uid); return result;
    },
    async remove(collection, id, options = {}) {
      const { uid, auth, firestore, reference, sdk } = await context(collection, id); const baseVersion = options.baseVersion; const operationId = options.operationId;
      if (!Number.isInteger(baseVersion) || baseVersion < 1) throw new Error('A valid baseVersion is required for remove.');
      validateOperationId(operationId);
      let result;
      await sdk.runTransaction(firestore, async transaction => {
        const snapshot = await transaction.get(reference); if (!snapshot.exists()) throw new Error('Cannot tombstone a missing Firestore document.');
        const current = snapshot.data(); if (current.ownerUid !== uid) throw conflictError(collection, id, baseVersion, current.version);
        assertSession(auth, uid);
        if (current.lastOperationId === operationId) {
          if (current.deletedAt) { result = { id, ownerUid: uid, version: current.version, deleted: true, tombstone: true, lastOperationId: operationId }; return; }
          throw operationReuseError(collection, id, operationId);
        }
        if (current.deletedAt) {
          const error = conflictError(collection, id, baseVersion, current.version);
          error.reason = 'tombstone-exists';
          error.remoteRecord = { id, ...current.payload, ...current };
          throw error;
        }
        if (current.version !== baseVersion) { const error = conflictError(collection, id, baseVersion, current.version); error.remoteRecord = { id, ...current.payload, ...current }; throw error; }
        const nextVersion = current.version + 1; transaction.update(reference, { ownerUid: uid, schemaVersion: current.schemaVersion, version: nextVersion, payload: {}, updatedAt: sdk.serverTimestamp(), deletedAt: sdk.serverTimestamp(), lastOperationId: operationId });
        result = { id, ownerUid: uid, version: nextVersion, deleted: true, tombstone: true, lastOperationId: operationId };
      }); assertSession(auth, uid); return result;
    },
    // Account deletion: hard-delete every cloud document for this user,
    // including legacy tombstones that still carry payloads.
    async deleteAllForCurrentUser() {
      const auth = await dependencies.getFirebaseAuth(); const uid = auth.currentUser?.uid;
      if (!uid) throw new Error('Authentication is required for database access.');
      const firestore = await dependencies.getFirestore(); const sdk = await dependencies.loadFirestoreModule();
      let deleted = 0;
      for (const collection of [...COLLECTIONS, 'habits']) {
        const reference = sdk.collection(firestore, 'users', uid, collection);
        for (;;) {
          const snapshot = await sdk.getDocs(sdk.query(reference, sdk.limit(400)));
          if (snapshot.empty) break;
          assertSession(auth, uid);
          const batch = sdk.writeBatch(firestore);
          snapshot.docs.forEach(document => batch.delete(document.ref));
          await batch.commit();
          deleted += snapshot.docs.length;
          if (snapshot.docs.length < 400) break;
        }
      }
      assertSession(auth, uid);
      return deleted;
    }
  };
}

export const firestoreAdapter = createFirestoreAdapter();
