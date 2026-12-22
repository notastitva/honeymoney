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
  deleteDoc,
  deleteField,
  doc,
  getDoc,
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
import {
  TRIP_CODE_RE,
  computeStateDiff,
  generateTripCode,
  normalizeTripCode,
  sanitizeStateForFirestore,
} from './shared/stateSchema.ts';

export { normalizeTripCode, sanitizeStateForFirestore };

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
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', errInfo.operationType, errInfo.path, errInfo.error);
  throw new Error(JSON.stringify(errInfo));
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
  private lastSyncedState: Record<string, unknown> | null = null;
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

    if (typeof window !== 'undefined' && typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') {
          this.flushPendingSync();
        }
      });
      window.addEventListener('pagehide', () => this.flushPendingSync());
      window.addEventListener('online', () => this.flushPendingSync());
    }
  }

  private setCloudHint(signedIn: boolean): void {
    try {
      if (signedIn) {
        window.localStorage.setItem('honeymoon_cloud_was_signed_in_v1', '1');
      } else {
        window.localStorage.removeItem('honeymoon_cloud_was_signed_in_v1');
      }
    } catch {
      /* Ignore storage errors */
    }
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
    this.setCloudHint(Boolean(u));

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

    this.lastSyncedState = statePayload;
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
      this.emit('error', 'Enter a valid Couple Code (e.g., GOA-XXXXXXXX).');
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

  public async deleteTripSpace(): Promise<void> {
    if (!this.user || !this.activeTripCode) return;
    if (!this.isOwner) {
      this.emit('error', 'Only the owner who created this Trip Space can delete it.');
      return;
    }
    const code = this.activeTripCode;
    this.cleanupTripListener();
    try {
      await deleteDoc(doc(db, 'trips', code));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `trips/${code}`);
    }
    await this.upsertUserProfile('');
    this.activeTripCode = '';
    this.memberCount = 0;
    this.isOwner = false;
    this.lastSyncedState = null;
    this.lastSyncedDigest = '';
    this.emit('idle', `Deleted Trip Space ${code}. Local edits remain saved on this phone.`);
  }

  public async leaveTripSpace(): Promise<void> {
    if (!this.user || !this.activeTripCode) return;
    const uid = this.user.uid;
    const code = this.activeTripCode;

    if (this.isOwner && this.memberCount <= 1) {
      await this.deleteTripSpace();
      return;
    }

    if (this.isOwner) {
      this.emit(
        'idle',
        'Other partner(s) are still linked. Disconnected this device — the shared Trip Space stays active until deleted by the owner.'
      );
      this.cleanupTripListener();
      await this.upsertUserProfile('');
      this.activeTripCode = '';
      this.memberCount = 0;
      this.isOwner = false;
      this.lastSyncedState = null;
      this.lastSyncedDigest = '';
      return;
    }

    this.cleanupTripListener();
    try {
      await updateDoc(doc(db, 'trips', code), {
        memberUids: arrayRemove(uid),
        updatedBy: uid,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `trips/${code}`);
    }

    await this.upsertUserProfile('');
    this.activeTripCode = '';
    this.memberCount = 0;
    this.isOwner = false;
    this.lastSyncedState = null;
    this.lastSyncedDigest = '';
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
          const sanitizedRemote = sanitizeStateForFirestore(remotePayload);
          const digest = JSON.stringify(sanitizedRemote);
          if (digest !== this.lastSyncedDigest) {
            this.lastSyncedState = sanitizedRemote;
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
      this.debounceTimer = null;
      void this.pushLocalStateNow();
    }, 1500);
  }

  public flushPendingSync(): void {
    if (!this.user || !this.activeTripCode || this.applyingRemote) return;
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
      void this.pushLocalStateNow();
    }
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
    const prevState = this.lastSyncedState;

    this.emit(isOffline ? 'offline' : 'saving', isOffline ? 'Offline — changes queued locally.' : 'Syncing edits…');

    try {
      const updateBody: Record<string, unknown> = {
        updatedBy: uid,
        updatedAt: serverTimestamp(),
      };

      if (prevState) {
        const diff = computeStateDiff(prevState, statePayload);
        if (diff.length === 0) return;
        for (const entry of diff) {
          updateBody[entry.path] = entry.isDelete ? deleteField() : entry.value;
        }
      } else {
        updateBody.statePayload = statePayload;
      }

      this.lastSyncedState = statePayload;
      this.lastSyncedDigest = digest;
      await updateDoc(doc(db, 'trips', code), updateBody);
      if (!isOffline) {
        this.emit('synced', `Live synced · ${this.memberCount || 1} ${(this.memberCount || 1) === 1 ? 'phone' : 'phones'} linked`);
      }
    } catch (err) {
      this.lastSyncedState = prevState;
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
