import { storage } from '../core/storage.js';

export function createLocalRepository(localStorage = storage) {
  const scope = () => localStorage.getActiveOwnerScope();
  return {
    tasks: {
      list: () => localStorage.tasks.list(),
      async create(payload) { const id = payload.id || crypto.randomUUID(); const task = { ...payload, id, version: 1 }; if (scope() !== 'local') await localStorage.tasks.putWithPending(task, { id: crypto.randomUUID(), ownerScope: scope(), collection: 'tasks', recordId: id, type: 'create', payload: { title: task.title, done: task.done }, baseVersion: 0 }); else await localStorage.tasks.put(task); return task; },
      async update(id, payload) { const current = (await localStorage.tasks.list()).find(task => task.id === id); if (!current) throw new Error('Task not found.'); const task = { ...current, ...payload, id, version: (current.version || 1) + 1 }; if (scope() !== 'local') await localStorage.tasks.putWithPending(task, { id: crypto.randomUUID(), ownerScope: scope(), collection: 'tasks', recordId: id, type: 'update', payload: { title: task.title, done: task.done }, baseVersion: current.version || 1 }); else await localStorage.tasks.put(task); return task; },
      async remove(id) { const current = (await localStorage.tasks.list()).find(task => task.id === id); if (!current) return; const tombstone = { ...current, storageId: current.storageId, id, version: (current.version || 1) + 1, deletedAt: new Date().toISOString(), syncState: 'tombstone' }; if (scope() !== 'local') await localStorage.tasks.removeWithPending(tombstone, { id: crypto.randomUUID(), ownerScope: scope(), collection: 'tasks', recordId: id, type: 'delete', baseVersion: current.version || 1 }); else await localStorage.tasks.remove(id); }
    }
  };
}

export const localRepository = createLocalRepository();
