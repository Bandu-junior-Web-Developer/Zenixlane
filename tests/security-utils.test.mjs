import assert from 'node:assert/strict';
import { escapeHtml, authErrorMessage, sanitizeBackup, sanitizeExport, encryptBackup, decryptBackup } from '../js/core/security-utils.js';

// S1: quote breakout payload must be inert in attribute context.
const payload = 'x" onmouseover="alert(document.domain)';
const escaped = escapeHtml(payload);
assert.equal(escaped, 'x&quot; onmouseover=&quot;alert(document.domain)');
assert.ok(!escaped.includes('"'));
assert.equal(escapeHtml(`a'b<c>&d`), 'a&#39;b&lt;c&gt;&amp;d');
assert.equal(escapeHtml(null), '');

// S10: generic auth errors, no enumeration difference.
assert.equal(
  authErrorMessage({ code: 'auth/user-not-found' }),
  authErrorMessage({ code: 'auth/wrong-password' })
);
assert.ok(!authErrorMessage({ code: 'auth/user-not-found' }).includes('user-not-found'));

// S4: crafted backup cannot inject sync operations or dangerous keys.
const crafted = {
  formatVersion: 1,
  ownerScope: 'local',
  collections: {
    tasks: [{ id: 'local::t1', logicalId: 't1', ownerScope: 'local', title: 'Hi', done: false, evil: 'strip-me' }],
    pendingOperations: [{ id: 'op1', ownerScope: 'local', collection: 'tasks', recordId: 't1', type: 'create', payload: { title: payload, done: false } }],
    conflicts: [{ id: 'c1', ownerScope: 'local' }],
    syncMetadata: [{ id: 'local::tasks', ownerScope: 'local' }]
  }
};
const clean = sanitizeBackup(crafted, 'local');
assert.equal(clean.pendingOperations, undefined);
assert.equal(clean.conflicts, undefined);
assert.equal(clean.syncMetadata, undefined);
assert.equal(clean.tasks[0].evil, undefined);
assert.equal(clean.tasks[0].title, 'Hi');

assert.throws(() => sanitizeBackup({ ...crafted, ownerScope: 'other' }, 'local'), /different/);
assert.throws(() => sanitizeBackup({ formatVersion: 1, ownerScope: 'local', collections: { tasks: [{ id: 'x', ownerScope: 'local', title: 'x'.repeat(100001) }] } }, 'local'), /Invalid/);
assert.throws(() => sanitizeBackup(JSON.parse('{"formatVersion":1,"ownerScope":"local","collections":{"tasks":[{"id":"x","ownerScope":"local","__proto__":{"polluted":true}}]}}'), 'local'), /Invalid/);
assert.equal({}.polluted, undefined);

// Export strips sync-internal stores and tombstone payloads.
const exported = sanitizeExport({
  tasks: [{ id: 'a' }],
  pendingOperations: [{ id: 'op' }],
  tombstones: [{ id: 't', ownerScope: 'local', collection: 'notes', recordId: 'n1', version: 2, deletedAt: '2026-01-01', title: 'secret note', content: 'private' }]
});
assert.equal(exported.pendingOperations, undefined);
assert.equal(exported.tombstones[0].title, undefined);
assert.equal(exported.tombstones[0].recordId, 'n1');

// Encrypted backup roundtrip + wrong password rejected.
const backup = { formatVersion: 1, ownerScope: 'local', collections: { tasks: [] } };
const encrypted = await encryptBackup(backup, 'correct horse battery');
assert.equal(encrypted.encrypted, true);
assert.ok(!JSON.stringify(encrypted).includes('ownerScope'));
assert.deepEqual(await decryptBackup(encrypted, 'correct horse battery'), backup);
await assert.rejects(() => decryptBackup(encrypted, 'wrong password here'), /decrypt/);
await assert.rejects(() => encryptBackup(backup, 'short'), /at least 8/);

console.log('security-utils tests passed');
