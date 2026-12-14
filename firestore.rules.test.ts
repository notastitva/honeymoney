/**
 * Phase 0 Security Specification Test Suite (Dirty Dozen Invariants)
 * Verifies that all 12 adversarial payloads fail against firestore.rules.
 * Run against Firebase Rules Unit Testing / Emulator when available.
 */

export interface AdversarialTestCase {
  id: number;
  name: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  auth: { uid: string; email_verified: boolean } | null;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_CASES: AdversarialTestCase[] = [
  {
    id: 1,
    name: 'Unauthenticated read of shared trip',
    operation: 'get',
    path: '/trips/GOA-2027A',
    auth: null,
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Unverified email creating user profile',
    operation: 'create',
    path: '/users/user_unverified',
    auth: { uid: 'user_unverified', email_verified: false },
    payload: { uid: 'user_unverified', activeTripCode: 'GOA-2027A', displayName: 'Test' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Cross-user profile read',
    operation: 'get',
    path: '/users/user_a',
    auth: { uid: 'user_b', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'User collection list scraping',
    operation: 'list',
    path: '/users',
    auth: { uid: 'user_a', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Trip collection list scraping',
    operation: 'list',
    path: '/trips',
    auth: { uid: 'user_a', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Non-member direct get on shared trip',
    operation: 'get',
    path: '/trips/GOA-2027A',
    auth: { uid: 'user_intruder', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Owner UID spoofing on trip creation',
    operation: 'create',
    path: '/trips/GOA-9999B',
    auth: { uid: 'user_b', email_verified: true },
    payload: { ownerUid: 'user_a', memberUids: ['user_a'], inviteCode: 'GOA-9999B', statePayload: {} },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Shadow field injection on update',
    operation: 'update',
    path: '/trips/GOA-2027A',
    auth: { uid: 'user_a', email_verified: true },
    payload: { isAdmin: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Immutable ownerUid mutation on update',
    operation: 'update',
    path: '/trips/GOA-2027A',
    auth: { uid: 'user_b', email_verified: true },
    payload: { ownerUid: 'user_b' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Member array overflow beyond 4 partners',
    operation: 'update',
    path: '/trips/GOA-2027A',
    auth: { uid: 'user_5', email_verified: true },
    payload: { memberUids: ['u1', 'u2', 'u3', 'u4', 'user_5'] },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Oversized displayName value poisoning',
    operation: 'update',
    path: '/users/user_a',
    auth: { uid: 'user_a', email_verified: true },
    payload: { displayName: 'A'.repeat(200) },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Client timestamp forgery on update',
    operation: 'update',
    path: '/trips/GOA-2027A',
    auth: { uid: 'user_a', email_verified: true },
    payload: { updatedAt: '2020-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
];
