import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  arrayRemove,
  arrayUnion,
  doc,
  getDoc,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  onSnapshot,
  persistentLocalCache,
  persistentMultipleTabManager,
  serverTimestamp,
  setDoc,
  updateDoc,
  type Firestore,
  type Unsubscribe,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);

function createDb(): Firestore {
  try {
    return initializeFirestore(
      app,
      {
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager(),
        }),
      },
      firebaseConfig.firestoreDatabaseId
    );
  } catch {
    return getFirestore(app, firebaseConfig.firestoreDatabaseId);
  }
}

export const db = createDb();
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

if (typeof window !== 'undefined') {
  void testConnection();
}

export interface CloudSyncStatus {
  signedIn: boolean;
  uid: string;
  displayName: string;
  email: string;
  tripCode: string;
  memberCount: number;
  isOwner: boolean;
  syncState: 'idle' | 'connecting' | 'synced' | 'saving' | 'offline' | 'error';
  message: string;
}

type StateProvider = () => Record<string, unknown>;
type RemoteStateApplier = (payload: Record<string, unknown>) => void;
type StatusListener = (status: CloudSyncStatus) => void;

const TRIP_CODE_RE = /^[A-Z0-9\-]{6,32}$/;
const ALLOWED_STATE_KEYS = [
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
  'customStops',
  'customPacking',
  'savedRecap',
] as const;

function clampMap(raw: unknown, maxEntries: number): Record<string, unknown> {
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
  const budgetCap = Math.max(10000, Math.min(5000000, Math.round(Number(raw.budgetCap) || 160000)));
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

function generateTripCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  for (let i = 0; i < 6; i++) {
    suffix += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return 'GOA-' + suffix;
}

export function normalizeTripCode(raw: string): string {
  return String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9\-]/g, '')
    .slice(0, 32);
}

export class CoupleCloudSync {
  private getLocalState: StateProvider;
  private applyRemoteState: RemoteStateApplier;
  private onStatus: StatusListener;

  private user: User | null = null;
  private activeTripCode = '';
  private memberCount = 0;
  private isOwner = false;
  private unsubTrip: Unsubscribe | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private lastSyncedDigest = '';
  private applyingRemote = false;
  private pendingJoinCode = '';

  constructor(
    getLocalState: StateProvider,
    applyRemoteState: RemoteStateApplier,
    onStatus: StatusListener
  ) {
    this.getLocalState = getLocalState;
    this.applyRemoteState = applyRemoteState;
    this.onStatus = onStatus;

    this.detectPendingJoinFromUrl();
    onAuthStateChanged(auth, (u) => {
      void this.handleAuthChanged(u);
    });
  }

  private detectPendingJoinFromUrl(): void {
    try {
      const params = new URLSearchParams(window.location.search);
      const joinParam = normalizeTripCode(params.get('join') || '');
      if (TRIP_CODE_RE.test(joinParam)) {
        this.pendingJoinCode = joinParam;
      }
    } catch {
      /* Ignore URL parsing errors */
    }
  }

  public getPendingJoinCode(): string {
    return this.pendingJoinCode;
  }

  public getCurrentTripCode(): string {
    return this.activeTripCode;
  }

  private emit(syncState: CloudSyncStatus['syncState'], message: string): void {
    this.onStatus({
      signedIn: Boolean(this.user),
      uid: this.user?.uid || '',
      displayName: (this.user?.displayName || this.user?.email || '').slice(0, 80),
      email: this.user?.email || '',
      tripCode: this.activeTripCode,
      memberCount: this.memberCount,
      isOwner: this.isOwner,
      syncState,
      message,
    });
  }

  private cleanupTripListener(): void {
    if (this.unsubTrip) {
      this.unsubTrip();
      this.unsubTrip = null;
    }
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
  }

  private async handleAuthChanged(u: User | null): Promise<void> {
    this.cleanupTripListener();
    this.user = u;
    this.activeTripCode = '';
    this.memberCount = 0;
    this.isOwner = false;

    if (!u) {
      this.emit('idle', 'Sign in with Google to sync automatically between both phones.');
      return;
    }

    this.emit('connecting', 'Connecting to your Couple Trip Space…');

    try {
      if (this.pendingJoinCode) {
        const codeToJoin = this.pendingJoinCode;
        this.pendingJoinCode = '';
        await this.joinTripSpace(codeToJoin);
        try {
          const url = new URL(window.location.href);
          url.searchParams.delete('join');
          window.history.replaceState(null, '', url.toString());
        } catch {
          /* Ignore history API errors */
        }
        return;
      }

      const userPath = `users/${u.uid}`;
      let savedCode = '';
      try {
        const snap = await getDoc(doc(db, 'users', u.uid));
        if (snap.exists()) {
          const data = snap.data();
          if (typeof data.activeTripCode === 'string' && TRIP_CODE_RE.test(data.activeTripCode)) {
            savedCode = data.activeTripCode;
          }
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.GET, userPath);
      }

      if (savedCode) {
        this.attachTripListener(savedCode);
      } else {
        await this.createTripSpace();
      }
    } catch (err) {
      const msg = this.friendlyError(err);
      this.emit('error', msg);
    }
  }

  private async upsertUserProfile(activeTripCode: string): Promise<void> {
    if (!this.user) return;
    const uid = this.user.uid;
    const userRef = doc(db, 'users', uid);
    const displayName = (this.user.displayName || this.user.email || 'Partner').slice(0, 80);

    try {
      const existing = await getDoc(userRef);
      if (existing.exists()) {
        await updateDoc(userRef, {
          activeTripCode,
          displayName,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(userRef, {
          uid,
          activeTripCode,
          displayName,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `users/${uid}`);
    }
  }

  public async signIn(): Promise<void> {
    try {
      this.emit('connecting', 'Opening Google Sign-In…');
      await signInWithPopup(auth, googleProvider);
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        this.emit('idle', 'Sign-in cancelled. Your guide still works offline on this device.');
        return;
      }
      if (code === 'auth/unauthorized-domain') {
        this.emit(
          'error',
          'Add this domain to Firebase Console → Authentication → Settings → Authorized domains to enable Google Sign-In here.'
        );
        return;
      }
      this.emit('error', this.friendlyError(err));
    }
  }

  public async signOutUser(): Promise<void> {
    this.cleanupTripListener();
    await signOut(auth);
    this.emit('idle', 'Signed out. Local edits remain saved safely on this phone.');
  }

  public async createTripSpace(): Promise<string> {
    if (!this.user) {
      throw new Error('Sign in with Google first to create a Couple Trip Space.');
    }
    const uid = this.user.uid;
    const code = generateTripCode();
    const statePayload = sanitizeStateForFirestore(this.getLocalState());
    const tripPath = `trips/${code}`;

    this.emit('saving', 'Creating your shared Couple Trip Space…');
    try {
      await setDoc(doc(db, 'trips', code), {
        ownerUid: uid,
        memberUids: [uid],
        inviteCode: code,
        statePayload,
        updatedBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, tripPath);
    }

    this.lastSyncedDigest = JSON.stringify(statePayload);
    await this.upsertUserProfile(code);
    this.attachTripListener(code);
    return code;
  }

  public async joinTripSpace(rawCode: string): Promise<void> {
    if (!this.user) {
      const normalized = normalizeTripCode(rawCode);
      if (TRIP_CODE_RE.test(normalized)) {
        this.pendingJoinCode = normalized;
      }
      await this.signIn();
      return;
    }

    const code = normalizeTripCode(rawCode);
    if (!TRIP_CODE_RE.test(code)) {
      this.emit('error', 'Enter a valid Couple Code (e.g., GOA-XXXXXX).');
      return;
    }

    const uid = this.user.uid;
    const tripRef = doc(db, 'trips', code);
    const tripPath = `trips/${code}`;
    this.emit('connecting', `Joining Trip Space ${code}…`);

    let alreadyMember = false;
    try {
      const snap = await getDoc(tripRef);
      if (snap.exists()) {
        const members = snap.data().memberUids;
        if (Array.isArray(members) && members.includes(uid)) {
          alreadyMember = true;
        }
      }
    } catch {
      /* Expected when not yet in memberUids — proceed to JoinTrip update action */
    }

    if (!alreadyMember) {
      try {
        await updateDoc(tripRef, {
          memberUids: arrayUnion(uid),
          updatedBy: uid,
          updatedAt: serverTimestamp(),
        });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        if (/not-found|No document to update/i.test(msg)) {
          this.emit('error', `Trip Space "${code}" was not found. Double-check the code or scan the QR again.`);
          return;
        }
        handleFirestoreError(err, OperationType.UPDATE, tripPath);
      }
    }

    await this.upsertUserProfile(code);
    this.attachTripListener(code);
  }

  public async leaveTripSpace(): Promise<void> {
    if (!this.user || !this.activeTripCode) return;
    const uid = this.user.uid;
    const code = this.activeTripCode;
    this.cleanupTripListener();

    if (!this.isOwner) {
      try {
        await updateDoc(doc(db, 'trips', code), {
          memberUids: arrayRemove(uid),
          updatedBy: uid,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `trips/${code}`);
      }
    }

    await this.upsertUserProfile('');
    this.activeTripCode = '';
    this.memberCount = 0;
    this.isOwner = false;
    this.emit('idle', 'Disconnected from that Trip Space. Create a new one or enter a Couple Code.');
  }

  private attachTripListener(code: string): void {
    this.cleanupTripListener();
    this.activeTripCode = code;
    const tripRef = doc(db, 'trips', code);
    const tripPath = `trips/${code}`;

    this.unsubTrip = onSnapshot(
      tripRef,
      (snap) => {
        if (!snap.exists()) {
          this.emit('error', `Trip Space ${code} no longer exists. Create a new Trip Space below.`);
          return;
        }
        const data = snap.data();
        const members = Array.isArray(data.memberUids) ? data.memberUids : [];
        this.memberCount = members.length;
        this.isOwner = Boolean(this.user && data.ownerUid === this.user.uid);

        const remotePayload =
          data.statePayload && typeof data.statePayload === 'object'
            ? (data.statePayload as Record<string, unknown>)
            : null;

        if (remotePayload) {
          const digest = JSON.stringify(sanitizeStateForFirestore(remotePayload));
          if (digest !== this.lastSyncedDigest) {
            this.lastSyncedDigest = digest;
            this.applyingRemote = true;
            try {
              this.applyRemoteState(remotePayload);
            } finally {
              this.applyingRemote = false;
            }
          }
        }

        const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
        const fromCache = snap.metadata.fromCache;
        const hasPending = snap.metadata.hasPendingWrites;
        if (isOffline || hasPending) {
          this.emit('offline', 'Offline — changes queued and will sync automatically when online.');
        } else {
          this.emit(
            'synced',
            fromCache
              ? `Connected to ${code} · Cached locally`
              : `Live synced · ${this.memberCount} ${this.memberCount === 1 ? 'phone' : 'phones'} linked`
          );
        }
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.GET, tripPath);
        } catch (wrapped) {
          this.emit('error', this.friendlyError(wrapped));
        }
      }
    );
  }

  public notifyLocalChange(): void {
    if (!this.user || !this.activeTripCode || this.applyingRemote) return;
    if (this.debounceTimer) clearTimeout(this.debounceTimer);

    this.debounceTimer = setTimeout(() => {
      void this.pushLocalStateNow();
    }, 1500);
  }

  private async pushLocalStateNow(): Promise<void> {
    if (!this.user || !this.activeTripCode || this.applyingRemote) return;
    const statePayload = sanitizeStateForFirestore(this.getLocalState());
    const digest = JSON.stringify(statePayload);
    if (digest === this.lastSyncedDigest) return;

    const uid = this.user.uid;
    const code = this.activeTripCode;
    const tripPath = `trips/${code}`;
    const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;

    this.emit(isOffline ? 'offline' : 'saving', isOffline ? 'Offline — changes queued locally.' : 'Syncing edits…');

    try {
      this.lastSyncedDigest = digest;
      await updateDoc(doc(db, 'trips', code), {
        statePayload,
        updatedBy: uid,
        updatedAt: serverTimestamp(),
      });
      if (!isOffline) {
        this.emit('synced', `Live synced · ${this.memberCount || 1} ${(this.memberCount || 1) === 1 ? 'phone' : 'phones'} linked`);
      }
    } catch (err) {
      this.lastSyncedDigest = '';
      try {
        handleFirestoreError(err, OperationType.UPDATE, tripPath);
      } catch (wrapped) {
        this.emit('error', this.friendlyError(wrapped));
      }
    }
  }

  private friendlyError(err: unknown): string {
    const raw = err instanceof Error ? err.message : String(err || '');
    if (/Quota exceeded/i.test(raw)) {
      return 'Free daily Firestore quota reached — it resets automatically at midnight Pacific. Local edits still save on your phone.';
    }
    if (/Missing or insufficient permissions/i.test(raw)) {
      return 'Could not access that Trip Space. Make sure your Google account is verified and the Couple Code is correct.';
    }
    if (/offline/i.test(raw)) {
      return 'Currently offline — edits are saved on this phone and will sync once reconnected.';
    }
    return 'Cloud sync paused temporarily. Your edits remain safely stored on this device.';
  }
}
