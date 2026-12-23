import type { CloudSyncStatus, CoupleCloudSync } from './firebaseCloud';
import { TRIP_CONFIG } from './data/tripConfig.js';
import {
  dataUrlToBlob,
  deleteVaultDocument,
  formatFileSize,
  getVaultDocument,
  inferVaultCategoryFromFilename,
  inferVaultCategoryFromScan,
  isSafeVaultDataUrl,
  listVaultDocuments,
  saveVaultDocument,
  type VaultDocument,
} from './shared/docVault';
import { closeManagedModal, openManagedModal } from './shared/modalFocus';
import { renderRouteDirectoryHtml, type DirectoryStopItem } from './shared/routeDirectory';

interface RouteStopItem extends DirectoryStopItem {
  region: string;
  desc: string;
}

interface HoneymoonBridge {
  getState: () => Record<string, unknown>;
  applyCloudState: (remotePayload: Record<string, unknown>) => void;
  getStopsForMap: (scope: string) => RouteStopItem[];
  toggleStopChecked: (stopId: string) => void;
  refreshWalletEmptyState?: () => void;
  extractFromUploadedDoc?: (doc: { name: string; mimeType: string; dataUrl: string }) => Promise<{ documentType?: unknown; fields?: unknown } | null | void>;
  formatINR: (n: number) => string;
  escapeHtml: (s: string) => string;
  showToast: (msg: string, opts?: Record<string, unknown>) => void;
  copyToClipboard: (text: string, msg: string) => void;
  switchTab?: (tab: string) => void;
  onLocalStateSaved?: () => void;
}

declare global {
  interface Window {
    __HONEYMOON_BRIDGE__?: HoneymoonBridge;
    __HONEYMOON_UPGRADES__?: {
      openRouteMap: (scope?: string) => void;
      refreshRouteMapIfVisible: () => void;
      refreshQrCard: () => void;
      getCloudTripCode: () => string;
      refreshVaultList: () => Promise<void>;
    };
  }
}

function escapeSafe(s: string): string {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getBaseShareUrl(): string {
  return `${window.location.origin}${window.location.pathname}`;
}

function hasPendingJoinParam(): string {
  try {
    const params = new URLSearchParams(window.location.search);
    const join = (params.get('join') || '').toUpperCase().replace(/[^A-Z0-9\-]/g, '').slice(0, 32);
    return /^[A-Z0-9\-]{6,32}$/.test(join) ? join : '';
  } catch {
    return '';
  }
}

function hadPriorCloudSession(): boolean {
  try {
    return window.localStorage.getItem(TRIP_CONFIG.storageKeys.cloudHint) === '1';
  } catch {
    return false;
  }
}

let upgradesInitialized = false;

function initUpgrades(): void {
  if (upgradesInitialized) return;
  const maybeBridge = window.__HONEYMOON_BRIDGE__;
  if (!maybeBridge) return;
  upgradesInitialized = true;
  const bridge: HoneymoonBridge = maybeBridge;

  let currentMapScope = 'goa';
  let mapViewActive = false;
  let activePdfBlobUrl: string | null = null;
  let latestCloudStatus: CloudSyncStatus | null = null;
  let cloudSync: CoupleCloudSync | null = null;
  let cloudLoadPromise: Promise<CoupleCloudSync | null> | null = null;

  /* ---------- 1. Lazy-Loaded Firebase Live Cloud Sync ---------- */
  function renderCloudSyncUI(status: CloudSyncStatus): void {
    const headerBtnLabel = document.getElementById('cloud-sync-btn-label');
    const signedOutPane = document.getElementById('cloud-signed-out-pane');
    const signedInPane = document.getElementById('cloud-signed-in-pane');
    const userLabel = document.getElementById('cloud-user-label');
    const statusText = document.getElementById('cloud-status-text');
    const codeDisplay = document.getElementById('cloud-trip-code-display');
    const pendingBanner = document.getElementById('cloud-pending-join-banner');
    const leaveBtn = document.getElementById('btn-cloud-leave-space');

    if (headerBtnLabel) {
      headerBtnLabel.textContent = status.signedIn && status.tripCode ? 'Synced' : 'Sync';
    }
    if (signedOutPane) signedOutPane.classList.toggle('is-hidden', status.signedIn);
    if (signedInPane) signedInPane.classList.toggle('is-hidden', !status.signedIn);
    if (userLabel) {
      userLabel.textContent = status.displayName ? `Signed in as ${status.displayName}` : 'Signed in';
    }
    if (statusText) {
      statusText.textContent = status.message;
      statusText.classList.toggle('is-error', status.syncState === 'error');
    }
    if (codeDisplay) {
      codeDisplay.textContent = status.tripCode || '—';
    }
    if (leaveBtn) {
      leaveBtn.textContent = status.isOwner && status.memberCount <= 1 ? 'Delete Space' : 'Disconnect';
    }

    const pendingCode = cloudSync ? cloudSync.getPendingJoinCode() : hasPendingJoinParam();
    if (pendingBanner) {
      if (!status.signedIn && pendingCode) {
        pendingBanner.textContent = `Invite code ${pendingCode} found — sign in below to join.`;
        pendingBanner.classList.remove('is-hidden');
      } else {
        pendingBanner.classList.add('is-hidden');
      }
    }
  }

  async function ensureCloudSync(): Promise<CoupleCloudSync | null> {
    if (cloudSync) return cloudSync;
    if (cloudLoadPromise) return cloudLoadPromise;

    cloudLoadPromise = import('./firebaseCloud')
      .then(({ CoupleCloudSync: SyncClass }) => {
        cloudSync = new SyncClass(
          () => bridge.getState(),
          (remotePayload) => {
            bridge.applyCloudState(remotePayload);
            if (mapViewActive) void renderCurrentMapScope();
          },
          (status) => {
            latestCloudStatus = status;
            renderCloudSyncUI(status);
            void refreshQrDisplay();
          }
        );
        return cloudSync;
      })
      .catch((err) => {
        console.warn('Cloud sync unavailable in this browser context:', err);
        cloudLoadPromise = null;
        return null;
      });

    return cloudLoadPromise;
  }

  bridge.onLocalStateSaved = () => {
    cloudSync?.notifyLocalChange();
  };

  if (hasPendingJoinParam()) {
    void ensureCloudSync();
    openManagedModal(document.getElementById('sync-sheet-modal'));
  } else if (hadPriorCloudSession()) {
    void ensureCloudSync();
  }

  /* ---------- 2. Lazy-Loaded Cloud Invite QR Code ---------- */
  async function refreshQrDisplay(): Promise<void> {
    const qrBox = document.getElementById('sync-qr-svg-box');
    const qrCaption = document.getElementById('sync-qr-caption');
    if (!qrBox || !qrCaption) return;

    const code = cloudSync ? cloudSync.getCurrentTripCode() : '';
    if (!code) {
      qrBox.innerHTML = '';
      qrCaption.textContent = '';
      return;
    }

    const { generateQrSvg } = await import('./qrSync');
    const inviteUrl = `${getBaseShareUrl()}?join=${encodeURIComponent(code)}`;
    const res = await generateQrSvg(inviteUrl, `Scan on your partner's phone to join (${code}).`);
    qrBox.innerHTML = res.ok ? res.svg : `<div class="qr-placeholder-note">${escapeSafe(res.caption)}</div>`;
    qrCaption.textContent = res.caption;
  }

  /* ---------- 3. Route Map ---------- */
  function renderMapStopDrawer(stop: RouteStopItem, formattedAddress?: string, googleMapsURI?: string): void {
    const drawer = document.getElementById('route-stop-drawer');
    if (!drawer) return;

    const navUrl =
      googleMapsURI || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(stop.mapQuery)}`;
    const costText =
      stop.actual !== null
        ? `Actual ${bridge.formatINR(stop.actual)} · Est. ${bridge.formatINR(stop.est)}`
        : `Est. ${bridge.formatINR(stop.est)}`;

    drawer.innerHTML =
      '<div class="map-drawer-head">' +
        '<div>' +
          `<div class="map-drawer-kicker">Day ${stop.day} · ${escapeSafe(stop.slot)} · ${escapeSafe(stop.time)}</div>` +
          `<h3 class="map-drawer-title">${escapeSafe(stop.title)}</h3>` +
        '</div>' +
        '<button type="button" class="btn btn-sm" data-upgrade-action="close-map-drawer">Close</button>' +
      '</div>' +
      (formattedAddress ? `<p class="map-drawer-addr">${escapeSafe(formattedAddress)}</p>` : '') +
      `<p class="map-drawer-desc">${escapeSafe(stop.desc)}</p>` +
      `<div class="map-drawer-meta tabular">${escapeSafe(costText)}</div>` +
      '<div class="map-drawer-actions">' +
        `<button type="button" class="btn btn-sm ${stop.checked ? '' : 'btn-teal'}" data-upgrade-action="map-toggle-check" data-stop-id="${escapeSafe(stop.id)}">${stop.checked ? 'Visited ✓' : 'Mark Visited'}</button>` +
        `<a class="btn btn-sm btn-primary" href="${escapeSafe(navUrl)}" target="_blank" rel="noopener noreferrer">Open in Maps</a>` +
      '</div>';
    drawer.classList.add('is-open');
  }

  function renderOfflineDirectoryList(stops: RouteStopItem[]): void {
    const listEl = document.getElementById('route-map-stop-list');
    if (!listEl) return;
    listEl.innerHTML = renderRouteDirectoryHtml(stops, { interactive: true });
  }

  function syncMapScopeControls(): void {
    const scopeBtns = document.querySelectorAll('[data-upgrade-action="map-scope"]');
    scopeBtns.forEach((btn) => {
      const active = btn.getAttribute('data-scope') === currentMapScope;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    const daySelect = document.getElementById('route-map-day-select') as HTMLSelectElement | null;
    if (daySelect) {
      daySelect.value = /^[1-8]$/.test(currentMapScope) ? currentMapScope : '';
    }
  }

  function renderCurrentMapScope(): void {
    const statusEl = document.getElementById('route-map-status');
    const stops = bridge.getStopsForMap(currentMapScope);
    renderOfflineDirectoryList(stops);
    syncMapScopeControls();
    if (statusEl) {
      statusEl.textContent = 'Tap any stop for details, or tap Maps for free turn-by-turn directions.';
    }
  }

  function setItineraryViewMode(mode: 'schedule' | 'map'): void {
    mapViewActive = mode === 'map';
    const mapPanel = document.getElementById('itinerary-route-map-panel');
    const scheduleRoot = document.getElementById('itinerary-days-root');
    const dayStrip = document.getElementById('day-strip');
    const filterDrawer = document.getElementById('itinerary-filter-drawer');
    const filterToggleBtn = document.getElementById('btn-toggle-filters');
    const btnSchedule = document.getElementById('btn-view-schedule');
    const btnMap = document.getElementById('btn-view-map');

    if (btnMap) {
      btnMap.classList.toggle('is-hidden', mapViewActive);
      btnMap.setAttribute('aria-pressed', mapViewActive ? 'true' : 'false');
    }
    if (btnSchedule) {
      btnSchedule.classList.toggle('is-hidden', !mapViewActive);
      btnSchedule.setAttribute('aria-pressed', !mapViewActive ? 'true' : 'false');
    }
    if (mapPanel) mapPanel.classList.toggle('is-active', mapViewActive);
    if (scheduleRoot) scheduleRoot.style.display = mapViewActive ? 'none' : '';
    if (dayStrip) dayStrip.style.display = mapViewActive ? 'none' : '';
    if (filterDrawer) {
      filterDrawer.style.display = mapViewActive ? 'none' : '';
      if (mapViewActive) {
        filterDrawer.classList.remove('is-open');
        filterDrawer.setAttribute('aria-hidden', 'true');
      }
    }
    if (filterToggleBtn) {
      filterToggleBtn.style.display = mapViewActive ? 'none' : '';
      if (mapViewActive) filterToggleBtn.setAttribute('aria-expanded', 'false');
    }

    if (mapViewActive) {
      renderCurrentMapScope();
    }
  }

  /* ---------- 4. Unified Upload Once → Save Offline + Auto-Extract Details ---------- */
  const VAULT_CATEGORY_LABELS: Record<VaultDocument['category'], string> = {
    boarding_pass: 'Boarding Pass',
    permit: 'Entry Permit',
    hotel: 'Hotel Voucher',
    id_proof: 'ID Proof',
    other: 'Document',
  };

  async function refreshVaultList(): Promise<void> {
    const listEl = document.getElementById('doc-vault-list');
    const cardEl = document.getElementById('doc-vault-card');
    const countEl = document.getElementById('doc-vault-count');
    if (!listEl) return;

    try {
      const docs = await listVaultDocuments();
      if (countEl) {
        countEl.textContent = docs.length === 1 ? '1 file' : `${docs.length} files`;
      }
      if (cardEl) {
        cardEl.classList.toggle('is-empty', docs.length === 0);
      }
      if (!docs.length) {
        listEl.innerHTML = '';
        bridge.refreshWalletEmptyState?.();
        return;
      }

      listEl.innerHTML = docs
        .map((doc) => {
          const isPdf = doc.mimeType === 'application/pdf';
          const safeUrl = isSafeVaultDataUrl(doc.dataUrl, doc.mimeType);
          const thumb = isPdf || !safeUrl
            ? `<span class="vault-pdf-badge" aria-hidden="true">${isPdf ? 'PDF' : 'DOC'}</span>`
            : `<img src="${escapeSafe(doc.dataUrl)}" alt="" class="vault-thumb" loading="lazy" />`;
          return (
            '<div class="vault-doc-row">' +
              `<button type="button" class="vault-doc-main" data-upgrade-action="vault-view" data-doc-id="${escapeSafe(doc.id)}">` +
                thumb +
                '<span class="vault-doc-copy">' +
                  `<span class="vault-doc-name">${escapeSafe(doc.name)}</span>` +
                  `<span class="vault-doc-meta">${escapeSafe(VAULT_CATEGORY_LABELS[doc.category] || 'Document')} · ${escapeSafe(formatFileSize(doc.sizeBytes))}</span>` +
                '</span>' +
              '</button>' +
              `<button type="button" class="btn btn-sm" data-upgrade-action="vault-extract" data-doc-id="${escapeSafe(doc.id)}" title="Read booking details from this file">Extract</button>` +
              `<button type="button" class="btn btn-sm" data-upgrade-action="vault-delete" data-doc-id="${escapeSafe(doc.id)}" aria-label="Remove ${escapeSafe(doc.name)}">Remove</button>` +
            '</div>'
          );
        })
        .join('');
      bridge.refreshWalletEmptyState?.();
    } catch (err) {
      if (cardEl) cardEl.classList.remove('is-empty');
      listEl.innerHTML = `<p class="vault-empty-note">${escapeSafe(err instanceof Error ? err.message : 'Offline file storage is unavailable.')}</p>`;
      bridge.refreshWalletEmptyState?.();
    }
  }

  function revokePdfBlobUrl(): void {
    if (activePdfBlobUrl) {
      URL.revokeObjectURL(activePdfBlobUrl);
      activePdfBlobUrl = null;
    }
  }

  function closeVaultViewer(): void {
    const bodyEl = document.getElementById('vault-viewer-body');
    if (bodyEl) bodyEl.innerHTML = '';
    revokePdfBlobUrl();
    closeManagedModal(document.getElementById('vault-viewer-modal'));
  }

  async function openVaultViewer(docId: string): Promise<void> {
    const modal = document.getElementById('vault-viewer-modal');
    const titleEl = document.getElementById('vault-viewer-title');
    const bodyEl = document.getElementById('vault-viewer-body');
    const dlLink = document.getElementById('vault-viewer-download') as HTMLAnchorElement | null;
    if (!modal || !bodyEl) return;

    const doc = await getVaultDocument(docId);
    if (!doc) {
      bridge.showToast('File not found.');
      return;
    }
    if (!isSafeVaultDataUrl(doc.dataUrl, doc.mimeType)) {
      bridge.showToast('Cannot preview this file because its format did not match an allowed image or PDF.');
      return;
    }
    revokePdfBlobUrl();
    if (titleEl) titleEl.textContent = doc.name;
    if (doc.mimeType === 'application/pdf') {
      const pdfBlob = dataUrlToBlob(doc.dataUrl, doc.mimeType);
      const pdfUrl = pdfBlob && typeof URL.createObjectURL === 'function' ? URL.createObjectURL(pdfBlob) : doc.dataUrl;
      if (pdfUrl.startsWith('blob:')) activePdfBlobUrl = pdfUrl;
      if (dlLink) {
        dlLink.href = pdfUrl;
        dlLink.download = doc.name;
        dlLink.rel = 'noopener noreferrer';
      }
      bodyEl.innerHTML = `<iframe src="${escapeSafe(pdfUrl)}" class="vault-viewer-frame" title="${escapeSafe(doc.name)}"></iframe>`;
    } else {
      if (dlLink) {
        dlLink.href = doc.dataUrl;
        dlLink.download = doc.name;
        dlLink.rel = 'noopener noreferrer';
      }
      bodyEl.innerHTML = `<img src="${escapeSafe(doc.dataUrl)}" alt="${escapeSafe(doc.name)}" class="vault-viewer-img" />`;
    }
    openManagedModal(modal);
  }

  const vaultInput = document.getElementById('vault-file-input') as HTMLInputElement | null;
  if (vaultInput) {
    vaultInput.addEventListener('change', () => {
      const file = vaultInput.files?.[0];
      if (!file) return;
      const category = inferVaultCategoryFromFilename(file.name);
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = typeof reader.result === 'string' ? reader.result : '';
        if (!dataUrl) {
          bridge.showToast('Could not read that file.');
          return;
        }
        const docObj: VaultDocument = {
          id: `doc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          name: file.name,
          category,
          mimeType: file.type || 'application/octet-stream',
          sizeBytes: file.size,
          dataUrl,
          addedAt: Date.now(),
        };
        saveVaultDocument(docObj)
          .then(async () => {
            bridge.showToast(`Saved "${file.name}" privately on this phone.`);
            await refreshVaultList();
            if (bridge.extractFromUploadedDoc && navigator.onLine !== false) {
              const scan = await bridge.extractFromUploadedDoc({
                name: docObj.name,
                mimeType: docObj.mimeType,
                dataUrl: docObj.dataUrl,
              });
              const refined = inferVaultCategoryFromScan(scan || null, docObj.category);
              if (refined !== docObj.category) {
                docObj.category = refined;
                await saveVaultDocument(docObj);
                await refreshVaultList();
              }
            }
          })
          .catch((err: unknown) => {
            bridge.showToast(err instanceof Error ? err.message : 'Could not save file.');
          });
      };
      reader.readAsDataURL(file);
      vaultInput.value = '';
    });
  }

  void refreshVaultList();

  /* ---------- 5. Print / Cheat Sheet Modal ---------- */
  function openPrintModal(): void {
    openManagedModal(document.getElementById('print-keepsake-modal'));
  }

  function closePrintModal(): void {
    closeManagedModal(document.getElementById('print-keepsake-modal'));
  }

  function executeKeepsakePrint(): void {
    const incNotes = (document.getElementById('print-opt-notes') as HTMLInputElement | null)?.checked ?? true;
    const incWallet = (document.getElementById('print-opt-wallet') as HTMLInputElement | null)?.checked ?? false;
    const cheatSheetOnly = (document.getElementById('print-opt-cheatsheet') as HTMLInputElement | null)?.checked ?? false;

    document.body.classList.toggle('print-hide-notes', !incNotes);
    document.body.classList.toggle('print-include-wallet', incWallet || cheatSheetOnly);
    document.body.classList.toggle('print-cheatsheet-mode', cheatSheetOnly);
    document.body.classList.add('print-keepsake-active');

    closePrintModal();
    setTimeout(() => window.print(), 80);
  }

  window.addEventListener('afterprint', () => {
    document.body.classList.remove(
      'print-keepsake-active',
      'print-hide-notes',
      'print-include-wallet',
      'print-cheatsheet-mode'
    );
  });

  /* ---------- Delegated Listeners ---------- */
  document.addEventListener('click', (e) => {
    const target = (e.target as HTMLElement | null)?.closest('[data-upgrade-action]') as HTMLElement | null;
    if (!target) return;
    const action = target.getAttribute('data-upgrade-action');

    if (action === 'open-sync-sheet') {
      openManagedModal(document.getElementById('sync-sheet-modal'));
      void ensureCloudSync();
      void refreshQrDisplay();
      return;
    }
    if (action === 'close-sync-sheet') {
      closeManagedModal(document.getElementById('sync-sheet-modal'));
      return;
    }
    if (action === 'cloud-sign-in') {
      void ensureCloudSync().then((sync) => {
        if (!sync) {
          bridge.showToast('Cloud Sync is unavailable right now — use Download Backup (.json) below.');
          return;
        }
        return sync.signIn();
      });
      return;
    }
    if (action === 'cloud-sign-out') {
      if (cloudSync) void cloudSync.signOutUser();
      return;
    }
    if (action === 'cloud-create-space') {
      void ensureCloudSync().then((sync) => sync?.createTripSpace());
      return;
    }
    if (action === 'cloud-leave-space') {
      if (cloudSync) void cloudSync.leaveTripSpace();
      return;
    }
    if (action === 'cloud-copy-code') {
      const code = cloudSync ? cloudSync.getCurrentTripCode() : '';
      if (!code) {
        bridge.showToast('Sign in first to get your join code.');
        return;
      }
      bridge.copyToClipboard(code, `Join code ${code} copied.`);
      return;
    }
    if (action === 'cloud-copy-invite') {
      const code = cloudSync ? cloudSync.getCurrentTripCode() : '';
      if (!code) {
        bridge.showToast('Sign in first to copy your invite link.');
        return;
      }
      const inviteUrl = `${getBaseShareUrl()}?join=${encodeURIComponent(code)}`;
      bridge.copyToClipboard(inviteUrl, 'Invite link copied.');
      return;
    }
    if (action === 'set-itinerary-view') {
      setItineraryViewMode(target.getAttribute('data-view') === 'map' ? 'map' : 'schedule');
      return;
    }
    if (action === 'map-scope') {
      currentMapScope = target.getAttribute('data-scope') || 'goa';
      document.getElementById('route-stop-drawer')?.classList.remove('is-open');
      renderCurrentMapScope();
      return;
    }
    if (action === 'map-focus-stop') {
      const stopId = target.getAttribute('data-stop-id') || '';
      const found = bridge.getStopsForMap(currentMapScope).find((s) => s.id === stopId);
      if (found) renderMapStopDrawer(found);
      return;
    }
    if (action === 'close-map-drawer') {
      document.getElementById('route-stop-drawer')?.classList.remove('is-open');
      return;
    }
    if (action === 'map-toggle-check') {
      const stopId = target.getAttribute('data-stop-id') || '';
      if (stopId) {
        bridge.toggleStopChecked(stopId);
        const updated = bridge.getStopsForMap(currentMapScope).find((s) => s.id === stopId);
        if (updated) renderMapStopDrawer(updated);
        renderCurrentMapScope();
      }
      return;
    }
    if (action === 'open-print-modal') {
      openPrintModal();
      return;
    }
    if (action === 'close-print-modal') {
      closePrintModal();
      return;
    }
    if (action === 'run-keepsake-print') {
      executeKeepsakePrint();
      return;
    }
    if (action === 'vault-view') {
      const docId = target.getAttribute('data-doc-id') || '';
      if (docId) void openVaultViewer(docId);
      return;
    }
    if (action === 'vault-extract') {
      const docId = target.getAttribute('data-doc-id') || '';
      if (docId && bridge.extractFromUploadedDoc) {
        void getVaultDocument(docId).then((doc) => {
          if (doc && bridge.extractFromUploadedDoc) {
            return bridge.extractFromUploadedDoc({
              name: doc.name,
              mimeType: doc.mimeType,
              dataUrl: doc.dataUrl,
            });
          }
        });
      }
      return;
    }
    if (action === 'vault-delete') {
      const docId = target.getAttribute('data-doc-id') || '';
      if (docId) {
        void deleteVaultDocument(docId)
          .then(() => {
            bridge.showToast('File removed.');
            return refreshVaultList();
          })
          .catch(() => bridge.showToast('Could not remove file.'));
      }
      return;
    }
    if (action === 'close-vault-viewer') {
      closeVaultViewer();
      return;
    }
  });

  document.addEventListener('change', (e) => {
    const sel = e.target as HTMLSelectElement | null;
    if (sel && sel.id === 'route-map-day-select') {
      currentMapScope = sel.value || 'all';
      document.getElementById('route-stop-drawer')?.classList.remove('is-open');
      renderCurrentMapScope();
    }
  });

  document.addEventListener('submit', (e) => {
    const form = e.target as HTMLFormElement | null;
    if (!form || !form.hasAttribute('data-cloud-join-form')) return;
    e.preventDefault();
    const input = document.getElementById('cloud-join-input') as HTMLInputElement | null;
    const code = input ? input.value.trim() : '';
    if (!code) {
      bridge.showToast('Enter a join code first.');
      input?.focus();
      return;
    }
    void ensureCloudSync().then((sync) => {
      if (!sync) {
        bridge.showToast('Cloud Sync is unavailable right now.');
        return;
      }
      return sync.joinTripSpace(code);
    });
    if (input) input.value = '';
  });

  ['sync-sheet-modal', 'print-keepsake-modal', 'vault-viewer-modal'].forEach((modalId) => {
    const el = document.getElementById(modalId);
    if (el) {
      el.addEventListener('click', (ev) => {
        if (ev.target === el) {
          if (modalId === 'vault-viewer-modal') closeVaultViewer();
          else closeManagedModal(el);
        }
      });
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      ['sync-sheet-modal', 'print-keepsake-modal', 'vault-viewer-modal'].forEach((modalId) => {
        const el = document.getElementById(modalId);
        if (el && el.classList.contains('is-open')) {
          if (modalId === 'vault-viewer-modal') closeVaultViewer();
          else closeManagedModal(el);
        }
      });
    }
  });

  window.__HONEYMOON_UPGRADES__ = {
    openRouteMap: (scope?: string) => {
      if (scope) currentMapScope = scope;
      setItineraryViewMode('map');
    },
    refreshRouteMapIfVisible: () => {
      if (mapViewActive) void renderCurrentMapScope();
    },
    refreshQrCard: () => {
      void refreshQrDisplay();
    },
    getCloudTripCode: () => latestCloudStatus?.tripCode || '',
    refreshVaultList,
  };

  /* Handle PWA Launch Shortcuts */
  try {
    const params = new URLSearchParams(window.location.search);
    const tabParam = params.get('tab');
    const viewParam = params.get('view');
    if (tabParam && bridge.switchTab && ['itinerary', 'logistics', 'budget'].includes(tabParam)) {
      bridge.switchTab(tabParam);
    }
    if (viewParam === 'map') {
      setItineraryViewMode('map');
    }
  } catch {
    /* Ignore malformed query params */
  }
}

window.addEventListener('honeymoon-bridge-ready', initUpgrades);
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initUpgrades);
} else {
  initUpgrades();
}
