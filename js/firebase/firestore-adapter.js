import { getFirebaseAuth, getFirestore, loadFirestoreModule } from './firebase-runtime.js';

const COLLECTIONS = new Set(['tasks', 'courses', 'assignments', 'studySessions', 'notes', 'transactions', 'goals', 'habits', 'calendarEvents']);
const ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

function validatePath(collection, id) {
  if (!COLLECTIONS.has(collection)) throw new Error(`Unsupported Firestore collection: ${collection}`);
  if (id !== undefined && (!ID_PATTERN.test(id) || id.includes('/'))) throw new Error('Invalid Firestore document ID.');
}

async function context(collection, id) {
  validatePath(collection, id);
  const auth = await getFirebaseAuth();
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Authentication is required for database access.');
  const firestore = await getFirestore();
  const sdk = await loadFirestoreModule();
  return { auth, uid, firestore, sdk, reference: sdk.doc(firestore, 'users', uid, collection, id) };
}

export const firestoreAdapter = {
  async list(collection, options = {}) {
    validatePath(collection);
    const { uid, firestore, sdk } = await context(collection);
    const reference = sdk.collection(firestore, 'users', uid, collection);
    const snapshot = await sdk.getDocs(options.query ? options.query(reference) : reference);
    return snapshot.docs.map(document => ({ id: document.id, ...document.data() }));
  },
  async get(collection, id) {
    const { reference, sdk } = await context(collection, id);
    const snapshot = await sdk.getDoc(reference);
    return snapshot.exists() ? { id: snapshot.id, ...snapshot.data() } : null;
  },
  async create(collection, record) {
    const id = record?.id || crypto.randomUUID();
    const { uid, firestore, reference, sdk } = await context(collection, id);
    const { id: ignored, ownerUid: suppliedOwner, ...payload } = record || {};
    if (suppliedOwner && suppliedOwner !== uid) throw new Error('Record ownership cannot be changed.');
    await sdk.setDoc(reference, { ...payload, ownerUid: uid, schemaVersion: 1, version: 1, deletedAt: null, createdAt: sdk.serverTimestamp(), updatedAt: sdk.serverTimestamp() });
    return { id, ...payload, ownerUid: uid, version: 1 };
  },
  async update(collection, id, changes) {
    const { uid, reference, sdk } = await context(collection, id);
    const { ownerUid: suppliedOwner, version: suppliedVersion, createdAt: ignoredCreatedAt, ...payload } = changes || {};
    if (suppliedOwner && suppliedOwner !== uid) throw new Error('Record ownership cannot be changed.');
    const result = await sdk.runTransaction(firestore, async transaction => {
      const snapshot = await transaction.get(reference);
      if (!snapshot.exists()) throw new Error('Cannot update a missing Firestore document.');
      const current = snapshot.data();
      if (suppliedVersion !== undefined && suppliedVersion !== current.version) throw new Error('Firestore version conflict.');
      const nextVersion = Number.isInteger(current.version) ? current.version + 1 : 1;
      transaction.update(reference, { ...payload, ownerUid: uid, version: nextVersion, updatedAt: sdk.serverTimestamp() });
      return nextVersion;
    });
    return { id, ...payload, ownerUid: uid, version: result };
  },
  async remove(collection, id) {
    const { uid, firestore, reference, sdk } = await context(collection, id);
    await sdk.runTransaction(firestore, async transaction => {
      const snapshot = await transaction.get(reference);
      if (!snapshot.exists()) throw new Error('Cannot tombstone a missing Firestore document.');
      const current = snapshot.data();
      transaction.update(reference, { ownerUid: uid, version: (Number.isInteger(current.version) ? current.version : 0) + 1, deletedAt: sdk.serverTimestamp(), updatedAt: sdk.serverTimestamp() });
    });
    return { id, deleted: true, tombstone: true };
  }
};
