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
  async migrateLegacyTasks() { const migrated = await this.settings.get('legacyTasksMigrated'); if (migrated) return this.verifyMigration(); try { const legacy = JSON.parse(localStorage.getItem('student-life.tasks.v1') || '[]'); if (Array.isArray(legacy)) for (const task of legacy) if (task && typeof task.id === 'string' && typeof task.title === 'string' && !(await this.tasks.list()).some(item => item.id === task.id)) await this.tasks.put({ id: task.id, title: task.title, done: Boolean(task.done), createdAt: task.createdAt || new Date().toISOString() }); await this.settings.set('legacyTasksMigrated', true); await put('migrationJournal', { id: 'schema-2', status: 'complete', completedAt: new Date().toISOString() }); } catch (error) { await put('migrationJournal', { id: 'schema-2', status: 'failed', failedAt: new Date().toISOString(), message: error.message }); throw error; } return this.verifyMigration(); },
  tasks: {
    async list() { return (await all(TASKS_STORE)).filter(task => !task.deletedAt).map(({ id, ...task }) => ({ ...task, storageId: id, id: task.logicalId || id })); },
    put(task) { return put(TASKS_STORE, { ...task, id: task.storageId || scopedKey(activeOwnerScope, task.id), logicalId: task.id, ownerScope: activeOwnerScope }); },
    async remove(id) { const task = (await this.list()).find(item => item.id === id); if (task) return put(TASKS_STORE, { ...task, id: task.storageId || scopedKey(activeOwnerScope, id), logicalId: id, ownerScope: activeOwnerScope, deletedAt: new Date().toISOString(), syncState: 'tombstone' }); }
  },
  settings: {
    async get(key) { const values = await all(SETTINGS_STORE); const item = values.find(value => value.key === scopedKey(activeOwnerScope, key)) || values.find(value => value.logicalKey === key || value.key === key); return item?.value; },
    set(key, value) { return put(SETTINGS_STORE, { key: scopedKey(activeOwnerScope, key), logicalKey: key, value, ownerScope: activeOwnerScope }); }
  }
};
