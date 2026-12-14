const DOCUMENT_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const isValidVersion = value => Number.isSafeInteger(value) && value > 0;
const timestampMillis = value => {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.getTime() : null;
  if (typeof value === 'string') { const millis = Date.parse(value); return Number.isFinite(millis) ? millis : null; }
  if (value && typeof value.toMillis === 'function') { const millis = value.toMillis(); return Number.isFinite(millis) ? millis : null; }
  return null;
};
const validCursor = cursor => Boolean(cursor && timestampMillis(cursor.cursorUpdatedAt) !== null && typeof cursor.cursorDocumentId === 'string' && DOCUMENT_ID_PATTERN.test(cursor.cursorDocumentId));
const cursorKey = cursor => `${timestampMillis(cursor.cursorUpdatedAt)}::${cursor.cursorDocumentId}`;
function paginationError(reason, details = {}) { const error = new Error(`Invalid Firestore pagination: ${reason}.`); error.code = 'pagination-invalid'; error.reason = reason; Object.assign(error, details); return error; }

export class SyncService {
  constructor({ storage, databaseService }) { this.storage = storage; this.databaseService = databaseService; this.ownerUid = null; this.status = { state: 'idle', ownerUid: null, pendingCount: 0, lastError: null }; this.listeners = new Set(); this.running = false; this.syncing = false; this.sessionToken = null; }
  onStatusChanged(callback) { this.listeners.add(callback); return () => this.listeners.delete(callback); }
  getStatus() { return { ...this.status }; }
  setStatus(patch) { this.status = { ...this.status, ...patch }; this.listeners.forEach(callback => callback(this.getStatus())); }
  async start(uid) { const token = {}; this.running = false; this.ownerUid = null; this.sessionToken = token; this.setStatus({ state: 'idle', ownerUid: null }); if (!uid) { this.setStatus({ state: 'authentication-required', ownerUid: null }); return; } this.ownerUid = uid; await this.storage.setActiveOwnerScope(uid); await this.storage.pendingOperations.resetProcessing(uid); if (this.sessionToken !== token) throw new Error('Sync session changed during initialization.'); this.running = true; this.setStatus({ state: 'pending', ownerUid: uid, lastError: null }); }
  async stop(expectedToken = null) { if (expectedToken && this.sessionToken !== expectedToken) return; if (!expectedToken) this.sessionToken = {}; this.running = false; this.ownerUid = null; this.setStatus({ state: 'idle', ownerUid: null }); }
  async syncNow() { if (!this.running || !this.ownerUid) throw new Error('Sync requires an authenticated owner.'); this.setStatus({ state: 'syncing' }); try { const result = await this.pushPending(); if (result.failed || result.conflicts) { const error = new Error('One or more pending operations require attention.'); error.result = result; this.setStatus({ state: 'failed', lastError: error.message, ...result }); throw error; } this.setStatus({ state: 'synced', lastError: null, ...result }); return result; } catch (error) { const aggregate = error.result || { processed: 0, completed: 0, failed: 1, conflicts: 0 }; this.setStatus({ state: 'failed', lastError: error.message, ...aggregate }); throw error; } }
  async pushPending() { if (typeof navigator !== 'undefined' && !navigator.onLine) throw new Error('Sync is unavailable while offline.'); const ownerUid = this.ownerUid; const operations = await this.storage.pendingOperations.list(ownerUid, { states: ['pending', 'failed'] }); const result = { processed: 0, completed: 0, failed: 0, conflicts: 0 }; for (const operation of operations) { if (!this.running || this.ownerUid !== ownerUid) throw new Error('Sync session changed during upload.'); result.processed += 1; await this.storage.pendingOperations.markProcessing(operation.id); try { let response; const options = { baseVersion: operation.baseVersion, operationId: operation.id }; if (operation.type === 'create') response = await this.databaseService.create(operation.collection, { id: operation.recordId, payload: operation.payload }, options); else if (operation.type === 'update') response = await this.databaseService.update(operation.collection, operation.recordId, { payload: operation.payload }, options); else response = await this.databaseService.remove(operation.collection, operation.recordId, options); if (!this.running || this.ownerUid !== ownerUid) throw new Error('Sync session changed during upload.'); await this.storage.pendingOperations.markComplete(operation.id); result.completed += 1; } catch (error) { if (error.code === 'conflict' || error.code === 'permission-denied') { const conflict = { id: `${ownerUid}::${operation.id}`, ownerScope: ownerUid, operationId: operation.id, collection: operation.collection, recordId: operation.recordId, localRecord: operation.payload, remoteRecord: error.remoteRecord || null, reason: error.code === 'permission-denied' ? 'permission-denied' : error.reason, status: 'unresolved', detectedAt: new Date().toISOString() }; await this.storage.conflicts.create(conflict); await this.storage.pendingOperations.markConflict(operation.id, conflict.id); result.conflicts += 1; } else { await this.storage.pendingOperations.markFailed(operation.id, error); result.failed += 1; } } } return result; }
  async pullCollection(collection, options = {}) {
    if (!this.running || !this.ownerUid) throw new Error('Pull requires an authenticated owner.');
    if (typeof navigator !== 'undefined' && !navigator.onLine) throw new Error('Sync is unavailable while offline.');
    const ownerUid = this.ownerUid;
    const pageSize = options.pageSize || 25; const current = await this.storage.syncMetadata.get(ownerUid, collection) || {};
    if (current.hasMore && !validCursor(current)) throw paginationError('persisted cursor is missing or malformed');
    if (current.hasMore && timestampMillis(current.upperBoundaryUpdatedAt) === null) throw paginationError('persisted upper boundary is missing or malformed');
    const previousUpper = current.upperBoundaryUpdatedAt || null;
    const upper = current.hasMore && current.upperBoundaryUpdatedAt ? current.upperBoundaryUpdatedAt : (options.upperBoundaryUpdatedAt || new Date().toISOString());
    const lower = previousUpper || current.lowerBoundaryUpdatedAt || null;
    let cursor = current.hasMore && current.cursorUpdatedAt ? { cursorUpdatedAt: current.cursorUpdatedAt, cursorDocumentId: current.cursorDocumentId } : null;
    let hasMore = true; let pages = 0; const seen = new Map(); const maxPages = Number.isSafeInteger(options.maxPages) && options.maxPages > 0 ? options.maxPages : 1000;
    while (hasMore) {
      if (pages >= maxPages) throw paginationError('maximum page limit exceeded', { maxPages });
      if (!this.running || this.ownerUid !== ownerUid) throw new Error('Sync session changed during download.');
      const page = await this.databaseService.listPage(collection, { pageSize, lowerBoundaryUpdatedAt: lower, upperBoundaryUpdatedAt: upper, ...(cursor || {}) });
      if (!this.running || this.ownerUid !== ownerUid) throw new Error('Sync session changed during download.');
      if (!page || !Array.isArray(page.records) || typeof page.hasMore !== 'boolean') throw paginationError('page shape is malformed');
      const next = page.nextCursor || null;
      if (page.hasMore && !validCursor(next)) throw paginationError('next cursor is missing or malformed');
      if (next && cursor && cursorKey(next) <= cursorKey(cursor)) throw paginationError('cursor did not advance', { previousCursor: cursor, nextCursor: next });
      for (const record of page.records) {
        if (!record || typeof record.id !== 'string' || !DOCUMENT_ID_PATTERN.test(record.id) || !isValidVersion(record.version)) throw paginationError('record contains an invalid version or document ID', { recordId: record?.id });
        const key = `${ownerUid}::${collection}::${record.id}`; const prior = seen.get(key); if (!prior || record.version > prior.version) seen.set(key, record);
      }
      if (!this.running || this.ownerUid !== ownerUid) throw new Error('Sync session changed during download.');
      const applied = await this.storage.sync.applyRemotePage({ ownerScope: ownerUid, collection, records: [...seen.values()], nextCursor: next, hasMore: Boolean(page.hasMore), metadata: { lowerBoundaryUpdatedAt: lower, upperBoundaryUpdatedAt: upper, cursorUpdatedAt: next?.cursorUpdatedAt || null, cursorDocumentId: next?.cursorDocumentId || null } });
      if (applied?.conflictDetected) return { collection, pages: pages + 1, upperBoundaryUpdatedAt: upper, records: seen.size, blockedByConflict: true };
      pages += 1; hasMore = Boolean(page.hasMore); cursor = next;
      if (!hasMore) { await this.storage.syncMetadata.set({ ownerScope: ownerUid, collection, lowerBoundaryUpdatedAt: upper, upperBoundaryUpdatedAt: upper, cursorUpdatedAt: null, cursorDocumentId: null, cursor: null, hasMore: false }); }
    }
    return { collection, pages, upperBoundaryUpdatedAt: upper, records: seen.size };
  }
  async syncAll() {
    if (!this.running || !this.ownerUid) throw new Error('Sync requires an authenticated owner.');
    if (typeof navigator !== 'undefined' && !navigator.onLine) throw new Error('Sync is unavailable while offline.');
    if (this.syncing) return { skipped: true, reason: 'already-syncing' };
    this.syncing = true; this.setStatus({ state: 'syncing', lastError: null });
    const result = { processed: 0, completed: 0, failed: 0, conflicts: 0, pulled: 0, blockedCollections: [] };
    try {
      const pushed = await this.pushPending(); Object.assign(result, pushed);
      for (const collection of ['tasks', 'courses', 'assignments', 'studySessions', 'notes', 'transactions', 'goals', 'habits', 'calendarEvents']) {
        const pulled = await this.pullCollection(collection); result.pulled += pulled.records || 0; if (pulled.blockedByConflict) result.blockedCollections.push(collection);
      }
      if (result.failed || result.conflicts || result.blockedCollections.length) { const error = new Error('Sync completed with pending attention.'); error.result = result; throw error; }
      this.setStatus({ state: 'synced', lastError: null, ...result }); return result;
    } catch (error) {
      const aggregate = error.result || result; this.setStatus({ state: 'failed', lastError: error.message, ...aggregate }); throw error;
    } finally { this.syncing = false; }
  }
}
