import type { CloudSyncStatus, CoupleCloudSync } from './firebaseCloud';
import { HoneymoonRouteMap, type RouteStopItem } from './routeMap';
import { TRIP_CONFIG } from './data/tripConfig.js';
import {
  deleteVaultDocument,
  formatFileSize,
  getVaultDocument,
  listVaultDocuments,
  saveVaultDocument,
  type VaultDocument,
} from './shared/docVault';
import { closeManagedModal, openManagedModal } from './shared/modalFocus';
import { renderRouteDirectoryHtml } from './shared/routeDirectory';
import { HybridVoiceInput } from './voiceInput';

interface HoneymoonBridge {
  getState: () => Record<string, unknown>;
  applyCloudState: (remotePayload: Record<string, unknown>) => void;
  getStopsForMap: (scope: string) => RouteStopItem[];
  getOfflineShareUrl: () => Promise<string>;
  toggleStopChecked: (stopId: string) => void;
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
      saveVaultFromDataUrl: (meta: {
        name: string;
        mimeType: string;
        dataUrl: string;
        category?: VaultDocument['category'];
      }) => Promise<void>;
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
  let routeMap: HoneymoonRouteMap | null = null;
  let activeQrMode: 'cloud' | 'offline' = 'cloud';
  let latestCloudStatus: CloudSyncStatus | null = null;
  let cloudSync: CoupleCloudSync | null = null;
  let cloudLoadPromise: Promise<CoupleCloudSync | null> | null = null;

  /* ---------- Google Maps Demo Key Quota Banner Listener ---------- */
  window.addEventListener('gmp-quota-exceeded', () => {
    const banner = document.getElementById('gmp-quota-banner');
    if (banner) banner.classList.add('is-visible');
  });

  /* ---------- 1. Lazy-Loaded Firebase Two-Phone Live Cloud Sync ---------- */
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
      headerBtnLabel.textContent = status.signedIn && status.tripCode ? 'Cloud Synced' : 'Cloud Sync';
    }
    if (signedOutPane) signedOutPane.style.display = status.signedIn ? 'none' : '';
    if (signedInPane) signedInPane.style.display = status.signedIn ? '' : 'none';
    if (userLabel) {
      userLabel.textContent = status.displayName
        ? `Signed in as ${status.displayName}`
        : 'Signed in with Google';
    }
    if (statusText) {
      statusText.textContent = status.message;
      statusText.classList.toggle('is-error', status.syncState === 'error');
    }
    if (codeDisplay) {
      codeDisplay.textContent = status.tripCode || '—';
    }
    if (leaveBtn) {
      leaveBtn.textContent =
        status.isOwner && status.memberCount <= 1 ? 'Delete Trip Space' : 'Disconnect';
    }

    const pendingCode = cloudSync ? cloudSync.getPendingJoinCode() : hasPendingJoinParam();
    if (pendingBanner) {
      if (!status.signedIn && pendingCode) {
        pendingBanner.textContent = `Invite code ${pendingCode} detected! Sign in with Google below to join automatically.`;
        pendingBanner.style.display = '';
      } else {
        pendingBanner.style.display = 'none';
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
            if (mapViewActive) {
              void renderCurrentMapScope();
            }
          },
          (status) => {
            latestCloudStatus = status;
            renderCloudSyncUI(status);
            if (activeQrMode === 'cloud') {
              void refreshQrDisplay();
            }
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
    if (activeQrMode === 'offline') {
      void refreshQrDisplay();
    }
  };

  /* Auto-load Firebase immediately only when returning signed-in user or scanning ?join=CODE */
  const initialJoinCode = hasPendingJoinParam();
  if (initialJoinCode) {
    void ensureCloudSync();
    openManagedModal(document.getElementById('sync-sheet-modal'));
  } else if (hadPriorCloudSession()) {
    void ensureCloudSync();
  }

  /* ---------- 2. Lazy-Loaded Offline & Cloud QR Code Pairing ---------- */
  async function refreshQrDisplay(): Promise<void> {
    const qrBox = document.getElementById('sync-qr-svg-box');
    const qrCaption = document.getElementById('sync-qr-caption');
    const btnCloud = document.getElementById('btn-qr-mode-cloud');
    const btnOffline = document.getElementById('btn-qr-mode-offline');
    if (!qrBox || !qrCaption) return;

    if (btnCloud) {
      btnCloud.classList.toggle('is-active', activeQrMode === 'cloud');
      btnCloud.setAttribute('aria-pressed', activeQrMode === 'cloud' ? 'true' : 'false');
    }
    if (btnOffline) {
      btnOffline.classList.toggle('is-active', activeQrMode === 'offline');
      btnOffline.setAttribute('aria-pressed', activeQrMode === 'offline' ? 'true' : 'false');
    }

    const { generateQrSvg } = await import('./qrSync');

    if (activeQrMode === 'cloud') {
      const code = cloudSync ? cloudSync.getCurrentTripCode() : '';
      if (!code) {
        qrBox.innerHTML = '<div class="qr-placeholder-note">Sign in with Google above to generate your live Couple Invite QR code.</div>';
        qrCaption.textContent = 'Or switch to "Offline Snapshot QR" to sync without internet.';
        return;
      }
      const inviteUrl = `${getBaseShareUrl()}?join=${encodeURIComponent(code)}`;
      const res = await generateQrSvg(
        inviteUrl,
        `Scan on your partner's phone camera to join live Couple Trip Space (${code}).`
      );
      qrBox.innerHTML = res.ok ? res.svg : `<div class="qr-placeholder-note">${escapeSafe(res.caption)}</div>`;
      qrCaption.textContent = res.caption;
      return;
    }

    const offlineUrl = await bridge.getOfflineShareUrl();
    const res = await generateQrSvg(
      offlineUrl,
      'Scan offline to transfer a snapshot of your current checks, notes, and budget.'
    );
    qrBox.innerHTML = res.ok ? res.svg : `<div class="qr-placeholder-note">${escapeSafe(res.caption)}</div>`;
    qrCaption.textContent = res.caption;
  }

  /* ---------- 3. Interactive Google Maps Route Explorer ---------- */
  function renderMapStopDrawer(stop: RouteStopItem, formattedAddress?: string, googleMapsURI?: string): void {
    const drawer = document.getElementById('route-stop-drawer');
    if (!drawer) return;

    const navUrl =
      googleMapsURI ||
      `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(stop.mapQuery)}`;
    const costText =
      stop.actual !== null
        ? `Actual ${bridge.formatINR(stop.actual)} · Est. ${bridge.formatINR(stop.est)}`
        : `Est. ${bridge.formatINR(stop.est)}`;

    drawer.innerHTML =
      '<div class="map-drawer-head">' +
        '<div>' +
          `<div class="map-drawer-kicker">Day ${stop.day} · ${escapeSafe(stop.dayDate)} · ${escapeSafe(stop.slot)} · ${escapeSafe(stop.time)}</div>` +
          `<h3 class="map-drawer-title">${escapeSafe(stop.title)}</h3>` +
        '</div>' +
        '<button type="button" class="btn btn-sm" data-upgrade-action="close-map-drawer" aria-label="Close stop details">Close</button>' +
      '</div>' +
      (formattedAddress ? `<p class="map-drawer-addr">${escapeSafe(formattedAddress)}</p>` : '') +
      `<p class="map-drawer-desc">${escapeSafe(stop.desc)}</p>` +
      `<div class="map-drawer-meta tabular">${escapeSafe(costText)}${stop.note ? ' · Note: ' + escapeSafe(stop.note) : ''}</div>` +
      '<div class="map-drawer-actions">' +
        `<button type="button" class="btn ${stop.checked ? '' : 'btn-teal'}" data-upgrade-action="map-toggle-check" data-stop-id="${escapeSafe(stop.id)}">${stop.checked ? 'Visited ✓ (Undo)' : 'Mark Visited'}</button>` +
        `<a class="btn btn-primary" href="${escapeSafe(navUrl)}" target="_blank" rel="noopener noreferrer">Navigate in Google Maps</a>` +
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

  async function renderCurrentMapScope(): Promise<void> {
    const canvasEl = document.getElementById('route-map-canvas');
    const statusEl = document.getElementById('route-map-status');
    const metaEl = document.getElementById('route-map-meta');
    if (!canvasEl) return;

    const stops = bridge.getStopsForMap(currentMapScope);
    renderOfflineDirectoryList(stops);
    syncMapScopeControls();

    if (!routeMap) {
      routeMap = new HoneymoonRouteMap(
        canvasEl,
        (stop, place) => {
          renderMapStopDrawer(stop, place?.formattedAddress, place?.googleMapsURI);
        },
        (msg, isOfflineFallback) => {
          if (statusEl) {
            statusEl.textContent = msg;
            statusEl.style.display = msg ? '' : 'none';
          }
          canvasEl.style.display = isOfflineFallback ? 'none' : '';
        },
        (metaText) => {
          if (metaEl) {
            metaEl.textContent = metaText;
            metaEl.style.display = metaText ? '' : 'none';
          }
        }
      );
    }

    await routeMap.renderScope(currentMapScope, stops);
  }

  function setItineraryViewMode(mode: 'schedule' | 'map'): void {
    mapViewActive = mode === 'map';
    const mapPanel = document.getElementById('itinerary-route-map-panel');
    const scheduleRoot = document.getElementById('itinerary-days-root');
    const searchRow = document.getElementById('itinerary-search-bar');
    const filterRow = document.getElementById('filter-row');
    const filterDrawer = document.getElementById('itinerary-filter-drawer');
    const filterToggleBtn = document.getElementById('btn-toggle-filters');
    const dayStrip = document.getElementById('day-strip');
    const swipeHint = document.querySelector('.mobile-swipe-hint') as HTMLElement | null;
    const btnSchedule = document.getElementById('btn-view-schedule');
    const btnMap = document.getElementById('btn-view-map');

    if (btnSchedule) {
      btnSchedule.classList.toggle('is-active', !mapViewActive);
      btnSchedule.setAttribute('aria-pressed', !mapViewActive ? 'true' : 'false');
    }
    if (btnMap) {
      btnMap.classList.toggle('is-active', mapViewActive);
      btnMap.setAttribute('aria-pressed', mapViewActive ? 'true' : 'false');
    }
    if (mapPanel) mapPanel.classList.toggle('is-active', mapViewActive);
    if (scheduleRoot) scheduleRoot.style.display = mapViewActive ? 'none' : '';
    if (searchRow) searchRow.style.display = mapViewActive ? 'none' : '';
    if (filterRow) filterRow.style.display = mapViewActive ? 'none' : '';
    if (filterDrawer) filterDrawer.style.display = mapViewActive ? 'none' : '';
    if (filterToggleBtn) filterToggleBtn.style.display = mapViewActive ? 'none' : '';
    if (dayStrip) dayStrip.style.display = mapViewActive ? 'none' : '';
    if (swipeHint) swipeHint.style.display = mapViewActive ? 'none' : '';

    if (mapViewActive) {
      void renderCurrentMapScope();
    }
  }

  /* ---------- 4. Offline Boarding-Pass & Permit Document Vault (IndexedDB) ---------- */
  const VAULT_CATEGORY_LABELS: Record<VaultDocument['category'], string> = {
    boarding_pass: 'Boarding Pass',
    permit: 'Entry Permit',
    hotel: 'Hotel Voucher',
    id_proof: 'ID Proof',
    other: 'Other',
  };

  async function refreshVaultList(): Promise<void> {
    const listEl = document.getElementById('doc-vault-list');
    const countEl = document.getElementById('doc-vault-count');
    if (!listEl) return;

    try {
      const docs = await listVaultDocuments();
      if (countEl) {
        countEl.textContent = `${docs.length} saved locally`;
      }
      if (!docs.length) {
        listEl.innerHTML =
          '<p class="vault-empty-note">No offline documents saved yet. Store boarding passes, hotel vouchers, or your Lakshadweep Entry Permit here so they open instantly without signal.</p>';
        return;
      }

      listEl.innerHTML = docs
        .map((doc) => {
          const isPdf = doc.mimeType === 'application/pdf';
          const thumb = isPdf
            ? '<span class="vault-pdf-badge" aria-hidden="true">PDF</span>'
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
              `<button type="button" class="btn btn-sm vault-del-btn" data-upgrade-action="vault-delete" data-doc-id="${escapeSafe(doc.id)}" aria-label="Delete ${escapeSafe(doc.name)}">Remove</button>` +
            '</div>'
          );
        })
        .join('');
    } catch (err) {
      listEl.innerHTML = `<p class="vault-empty-note">${escapeSafe(err instanceof Error ? err.message : 'Offline document storage is unavailable.')}</p>`;
    }
  }

  async function saveVaultFromDataUrl(meta: {
    name: string;
    mimeType: string;
    dataUrl: string;
    category?: VaultDocument['category'];
  }): Promise<void> {
    const base64Part = meta.dataUrl.includes(',') ? meta.dataUrl.split(',')[1] : meta.dataUrl;
    const approxBytes = Math.round((base64Part.length * 3) / 4);
    const id = `doc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    await saveVaultDocument({
      id,
      name: meta.name.slice(0, 100),
      category: meta.category || 'other',
      mimeType: meta.mimeType,
      sizeBytes: approxBytes,
      dataUrl: meta.dataUrl,
      addedAt: Date.now(),
    });
    await refreshVaultList();
  }

  async function openVaultViewer(docId: string): Promise<void> {
    const modal = document.getElementById('vault-viewer-modal');
    const titleEl = document.getElementById('vault-viewer-title');
    const bodyEl = document.getElementById('vault-viewer-body');
    const dlLink = document.getElementById('vault-viewer-download') as HTMLAnchorElement | null;
    if (!modal || !bodyEl) return;

    const doc = await getVaultDocument(docId);
    if (!doc) {
      bridge.showToast('Document could not be found.');
      return;
    }
    if (titleEl) titleEl.textContent = doc.name;
    if (dlLink) {
      dlLink.href = doc.dataUrl;
      dlLink.download = doc.name;
    }
    if (doc.mimeType === 'application/pdf') {
      bodyEl.innerHTML = `<iframe src="${escapeSafe(doc.dataUrl)}" class="vault-viewer-frame" title="${escapeSafe(doc.name)}"></iframe>`;
    } else {
      bodyEl.innerHTML = `<img src="${escapeSafe(doc.dataUrl)}" alt="${escapeSafe(doc.name)}" class="vault-viewer-img" />`;
    }
    openManagedModal(modal);
  }

  const vaultInput = document.getElementById('vault-file-input') as HTMLInputElement | null;
  if (vaultInput) {
    vaultInput.addEventListener('change', () => {
      const file = vaultInput.files?.[0];
      if (!file) return;
      const catSelect = document.getElementById('vault-category-select') as HTMLSelectElement | null;
      const category = (catSelect?.value as VaultDocument['category']) || 'boarding_pass';
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = typeof reader.result === 'string' ? reader.result : '';
        if (!dataUrl) {
          bridge.showToast('Could not read that file.');
          return;
        }
        saveVaultDocument({
          id: `doc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          name: file.name,
          category,
          mimeType: file.type || 'application/octet-stream',
          sizeBytes: file.size,
          dataUrl,
          addedAt: Date.now(),
        })
          .then(() => {
            bridge.showToast(`Saved "${file.name}" offline on this device.`);
            return refreshVaultList();
          })
          .catch((err: unknown) => {
            bridge.showToast(err instanceof Error ? err.message : 'Could not save document.');
          });
      };
      reader.readAsDataURL(file);
      vaultInput.value = '';
    });
  }

  void refreshVaultList();

  /* ---------- 5. Hybrid Voice Input for Expense & Concierge ---------- */
  const voiceInput = new HybridVoiceInput();

  function handleVoiceToggle(targetInputId: string, statusElId: string, btnEl: HTMLElement): void {
    const inputEl = document.getElementById(targetInputId) as HTMLInputElement | null;
    const statusEl = document.getElementById(statusElId);
    if (!inputEl) return;

    voiceInput.toggle(targetInputId, {
      onListeningChange: (listening, mode) => {
        btnEl.classList.toggle('is-listening', listening);
        btnEl.setAttribute('aria-pressed', listening ? 'true' : 'false');
        btnEl.setAttribute(
          'aria-label',
          listening ? 'Stop voice input' : 'Speak using microphone'
        );
        const labelSpan = btnEl.querySelector('.mic-btn-label');
        if (labelSpan) {
          labelSpan.textContent =
            mode === 'transcribing' ? 'Transcribing…' : listening ? 'Stop' : 'Speak';
        }
      },
      onTranscript: (text) => {
        inputEl.value = text;
        inputEl.focus();
      },
      onStatus: (msg, isError) => {
        if (statusEl) {
          statusEl.textContent = msg;
          statusEl.classList.toggle('is-error', isError);
        }
      },
    });
  }

  /* ---------- 6. Polished Printable Keepsake PDF & 1-Page Cheat Sheet Modal ---------- */
  function openPrintModal(): void {
    const modal = document.getElementById('print-keepsake-modal');
    const recapHint = document.getElementById('print-recap-availability');
    const st = bridge.getState();
    const savedRecap = st.savedRecap as { headline?: string; body?: string } | undefined;
    if (recapHint) {
      recapHint.textContent =
        savedRecap && savedRecap.body
          ? `Ready: "${savedRecap.headline || 'Honeymoon Memory Recap'}"`
          : 'Generate a Memory Recap in Trip Assistant first to include it here.';
    }
    openManagedModal(modal);
  }

  function closePrintModal(): void {
    closeManagedModal(document.getElementById('print-keepsake-modal'));
  }

  function executeKeepsakePrint(): void {
    const incNotes = (document.getElementById('print-opt-notes') as HTMLInputElement | null)?.checked ?? true;
    const incRecap = (document.getElementById('print-opt-recap') as HTMLInputElement | null)?.checked ?? true;
    const incWallet = (document.getElementById('print-opt-wallet') as HTMLInputElement | null)?.checked ?? false;
    const cheatSheetOnly = (document.getElementById('print-opt-cheatsheet') as HTMLInputElement | null)?.checked ?? false;

    const st = bridge.getState();
    const savedRecap = st.savedRecap as { headline?: string; body?: string } | undefined;
    const recapSection = document.getElementById('print-recap-keepsake');
    const recapTitle = document.getElementById('print-recap-title');
    const recapBody = document.getElementById('print-recap-body');

    if (recapSection && recapTitle && recapBody) {
      if (!cheatSheetOnly && incRecap && savedRecap && savedRecap.body) {
        recapTitle.textContent = savedRecap.headline || 'Our Honeymoon Memory Keepsake';
        recapBody.textContent = savedRecap.body;
        recapSection.classList.add('is-populated');
      } else {
        recapSection.classList.remove('is-populated');
      }
    }

    document.body.classList.toggle('print-hide-notes', !incNotes);
    document.body.classList.toggle('print-include-wallet', incWallet || cheatSheetOnly);
    document.body.classList.toggle('print-cheatsheet-mode', cheatSheetOnly);
    document.body.classList.add('print-keepsake-active');

    closePrintModal();
    setTimeout(() => {
      window.print();
    }, 80);
  }

  window.addEventListener('afterprint', () => {
    document.body.classList.remove(
      'print-keepsake-active',
      'print-hide-notes',
      'print-include-wallet',
      'print-cheatsheet-mode'
    );
  });

  /* ---------- Delegated Event Listeners ---------- */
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
          bridge.showToast('Cloud Sync is unavailable in this browser mode — use Manual Link & Code Backup below.');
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
        bridge.showToast('Sign in first to get your Couple Code.');
        return;
      }
      bridge.copyToClipboard(code, `Couple Code ${code} copied!`);
      return;
    }

    if (action === 'cloud-copy-invite') {
      const code = cloudSync ? cloudSync.getCurrentTripCode() : '';
      if (!code) {
        bridge.showToast('Sign in first to copy your invite link.');
        return;
      }
      const inviteUrl = `${getBaseShareUrl()}?join=${encodeURIComponent(code)}`;
      bridge.copyToClipboard(inviteUrl, 'Cloud Invite link copied — send to your partner!');
      return;
    }

    if (action === 'set-qr-mode') {
      activeQrMode = target.getAttribute('data-mode') === 'offline' ? 'offline' : 'cloud';
      void refreshQrDisplay();
      return;
    }

    if (action === 'set-itinerary-view') {
      const mode = target.getAttribute('data-view') === 'map' ? 'map' : 'schedule';
      setItineraryViewMode(mode);
      return;
    }

    if (action === 'map-scope') {
      currentMapScope = target.getAttribute('data-scope') || 'goa';
      const drawer = document.getElementById('route-stop-drawer');
      if (drawer) drawer.classList.remove('is-open');
      void renderCurrentMapScope();
      return;
    }

    if (action === 'map-focus-stop') {
      const stopId = target.getAttribute('data-stop-id') || '';
      const stops = bridge.getStopsForMap(currentMapScope);
      const found = stops.find((s) => s.id === stopId);
      if (found) {
        if (routeMap) {
          routeMap.focusStop(found);
        } else {
          renderMapStopDrawer(found);
        }
      }
      return;
    }

    if (action === 'close-map-drawer') {
      const drawer = document.getElementById('route-stop-drawer');
      if (drawer) drawer.classList.remove('is-open');
      return;
    }

    if (action === 'map-toggle-check') {
      const stopId = target.getAttribute('data-stop-id') || '';
      if (stopId) {
        bridge.toggleStopChecked(stopId);
        const stops = bridge.getStopsForMap(currentMapScope);
        const updated = stops.find((s) => s.id === stopId);
        if (updated) renderMapStopDrawer(updated);
        void renderCurrentMapScope();
      }
      return;
    }

    if (action === 'voice-expense') {
      handleVoiceToggle('ai-expense-note', 'ai-expense-status', target);
      return;
    }

    if (action === 'voice-concierge') {
      handleVoiceToggle('ai-concierge-input', 'ai-concierge-status', target);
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

    if (action === 'vault-delete') {
      const docId = target.getAttribute('data-doc-id') || '';
      if (docId) {
        void deleteVaultDocument(docId)
          .then(() => {
            bridge.showToast('Document removed from offline vault.');
            return refreshVaultList();
          })
          .catch(() => bridge.showToast('Could not remove document.'));
      }
      return;
    }

    if (action === 'close-vault-viewer') {
      closeManagedModal(document.getElementById('vault-viewer-modal'));
      return;
    }
  });

  document.addEventListener('change', (e) => {
    const sel = e.target as HTMLSelectElement | null;
    if (sel && sel.id === 'route-map-day-select') {
      currentMapScope = sel.value || 'all';
      const drawer = document.getElementById('route-stop-drawer');
      if (drawer) drawer.classList.remove('is-open');
      void renderCurrentMapScope();
    }
  });

  document.addEventListener('submit', (e) => {
    const form = e.target as HTMLFormElement | null;
    if (!form) return;
    if (form.hasAttribute('data-cloud-join-form')) {
      e.preventDefault();
      const input = document.getElementById('cloud-join-input') as HTMLInputElement | null;
      const code = input ? input.value.trim() : '';
      if (!code) {
        bridge.showToast('Enter a Couple Code first.');
        input?.focus();
        return;
      }
      void ensureCloudSync().then((sync) => {
        if (!sync) {
          bridge.showToast('Cloud Sync is unavailable — use Manual Link & Code Backup below.');
          return;
        }
        return sync.joinTripSpace(code);
      });
      if (input) input.value = '';
    }
  });

  /* Close modals on dark backdrop click or Escape key (with focus restoration) */
  ['sync-sheet-modal', 'print-keepsake-modal', 'vault-viewer-modal'].forEach((modalId) => {
    const el = document.getElementById(modalId);
    if (el) {
      el.addEventListener('click', (ev) => {
        if (ev.target === el) {
          closeManagedModal(el);
        }
      });
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      ['sync-sheet-modal', 'print-keepsake-modal', 'vault-viewer-modal'].forEach((modalId) => {
        const el = document.getElementById(modalId);
        if (el && el.classList.contains('is-open')) {
          closeManagedModal(el);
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
    saveVaultFromDataUrl,
  };

  /* Handle PWA Launch Shortcuts (?tab=logistics, ?view=map, ?action=log-expense) */
  try {
    const params = new URLSearchParams(window.location.search);
    const tabParam = params.get('tab');
    const viewParam = params.get('view');
    const actionParam = params.get('action');
    if (tabParam && bridge.switchTab && ['itinerary', 'logistics', 'budget', 'assistant'].includes(tabParam)) {
      bridge.switchTab(tabParam);
    }
    if (viewParam === 'map') {
      setItineraryViewMode('map');
    }
    if (actionParam === 'log-expense' && bridge.switchTab) {
      bridge.switchTab('assistant');
      setTimeout(() => document.getElementById('ai-expense-note')?.focus(), 180);
    }
  } catch {
    /* Ignore malformed query params */
  }

  /* If the user already switched to Route Map before upgrades finished loading, initialize live map now */
  const mapPanelInit = document.getElementById('itinerary-route-map-panel');
  if (mapPanelInit && mapPanelInit.classList.contains('is-active')) {
    mapViewActive = true;
    void renderCurrentMapScope();
  }

  /* Lightweight non-blocking health probe updating both desktop & mobile badges */
  if (typeof navigator === 'undefined' || navigator.onLine !== false) {
    const badges = [
      document.getElementById('tab-assistant-status'),
      document.getElementById('mobile-tab-assistant-status'),
    ].filter((el): el is HTMLElement => Boolean(el));
    fetch('./api/health', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { ok?: boolean; aiConfigured?: boolean } | null) => {
        if (!badges.length || !data) return;
        const text = data.ok && data.aiConfigured ? 'Ready' : data.ok ? 'No Key' : 'AI';
        const title = data.ok && data.aiConfigured
          ? 'Trip Assistant backend is online and configured.'
          : 'Trip Assistant endpoint is online, but GEMINI_API_KEY is not configured.';
        badges.forEach((b) => {
          b.textContent = b.id === 'tab-assistant-status' && text === 'Ready' ? 'AI Ready' : text;
          b.title = title;
        });
      })
      .catch(() => {
        badges.forEach((b) => {
          b.textContent = 'Offline';
          b.title = 'Trip Assistant requires a server/serverless host with /api/ai.';
        });
      });
  }
}

window.addEventListener('honeymoon-bridge-ready', initUpgrades);
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initUpgrades);
} else {
  initUpgrades();
}
