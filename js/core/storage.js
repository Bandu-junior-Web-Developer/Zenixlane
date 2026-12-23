const DATABASE_NAME = 'student-life';
const DATABASE_VERSION = 2;
const TASKS_STORE = 'tasks';
const SETTINGS_STORE = 'settings';
let databasePromise;
let activeOwnerScope = 'local';
const scopedKey = (scope, id) => `${scope}::${id}`;

function openDatabase() {
  if (!('indexedDB' in window)) return Promise.reject(new Error('IndexedDB is not available in this browser.'));
  if (!databasePromise) databasePromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result; const tx = request.transaction;
      const tasks = db.objectStoreNames.contains(TASKS_STORE) ? tx.objectStore(TASKS_STORE) : db.createObjectStore(TASKS_STORE, { keyPath: 'id' });
      const settings = db.objectStoreNames.contains(SETTINGS_STORE) ? tx.objectStore(SETTINGS_STORE) : db.createObjectStore(SETTINGS_STORE, { keyPath: 'key' });
      if (!tasks.indexNames.contains('ownerScope')) tasks.createIndex('ownerScope', 'ownerScope');
      if (!settings.indexNames.contains('ownerScope')) settings.createIndex('ownerScope', 'ownerScope');
      for (const store of [tasks, settings]) store.openCursor().onsuccess = event => { const cursor = event.target.result; if (!cursor) return; const value = cursor.value; if (!value.ownerScope) { value.ownerScope = 'local'; cursor.update(value); } cursor.continue(); };
      for (const name of ['records', 'pendingOperations', 'syncMetadata', 'conflicts', 'tombstones', 'migrationJournal']) if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: 'id' });
    };
    request.onsuccess = () => { const db = request.result; db.onversionchange = () => { db.close(); databasePromise = undefined; }; resolve(db); };
    request.onerror = () => { databasePromise = undefined; reject(request.error || new Error('Could not open local database.')); };
  });
  return databasePromise;
}
const requestResult = request => new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error || new Error('Local database operation failed.')); });
async function all(storeName) { const db = await openDatabase(); const tx = db.transaction(storeName, 'readonly'); return (await requestResult(tx.objectStore(storeName).getAll())).filter(item => (item.ownerScope || 'local') === activeOwnerScope); }
async function put(storeName, value) { const db = await openDatabase(); return new Promise((resolve, reject) => { const tx = db.transaction(storeName, 'readwrite'); const request = tx.objectStore(storeName).put(value); tx.oncomplete = () => resolve(request.result); tx.onerror = () => reject(tx.error || new Error('Could not save local data.')); tx.onabort = () => reject(tx.error || new Error('Local data save was aborted.')); }); }

export const storage = {
  getActiveOwnerScope: () => activeOwnerScope,
  setActiveOwnerScope(scope = 'local') { if (typeof scope !== 'string' || !scope.trim()) throw new Error('An owner scope is required.'); activeOwnerScope = scope; return Promise.resolve(scope); },
  async verifyMigration() { const db = await openDatabase(); const tx = db.transaction(['tasks', 'settings', 'migrationJournal'], 'readonly'); const [tasks, settings, journal] = await Promise.all([requestResult(tx.objectStore(TASKS_STORE).getAll()), requestResult(tx.objectStore(SETTINGS_STORE).getAll()), requestResult(tx.objectStore('migrationJournal').get('schema-2'))]); return { complete: journal?.status === 'complete', tasks: tasks.length, settings: settings.length }; },
  async migrateLegacyTasks() { const migrated = await this.settings.get('legacyTasksMigrated'); if (migrated) { try { localStorage.removeItem('student-life.tasks.v1'); } catch {} return this.verifyMigration(); } try { const legacy = JSON.parse(localStorage.getItem('student-life.tasks.v1') || '[]'); if (Array.isArray(legacy)) for (const task of legacy) if (task && typeof task.id === 'string' && typeof task.title === 'string' && !(await this.tasks.list()).some(item => item.id === task.id)) await this.tasks.put({ id: task.id, title: task.title, done: Boolean(task.done), createdAt: task.createdAt || new Date().toISOString() }); await this.settings.set('legacyTasksMigrated', true); try { localStorage.removeItem('student-life.tasks.v1'); } catch {} await put('migrationJournal', { id: 'schema-2', status: 'complete', completedAt: new Date().toISOString() }); } catch (error) { await put('migrationJournal', { id: 'schema-2', status: 'failed', failedAt: new Date().toISOString(), message: error.message }); throw error; } return this.verifyMigration(); },
  tasks: {
    async list() { return (await all(TASKS_STORE)).filter(task => !task.deletedAt).map(({ id, ...task }) => ({ ...task, storageId: id, id: task.logicalId || id })); },
    put(task, expectedOwnerScope = null) { const ownerScope = expectedOwnerScope || activeOwnerScope; if (expectedOwnerScope && activeOwnerScope !== expectedOwnerScope) return Promise.reject(new Error('Owner scope changed during local task write.')); return put(TASKS_STORE, { ...task, id: task.storageId || scopedKey(ownerScope, task.id), logicalId: task.id, ownerScope }); },
    async remove(id, expectedOwnerScope = null) {
      const ownerScope = expectedOwnerScope || activeOwnerScope;
      if (expectedOwnerScope && activeOwnerScope !== expectedOwnerScope) throw new Error('Owner scope changed before local task deletion.');
      const task = (await this.list()).find(item => item.id === id);
      if (!task) return;
      if (expectedOwnerScope && activeOwnerScope !== expectedOwnerScope) throw new Error('Owner scope changed during local task deletion.');
      const db = await openDatabase();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(TASKS_STORE, 'readwrite');
        if (expectedOwnerScope && activeOwnerScope !== expectedOwnerScope) { tx.abort(); reject(new Error('Owner scope changed during local task deletion.')); return; }
        const request = tx.objectStore(TASKS_STORE).put({ ...task, id: task.storageId || scopedKey(ownerScope, id), logicalId: id, ownerScope, deletedAt: new Date().toISOString(), syncState: 'tombstone' });
        tx.oncomplete = () => resolve(request.result);
        tx.onerror = () => reject(tx.error || new Error('Task tombstone write failed.'));
        tx.onabort = () => reject(tx.error || new Error('Task tombstone write aborted.'));
      });
    }
  },
  settings: {
    async get(key) { const values = await all(SETTINGS_STORE); const item = values.find(value => value.ownerScope === activeOwnerScope && (value.key === scopedKey(activeOwnerScope, key) || value.logicalKey === key || value.key === key)); return item?.value; },
    set(key, value) { return put(SETTINGS_STORE, { key: scopedKey(activeOwnerScope, key), logicalKey: key, value, ownerScope: activeOwnerScope }); }
  }
};

function operationMatches(operation, ownerScope, collection, recordId) {
  return operation.ownerScope === ownerScope && operation.collection === collection && operation.recordId === recordId;
}

Object.assign(storage, {
  async exportOwnerData() { const db = await openDatabase(); const names = [...db.objectStoreNames]; const result = {}; for (const name of names) { const rows = await requestResult(db.transaction(name, 'readonly').objectStore(name).getAll()); result[name] = rows.filter(row => (row.ownerScope || 'local') === activeOwnerScope); } return result; },
  async clearOwnerData() { try { localStorage.removeItem('student-life.tasks.v1'); } catch {} const db = await openDatabase(); const names = [...db.objectStoreNames]; return new Promise((resolve, reject) => { const tx = db.transaction(names, 'readwrite'); for (const name of names) { const store = tx.objectStore(name); const request = store.openCursor(); request.onsuccess = event => { const cursor = event.target.result; if (!cursor) return; if ((cursor.value.ownerScope || 'local') === activeOwnerScope) cursor.delete(); cursor.continue(); }; } tx.oncomplete = resolve; tx.onerror = () => reject(tx.error || new Error('Could not clear local data.')); tx.onabort = () => reject(tx.error || new Error('Local data clear aborted.')); }); },
  async mergeOwnerData(data) { const db = await openDatabase(); const names = [...db.objectStoreNames]; return new Promise((resolve, reject) => { const tx = db.transaction(names, 'readwrite'); for (const name of names) for (const row of (Array.isArray(data[name]) ? data[name] : [])) { if ((row.ownerScope || 'local') !== activeOwnerScope) continue; const store = tx.objectStore(name); const key = name === 'settings' ? row.key : row.id; if (key === undefined) continue; const request = store.get(key); request.onsuccess = () => { if (request.result === undefined) store.put(row); }; } tx.oncomplete = resolve; tx.onerror = () => reject(tx.error || new Error('Backup restore failed.')); tx.onabort = () => reject(tx.error || new Error('Backup restore aborted.')); }); }
});

Object.assign(storage, {
  records: {
    async list(collection) { const rows = await all('records'); return rows.filter(row => row.collection === collection && !row.deletedAt).map(({ id, ...row }) => ({ ...row, storageId: id, id: row.logicalId || id })); },
    async put(record, operation = null, expectedOwnerScope = null) { const db = await openDatabase(); const logicalId = record.logicalId || record.id; const ownerScope = expectedOwnerScope || activeOwnerScope; const normalized = { ...record, id: record.storageId || scopedKey(ownerScope, `${record.collection}::${logicalId}`), logicalId, ownerScope }; return new Promise((resolve, reject) => { const stores = operation ? ['records', 'pendingOperations'] : ['records']; const tx = db.transaction(stores, 'readwrite'); if (expectedOwnerScope && activeOwnerScope !== expectedOwnerScope) { tx.abort(); reject(new Error('Owner scope changed during local record write.')); return; } if (activeOwnerScope !== ownerScope) { tx.abort(); reject(new Error('Owner scope changed during local record write.')); return; } tx.objectStore('records').put(normalized); if (operation) { if (activeOwnerScope !== ownerScope) { tx.abort(); reject(new Error('Owner scope changed before pending operation write.')); return; } tx.objectStore('pendingOperations').put({ ...operation, ownerScope, status: 'pending', attemptCount: 0, createdAt: operation.createdAt || new Date().toISOString(), updatedAt: new Date().toISOString() }); } tx.oncomplete = () => resolve(normalized); tx.onerror = () => reject(tx.error || new Error('Record save failed.')); tx.onabort = () => reject(tx.error || new Error('Record save aborted.')); }); },
    async remove(record, operation = null, expectedOwnerScope = null) { return this.put({ ...record, deletedAt: new Date().toISOString(), syncState: 'tombstone' }, operation, expectedOwnerScope); }
  },
  pendingOperations: {
    async get(id) { const db = await openDatabase(); return requestResult(db.transaction('pendingOperations', 'readonly').objectStore('pendingOperations').get(id)); },
    async list(ownerScope, options = {}) { const db = await openDatabase(); const rows = await requestResult(db.transaction('pendingOperations', 'readonly').objectStore('pendingOperations').getAll()); return rows.filter(row => row.ownerScope === ownerScope && (!options.states || options.states.includes(row.status))); },
    async enqueue(operation) { const existing = await this.get(operation.id); if (existing) return existing; const record = { ...operation, status: operation.status || 'pending', attemptCount: operation.attemptCount || 0, createdAt: operation.createdAt || new Date().toISOString(), updatedAt: new Date().toISOString() }; await put('pendingOperations', record); return record; },
    async markProcessing(id) { const operation = await this.get(id); if (!operation) throw new Error('Pending operation not found.'); if (!['pending', 'failed'].includes(operation.status)) throw new Error(`Invalid operation transition: ${operation.status} -> processing.`); operation.status = 'processing'; operation.updatedAt = new Date().toISOString(); await put('pendingOperations', operation); return operation; },
    async markComplete(id) { const operation = await this.get(id); if (!operation) throw new Error('Pending operation not found.'); if (operation.status !== 'processing') throw new Error(`Invalid operation transition: ${operation.status} -> complete.`); operation.status = 'complete'; operation.updatedAt = new Date().toISOString(); await put('pendingOperations', operation); return operation; },
    async markFailed(id, error) { const operation = await this.get(id); if (!operation) throw new Error('Pending operation not found.'); if (operation.status !== 'processing') throw new Error(`Invalid operation transition: ${operation.status} -> failed.`); operation.status = 'failed'; operation.attemptCount = (operation.attemptCount || 0) + 1; operation.lastError = error?.message || String(error); operation.updatedAt = new Date().toISOString(); await put('pendingOperations', operation); return operation; },
    async markConflict(id, conflictId) { const operation = await this.get(id); if (!operation) throw new Error('Pending operation not found.'); if (!['pending', 'processing', 'failed'].includes(operation.status)) throw new Error(`Invalid operation transition: ${operation.status} -> conflict.`); operation.status = 'conflict'; operation.conflictId = conflictId; operation.updatedAt = new Date().toISOString(); await put('pendingOperations', operation); return operation; },
    async resetProcessing(ownerScope) { const rows = await this.list(ownerScope, { states: ['processing'] }); for (const row of rows) { row.status = 'pending'; row.updatedAt = new Date().toISOString(); await put('pendingOperations', row); } return rows.length; }
  },
  syncMetadata: {
    async get(ownerScope, collection) { const db = await openDatabase(); return requestResult(db.transaction('syncMetadata', 'readonly').objectStore('syncMetadata').get(`${ownerScope}::${collection}`)); },
    set(metadata) { return put('syncMetadata', { ...metadata, id: `${metadata.ownerScope}::${metadata.collection}` }); }
  },
  conflicts: {
    create(conflict) { return put('conflicts', conflict); },
    async list(ownerScope) { const db = await openDatabase(); const rows = await requestResult(db.transaction('conflicts', 'readonly').objectStore('conflicts').getAll()); return rows.filter(row => row.ownerScope === ownerScope); }
  },
  tombstones: {
    put(tombstone) { return put('tombstones', { ...tombstone, id: tombstone.id || `${tombstone.ownerScope}::${tombstone.collection}::${tombstone.recordId}` }); },
    async list(ownerScope) { const db = await openDatabase(); const rows = await requestResult(db.transaction('tombstones', 'readonly').objectStore('tombstones').getAll()); return rows.filter(row => row.ownerScope === ownerScope); }
  },
  sync: {
    async applyRemotePage({ ownerScope, collection, records, nextCursor, hasMore, metadata = {} }) {
      if (activeOwnerScope !== ownerScope) throw new Error('Owner scope changed before remote page persistence.');
      const db = await openDatabase();
      const pendingRows = await requestResult(db.transaction('pendingOperations', 'readonly').objectStore('pendingOperations').getAll());
      const localStore = collection === 'tasks' ? 'tasks' : 'records';
      const localRows = await requestResult(db.transaction(localStore, 'readonly').objectStore(localStore).getAll());
      if (activeOwnerScope !== ownerScope) throw new Error('Owner scope changed during remote page read.');
      const unresolved = pendingRows.filter(operation => operation.ownerScope === ownerScope && ['pending', 'processing', 'failed', 'conflict'].includes(operation.status));
      return new Promise((resolve, reject) => {
        const tx = db.transaction(['tasks', 'records', 'tombstones', 'syncMetadata', 'conflicts', 'pendingOperations'], 'readwrite');
        let conflictDetected = false;
        try {
          if (activeOwnerScope !== ownerScope) { tx.abort(); reject(new Error('Owner scope changed before remote page transaction.')); return; }
          for (const remote of records) {
            if (activeOwnerScope !== ownerScope) { tx.abort(); reject(new Error('Owner scope changed during remote page transaction.')); return; }
            const recordId = remote.id; const storeName = collection === 'tasks' ? 'tasks' : 'records';
            const pending = unresolved.find(operation => operationMatches(operation, ownerScope, collection, recordId));
            const localKey = collection === 'tasks' ? `${ownerScope}::${recordId}` : `${ownerScope}::${collection}::${recordId}`;
            const local = localRows.find(row => row.ownerScope === ownerScope && (row.logicalId === recordId || row.id === localKey));
            const remoteVersion = remote.version;
            if (remote.ownerUid && remote.ownerUid !== ownerScope) {
              conflictDetected = true;
              tx.objectStore('conflicts').put({ id: `${ownerScope}::${collection}::${recordId}::owner-mismatch`, ownerScope, collection, recordId, localRecord: local || null, remoteRecord: remote, status: 'unresolved', detectedAt: new Date().toISOString() });
              continue;
            }
            if (!Number.isSafeInteger(remoteVersion) || remoteVersion < 1) throw new Error(`Invalid remote version for ${collection}/${recordId}.`);
            const localWinsTombstoneTie = local && Number.isSafeInteger(local.version) && local.version === remoteVersion && remote.deletedAt && !local.deletedAt;
            if (pending || (local && Number.isSafeInteger(local.version) && (local.version > remoteVersion || localWinsTombstoneTie))) {
              conflictDetected = true;
              const conflictId = `${ownerScope}::${collection}::${recordId}::${remoteVersion}`;
              tx.objectStore('conflicts').put({ id: conflictId, ownerScope, collection, recordId, localOperationId: pending?.id || null, localOperationStatus: pending?.status || null, localRecord: local || pending?.payload || null, remoteRecord: remote, detectedAt: new Date().toISOString(), status: 'unresolved' });
              if (pending && pending.status !== 'conflict') tx.objectStore('pendingOperations').put({ ...pending, status: 'conflict', conflictId, updatedAt: new Date().toISOString() });
              continue;
            }
            const storageId = collection === 'tasks' ? (local?.id || local?.storageId || `${ownerScope}::${recordId}`) : `${ownerScope}::${collection}::${recordId}`;
            const normalized = collection === 'tasks' ? { ...(local || {}), ...remote, id: storageId, logicalId: recordId, ownerScope } : { ...(local || {}), ...remote, id: storageId, ownerScope, collection, logicalId: recordId };
            if (remote.deletedAt) {
              tx.objectStore('tombstones').put({ id: `${ownerScope}::${collection}::${recordId}`, ownerScope, collection, recordId, ...remote, storageId });
              tx.objectStore(storeName).put({ ...normalized, deletedAt: remote.deletedAt, syncState: 'tombstone' });
            } else tx.objectStore(storeName).put(normalized);
          }
          if (activeOwnerScope !== ownerScope) { tx.abort(); reject(new Error('Owner scope changed before remote cursor persistence.')); return; }
          if (!conflictDetected) tx.objectStore('syncMetadata').put({ id: `${ownerScope}::${collection}`, ownerScope, collection, cursor: nextCursor || null, hasMore: Boolean(hasMore), ...metadata, updatedAt: new Date().toISOString() });
        } catch (error) { tx.abort(); reject(error); return; }
        tx.oncomplete = () => resolve({ conflictDetected }); tx.onerror = () => reject(tx.error || new Error('Remote page persistence failed.')); tx.onabort = () => reject(tx.error || new Error('Remote page persistence aborted.'));
      });
    }
  }
});

storage.tasks.putWithPending = async (task, operation, expectedOwnerScope = null) => {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['tasks', 'pendingOperations'], 'readwrite');
    if (expectedOwnerScope && activeOwnerScope !== expectedOwnerScope) { tx.abort(); reject(new Error('Owner scope changed during local task write.')); return; }
    const logicalId = task.logicalId || task.id;
    const ownerScope = expectedOwnerScope || activeOwnerScope;
    const normalizedTask = { ...task, id: task.storageId || scopedKey(ownerScope, logicalId), logicalId, ownerScope };
    tx.objectStore('tasks').put(normalizedTask);
    tx.objectStore('pendingOperations').put({ ...operation, ownerScope, status: operation.status || 'pending', attemptCount: 0, createdAt: operation.createdAt || new Date().toISOString(), updatedAt: new Date().toISOString() });
    tx.oncomplete = resolve; tx.onerror = () => reject(tx.error || new Error('Atomic task and operation write failed.')); tx.onabort = () => reject(tx.error || new Error('Atomic task and operation write aborted.'));
  });
};
storage.tasks.removeWithPending = async (task, operation, expectedOwnerScope = null) => {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['tasks', 'pendingOperations'], 'readwrite');
    if (expectedOwnerScope && activeOwnerScope !== expectedOwnerScope) { tx.abort(); reject(new Error('Owner scope changed during local task deletion.')); return; }
    const logicalId = task.logicalId || task.id;
    const ownerScope = expectedOwnerScope || activeOwnerScope;
    const normalizedTask = { ...task, id: task.storageId || scopedKey(ownerScope, logicalId), logicalId, ownerScope };
    tx.objectStore('tasks').put(normalizedTask);
    tx.objectStore('pendingOperations').put({ ...operation, ownerScope, status: 'pending', attemptCount: 0, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
    tx.oncomplete = resolve; tx.onerror = () => reject(tx.error || new Error('Atomic task tombstone and operation write failed.')); tx.onabort = () => reject(tx.error || new Error('Atomic task tombstone and operation write aborted.'));
  });
};
