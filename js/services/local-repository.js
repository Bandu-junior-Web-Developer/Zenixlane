import { storage } from '../core/storage.js';
import { parseDateValue } from '../core/datetime.js';

export function createLocalRepository(localStorage = storage) {
  const scope = () => localStorage.getActiveOwnerScope();
  const cloudPayload = (collection, record) => {
    if (collection === 'courses') return { name: record.name };
    if (collection === 'studySessions') return { startedAt: new Date(record.startedAt), duration: record.duration };
    if (collection === 'goals') return { title: record.title, progress: Number(record.progress) || 0 };
    if (collection === 'notes') return { title: record.title, content: record.content };
    if (collection === 'transactions') return { amount: Number(record.amount), type: record.type, category: record.category, transactionDate: new Date(record.date) };
    if (collection === 'assignments') return { title: record.title, courseId: record.courseId || '', status: record.status, ...(record.deadline ? { deadline: parseDateValue(record.deadline) } : {}) };
    if (collection === 'calendarEvents') return { title: record.title, start: parseDateValue(record.start), ...(record.end ? { end: parseDateValue(record.end) } : {}) };
    return null;
  };
  const stripIdentity = value => { const { id, storageId, logicalId, ownerScope, collection, version, deletedAt, syncState, ...safe } = value || {}; return safe; };
  function collectionRepository(collection, cloudEnabled = true) { return { list: () => localStorage.records.list(collection), async create(payload) { const ownerScope = scope(); const id = payload.id || crypto.randomUUID(); const now = new Date().toISOString(); const record = { ...stripIdentity(payload), id, collection, version: 1, createdAt: payload.createdAt || now, updatedAt: now }; const operation = cloudEnabled && ownerScope !== 'local' ? { id: crypto.randomUUID(), ownerScope, collection, recordId: id, type: 'create', payload: cloudPayload(collection, record), baseVersion: 0 } : null; await localStorage.records.put(record, operation, ownerScope); return record; }, async update(id, changes) { const ownerScope = scope(); const current = (await localStorage.records.list(collection)).find(item => item.id === id); if (!current) throw new Error(`${collection} record not found.`); const record = { ...current, ...stripIdentity(changes), id, collection, version: (current.version || 1) + 1, updatedAt: new Date().toISOString() }; const operation = cloudEnabled && ownerScope !== 'local' ? { id: crypto.randomUUID(), ownerScope, collection, recordId: id, type: 'update', payload: cloudPayload(collection, record), baseVersion: current.version || 1 } : null; await localStorage.records.put(record, operation, ownerScope); return record; }, async remove(id) { const ownerScope = scope(); const current = (await localStorage.records.list(collection)).find(item => item.id === id); if (!current) return; const record = { ...current, id, collection, version: (current.version || 1) + 1, updatedAt: new Date().toISOString() }; const operation = cloudEnabled && ownerScope !== 'local' ? { id: crypto.randomUUID(), ownerScope, collection, recordId: id, type: 'delete', payload: cloudPayload(collection, record), baseVersion: current.version || 1 } : null; await localStorage.records.remove(record, operation, ownerScope); } }; }
  return {
    tasks: {
      list: () => localStorage.tasks.list(),
      async create(payload) { const ownerScope = scope(); const id = payload.id || crypto.randomUUID(); const task = { ...payload, id, version: 1 }; if (ownerScope !== 'local') await localStorage.tasks.putWithPending(task, { id: crypto.randomUUID(), ownerScope, collection: 'tasks', recordId: id, type: 'create', payload: { title: task.title, done: task.done }, baseVersion: 0 }, ownerScope); else await localStorage.tasks.put(task, ownerScope); return task; },
      async update(id, payload) { const ownerScope = scope(); const current = (await localStorage.tasks.list()).find(task => task.id === id); if (!current) throw new Error('Task not found.'); const task = { ...current, ...payload, id, version: (current.version || 1) + 1 }; if (ownerScope !== 'local') await localStorage.tasks.putWithPending(task, { id: crypto.randomUUID(), ownerScope, collection: 'tasks', recordId: id, type: 'update', payload: { title: task.title, done: task.done }, baseVersion: current.version || 1 }, ownerScope); else await localStorage.tasks.put(task, ownerScope); return task; },
      async remove(id) { const ownerScope = scope(); const current = (await localStorage.tasks.list()).find(task => task.id === id); if (!current) return; const tombstone = { ...current, storageId: current.storageId, id, version: (current.version || 1) + 1, deletedAt: new Date().toISOString(), syncState: 'tombstone' }; if (ownerScope !== 'local') await localStorage.tasks.removeWithPending(tombstone, { id: crypto.randomUUID(), ownerScope, collection: 'tasks', recordId: id, type: 'delete', baseVersion: current.version || 1 }, ownerScope); else await localStorage.tasks.remove(id, ownerScope); }
    },
    courses: collectionRepository('courses'),
    assignments: collectionRepository('assignments'),
    studySessions: collectionRepository('studySessions'),
    studyGoals: collectionRepository('goals'),
    calendarEvents: collectionRepository('calendarEvents'),
    notes: collectionRepository('notes'),
    vocabulary: collectionRepository('vocabulary', false),
    codeSnippets: collectionRepository('codeSnippets', false),
    resources: collectionRepository('resources', false)
    ,transactions: collectionRepository('transactions'),
    budgets: collectionRepository('financeBudgets', false),
    savingsGoals: collectionRepository('savingsGoals', false)
    ,generalGoals: collectionRepository('generalGoals', false),
    habits: collectionRepository('personalHabits', false)
    ,skills: collectionRepository('careerSkills', false),
    careerCourses: collectionRepository('careerCourses', false),
    certificates: collectionRepository('certificates', false),
    projects: collectionRepository('careerProjects', false),
    jobApplications: collectionRepository('jobApplications', false),
    careerProfile: collectionRepository('careerProfile', false)
    ,notifications: collectionRepository('notifications', false),
    reminders: collectionRepository('reminders', false),
    automationSettings: collectionRepository('automationSettings', false)
  };
}

export const localRepository = createLocalRepository();
