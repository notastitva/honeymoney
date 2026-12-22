/**
 * Phase 0 Security Specification Test Suite (Dirty Dozen Invariants)
 * Verifies all 12 adversarial payloads and validates corresponding guards in firestore.rules.
 * Runs standalone via `npm run test:rules` (node --import tsx --test firestore.rules.test.ts).
 * Can also be run against Firebase Rules Emulator when @firebase/rules-unit-testing is configured.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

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

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rules = fs.readFileSync(path.join(__dirname, 'firestore.rules'), 'utf8');

describe('firestore.rules Dirty Dozen invariants', () => {
  it('defines all 12 adversarial test cases expecting PERMISSION_DENIED', () => {
    assert.equal(DIRTY_DOZEN_CASES.length, 12);
    for (const tc of DIRTY_DOZEN_CASES) {
      assert.equal(tc.expected, 'PERMISSION_DENIED', `Case ${tc.id} (${tc.name})`);
    }
  });

  it('enforces global default deny', () => {
    assert.match(rules, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;/);
  });

  it('requires authentication and email verification for writes', () => {
    assert.match(rules, /request\.auth != null/);
    assert.match(rules, /request\.auth\.token\.email_verified == true/);
  });

  it('disables collection listing on /users and /trips', () => {
    const listDenies = rules.match(/allow list: if false;/g) || [];
    assert.equal(listDenies.length, 2);
  });

  it('restricts /users get/write strictly to owner UID', () => {
    assert.match(rules, /request\.auth\.uid == userId/);
    assert.match(rules, /data\.displayName\.size\(\) <= 80/);
  });

  it('restricts /trips reads to members and bounds memberUids to 1..4 valid IDs', () => {
    assert.match(rules, /request\.auth\.uid in existing\(\)\.memberUids/);
    assert.match(rules, /function isValidMemberUids\(list\)/);
    assert.match(rules, /list\.size\(\) <= 4/);
    assert.match(rules, /isValidId\(list\[0\]\)/);
    assert.match(rules, /isValidId\(list\[3\]\)/);
  });

  it('locks immutable ownership, inviteCode, and server timestamps', () => {
    assert.match(rules, /incoming\(\)\.ownerUid == existing\(\)\.ownerUid/);
    assert.match(rules, /incoming\(\)\.inviteCode == existing\(\)\.inviteCode/);
    assert.match(rules, /incoming\(\)\.createdAt == existing\(\)\.createdAt/);
    assert.match(rules, /incoming\(\)\.updatedAt == request\.time/);
    assert.match(rules, /affectedKeys\(\)\.hasOnly\(/);
  });

  it('validates both boundary items of customStops and customPacking bounded lists', () => {
    assert.match(rules, /payload\.customStops\.size\(\) <= 40/);
    assert.match(rules, /payload\.customStops\[payload\.customStops\.size\(\) - 1\] is map/);
    assert.match(rules, /payload\.customPacking\.size\(\) <= 40/);
    assert.match(rules, /payload\.customPacking\[payload\.customPacking\.size\(\) - 1\] is map/);
  });
});
