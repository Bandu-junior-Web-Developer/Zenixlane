const DATABASE_NAME = 'student-life';
const DATABASE_VERSION = 1;
const TASKS_STORE = 'tasks';
const SETTINGS_STORE = 'settings';
const TIMER_KEY = 'focus-timer';
let databasePromise;

function openDatabase() {
  if (!('indexedDB' in window)) return Promise.reject(new Error('IndexedDB is not available in this browser.'));
  if (!databasePromise) {
    databasePromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(TASKS_STORE)) database.createObjectStore(TASKS_STORE, { keyPath: 'id' });
        if (!database.objectStoreNames.contains(SETTINGS_STORE)) database.createObjectStore(SETTINGS_STORE, { keyPath: 'key' });
      };
      request.onsuccess = () => {
        const database = request.result;
        database.onversionchange = () => { database.close(); databasePromise = undefined; };
        resolve(database);
      };
      request.onerror = () => { databasePromise = undefined; reject(request.error || new Error('Could not open local database.')); };
      request.onblocked = () => reject(new Error('Local database upgrade is blocked by another open tab.'));
    });
  }
  return databasePromise;
}

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Local database operation failed.'));
  });
}

async function readAll(storeName) {
  const database = await openDatabase();
  const transaction = database.transaction(storeName, 'readonly');
  return requestResult(transaction.objectStore(storeName).getAll());
}

async function write(storeName, operation, value) {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(storeName, 'readwrite');
    const request = transaction.objectStore(storeName)[operation](value);
    transaction.oncomplete = () => resolve(request.result);
    transaction.onerror = () => reject(transaction.error || new Error('Could not save local data.'));
    transaction.onabort = () => reject(transaction.error || new Error('Local data save was aborted.'));
  });
}

export const storage = {
  async migrateLegacyTasks() {
    const migrated = await this.settings.get('legacyTasksMigrated');
    if (migrated) return;
    try {
      const tasks = JSON.parse(localStorage.getItem('student-life.tasks.v1') || '[]');
      if (Array.isArray(tasks)) {
        for (const task of tasks) {
          if (task && typeof task.id === 'string' && typeof task.title === 'string') {
            await this.tasks.put({ id: task.id, title: task.title, done: Boolean(task.done), createdAt: task.createdAt || new Date().toISOString() });
          }
        }
      }
    } catch { /* Legacy storage may be unavailable or malformed; IndexedDB remains authoritative. */ }
    await this.settings.set('legacyTasksMigrated', true);
  },
  tasks: {
    list: () => readAll(TASKS_STORE),
    put: task => write(TASKS_STORE, 'put', task),
    remove: id => write(TASKS_STORE, 'delete', id)
  },
  settings: {
    async get(key) {
      const database = await openDatabase();
      const transaction = database.transaction(SETTINGS_STORE, 'readonly');
      const result = await requestResult(transaction.objectStore(SETTINGS_STORE).get(key));
      return result?.value;
    },
    set: (key, value) => write(SETTINGS_STORE, 'put', { key, value })
  }
};
