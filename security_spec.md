# Firestore Security Specification — Honeymoon Pocket Guide

## 1. Data Invariants
1. **Default Deny**: All unmatched paths are explicitly denied (`allow read, write: if false`).
2. **PII & Private Pointer Isolation (`/users/{userId}`)**: A user profile document can only be read, created, updated, or deleted by the verified user whose `request.auth.uid == userId`. Collection `list` queries on `/users` are completely disabled (`allow list: if false`).
3. **Couple Trip Space Membership (`/trips/{tripId}`)**:
   - `tripId` must match `^[A-Z0-9\-]+$` and be 6..32 characters long.
   - `inviteCode` must equal `tripId` and is immutable after creation.
   - `ownerUid` must equal `request.auth.uid` on creation and is immutable after creation.
   - `memberUids` is a strictly bounded array (`1 <= size <= 4`) initialized to `[request.auth.uid]`.
   - Reads (`get`) are restricted solely to users in `resource.data.memberUids`; `list` queries on `/trips` are completely disabled to prevent trip scraping.
   - Updates are strictly partitioned into named actions (`UpdateTripState`, `JoinTrip`, `LeaveTrip`) using `affectedKeys().hasOnly(...)` and validated by `isValidSharedTrip(incoming())`.
   - Deletions are restricted solely to `existing().ownerUid == request.auth.uid`.
4. **Temporal & Structural Integrity**: `createdAt == request.time` on create (immutable thereafter); `updatedAt == request.time` on create and update; all writes require `request.auth.token.email_verified == true`.
5. **Native Maps & Bounded Lists**: `statePayload` is stored as a native Firestore Map with strict key allowlists and bounded array sizes (`customStops.size() <= 40`, `customPacking.size() <= 40`).

## 2. The "Dirty Dozen" Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Unauthenticated read of `/trips/GOA-2027A`** — No auth token.
2. **Unverified email write** — `email_verified: false` creating `/users/{uid}`.
3. **Cross-user profile read** — User B reading `/users/{userA}`.
4. **User list scraping** — Authenticated user calling `list` on `/users`.
5. **Trip list scraping** — Authenticated user calling `list` on `/trips`.
6. **Non-member trip read** — User C calling `get` on `/trips/GOA-2027A` when not in `memberUids`.
7. **Owner spoofing on create** — User B creating `/trips/GOA-9999B` with `ownerUid: userA`.
8. **Shadow field injection** — Member adding unexpected key `isAdmin: true` on `/trips/{tripId}` update.
9. **Immutable owner hijack** — Member changing `ownerUid` or `createdAt` during update.
10. **Member cap overflow** — 5th user attempting `JoinTrip` when `memberUids.size() == 4`.
11. **Value poisoning** — Member writing a 200-character `displayName` or `customStops` array of 60 items.
12. **Client timestamp forgery** — Creating or updating with a past/future `updatedAt` instead of `request.time`.
