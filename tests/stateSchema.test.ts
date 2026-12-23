import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_BUDGET_CAP,
  TRIP_CODE_RE,
  computeStateDiff,
  generateTripCode,
  normalizeTripCode,
  sanitizeStateForFirestore,
} from '../src/shared/stateSchema.ts';

describe('stateSchema', () => {
  it('generates valid CSPRNG trip codes matching TRIP_CODE_RE', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 50; i++) {
      const code = generateTripCode();
      assert.match(code, TRIP_CODE_RE);
      assert.match(code, /^GOA-[A-Z0-9]{12}$/);
      assert.equal(seen.has(code), false);
      seen.add(code);
    }
  });

  it('normalizes trip codes safely', () => {
    assert.equal(normalizeTripCode(' goa-ab12!@# '), 'GOA-AB12');
    assert.equal(normalizeTripCode('x'.repeat(50)).length, 32);
  });

  it('sanitizes state to firestore.rules allowlist and bounds', () => {
    const clean = sanitizeStateForFirestore({
      version: 99,
      activeDay: 0,
      atollTier: 'unknown',
      budgetCap: 500,
      islandCashBuffer: '₹3,500abc',
      shadowField: 'should-drop',
      customStops: Array.from({ length: 50 }, (_, i) => ({ id: `cs_${i}` })),
      savedRecap: { headline: 'Title', body: 'Hello world', style: 'invalid' },
    });

    assert.equal(clean.version, 10);
    assert.equal(clean.activeDay, 1);
    assert.equal(clean.atollTier, 'bangaram');
    assert.equal(clean.budgetCap, 10000);
    assert.equal(clean.islandCashBuffer, '3500');
    assert.equal('shadowField' in clean, false);
    assert.equal((clean.customStops as unknown[]).length, 40);
    assert.deepEqual(clean.savedRecap, { headline: 'Title', body: 'Hello world', style: 'journal' });

    const defaults = sanitizeStateForFirestore({});
    assert.equal(defaults.budgetCap, DEFAULT_BUDGET_CAP);
  });

  it('computes minimal field-level diffs for concurrent offline sync safety', () => {
    const prev = sanitizeStateForFirestore({
      activeDay: 2,
      checkedStops: { s1: true, s2: true },
      stopNotes: { s1: 'old note' },
    });
    const next = sanitizeStateForFirestore({
      activeDay: 2,
      checkedStops: { s1: true, s3: true },
      stopNotes: { s1: 'new note' },
    });

    const diff = computeStateDiff(prev, next);
    assert.deepEqual(diff, [
      { path: 'statePayload.checkedStops.s2', value: undefined, isDelete: true },
      { path: 'statePayload.checkedStops.s3', value: true, isDelete: false },
      { path: 'statePayload.stopNotes.s1', value: 'new note', isDelete: false },
    ]);
  });

  it('falls back to replacing the map if a key contains dots', () => {
    const prev = sanitizeStateForFirestore({ stopNotes: { 'a.b': '1' } });
    const next = sanitizeStateForFirestore({ stopNotes: { 'a.b': '2' } });
    const diff = computeStateDiff(prev, next);
    assert.deepEqual(diff, [
      { path: 'statePayload.stopNotes', value: { 'a.b': '2' }, isDelete: false },
    ]);
  });
});
