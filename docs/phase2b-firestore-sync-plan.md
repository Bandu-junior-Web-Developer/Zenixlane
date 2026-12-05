# Phase 2B Firestore and Local-First Synchronization Plan

This document is planning only. It preserves the existing Vanilla JavaScript, IndexedDB, PWA, and Firebase Authentication architecture. It does not implement Firestore, synchronization, billing, or new application modules.

## 1. Safe IndexedDB migration

The current database contains `tasks` and `settings`, including the focus timer under settings. The migration will use a new IndexedDB version and an `onupgradeneeded` transaction.

### Migration rules

1. Open the existing database and create new stores only; never delete or rename existing stores.
2. Copy every existing task into the new record envelope without changing its title, completion state, ID, or timestamps.
3. Copy every existing settings record, including focus timer state, byte-for-byte into the new settings namespace before adding sync metadata.
4. Mark records with `ownerScope: 'local'`, `syncState: 'local-only'`, and a migration version.
5. Create `records`, `pendingOperations`, `syncMetadata`, `conflicts`, and `tombstones` stores only after the existing stores are confirmed available.
6. Complete the migration in one IndexedDB version transaction so a failed upgrade is rolled back by the browser.

### Migration journal and rollback

Before the upgrade, write a small migration marker in the existing settings store containing the source schema version and migration target. The marker is updated to `complete` only after all new stores and copied records are verified.

On failure:

- Do not delete existing stores or records.
- Leave the old schema usable.
- Record a non-sensitive failure state in settings.
- Stop cloud initialization and continue in local-only mode.
- Retry migration only after a later app launch, with an idempotent migration key.
- Never mark a partially copied record as migrated.

After migration, verify counts and IDs for tasks and settings. The focus timer must retain its status, remaining seconds, and end time. A later schema failure must not erase or overwrite the pre-migration data.

## 2. Account isolation and anonymous local data

Local data is partitioned by `ownerScope`:

- `local` means data created while signed out.
- A Firebase UID means data belonging to that authenticated account.

Anonymous local records are never automatically uploaded, copied, merged, or assigned to a Firebase UID. On sign-in, the app must show an explicit choice:

- Keep local records on this device.
- Copy selected records into the signed-in account.
- Ignore local records and load only the account namespace.

The copy action must create explicit pending operations and show which records will be uploaded. Cancelling leaves the local namespace unchanged.

On logout, account-specific records remain stored under their UID but are inaccessible to the signed-out UI. The app returns to the `local` namespace. On account switching, listeners, pending work, and active state for the previous UID are stopped before the new UID is loaded.

No local data is deleted because authentication fails, Firebase is unreachable, or synchronization is denied.

## 3. Firestore records and versioning

All cloud records are stored below `users/{uid}`. Supported collections are `tasks`, `courses`, `assignments`, `studySessions`, `notes`, `transactions`, `goals`, `habits`, and `calendarEvents`.

Each document contains:

```js
{
  ownerUid,
  schemaVersion,
  version,
  createdAt,
  updatedAt,
  deletedAt: null,
  payload
}
```

`version` is an integer controlled by the server transaction. A create starts at `1`. Every update or tombstone changes the version to `current.version + 1` inside a Firestore transaction. A client sends `baseVersion`; the transaction rejects the write when it does not equal the current version.

The client never increments or trusts its own server version. A successful transaction returns the committed document and version. Retries reuse the same operation ID and record ID so they cannot create duplicate documents.

When `baseVersion` differs from the server version, the sync layer stores both payloads in `conflicts`, leaves the current record intact, and requires an explicit resolution. A delete is a versioned tombstone, not a physical delete.

## 4. Security Rules strategy

Rules are deny-by-default. Every supported collection is nested below the authenticated UID:

```text
users/{uid}/{collection}/{recordId}
```

For every collection, rules must enforce:

- `request.auth != null`.
- `request.auth.uid == uid`.
- `ownerUid == uid` on create.
- `ownerUid` is unchanged on update.
- `createdAt` is present and immutable.
- `updatedAt` is a server timestamp or validated timestamp.
- `version` is an integer and increases by exactly one for a transaction-produced write.
- `schemaVersion` is an allowed integer.
- `deletedAt` is null or a timestamp.
- Required payload fields have the expected Firestore types.
- Document size and string lengths are bounded.
- Physical deletes are denied; tombstone updates are used instead.

Collection validation requirements:

| Collection | Required fields and type checks |
|---|---|
| `tasks` | `title` string, `done` boolean |
| `courses` | `name` string |
| `assignments` | `title`, `courseId`, `status` strings; deadline nullable timestamp |
| `studySessions` | `startedAt` timestamp; duration non-negative integer |
| `notes` | `title` and `content` strings |
| `transactions` | `amount` number; `type` and `category` strings; transaction date timestamp |
| `goals` | `title` string; progress non-negative number |
| `habits` | `name` string; active boolean |
| `calendarEvents` | `title` string; start timestamp; end timestamp or null |

Rules must reject unknown ownership values and any update that changes the path UID. Admin, subscription, payment, and application configuration rules are out of scope and must not be opened as a shortcut.

The final rules will be tested in the Firebase Rules emulator or an equivalent isolated rules test environment before deployment.

## 5. Spark plan constraints

The implementation remains on Spark and must not link a billing account. Current documented no-cost Firestore quotas are 1 GiB stored data, 50,000 document reads per day, 20,000 writes per day, 20,000 deletes per day, and 10 GiB monthly outbound transfer. Quotas are shared at project level and can stop the affected service when exceeded.

Features that can require billing or Blaze include Cloud Functions, additional Firestore databases, Firestore TTL deletes, point-in-time recovery, backups, restore operations, Cloud Storage usage beyond its free allowance, phone authentication usage, and paid Google Cloud services. No such feature will be enabled. Tombstones will be retained without TTL cleanup.

The sync design will use scoped queries, incremental cursors, bounded listeners, pagination, and retry backoff to control Spark usage.

## 6. Synchronization stages and acceptance tests

### Stage 2B-1: IndexedDB ownership migration

Acceptance criteria:

- Existing tasks remain identical after migration.
- Existing settings and focus timer state remain identical.
- Migration is idempotent after reload.
- A forced migration failure leaves the old data readable.
- New stores and migration markers are present only after successful completion.

### Stage 2B-2: Firestore adapter

Acceptance criteria:

- Every path is constructed from the authenticated UID.
- Unauthenticated calls are rejected before a Firestore request.
- Caller-supplied `ownerUid` is ignored or rejected.
- Reads and writes are limited to supported user collections.
- No application UI imports Firebase Firestore functions directly.

### Stage 2B-3: Security Rules

Acceptance criteria:

- Authenticated user A cannot read or write user B’s documents.
- Signed-out reads and writes are denied.
- Owner changes are denied.
- Invalid types, missing fields, invalid versions, and physical deletes are denied.
- Valid tombstone updates are allowed.

### Stage 2B-4: Local mutation queue

Acceptance criteria:

- Offline create, update, and delete operations work locally.
- Each mutation creates exactly one stable operation ID.
- Refreshing does not duplicate pending operations.
- Local data survives failed cloud requests.

### Stage 2B-5: Push and pull synchronization

Acceptance criteria:

- Pending operations sync after connectivity returns.
- Pulling remote changes updates the correct UID namespace.
- Repeated retries do not create duplicate records.
- Sync cursors advance only after successful application.
- Logout stops active sync work.

### Stage 2B-6: Conflict and tombstone handling

Acceptance criteria:

- Simultaneous edits with mismatched base versions create a conflict record.
- Neither version is silently discarded.
- Tombstones propagate and remain recoverable.
- Explicit conflict resolution produces a new version.

### Stage 2B-7: Account switching and UI integration

Acceptance criteria:

- Anonymous data is never uploaded without consent.
- Switching accounts cannot display the previous account’s records.
- Local-only mode remains functional while Firebase is unavailable.
- Dashboard task behavior and focus timer behavior remain unchanged.

## 7. Implementation boundaries

The next approved implementation step should be Stage 2B-1 only. It may modify the IndexedDB storage layer and add migration tests/documentation, but it must not add Firestore requests yet.

No application code, Firebase configuration, billing settings, or dependency files are changed by this planning document.
