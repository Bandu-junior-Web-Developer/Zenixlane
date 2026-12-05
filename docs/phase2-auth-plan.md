# Phase 2 Implementation Plan

## Scope of this step

This step implements Firebase configuration boundaries and email/password Authentication only. It does not implement Firestore, synchronization, payments, subscriptions, admin access, or a new UI.

## Approved architecture requirements

- Application modules call `authService`, `databaseService`, and `syncService` interfaces rather than Firebase APIs.
- Firebase is initialized lazily and never blocks application startup.
- Missing configuration or unreachable Firebase leaves the application in local-only mode.
- The authenticated Firebase user is the only source of a UID. Client-provided ownership fields are never trusted.
- Future Firestore rules must enforce path ownership, immutable ownership fields, authenticated access, and validated timestamps.
- Local IndexedDB data is never deleted because authentication or synchronization fails.
- Local and cloud records will be distinguishable through explicit sync metadata.

## Conflict protection for the synchronization step

Each synchronized record will carry a client revision, server version, `createdAt`, `updatedAt`, and a deletion tombstone. A write will use a compare-and-reconcile flow rather than blindly replacing a newer remote record.

When two devices edit the same record, the sync layer will:

1. Compare the base version the local edit started from with the current remote version.
2. Preserve both versions when they diverge instead of silently discarding one.
3. Mark the record as `conflict` in IndexedDB and retain the local and remote payloads for review.
4. Apply an explicit user choice or a documented deterministic merge for fields that are safe to merge.

Deletes are represented as tombstones and synchronized like edits. Tombstones remain locally and remotely for a retention period before any future cleanup policy is considered. No cleanup, TTL, backups, or restore features will be enabled on Spark because those features can require billing.

## Firebase Spark constraints

The implementation stays on Spark. It will not link a billing account, enable Blaze, use Cloud Functions, use paid Google Cloud services, or add phone OTP. Firestore will be limited to the documented no-cost quotas and one free database. Authentication will begin with email/password, email verification, password reset, and logout.

## Myanmar connectivity strategy

Firebase reachability will be checked without delaying startup. Calls will use bounded exponential backoff with jitter. Authentication failures are reported as authentication or connectivity errors and never trigger local-data deletion. The app remains useful in local-only mode until connectivity returns.

## Later synchronization design

IndexedDB will gain a pending operation queue, sync metadata, tombstones, and conflict records in a versioned schema upgrade. Firestore access will be implemented behind a replaceable adapter. Security Rules will enforce authenticated UID ownership and immutable `ownerUid`; client-side checks will not be treated as authorization.
