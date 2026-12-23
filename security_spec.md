# Security Specification — Pocket Travel Guide

## 1. Firestore Data Invariants (`firestore.rules`)
1. **Default Deny**: All unmatched paths are explicitly denied (`allow read, write: if false`).
2. **PII & Private Pointer Isolation (`/users/{userId}`)**: A user profile document can only be read, created, updated, or deleted by the verified user whose `request.auth.uid == userId`. Collection `list` queries on `/users` are completely disabled (`allow list: if false`).
3. **Couple Trip Space Membership (`/trips/{tripId}`)**:
   - `tripId` must match `^[A-Z0-9\-]+$` and be 6..32 characters long.
   - Invite codes are generated client-side using CSPRNG (`crypto.getRandomValues()` in `src/shared/stateSchema.ts`) with a **12-character** alphabet-aligned suffix (`~60 bits` entropy; existing shorter codes remain valid under `TRIP_CODE_RE`).
   - `inviteCode` must equal `tripId` and is immutable after creation.
   - `ownerUid` must equal `request.auth.uid` on creation and is immutable after creation.
   - `memberUids` is validated element-by-element via `isValidMemberUids()` (`1 <= size <= 4`, every entry matches `isValidId()`), initialized to `[request.auth.uid]`.
   - Reads (`get`) are restricted solely to users in `resource.data.memberUids`; `list` queries on `/trips` are completely disabled to prevent trip scraping.
   - Updates are strictly partitioned into named actions (`UpdateTripState`, `JoinTrip`, `LeaveTrip`) using `affectedKeys().hasOnly(...)` and validated by `isValidSharedTrip(incoming())`.
   - Deletions are restricted solely to `existing().ownerUid == request.auth.uid` (exposed cleanly via `CoupleCloudSync.deleteTripSpace()` and solo-owner leave).
4. **Temporal & Structural Integrity**: `createdAt == request.time` on create (immutable thereafter); `updatedAt == request.time` on create and update; all writes require `request.auth.token.email_verified == true`.
5. **Native Maps & Bounded Lists**: `statePayload` is stored as a native Firestore Map synced with `src/shared/stateSchema.ts` (`ALLOWED_STATE_KEYS`), including:
   - Scalar bounds: `version (1..10)`, `activeDay (1..8)`, `atollTier in ['bangaram', 'thinnakara']`, `budgetCap (10000..5000000)`, `islandCashBuffer.size() <= 16`.
   - Map key-count bounds: `checkedStops`, `actuals`, `paymentModes`, `stopNotes`, `skippedStops` (`<= 120`); `checkedDayItems`, `checkedPacking` (`<= 80`); `checkedMaster` (`<= 40`); `wallet` (`<= 30`); `stopOrder` (`<= 12`).
   - Bounded lists: `customStops.size() <= 40` and `customPacking.size() <= 40`, verifying both boundary items (`[0]` and `[size - 1]`) are maps.
   - Field-level dot-path + `deleteField()` updates (`computeStateDiff()`) keep concurrent offline edits from overwriting unrelated keys, and `flushPendingSync()` pushes pending changes on `visibilitychange`, `pagehide`, and `online`.
6. **Error Privacy**: `handleFirestoreError()` omits user email and `providerData` from thrown error payloads.

## 2. Local-Only Offline Storage (`src/shared/docVault.ts`)
- Boarding passes, entry permits, hotel vouchers, and ID images/PDFs are stored strictly in browser **IndexedDB** (`honeymoon_doc_vault_v1`).
- Documents are validated for allowed MIME types (`image/jpeg`, `image/png`, `image/webp`, `application/pdf`), size (`<= 5 MB`), and **strict `data:` URL scheme/MIME matching** (`isSafeVaultDataUrl()`) both on save and before rendering thumbnails, `<img>` previews, download links, or PDF viewers.
- Stored PDFs are converted into **revocable `Blob` URLs** (`dataUrlToBlob()`) for preview inside `<iframe>` and immediately revoked when the viewer modal closes or switches files, avoiding `data:application/pdf` iframe usage and memory leaks.
- Categories are inferred offline from filenames and refined automatically after extraction (`inferVaultCategoryFromFilename()`, `inferVaultCategoryFromScan()`), and documents are **never** serialized into `localStorage`, JSON backups, or Firestore.
- When online and configured, uploaded documents are sent transiently to `POST ./api/ai` (`mode: 'wallet_scan'`) solely to extract booking fields for user confirmation before updating wallet state.

## 3. Client-Side Output, Attack Surface & Link Hygiene
- All dynamic itinerary, checklist, wallet, route directory, and vault strings pass through `escapeHtml()` / `escapeSafe()`.
- External links using `target="_blank"` include `rel="noopener noreferrer"`; phone actions strip non-dialable characters via `sanitizePhoneForTel()`.
- **No Google Maps JS API or external font CDN**: The route view is a free, offline-first Stop Directory linking directly to `https://www.google.com/maps/search/?api=1&query=...`, eliminating third-party map scripts, keys, tiles, and billing risk.
- Legacy `savedRecap` remains in `firestore.rules` and `stateSchema.ts` solely for backward compatibility with older synced trip documents.

## 4. API & HTTP Header Hardening (`api/ai.ts`, `server.ts`, `vercel.json`)
- **Minimal Surface**: Supports **only** `wallet_scan` (uploaded ticket/permit extraction) and `expense` (quick expense / receipt logger). Removed `concierge`, `recap`, and `transcribe` modes return HTTP `400`.
- **Method & Payload Guards**: `POST` only (`405` otherwise); 5 MB cap enforced in both Express middleware and `readRequestBody()` streaming reads (`413`).
- **Strict Origin Guard**: Rejects `Sec-Fetch-Site: cross-site` browser requests (`403`). When `ALLOWED_ORIGINS` is configured, requests must match an exact allowlisted `Origin` (or explicitly send `Sec-Fetch-Site: same-origin` when `Origin` is omitted), blocking headless cross-origin callers at zero cost.
- **Rate Limiting**: Shared per-IP limiter (`20 requests / minute`, `429`) reused by Express and warm serverless instances. `getHeaderIp()` prefers trusted edge headers (`x-vercel-forwarded-for`, `x-real-ip`) and falls back to the **rightmost** `X-Forwarded-For` entry to resist client header spoofing.
- **Free HTTP Security Headers**: Both `server.ts` (with `x-powered-by` disabled) and `vercel.json` send:
  - `X-Content-Type-Options: nosniff`
  - `Referrer-Policy: strict-origin-when-cross-origin`
  - `X-Frame-Options: DENY`
  - `Permissions-Policy: camera=(), microphone=(), geolocation=()`
  - `Content-Security-Policy-Report-Only` (tailored strictly to `'self'`, Firebase Auth/Firestore, and Open-Meteo — no Maps JS API or external font origins)
- **Health Probe (`api/health.ts`)**: Exposes only `{ ok, aiConfigured }` without revealing keys or configuration values.

## 5. The "Dirty Dozen" Adversarial Payloads (Must Return PERMISSION_DENIED)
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

## 6. Automated Verification
- Static invariant checks: `npm run test:rules` (`firestore.rules.test.ts`).
- Rules syntax & security lint: `npm run lint:rules` (`eslint firestore.rules`).
- Unit tests for schema sanitization, 60-bit CSPRNG codes, diffing, vault validation + `data:` URL / `Blob` conversion checks, category inference, checklist deduplication, removed AI modes, header IP precedence, strict `ALLOWED_ORIGINS`, and API guards: `npm test`.
- CI pipeline: `.github/workflows/ci.yml` executes lint, tests, rules checks, and production build on Node 24.

## 7. Known Residual Trade-Offs (Zero-Cost Baseline)
- **`JoinTrip` invite-code model**: Any verified Google user possessing an exact trip code can join up to the 4-member cap; 12-char CSPRNG suffixes (`~60 bits`) make brute force infeasible, and codes should still only be shared privately via QR/direct link.
- **CSP mode**: Shipped as `Content-Security-Policy-Report-Only` first so you can confirm zero console violations across real Google Sign-In + PDF preview sessions, then simply rename the header key to `Content-Security-Policy` to enforce blocking mode (free).
- **Serverless rate limiting**: In-memory per warm instance (no paid external Redis/WAF required). For a small personal travel app with `ALLOWED_ORIGINS` set, this keeps API usage protected at zero cost.
- **Rules loop limitation**: Firestore Rules cannot iterate over arbitrary list lengths, so `customStops`/`customPacking` validate list size and both boundary elements (`[0]` and `[size - 1]`).
- **Live emulator testing**: `firestore.rules.test.ts` runs standalone static checks with no external runtime; wiring `@firebase/rules-unit-testing` with the local Firebase Emulator (free) is optional for full runtime evaluation.
