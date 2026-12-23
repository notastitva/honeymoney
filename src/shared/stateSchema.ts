export const DEFAULT_BUDGET_CAP = 160000;
export const TRIP_CODE_RE = /^[A-Z0-9\-]{6,32}$/;

export const ALLOWED_STATE_KEYS = [
  'version',
  'activeDay',
  'atollTier',
  'budgetCap',
  'islandCashBuffer',
  'checkedStops',
  'checkedDayItems',
  'checkedMaster',
  'checkedPacking',
  'actuals',
  'wallet',
  'paymentModes',
  'stopNotes',
  'skippedStops',
  'stopOrder',
  'customStops',
  'customPacking',
  'savedRecap',
] as const;

export function clampMap(raw: unknown, maxEntries: number): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const entries = Object.entries(raw as Record<string, unknown>).slice(0, maxEntries);
  const out: Record<string, unknown> = {};
  for (const [k, v] of entries) {
    if (v !== undefined) out[k] = v;
  }
  return out;
}

export function sanitizeStateForFirestore(raw: Record<string, unknown>): Record<string, unknown> {
  const version = Math.max(1, Math.min(10, Math.round(Number(raw.version) || 2)));
  const activeDay = Math.max(1, Math.min(8, Math.round(Number(raw.activeDay) || 1)));
  const atollTier = raw.atollTier === 'thinnakara' ? 'thinnakara' : 'bangaram';
  const budgetCap = Math.max(10000, Math.min(5000000, Math.round(Number(raw.budgetCap) || DEFAULT_BUDGET_CAP)));
  const islandCashBuffer = String(raw.islandCashBuffer ?? '').replace(/[^0-9]/g, '').slice(0, 16);

  const customStops = Array.isArray(raw.customStops) ? raw.customStops.slice(0, 40) : [];
  const customPacking = Array.isArray(raw.customPacking) ? raw.customPacking.slice(0, 40) : [];

  const payload: Record<string, unknown> = {
    version,
    activeDay,
    atollTier,
    budgetCap,
    islandCashBuffer,
    checkedStops: clampMap(raw.checkedStops, 120),
    checkedDayItems: clampMap(raw.checkedDayItems, 80),
    checkedMaster: clampMap(raw.checkedMaster, 40),
    checkedPacking: clampMap(raw.checkedPacking, 80),
    actuals: clampMap(raw.actuals, 120),
    wallet: clampMap(raw.wallet, 30),
    paymentModes: clampMap(raw.paymentModes, 120),
    stopNotes: clampMap(raw.stopNotes, 120),
    skippedStops: clampMap(raw.skippedStops, 120),
    stopOrder: clampMap(raw.stopOrder, 12),
    customStops,
    customPacking,
  };

  const recap = raw.savedRecap as { headline?: unknown; body?: unknown; style?: unknown } | null | undefined;
  if (recap && typeof recap === 'object' && typeof recap.body === 'string' && recap.body.trim()) {
    payload.savedRecap = {
      headline: String(recap.headline || '').trim().slice(0, 120),
      body: recap.body.trim().slice(0, 3500),
      style: recap.style === 'whatsapp' ? 'whatsapp' : 'journal',
    };
  }

  // Strictly enforce allowlist synchronicity with firestore.rules
  const strict: Record<string, unknown> = {};
  for (const key of ALLOWED_STATE_KEYS) {
    if (payload[key] !== undefined) strict[key] = payload[key];
  }
  return strict;
}

/**
 * Generates an invite code using CSPRNG (`crypto.getRandomValues`) with rejection sampling
 * to eliminate modulo bias. Output is 16 chars (`TRIP-XXXXXXXXXXXX`) with ~60 bits of entropy.
 */
export function generateTripCode(prefix = 'GOA'): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32 chars (exact divisor of 256)
  const length = 12;
  const bytes = new Uint8Array(length);
  const cryptoObj = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    cryptoObj.getRandomValues(bytes);
  } else {
    throw new Error('Secure random generator (crypto.getRandomValues) is unavailable in this environment.');
  }
  let suffix = '';
  for (let i = 0; i < length; i++) {
    suffix += alphabet[bytes[i] & 31];
  }
  const cleanPrefix = normalizeTripCode(prefix).slice(0, 10) || 'GOA';
  return `${cleanPrefix}-${suffix}`;
}

export function normalizeTripCode(raw: string): string {
  return String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9\-]/g, '')
    .slice(0, 32);
}

const SAFE_FIELD_KEY_RE = /^[A-Za-z0-9_\-]+$/;
const MAP_SECTIONS = new Set([
  'checkedStops',
  'checkedDayItems',
  'checkedMaster',
  'checkedPacking',
  'actuals',
  'wallet',
  'paymentModes',
  'stopNotes',
  'skippedStops',
  'stopOrder',
]);

export interface StateDiffEntry {
  path: string;
  value: unknown;
  isDelete: boolean;
}

/**
 * Computes minimal Firestore field-path updates between two sanitized state payloads so
 * concurrent offline edits from different devices to distinct stops/notes don't clobber each other.
 */
export function computeStateDiff(
  prev: Record<string, unknown>,
  next: Record<string, unknown>
): StateDiffEntry[] {
  const updates: StateDiffEntry[] = [];

  for (const key of ALLOWED_STATE_KEYS) {
    const prevVal = prev[key];
    const nextVal = next[key];
    if (JSON.stringify(prevVal) === JSON.stringify(nextVal)) continue;

    if (nextVal === undefined) {
      updates.push({ path: `statePayload.${key}`, value: undefined, isDelete: true });
      continue;
    }

    if (
      MAP_SECTIONS.has(key) &&
      prevVal &&
      nextVal &&
      typeof prevVal === 'object' &&
      typeof nextVal === 'object' &&
      !Array.isArray(prevVal) &&
      !Array.isArray(nextVal)
    ) {
      const prevMap = prevVal as Record<string, unknown>;
      const nextMap = nextVal as Record<string, unknown>;
      const allKeys = new Set([...Object.keys(prevMap), ...Object.keys(nextMap)]);
      const allSafe = Array.from(allKeys).every((k) => SAFE_FIELD_KEY_RE.test(k));

      if (allSafe) {
        for (const subKey of allKeys) {
          const pv = prevMap[subKey];
          const nv = nextMap[subKey];
          if (JSON.stringify(pv) === JSON.stringify(nv)) continue;
          if (nv === undefined) {
            updates.push({ path: `statePayload.${key}.${subKey}`, value: undefined, isDelete: true });
          } else {
            updates.push({ path: `statePayload.${key}.${subKey}`, value: nv, isDelete: false });
          }
        }
        continue;
      }
    }

    updates.push({ path: `statePayload.${key}`, value: nextVal, isDelete: false });
  }

  return updates;
}
