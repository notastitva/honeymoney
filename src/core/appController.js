import {
  DAYS,
  CLIMATE_MODES,
  DEFAULT_ISLAND_CASH_IDS,
  DEFAULT_PREPAID_IDS,
  EMERGENCY_FIELDS,
  EXPERIENCE_FILTERS,
  FIXED_STAYS,
  ITEM_CATEGORY_MAP,
  LIVE_WEATHER_COORDS,
  MASTER_CHECKLIST,
  PACKING_CHECKLIST,
  PAYMENT_MODE_CSV_LABELS,
  PAYMENT_MODE_LABELS,
  PAYMENT_MODE_ORDER,
  SPEND_CATEGORIES,
  WALLET_FIELDS,
} from '../data/tripData.js';
import {
  escapeHtml,
  formatCapBadge,
  formatINR,
  mapsUrl,
  parseActualValue,
  sanitizePhoneForTel,
} from './format.ts';
import {
  buildGoogleCalendarUrl,
  buildIcsCalendarText,
  escapeIcsText,
  foldIcsLine,
  istToUtcIcs,
  pad2,
} from './calendar.ts';
import { DEFAULT_BUDGET_CAP, sanitizeStateForFirestore } from '../shared/stateSchema.ts';
import { TRIP_CONFIG } from '../data/tripConfig.js';
import { buildForecastSummaryText, parseForecastPayload } from '../shared/weatherMarine.ts';
import { renderDailySpendChartSvg } from '../shared/spendChart.ts';
import {
  closeManagedModal,
  openManagedModal,
  syncTablistRoving,
  wireRovingTablist,
} from '../shared/modalFocus.ts';
import { renderRouteDirectoryHtml } from '../shared/routeDirectory.ts';

    (function () {
      'use strict';

      var STORAGE_KEY = TRIP_CONFIG.storageKeys.state;
      var THEME_KEY = TRIP_CONFIG.storageKeys.theme;
      var WEATHER_CACHE_KEY = TRIP_CONFIG.storageKeys.weatherCache;
      var searchQuery = '';
      var storageWarningDismissed = false;
      var lastUndoSnapshot = null;
      var undoStack = [];
      var MAX_UNDO_STEPS = 10;
      var deferredInstallPrompt = null;
      var liveWeather = { goa: null, agatti: null };

      /* ---------- SafeStorage Adapter with Health Detection ---------- */
      var SafeStorage = {
        memory: {},
        status: 'ok',
        get: function (key) {
          try {
            var val = window.localStorage.getItem(key);
            return val !== null ? val : (this.memory[key] || null);
          } catch (_) {
            this.status = 'memory-only';
            return this.memory[key] || null;
          }
        },
        set: function (key, value) {
          this.memory[key] = value;
          try {
            window.localStorage.setItem(key, value);
            if (this.status !== 'ok') {
              this.status = 'ok';
              syncStorageWarningUI();
            }
          } catch (err) {
            var isQuota = err && (err.name === 'QuotaExceededError' || err.code === 22 || err.code === 1014);
            this.status = isQuota ? 'quota-exceeded' : 'memory-only';
            syncStorageWarningUI();
          }
        }
      };

      function syncStorageWarningUI() {
        var bar = document.getElementById('storage-warning-bar');
        var text = document.getElementById('storage-warning-text');
        if (!bar || !text) return;
        if (SafeStorage.status === 'ok' || storageWarningDismissed) {
          bar.classList.remove('is-visible');
          return;
        }
        if (SafeStorage.status === 'quota-exceeded') {
          text.innerHTML = '<span class="status-notice-lead">Device Storage Full</span>Your browser storage is full — copy a Sync Code to back up recent edits.';
        } else {
          text.innerHTML = '<span class="status-notice-lead">Temporary Session</span>Private browsing or restricted storage detected — copy a Sync Code before closing so edits are not lost.';
        }
        bar.classList.add('is-visible');
      }


      /* ---------- State Initialization ---------- */
      function getDefaultState() {
        return {
          version: 2,
          activeTab: 'itinerary',
          activeDay: 1,
          showAllDays: false,
          activeFilter: 'all',
          climateRegion: 'goa',
          protocolOpen: false,
          packingOpen: false,
          lastAutoOpenedDate: '',
          atollTier: 'bangaram',
          budgetCap: DEFAULT_BUDGET_CAP,
          islandCashBuffer: '3500',
          checkedStops: {},
          checkedDayItems: {},
          checkedMaster: {},
          checkedPacking: {},
          actuals: {},
          wallet: {},
          paymentModes: {},
          stopNotes: {},
          skippedStops: {},
          stopOrder: {},
          customStops: [],
          customPacking: [],
          savedRecap: null
        };
      }

      function sanitizeCustomPacking(list) {
        if (!Array.isArray(list)) return [];
        var seen = {};
        var out = [];
        for (var i = 0; i < list.length; i++) {
          var item = list[i];
          if (!item || typeof item !== 'object') continue;
          var text = String(item.text || '').trim().slice(0, 120);
          if (!text) continue;
          var id = String(item.id || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32);
          if (!id || id.indexOf('cp_') !== 0) {
            id = 'cp_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
          }
          if (seen[id]) continue;
          seen[id] = true;
          out.push({ id: id, text: text });
        }
        return out.slice(0, 60);
      }

      function getAllPackingItems() {
        return PACKING_CHECKLIST.concat(state.customPacking || []);
      }

      function sanitizeBudgetCap(raw) {
        var n = Math.round(Number(String(raw == null ? '' : raw).replace(/[^0-9]/g, '')));
        if (!isFinite(n) || n < 10000) return DEFAULT_BUDGET_CAP;
        if (n > 1000000) return 1000000;
        return n;
      }

      function sanitizeStopNotes(obj) {
        var out = {};
        if (!obj || typeof obj !== 'object') return out;
        var keys = Object.keys(obj);
        for (var i = 0; i < keys.length; i++) {
          var k = String(keys[i]).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40);
          var v = String(obj[keys[i]] || '').trim().slice(0, 400);
          if (k && v) out[k] = v;
        }
        return out;
      }

      function sanitizeCustomStop(raw) {
        if (!raw || typeof raw !== 'object') return null;
        var day = Number(raw.day);
        if (!(day >= 1 && day <= 8)) return null;
        var title = String(raw.title || '').trim().slice(0, 140);
        if (!title) return null;
        var validSlots = ['Morning', 'Afternoon', 'Evening', 'Night'];
        var slot = validSlots.indexOf(raw.slot) !== -1 ? raw.slot : 'Afternoon';
        var time = String(raw.time || '').trim().slice(0, 40);
        var desc = String(raw.desc || '').trim().slice(0, 320);
        var highlights = Array.isArray(raw.highlights)
          ? raw.highlights.map(function (h) { return String(h || '').trim().slice(0, 120); }).filter(Boolean).slice(0, 6)
          : [];
        var validTags = ['cafes', 'sunset', 'nightlife', 'scuba', 'bioluminescence', 'logistics'];
        var tags = Array.isArray(raw.tags)
          ? raw.tags.filter(function (t) { return validTags.indexOf(t) !== -1; })
          : [];
        if (!tags.length) tags = ['cafes'];
        var estVal = Math.max(0, Math.round(Number(raw.est) || 0));
        var mapQuery = String(raw.mapQuery || '').trim().slice(0, 140) || (title + (day <= 3 ? ' North Goa' : ' Lakshadweep'));
        var id = String(raw.id || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32);
        if (!id || id.indexOf('cs_') !== 0) {
          id = 'cs_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
        }
        return {
          id: id,
          day: day,
          slot: slot,
          time: time || 'Flexible',
          title: title,
          desc: desc || 'Custom spontaneous stop added to your itinerary.',
          highlights: highlights.length ? highlights : ['Spontaneous stop'],
          mapQuery: mapQuery,
          est: estVal,
          tags: tags,
          isCustom: true
        };
      }

      function sanitizePaymentModes(obj) {
        var out = {};
        if (!obj || typeof obj !== 'object') return out;
        var keys = Object.keys(obj);
        for (var i = 0; i < keys.length; i++) {
          var k = keys[i];
          if (PAYMENT_MODE_ORDER.indexOf(obj[k]) !== -1) {
            out[k] = obj[k];
          }
        }
        return out;
      }

      function parseStateFromRaw(raw) {
        var base = getDefaultState();
        if (!raw) return base;
        try {
          var parsed = JSON.parse(raw);
          if (!parsed || typeof parsed !== 'object') return base;
          var customList = Array.isArray(parsed.customStops)
            ? parsed.customStops.map(sanitizeCustomStop).filter(Boolean)
            : [];
          var customPackList = sanitizeCustomPacking(parsed.customPacking);
          var bufferVal = parsed.islandCashBuffer !== undefined && parsed.islandCashBuffer !== null
            ? String(parsed.islandCashBuffer).replace(/[^0-9]/g, '')
            : base.islandCashBuffer;
          return {
            version: 2,
            activeTab: ['itinerary', 'logistics', 'budget'].indexOf(parsed.activeTab) !== -1 ? parsed.activeTab : base.activeTab,
            activeDay: Number(parsed.activeDay) >= 1 && Number(parsed.activeDay) <= 8 ? Number(parsed.activeDay) : 1,
            showAllDays: Boolean(parsed.showAllDays),
            activeFilter: typeof parsed.activeFilter === 'string' ? parsed.activeFilter : 'all',
            climateRegion: parsed.climateRegion === 'agatti' ? 'agatti' : 'goa',
            protocolOpen: Boolean(parsed.protocolOpen),
            packingOpen: Boolean(parsed.packingOpen),
            lastAutoOpenedDate: typeof parsed.lastAutoOpenedDate === 'string' ? parsed.lastAutoOpenedDate : '',
            atollTier: parsed.atollTier === 'thinnakara' ? 'thinnakara' : 'bangaram',
            budgetCap: parsed.budgetCap !== undefined ? sanitizeBudgetCap(parsed.budgetCap) : DEFAULT_BUDGET_CAP,
            islandCashBuffer: bufferVal,
            checkedStops: parsed.checkedStops && typeof parsed.checkedStops === 'object' ? parsed.checkedStops : {},
            checkedDayItems: parsed.checkedDayItems && typeof parsed.checkedDayItems === 'object' ? parsed.checkedDayItems : {},
            checkedMaster: parsed.checkedMaster && typeof parsed.checkedMaster === 'object' ? parsed.checkedMaster : {},
            checkedPacking: parsed.checkedPacking && typeof parsed.checkedPacking === 'object' ? parsed.checkedPacking : {},
            actuals: parsed.actuals && typeof parsed.actuals === 'object' ? parsed.actuals : {},
            wallet: parsed.wallet && typeof parsed.wallet === 'object' ? parsed.wallet : {},
            paymentModes: sanitizePaymentModes(parsed.paymentModes),
            stopNotes: sanitizeStopNotes(parsed.stopNotes),
            skippedStops: parsed.skippedStops && typeof parsed.skippedStops === 'object' && !Array.isArray(parsed.skippedStops) ? parsed.skippedStops : {},
            stopOrder: parsed.stopOrder && typeof parsed.stopOrder === 'object' && !Array.isArray(parsed.stopOrder) ? parsed.stopOrder : {},
            customStops: customList,
            customPacking: customPackList,
            savedRecap: parsed.savedRecap && typeof parsed.savedRecap === 'object' && typeof parsed.savedRecap.body === 'string'
              ? {
                  headline: String(parsed.savedRecap.headline || '').slice(0, 120),
                  body: String(parsed.savedRecap.body || '').slice(0, 3500),
                  style: parsed.savedRecap.style === 'whatsapp' ? 'whatsapp' : 'journal'
                }
              : null
          };
        } catch (_) {
          return base;
        }
      }

      function loadState() {
        return parseStateFromRaw(SafeStorage.get(STORAGE_KEY));
      }

      var state = loadState();
      var pendingSyncPayload = null;

      function saveState() {
        try {
          SafeStorage.set(STORAGE_KEY, JSON.stringify(state));
          if (window.__HONEYMOON_BRIDGE__ && typeof window.__HONEYMOON_BRIDGE__.onLocalStateSaved === 'function') {
            window.__HONEYMOON_BRIDGE__.onLocalStateSaved();
          }
        } catch (_) {
          /* Ignore serialization failures */
        }
      }

      /* ---------- Formatting & Helpers ---------- */

      function getAtollStayTitle() {
        return state.atollTier === 'thinnakara'
          ? FIXED_STAYS[2].titleThinnakara
          : FIXED_STAYS[2].titleBangaram;
      }

      function getAtollStayEst() {
        return state.atollTier === 'thinnakara'
          ? FIXED_STAYS[2].estThinnakara
          : FIXED_STAYS[2].estBangaram;
      }

      function getCustomStopsForDay(dayNum) {
        var list = [];
        for (var i = 0; i < state.customStops.length; i++) {
          if (state.customStops[i].day === dayNum) list.push(state.customStops[i]);
        }
        return list;
      }

      function getStopsForDay(dayNum) {
        var base = DAYS[dayNum - 1] ? DAYS[dayNum - 1].stops : [];
        var custom = getCustomStopsForDay(dayNum);
        var combined = base.concat(custom);
        var orderList = state && state.stopOrder && state.stopOrder[String(dayNum)];
        if (!Array.isArray(orderList) || !orderList.length) return combined;
        var posMap = {};
        for (var i = 0; i < orderList.length; i++) {
          posMap[String(orderList[i])] = i;
        }
        return combined.slice().sort(function (a, b) {
          var pa = posMap[a.id] !== undefined ? posMap[a.id] : 10000;
          var pb = posMap[b.id] !== undefined ? posMap[b.id] : 10000;
          return pa - pb;
        });
      }

      function getDefaultPaymentMode(itemId, dayNum) {
        if (DEFAULT_PREPAID_IDS[itemId]) return 'prepaid';
        if (DEFAULT_ISLAND_CASH_IDS[itemId]) return 'island_cash';
        if (dayNum >= 4) return 'island_cash';
        return 'goa_upi';
      }

      function getBudgetCap() {
        return sanitizeBudgetCap(state.budgetCap);
      }


      function getItemSpendCategory(item) {
        if (ITEM_CATEGORY_MAP[item.id]) return ITEM_CATEGORY_MAP[item.id];
        var tag = item.primaryTag || '';
        if (tag === 'cafes') return 'dining';
        if (tag === 'scuba' || tag === 'nightlife' || tag === 'bioluminescence' || tag === 'sunset') return 'activities';
        return 'transit';
      }

      function getItemPaymentMode(itemId, dayNum) {
        var override = state.paymentModes[itemId];
        if (override && PAYMENT_MODE_ORDER.indexOf(override) !== -1) return override;
        return getDefaultPaymentMode(itemId, dayNum);
      }

      function getAllBudgetItems() {
        var list = [
          { id: FIXED_STAYS[0].id, day: 0, group: 'Fixed Accommodation', scope: FIXED_STAYS[0].scope, title: FIXED_STAYS[0].title, est: FIXED_STAYS[0].est, isCustom: false },
          { id: FIXED_STAYS[1].id, day: 0, group: 'Fixed Accommodation', scope: FIXED_STAYS[1].scope, title: FIXED_STAYS[1].title, est: FIXED_STAYS[1].est, isCustom: false },
          { id: FIXED_STAYS[2].id, day: 0, group: 'Fixed Accommodation', scope: FIXED_STAYS[2].scope, title: getAtollStayTitle(), est: getAtollStayEst(), isCustom: false }
        ];
        for (var i = 0; i < DAYS.length; i++) {
          var d = DAYS[i];
          var allDayStops = getStopsForDay(d.day);
          for (var j = 0; j < allDayStops.length; j++) {
            var s = allDayStops[j];
            list.push({
              id: s.id,
              day: d.day,
              group: 'Day ' + d.day + ' · ' + d.shortDate,
              scope: 'Day ' + d.day + ' · ' + s.slot,
              title: s.title,
              est: s.est,
              primaryTag: (s.tags && s.tags[0]) || '',
              isCustom: Boolean(s.isCustom)
            });
          }
        }
        return list;
      }

      var toastTimer = null;
      function showToast(msg, opts) {
        var el = document.getElementById('toast');
        var textEl = document.getElementById('toast-text');
        if (!el || !textEl) return;
        var canUndo = Boolean(opts && opts.undoable && lastUndoSnapshot);
        textEl.textContent = msg;
        el.classList.toggle('has-undo', canUndo);
        el.classList.add('is-visible');
        if (toastTimer) clearTimeout(toastTimer);
        var duration = canUndo ? 8000 : ((opts && opts.duration) || 3200);
        toastTimer = setTimeout(function () {
          el.classList.remove('is-visible');
          el.classList.remove('has-undo');
        }, duration);
      }

      function captureUndoSnapshot(label) {
        try {
          var entry = {
            json: JSON.stringify(state),
            label: label || 'previous state'
          };
          undoStack.push(entry);
          if (undoStack.length > MAX_UNDO_STEPS) {
            undoStack.shift();
          }
          lastUndoSnapshot = entry;
        } catch (_) {
          /* Ignore snapshot errors */
        }
      }

      function refreshEntireUIFromState(preserveActiveInput) {
        var activeEl = preserveActiveInput ? document.activeElement : null;
        var activeId = activeEl && activeEl.id ? activeEl.id : '';
        var activeTag = activeEl && activeEl.tagName ? activeEl.tagName.toLowerCase() : '';
        var isTyping = activeTag === 'input' || activeTag === 'textarea';
        var activeVal = isTyping ? activeEl.value : '';

        for (var dayNum = 1; dayNum <= 8; dayNum++) {
          renderDayStopsFlow(dayNum);
        }
        renderPackingChecklist();
        renderBudgetRollupTable();
        syncTabsUI();
        syncClimateUI();
        syncProtocolUI();
        syncPackingUI();
        syncAtollTierUI();
        syncAllInputsFromState();
        syncAllCheckboxesUI();
        syncDayAndFilterUI(false);
        syncTotalsInPlace();

        if (isTyping && activeId) {
          var restoredEl = document.getElementById(activeId);
          if (restoredEl) {
            restoredEl.value = activeVal;
            restoredEl.focus();
          }
        }
      }

      function restoreUndoSnapshot() {
        var entry = undoStack.length ? undoStack.pop() : lastUndoSnapshot;
        if (!entry || !entry.json) return;
        lastUndoSnapshot = undoStack.length ? undoStack[undoStack.length - 1] : null;
        state = parseStateFromRaw(entry.json);
        saveState();
        refreshEntireUIFromState(false);
        var remain = undoStack.length;
        showToast(
          remain > 0 ? ('Undid action (' + remain + ' more undo available).') : 'Restored previous state.',
          remain > 0 ? { undoable: true } : undefined
        );
      }

      function copyToClipboard(text, successMsg, toastOpts) {
        if (!text) {
          showToast('Nothing to copy yet — fill in the field first.');
          return;
        }
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(function () {
            showToast(successMsg || 'Copied to clipboard.', toastOpts);
          }).catch(function () {
            fallbackCopy(text, successMsg, toastOpts);
          });
        } else {
          fallbackCopy(text, successMsg, toastOpts);
        }
      }

      function fallbackCopy(text, successMsg, toastOpts) {
        var ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        try {
          document.execCommand('copy');
          showToast(successMsg || 'Copied to clipboard.', toastOpts);
        } catch (_) {
          showToast('Copy failed — please select and copy manually.');
        }
        document.body.removeChild(ta);
      }

      /* ---------- Safe Non-Blocking Live Weather + Offline Cache (3s Timeout) ---------- */
      function loadCachedWeather() {
        var raw = SafeStorage.get(WEATHER_CACHE_KEY);
        if (!raw) return;
        try {
          var parsed = JSON.parse(raw);
          if (!parsed || typeof parsed !== 'object') return;
          ['goa', 'agatti'].forEach(function (rk) {
            var entry = parsed[rk];
            if (entry && isFinite(Number(entry.temp)) && isFinite(Number(entry.wind))) {
              liveWeather[rk] = {
                temp: Math.round(Number(entry.temp)),
                wind: Math.round(Number(entry.wind)),
                cachedAt: Number(entry.cachedAt) || Date.now(),
                fromCache: true
              };
            }
          });
        } catch (_) {
          /* Ignore malformed weather cache */
        }
      }

      function saveCachedWeather() {
        try {
          var out = {};
          ['goa', 'agatti'].forEach(function (rk) {
            if (liveWeather[rk]) {
              out[rk] = {
                temp: liveWeather[rk].temp,
                wind: liveWeather[rk].wind,
                cachedAt: liveWeather[rk].cachedAt || Date.now()
              };
            }
          });
          SafeStorage.set(WEATHER_CACHE_KEY, JSON.stringify(out));
        } catch (_) {
          /* Non-fatal */
        }
      }

      function formatWeatherAge(ts) {
        if (!ts) return 'cached';
        var mins = Math.max(0, Math.round((Date.now() - ts) / 60000));
        if (mins < 2) return 'just now';
        if (mins < 60) return mins + 'm ago';
        var hrs = Math.round(mins / 60);
        if (hrs < 48) return hrs + 'h ago';
        return Math.round(hrs / 24) + 'd ago';
      }

      function fetchRegionWeather(regionKey) {
        if (typeof window.fetch !== 'function') return;
        if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
        var cfg = LIVE_WEATHER_COORDS[regionKey];
        if (!cfg) return;
        var url =
          'https://api.open-meteo.com/v1/forecast?latitude=' + cfg.lat +
          '&longitude=' + cfg.lon +
          '&current=temperature_2m,wind_speed_10m' +
          '&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,uv_index_max,sunset' +
          '&timezone=Asia%2FKolkata&forecast_days=1';
        var marineUrl = regionKey === 'agatti'
          ? 'https://marine-api.open-meteo.com/v1/marine?latitude=' + cfg.lat + '&longitude=' + cfg.lon + '&daily=wave_height_max&timezone=Asia%2FKolkata&forecast_days=1'
          : '';
        var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
        var timeoutId = controller ? setTimeout(function () { controller.abort(); }, 3500) : null;
        var fetchOpts = controller ? { signal: controller.signal } : {};

        var forecastP = window.fetch(url, fetchOpts).then(function (res) {
          if (!res.ok) throw new Error('HTTP ' + res.status);
          return res.json();
        });
        var marineP = marineUrl
          ? window.fetch(marineUrl, fetchOpts).then(function (res) { return res.ok ? res.json() : null; }).catch(function () { return null; })
          : Promise.resolve(null);

        Promise.all([forecastP, marineP])
          .then(function (results) {
            if (timeoutId) clearTimeout(timeoutId);
            var parsed = parseForecastPayload(results[0], results[1], Date.now());
            if (!parsed) return;
            liveWeather[regionKey] = Object.assign({}, parsed, {
              cachedAt: parsed.fetchedAt,
              fromCache: false
            });
            saveCachedWeather();
            syncClimateUI();
          })
          .catch(function () {
            if (timeoutId) clearTimeout(timeoutId);
            /* Silently keep cached weather or instant offline March climate average */
          });
      }

      function fetchAllLiveWeatherNonBlocking() {
        try {
          fetchRegionWeather('goa');
          fetchRegionWeather('agatti');
        } catch (_) {
          /* Never block boot */
        }
      }

      /* ---------- One-Tap Phone Sync Codec (Sync with Irya) ---------- */

      function buildSyncDeltaPayload() {
        var cs = [];
        var cd = [];
        var cm = [];
        var cp = [];
        var a = {};
        var w = {};
        var n = {};

        Object.keys(state.checkedStops).forEach(function (k) { if (state.checkedStops[k]) cs.push(k); });
        Object.keys(state.checkedDayItems).forEach(function (k) { if (state.checkedDayItems[k]) cd.push(k); });
        Object.keys(state.checkedMaster).forEach(function (k) { if (state.checkedMaster[k]) cm.push(k); });
        Object.keys(state.checkedPacking).forEach(function (k) { if (state.checkedPacking[k]) cp.push(k); });
        Object.keys(state.actuals).forEach(function (k) {
          var v = String(state.actuals[k] || '').trim();
          if (v !== '') a[k] = v;
        });
        Object.keys(state.wallet).forEach(function (k) {
          var v = String(state.wallet[k] || '').trim();
          if (v !== '') w[k] = v;
        });
        Object.keys(state.stopNotes).forEach(function (k) {
          var v = String(state.stopNotes[k] || '').trim();
          if (v !== '') n[k] = v;
        });

        return {
          v: 2,
          t: state.atollTier,
          cap: getBudgetCap(),
          b: state.islandCashBuffer,
          cs: cs,
          cd: cd,
          cm: cm,
          cp: cp,
          a: a,
          w: w,
          p: state.paymentModes,
          n: n,
          u: state.customStops,
          pk: state.customPacking || []
        };
      }

      function encodeSyncCode() {
        var jsonStr = JSON.stringify(buildSyncDeltaPayload());
        var rawBytes = new TextEncoder().encode(jsonStr);

        if (typeof CompressionStream === 'function') {
          try {
            var stream = new Blob([rawBytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
            return new Response(stream).arrayBuffer().then(function (buf) {
              return 'HONEYMOON27-z1_' + bytesToBase64Url(new Uint8Array(buf));
            }).catch(function () {
              return 'HONEYMOON27-u1_' + bytesToBase64Url(rawBytes);
            });
          } catch (_) {
            return Promise.resolve('HONEYMOON27-u1_' + bytesToBase64Url(rawBytes));
          }
        }
        return Promise.resolve('HONEYMOON27-u1_' + bytesToBase64Url(rawBytes));
      }


      function validateDecodedSyncObject(obj) {
        if (!obj || typeof obj !== 'object') throw new Error('Invalid sync payload');
        var cs = Array.isArray(obj.cs) ? obj.cs.map(String) : [];
        var cd = Array.isArray(obj.cd) ? obj.cd.map(String) : [];
        var cm = Array.isArray(obj.cm) ? obj.cm.map(String) : [];
        var cp = Array.isArray(obj.cp) ? obj.cp.map(String) : [];
        var a = {};
        if (obj.a && typeof obj.a === 'object') {
          Object.keys(obj.a).forEach(function (k) {
            var cleaned = String(obj.a[k] || '').replace(/[^0-9]/g, '');
            if (cleaned !== '') a[k] = cleaned;
          });
        }
        var w = {};
        if (obj.w && typeof obj.w === 'object') {
          Object.keys(obj.w).forEach(function (k) {
            var val = String(obj.w[k] || '').trim().slice(0, 240);
            if (val !== '') w[k] = val;
          });
        }
        var u = Array.isArray(obj.u) ? obj.u.map(sanitizeCustomStop).filter(Boolean) : [];
        var pk = sanitizeCustomPacking(obj.pk);
        var p = sanitizePaymentModes(obj.p);
        var n = sanitizeStopNotes(obj.n);
        var tier = obj.t === 'thinnakara' ? 'thinnakara' : 'bangaram';
        var cap = obj.cap !== undefined ? sanitizeBudgetCap(obj.cap) : DEFAULT_BUDGET_CAP;
        var buf = obj.b !== undefined && obj.b !== null ? String(obj.b).replace(/[^0-9]/g, '') : '3500';
        return { v: 2, t: tier, cap: cap, b: buf, cs: cs, cd: cd, cm: cm, cp: cp, a: a, w: w, p: p, n: n, u: u, pk: pk };
      }

      function decodeSyncCode(rawInput) {
        var token = extractCodeToken(rawInput);
        if (!token) return Promise.reject(new Error('Empty sync code'));

        if (token.indexOf('z1_') === 0) {
          if (typeof DecompressionStream !== 'function') {
            return Promise.reject(new Error('Compressed sync code not supported in this browser'));
          }
          try {
            var compressedBytes = base64UrlToBytes(token.slice(3));
            var stream = new Blob([compressedBytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
            return new Response(stream).text().then(function (txt) {
              return validateDecodedSyncObject(JSON.parse(txt));
            });
          } catch (err) {
            return Promise.reject(err);
          }
        }

        if (token.indexOf('u1_') === 0) {
          try {
            var rawBytes = base64UrlToBytes(token.slice(3));
            var txt = new TextDecoder().decode(rawBytes);
            return Promise.resolve(validateDecodedSyncObject(JSON.parse(txt)));
          } catch (err) {
            return Promise.reject(err);
          }
        }

        return Promise.reject(new Error('Unrecognized sync code format'));
      }

      function showSyncPreviewBanner(payload) {
        pendingSyncPayload = payload;
        var banner = document.getElementById('sync-incoming-banner');
        var summary = document.getElementById('sync-incoming-summary');
        if (!banner || !summary) return;

        var checkedTotal = payload.cs.length + payload.cd.length + payload.cm.length + payload.cp.length;
        var actualCount = Object.keys(payload.a).length;
        var walletCount = Object.keys(payload.w).length;
        var notesCount = Object.keys(payload.n || {}).length;
        var customCount = payload.u.length;
        var customPackCount = (payload.pk || []).length;

        summary.textContent =
          checkedTotal + ' checked · ' +
          actualCount + ' Actual ₹ · ' +
          walletCount + ' wallet · ' +
          (notesCount ? notesCount + ' notes · ' : '') +
          (customPackCount ? customPackCount + ' custom packing · ' : '') +
          customCount + ' custom stops · ' +
          (payload.t === 'thinnakara' ? 'Thinnakara Tent' : 'Bangaram Cottage');

        banner.classList.add('is-visible');
        banner.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }

      function clearSyncUrlHash() {
        try {
          if (window.location.hash && window.location.hash.indexOf('#sync=') === 0) {
            window.history.replaceState(null, '', window.location.pathname + window.location.search);
          }
        } catch (_) {
          /* Ignore history restrictions in sandboxed environments */
        }
      }

      function dismissSyncBanner() {
        pendingSyncPayload = null;
        var banner = document.getElementById('sync-incoming-banner');
        if (banner) banner.classList.remove('is-visible');
        clearSyncUrlHash();
      }

      function applyPendingSync(mode) {
        if (!pendingSyncPayload) return;
        captureUndoSnapshot(mode === 'replace' ? 'replace sync' : 'merge sync');
        var p = pendingSyncPayload;

        if (mode === 'replace') {
          state.atollTier = p.t;
          state.budgetCap = p.cap;
          state.islandCashBuffer = p.b;
          state.checkedStops = {};
          state.checkedDayItems = {};
          state.checkedMaster = {};
          state.checkedPacking = {};
          p.cs.forEach(function (id) { state.checkedStops[id] = true; });
          p.cd.forEach(function (id) { state.checkedDayItems[id] = true; });
          p.cm.forEach(function (id) { state.checkedMaster[id] = true; });
          p.cp.forEach(function (id) { state.checkedPacking[id] = true; });
          state.actuals = Object.assign({}, p.a);
          state.wallet = Object.assign({}, p.w);
          state.paymentModes = Object.assign({}, p.p);
          state.stopNotes = Object.assign({}, p.n);
          state.customStops = p.u.slice();
          state.customPacking = (p.pk || []).slice();
        } else {
          /* Merge (Recommended): union checks, adopt non-empty wallet/actuals/notes/payment overrides, merge custom stops & packing by id */
          state.atollTier = p.t;
          if (p.cap && p.cap !== DEFAULT_BUDGET_CAP) state.budgetCap = p.cap;
          if (p.b !== '') state.islandCashBuffer = p.b;
          p.cs.forEach(function (id) { state.checkedStops[id] = true; });
          p.cd.forEach(function (id) { state.checkedDayItems[id] = true; });
          p.cm.forEach(function (id) { state.checkedMaster[id] = true; });
          p.cp.forEach(function (id) { state.checkedPacking[id] = true; });
          Object.keys(p.a).forEach(function (k) { state.actuals[k] = p.a[k]; });
          Object.keys(p.w).forEach(function (k) { state.wallet[k] = p.w[k]; });
          Object.keys(p.p).forEach(function (k) { state.paymentModes[k] = p.p[k]; });
          Object.keys(p.n || {}).forEach(function (k) { state.stopNotes[k] = p.n[k]; });

          var existingById = {};
          for (var i = 0; i < state.customStops.length; i++) {
            existingById[state.customStops[i].id] = i;
          }
          for (var j = 0; j < p.u.length; j++) {
            var incomingStop = p.u[j];
            if (existingById[incomingStop.id] !== undefined) {
              state.customStops[existingById[incomingStop.id]] = incomingStop;
            } else {
              state.customStops.push(incomingStop);
            }
          }

          var existingPackIds = {};
          for (var pi = 0; pi < (state.customPacking || []).length; pi++) {
            existingPackIds[state.customPacking[pi].id] = true;
          }
          for (var pj = 0; pj < (p.pk || []).length; pj++) {
            if (!existingPackIds[p.pk[pj].id]) {
              state.customPacking.push(p.pk[pj]);
              existingPackIds[p.pk[pj].id] = true;
            }
          }
        }

        saveState();
        dismissSyncBanner();

        /* Close import drawer if open */
        var drawer = document.getElementById('sync-import-drawer');
        var drawerBtn = document.getElementById('btn-toggle-import-sync');
        var codeBox = document.getElementById('sync-code-input');
        if (drawer) {
          drawer.classList.remove('is-open');
          drawer.setAttribute('aria-hidden', 'true');
        }
        if (drawerBtn) drawerBtn.setAttribute('aria-expanded', 'false');
        if (codeBox) codeBox.value = '';

        /* Refresh dynamic containers & sync all UI */
        refreshEntireUIFromState(false);

        showToast(
          mode === 'replace' ? 'Replaced trip data from sync update.' : 'Merged partner updates seamlessly.',
          { undoable: true }
        );
      }

      function checkIncomingHashSync() {
        var hash = window.location.hash || '';
        if (hash.indexOf('#sync=') !== 0) return;
        decodeSyncCode(hash)
          .then(function (payload) {
            showSyncPreviewBanner(payload);
          })
          .catch(function () {
            showToast('Sync link could not be read — please ask for a fresh link.');
            clearSyncUrlHash();
          });
      }

      /* ---------- DOM Builders ---------- */
      function renderDayStrip() {
        var container = document.getElementById('day-strip');
        var html = '';
        for (var i = 0; i < DAYS.length; i++) {
          var d = DAYS[i];
          html +=
            '<button type="button" class="day-pill" data-action="select-day" data-day="' + d.day + '">' +
              '<span>Day ' + d.day + '</span>' +
              '<span class="day-pill-date">· ' + escapeHtml(d.shortDate) + '</span>' +
            '</button>';
        }
        container.innerHTML = html;
      }

      function renderFilterRow() {
        var container = document.getElementById('filter-row');
        var html = '';
        for (var i = 0; i < EXPERIENCE_FILTERS.length; i++) {
          var f = EXPERIENCE_FILTERS[i];
          html +=
            '<button type="button" class="filter-btn" data-action="set-filter" data-filter="' + f.id + '">' +
              escapeHtml(f.label) +
            '</button>';
        }
        container.innerHTML = html;
      }

      function getStopDrawerButtonLabel(stopId) {
        var parsedAct = parseActualValue(state.actuals[stopId]);
        var hasNote = ((state.stopNotes[stopId] || '').trim().length > 0);
        if (parsedAct !== null && hasNote) return formatINR(parsedAct) + ' · Note';
        if (parsedAct !== null) return 'Logged ' + formatINR(parsedAct);
        if (hasNote) return 'Edit Note';
        return 'Cost & Note';
      }

      function buildStopCardHtml(s, dayNum) {
        var rawVal = state.actuals[s.id] !== undefined ? String(state.actuals[s.id]) : '';
        var parsedAct = parseActualValue(rawVal);
        var noteVal = state.stopNotes[s.id] || '';
        var hasNote = noteVal.trim().length > 0;
        var mapsList = s.isCustom
          ? [{ label: 'Maps', query: s.mapQuery }]
          : s.maps;
        var primaryMap = mapsList && mapsList[0] ? mapsList[0] : { label: 'Maps', query: s.title };

        var isSkipped = Boolean(state.skippedStops && state.skippedStops[s.id]);
        var checkBoxSvg = '<span class="check-box" aria-hidden="true"><svg class="check-svg" viewBox="0 0 24 24"><path class="check-path" d="M5 12.5L10 17.2L19 7.2"></path></svg></span>';
        var costInlineText = parsedAct !== null ? formatINR(parsedAct) : (s.est ? formatINR(s.est) : '');

        var html =
          '<article class="stop-card is-compact' + (isSkipped ? ' is-skipped' : '') + '" data-stop-card="' + s.id + '" data-day="' + dayNum + '" data-tags="' + escapeHtml(s.tags.join(',')) + '">' +
            '<div class="stop-layout">' +
              '<div class="stop-row-summary">' +
                '<label class="check-hit" title="Mark done">' +
                  '<input type="checkbox" data-check-type="stop" data-item-id="' + s.id + '" data-day="' + dayNum + '" aria-label="Mark ' + escapeHtml(s.title) + ' done" />' +
                  checkBoxSvg +
                '</label>' +
                '<button type="button" class="stop-row-toggle" data-action="toggle-stop-details" data-item-id="' + s.id + '" aria-expanded="false" aria-controls="stop-details-' + s.id + '">' +
                  '<span class="stop-row-main">' +
                    '<h3 class="stop-row-title">' + escapeHtml(s.title) + '</h3>' +
                    '<span class="stop-row-meta tabular">' +
                      '<span>' + escapeHtml(s.time) + '</span>' +
                      (costInlineText ? '<span aria-hidden="true">·</span><span class="stop-cost-inline' + (parsedAct !== null ? ' has-actual' : '') + '" data-stop-cost-inline="' + s.id + '" data-stop-est="' + s.est + '">' + escapeHtml(costInlineText) + '</span>' : '') +
                      (hasNote ? '<span aria-hidden="true">·</span><span>Note</span>' : '') +
                      (isSkipped ? '<span aria-hidden="true">·</span><span class="stop-skip-badge">Skipped</span>' : '') +
                    '</span>' +
                  '</span>' +
                  '<svg class="stop-expand-chevron" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"></polyline></svg>' +
                '</button>' +
                '<a class="stop-map-icon-btn no-print" href="' + escapeHtml(mapsUrl(primaryMap.query)) + '" target="_blank" rel="noopener noreferrer" aria-label="Open ' + escapeHtml(s.title) + ' in Maps" title="Open in Maps">' +
                  '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
                    '<path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path>' +
                    '<circle cx="12" cy="10" r="3"></circle>' +
                  '</svg>' +
                '</a>' +
              '</div>' +

              '<div class="stop-details-panel collapsible-grid" id="stop-details-' + s.id + '" aria-hidden="true">' +
                '<div class="collapsible-inner">' +
                  '<div class="stop-details-inner">' +
                    '<p class="stop-desc">' + escapeHtml(s.desc) + '</p>';

        if (s.highlights && s.highlights.length) {
          html += '<div class="highlights-box"><p class="highlights-label">Highlights</p><ul class="highlights-list">';
          for (var h = 0; h < s.highlights.length; h++) {
            html += '<li>' + escapeHtml(s.highlights[h]) + '</li>';
          }
          html += '</ul></div>';
        }

        html +=
                    '<div class="stop-drawer-cost-section mt-sm">' +
                      '<div class="stop-drawer-cost-row">' +
                        '<div class="stop-drawer-est-block">Est. <strong class="tabular">' + formatINR(s.est) + '</strong></div>' +
                        '<div class="cost-box">' +
                          '<label class="cost-box-label" for="actual-itinerary-' + s.id + '">Spent (₹)</label>' +
                          '<div class="actual-input-wrap">' +
                            '<span class="actual-prefix" aria-hidden="true">₹</span>' +
                            '<input type="text" inputmode="numeric" id="actual-itinerary-' + s.id + '" class="actual-input tabular" data-input="actual" data-item-id="' + s.id + '" data-source="itinerary" placeholder="0" value="' + escapeHtml(rawVal) + '" />' +
                          '</div>' +
                        '</div>' +
                      '</div>' +
                    '</div>' +
                    '<label for="stop-note-input-' + s.id + '" class="sr-only">Personal note</label>' +
                    '<textarea id="stop-note-input-' + s.id + '" class="stop-note-textarea mt-sm" data-input="stop-note" data-item-id="' + s.id + '" maxlength="400" placeholder="Add a note (reservation, tip, contact)…">' + escapeHtml(noteVal) + '</textarea>' +
                    '<div class="stop-secondary-actions no-print">' +
                      '<button type="button" class="stop-reorder-btn" data-action="move-stop" data-dir="up" data-item-id="' + s.id + '" data-day="' + dayNum + '" aria-label="Move up" title="Move up">↑</button>' +
                      '<button type="button" class="stop-reorder-btn" data-action="move-stop" data-dir="down" data-item-id="' + s.id + '" data-day="' + dayNum + '" aria-label="Move down" title="Move down">↓</button>' +
                      '<button type="button" class="stop-meta-btn" data-action="toggle-skip-stop" data-item-id="' + s.id + '" data-day="' + dayNum + '">' + (isSkipped ? 'Restore' : 'Skip') + '</button>' +
                      (hasNote ? '<button type="button" class="stop-meta-btn" data-action="clear-stop-note" data-item-id="' + s.id + '">Clear Note</button>' : '') +
                      (s.isCustom ? (
                        '<button type="button" class="stop-meta-btn" data-action="toggle-edit-custom-stop" data-item-id="' + s.id + '" data-day="' + dayNum + '" aria-expanded="false" aria-controls="edit-custom-drawer-' + s.id + '">Edit</button>' +
                        '<button type="button" class="remove-custom-btn" data-action="delete-custom-stop" data-item-id="' + s.id + '" data-day="' + dayNum + '">Remove</button>'
                      ) : '') +
                    '</div>';

        if (s.isCustom) {
          var curTag = (s.tags && s.tags[0]) || 'cafes';
          var curHighlights = (s.highlights || []).join(', ');
          html +=
                    '<div class="edit-custom-drawer collapsible-grid no-print" id="edit-custom-drawer-' + s.id + '" aria-hidden="true">' +
                      '<div class="collapsible-inner">' +
                        '<div class="edit-custom-inner">' +
                          '<form data-edit-custom-form="' + s.id + '" data-day="' + dayNum + '" novalidate>' +
                            '<div class="add-stop-grid">' +
                              '<div class="form-field span-2"><label for="ec-title-' + s.id + '">Name</label><input type="text" id="ec-title-' + s.id + '" name="title" class="text-input" value="' + escapeHtml(s.title) + '" required /></div>' +
                              '<div class="form-field"><label for="ec-slot-' + s.id + '">Slot</label><select id="ec-slot-' + s.id + '" name="slot" class="form-select"><option value="Morning"' + (s.slot === 'Morning' ? ' selected' : '') + '>Morning</option><option value="Afternoon"' + (s.slot === 'Afternoon' ? ' selected' : '') + '>Afternoon</option><option value="Evening"' + (s.slot === 'Evening' ? ' selected' : '') + '>Evening</option><option value="Night"' + (s.slot === 'Night' ? ' selected' : '') + '>Night</option></select></div>' +
                              '<div class="form-field"><label for="ec-time-' + s.id + '">Time</label><input type="text" id="ec-time-' + s.id + '" name="time" class="text-input" value="' + escapeHtml(s.time) + '" /></div>' +
                              '<div class="form-field"><label for="ec-est-' + s.id + '">Est. ₹</label><input type="text" inputmode="numeric" id="ec-est-' + s.id + '" name="est" class="text-input tabular" value="' + escapeHtml(String(s.est || 0)) + '" /></div>' +
                              '<div class="form-field"><label for="ec-day-' + s.id + '">Day</label><select id="ec-day-' + s.id + '" name="targetDay" class="form-select">' + DAYS.map(function (dOpt) { return '<option value="' + dOpt.day + '"' + (dOpt.day === dayNum ? ' selected' : '') + '>Day ' + dOpt.day + '</option>'; }).join('') + '</select></div>' +
                              '<input type="hidden" name="tag" value="' + escapeHtml(curTag) + '" />' +
                              '<input type="hidden" name="mapQuery" value="' + escapeHtml(s.mapQuery || s.title) + '" />' +
                              '<input type="hidden" name="highlights" value="' + escapeHtml(curHighlights) + '" />' +
                            '</div>' +
                            '<div class="add-stop-actions"><button type="submit" class="btn btn-sm btn-teal">Save</button><button type="button" class="btn btn-sm" data-action="toggle-edit-custom-stop" data-item-id="' + s.id + '" data-day="' + dayNum + '">Cancel</button></div>' +
                          '</form>' +
                        '</div>' +
                      '</div>' +
                    '</div>';
        }

        html +=
                  '</div>' +
                '</div>' +
              '</div>' +
            '</div>' +
          '</article>';

        return html;
      }

      function buildDayStopsFlowHtml(dayNum) {
        var stops = getStopsForDay(dayNum);
        var html = '';
        for (var j = 0; j < stops.length; j++) {
          var s = stops[j];
          html += buildStopCardHtml(s, dayNum);

          var nextStop = stops[j + 1];
          if (s.transitAfter) {
            html +=
              '<div class="transit-connector" data-transit-after="' + s.id + '" data-day="' + dayNum + '">' +
                '<span class="transit-line" aria-hidden="true"></span>' +
                '<span class="transit-text">' +
                  '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
                    '<polyline points="9 18 15 12 9 6"></polyline>' +
                  '</svg>' +
                  '<span>' + escapeHtml(s.transitAfter) + '</span>' +
                '</span>' +
              '</div>';
          } else if (nextStop) {
            html +=
              '<div class="transit-connector" data-transit-after="' + s.id + '" data-day="' + dayNum + '">' +
                '<span class="transit-line" aria-hidden="true"></span>' +
                '<span class="transit-text">' +
                  '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
                    '<polyline points="9 18 15 12 9 6"></polyline>' +
                  '</svg>' +
                  '<span>Custom stop added to Day ' + dayNum + '</span>' +
                '</span>' +
              '</div>';
          }
        }
        return html;
      }

      function renderDayStopsFlow(dayNum) {
        var flowEl = document.getElementById('stops-flow-' + dayNum);
        if (!flowEl) return;
        flowEl.innerHTML = buildDayStopsFlowHtml(dayNum);
      }

      function renderItineraryDays() {
        var container = document.getElementById('itinerary-days-root');
        var html = '';

        for (var i = 0; i < DAYS.length; i++) {
          var d = DAYS[i];
          var allDayStops = getStopsForDay(d.day);
          var dayEst = 0;
          for (var k = 0; k < allDayStops.length; k++) dayEst += allDayStops[k].est;

          html += '<section class="day-section" id="day-section-' + d.day + '" data-day-section="' + d.day + '">';

          /* Day Header Card */
          html +=
            '<div class="day-header-card ' + (d.day <= 3 ? 'is-region-goa' : 'is-region-lakshadweep') + '">' +
              '<div>' +
                '<p class="day-meta-line">' +
                  '<span>' + escapeHtml(d.fullDate) + '</span>' +
                  '<span class="sep" aria-hidden="true">·</span>' +
                  '<span>' + escapeHtml(d.region) + '</span>' +
                '</p>' +
                '<h2 class="day-title">' + escapeHtml(d.title) + '</h2>' +
              '</div>' +
              '<div class="day-header-right">' +
                '<div class="day-metrics">' +
                  '<div class="day-metric">' +
                    '<span class="day-metric-label">Stops Done</span>' +
                    '<span class="day-metric-value tabular" data-day-stops-done="' + d.day + '">0/' + allDayStops.length + '</span>' +
                  '</div>' +
                  '<div class="day-metric">' +
                    '<span class="day-metric-label">Day Est.</span>' +
                    '<span class="day-metric-value tabular" data-day-est="' + d.day + '">' + formatINR(dayEst) + '</span>' +
                  '</div>' +
                  '<div class="day-metric">' +
                    '<span class="day-metric-label">Logged Actual</span>' +
                    '<span class="day-metric-value tabular is-teal" data-day-actual="' + d.day + '">₹0</span>' +
                  '</div>' +
                '</div>' +

              '</div>' +
              '<div class="day-progress-track" aria-hidden="true">' +
                '<div class="day-progress-fill" data-day-progress-fill="' + d.day + '"></div>' +
              '</div>' +
            '</div>';



          /* Empty Filter Notice for this Day */
          html +=
            '<div class="filter-empty-note" data-day-empty="' + d.day + '">' +
              '<p data-day-empty-msg="' + d.day + '">No stops match this filter on Day ' + d.day + '.</p>' +
              '<div style="display:flex;flex-wrap:wrap;gap:8px;justify-content:center;">' +
                '<button type="button" class="btn btn-sm btn-teal" data-action="show-all-matching">Show Matching Stops Across All 8 Days</button>' +
                '<button type="button" class="btn btn-sm" data-action="set-filter" data-filter="all">Reset to All Stops</button>' +
              '</div>' +
            '</div>';

          /* Stops Flow */
          html += '<div class="stops-flow" id="stops-flow-' + d.day + '">' + buildDayStopsFlowHtml(d.day) + '</div>';

          /* Inline "+ Add Custom Stop" inside each day */
          html +=
            '<div class="add-stop-wrap">' +
              '<button type="button" class="add-stop-trigger" data-action="toggle-add-stop" data-day="' + d.day + '" aria-expanded="false" aria-controls="add-stop-drawer-' + d.day + '">' +
                '<span>+ Add Custom Stop to Day ' + d.day + '</span>' +
              '</button>' +
              '<div class="add-stop-drawer collapsible-grid" id="add-stop-drawer-' + d.day + '" aria-hidden="true">' +
                '<div class="collapsible-inner">' +
                  '<form class="add-stop-form" id="add-stop-form-' + d.day + '" data-add-stop-form="' + d.day + '" novalidate>' +
                    '<h3 class="add-stop-form-title">Add Spontaneous Stop — Day ' + d.day + ' (' + escapeHtml(d.shortDate) + ')</h3>' +
                    '<div class="add-stop-grid">' +
                      '<div class="form-field span-2">' +
                        '<label for="cs-title-' + d.day + '">Stop Name *</label>' +
                        '<input type="text" id="cs-title-' + d.day + '" name="title" class="text-input" placeholder="e.g., Iced latte at Mojigao or Souvenir shopping" required />' +
                      '</div>' +
                      '<div class="form-field">' +
                        '<label for="cs-slot-' + d.day + '">Time Slot</label>' +
                        '<select id="cs-slot-' + d.day + '" name="slot" class="form-select">' +
                          '<option value="Morning">Morning</option>' +
                          '<option value="Afternoon" selected>Afternoon</option>' +
                          '<option value="Evening">Evening</option>' +
                          '<option value="Night">Night</option>' +
                        '</select>' +
                      '</div>' +
                      '<div class="form-field">' +
                        '<label for="cs-time-' + d.day + '">Time Window (optional)</label>' +
                        '<input type="text" id="cs-time-' + d.day + '" name="time" class="text-input" placeholder="e.g., 16:00 – 17:00" />' +
                      '</div>' +
                      '<div class="form-field">' +
                        '<label for="cs-tag-' + d.day + '">Experience Category</label>' +
                        '<select id="cs-tag-' + d.day + '" name="tag" class="form-select">' +
                          '<option value="cafes">Cafes &amp; Food</option>' +
                          '<option value="sunset">Sunset &amp; Beach</option>' +
                          '<option value="nightlife">Nightlife &amp; Casino</option>' +
                          '<option value="scuba">Scuba &amp; Lagoon</option>' +
                          '<option value="bioluminescence">Bioluminescence</option>' +
                        '</select>' +
                      '</div>' +
                      '<div class="form-field">' +
                        '<label for="cs-map-' + d.day + '">Maps Location (optional)</label>' +
                        '<input type="text" id="cs-map-' + d.day + '" name="mapQuery" class="text-input" placeholder="Defaults to stop name + ' + (d.day <= 3 ? 'North Goa' : 'Lakshadweep') + '" />' +
                      '</div>' +
                      '<div class="form-field span-2">' +
                        '<label for="cs-try-' + d.day + '">What to Try / Quick Note (comma-separated for multiple)</label>' +
                        '<input type="text" id="cs-try-' + d.day + '" name="highlights" class="text-input" placeholder="e.g., Cold brew, coconut tart, sunset seating" />' +
                      '</div>' +
                      '<div class="form-field">' +
                        '<label for="cs-est-' + d.day + '">Est. ₹</label>' +
                        '<input type="text" inputmode="numeric" id="cs-est-' + d.day + '" name="est" class="text-input tabular" placeholder="0" />' +
                      '</div>' +
                      '<div class="form-field">' +
                        '<label for="cs-actual-' + d.day + '">Actual ₹ (if already spent)</label>' +
                        '<input type="text" inputmode="numeric" id="cs-actual-' + d.day + '" name="actual" class="text-input tabular" placeholder="0" />' +
                      '</div>' +
                    '</div>' +
                    '<div class="add-stop-actions">' +
                      '<button type="submit" class="btn btn-sm btn-teal">Save Stop to Day ' + d.day + '</button>' +
                      '<button type="button" class="btn btn-sm" data-action="toggle-add-stop" data-day="' + d.day + '">Cancel</button>' +
                    '</div>' +
                  '</form>' +
                '</div>' +
              '</div>' +
            '</div>';

          /* Dedicated Checklist for Day X */
          html +=
            '<div class="day-checklist-card" id="day-checklist-' + d.day + '">' +
              '<div class="checklist-head">' +
                '<h3 class="checklist-title">Checklist for Day ' + d.day + '</h3>' +
                '<div class="checklist-head-right">' +
                  '<span class="checklist-progress tabular" data-day-checklist-count="' + d.day + '">0/' + d.checklist.length + ' done</span>' +
                  
                '</div>' +
              '</div>' +
              '<ul class="checklist-items">';

          var dayCheckBoxSvg = '<span class="check-box" aria-hidden="true"><svg class="check-svg" viewBox="0 0 24 24"><path class="check-path" d="M5 12.5L10 17.2L19 7.2"></path></svg></span>';
          for (var c = 0; c < d.checklist.length; c++) {
            var ci = d.checklist[c];
            html +=
              '<li>' +
                '<label class="checklist-item" data-checklist-row="' + ci.id + '">' +
                  '<span class="check-hit">' +
                    '<input type="checkbox" data-check-type="day-item" data-item-id="' + ci.id + '" data-day="' + d.day + '" />' +
                    dayCheckBoxSvg +
                  '</span>' +
                  '<span class="checklist-item-text">' + escapeHtml(ci.text) + '</span>' +
                '</label>' +
              '</li>';
          }

          html +=
              '</ul>' +
            '</div>';

          /* Previous / Next Day Full-Width Buttons */
          var prevDisabled = d.day === 1 ? ' disabled' : '';
          var nextDisabled = d.day === 8 ? ' disabled' : '';
          var prevLabel = d.day > 1 ? '← Previous Day (Day ' + (d.day - 1) + ')' : '← Previous Day';
          var nextLabel = d.day < 8 ? 'Next Day (Day ' + (d.day + 1) + ') →' : 'Next Day →';

          html +=
            '<div class="day-nav-footer">' +
              '<button type="button" class="day-nav-btn" data-action="select-day" data-day="' + (d.day - 1) + '"' + prevDisabled + '>' +
                escapeHtml(prevLabel) +
              '</button>' +
              '<button type="button" class="day-nav-btn" data-action="select-day" data-day="' + (d.day + 1) + '"' + nextDisabled + '>' +
                escapeHtml(nextLabel) +
              '</button>' +
            '</div>';

          html += '</section>';
        }

        container.innerHTML = html;
      }


      function renderWalletFields(targetId, fields) {
        var container = document.getElementById(targetId);
        var html = '';
        for (var i = 0; i < fields.length; i++) {
          var f = fields[i];
          var val = state.wallet[f.key] || '';
          var hasVal = val.trim().length > 0;
          var telDigits = f.isPhone ? sanitizePhoneForTel(val) : '';
          html +=
            '<div class="wallet-field">' +
              '<label class="wallet-label" for="wallet-' + f.key + '">' + escapeHtml(f.label) + '</label>' +
              '<div class="wallet-input-row">' +
                '<input type="text" id="wallet-' + f.key + '" class="text-input" data-input="wallet" data-wallet-key="' + f.key + '" placeholder="' + escapeHtml(f.placeholder) + '" value="' + escapeHtml(val) + '" />' +
                (f.isPhone
                  ? '<a class="btn btn-sm no-print" data-tel-link="' + f.key + '" href="' + (telDigits ? 'tel:' + escapeHtml(telDigits) : '#') + '"' + (telDigits ? '' : ' aria-disabled="true" style="opacity:0.45;pointer-events:none;"') + '>Call</a>'
                  : '') +
                '<button type="button" class="btn btn-sm wallet-copy-btn no-print' + (hasVal ? ' is-ready' : '') + '" data-action="copy-wallet" data-wallet-key="' + f.key + '" data-copy-wallet-btn="' + f.key + '"' + (hasVal ? '' : ' disabled') + '>Copy</button>' +
              '</div>' +
            '</div>';
        }
        container.innerHTML = html;
      }

      function syncPhoneLink(key, rawVal) {
        var copyBtn = document.querySelector('[data-copy-wallet-btn="' + key + '"]');
        if (copyBtn) {
          var hasVal = String(rawVal || '').trim().length > 0;
          copyBtn.disabled = !hasVal;
          copyBtn.classList.toggle('is-ready', hasVal);
        }
        var link = document.querySelector('[data-tel-link="' + key + '"]');
        if (!link) return;
        var digits = sanitizePhoneForTel(rawVal);
        if (digits) {
          link.setAttribute('href', 'tel:' + digits);
          link.removeAttribute('aria-disabled');
          link.style.opacity = '';
          link.style.pointerEvents = '';
        } else {
          link.setAttribute('href', '#');
          link.setAttribute('aria-disabled', 'true');
          link.style.opacity = '0.45';
          link.style.pointerEvents = 'none';
        }
      }

      var CHECK_BOX_SVG = '<span class="check-box" aria-hidden="true"><svg class="check-svg" viewBox="0 0 24 24"><path class="check-path" d="M5 12.5L10 17.2L19 7.2"></path></svg></span>';

      function renderMasterChecklist() {
        var container = document.getElementById('master-checklist-list');
        var html = '';
        for (var i = 0; i < MASTER_CHECKLIST.length; i++) {
          var item = MASTER_CHECKLIST[i];
          html +=
            '<li>' +
              '<label class="checklist-item" data-master-row="' + item.id + '">' +
                '<span class="check-hit">' +
                  '<input type="checkbox" data-check-type="master" data-item-id="' + item.id + '" />' +
                  CHECK_BOX_SVG +
                '</span>' +
                '<span class="checklist-item-text">' + escapeHtml(item.text) + '</span>' +
              '</label>' +
            '</li>';
        }
        container.innerHTML = html;
      }

      function renderPackingChecklist() {
        var container = document.getElementById('packing-checklist-list');
        if (!container) return;
        var html = '';
        for (var i = 0; i < PACKING_CHECKLIST.length; i++) {
          var item = PACKING_CHECKLIST[i];
          html +=
            '<li>' +
              '<label class="checklist-item" data-packing-row="' + item.id + '">' +
                '<span class="check-hit">' +
                  '<input type="checkbox" data-check-type="packing" data-item-id="' + item.id + '" />' +
                  CHECK_BOX_SVG +
                '</span>' +
                '<span class="checklist-item-text">' + escapeHtml(item.text) + '</span>' +
              '</label>' +
            '</li>';
        }
        var customItems = state.customPacking || [];
        for (var j = 0; j < customItems.length; j++) {
          var cItem = customItems[j];
          html +=
            '<li class="packing-item-row">' +
              '<label class="checklist-item" data-packing-row="' + cItem.id + '">' +
                '<span class="check-hit">' +
                  '<input type="checkbox" data-check-type="packing" data-item-id="' + cItem.id + '" />' +
                  CHECK_BOX_SVG +
                '</span>' +
                '<span class="checklist-item-text">' + escapeHtml(cItem.text) + '</span>' +
              '</label>' +
              '<button type="button" class="packing-remove-btn no-print" data-action="remove-custom-packing" data-item-id="' + cItem.id + '" aria-label="Remove ' + escapeHtml(cItem.text) + '">Remove</button>' +
            '</li>';
        }
        container.innerHTML = html;
      }

      function renderCategoryBreakdown() {
        var container = document.getElementById('category-breakdown-list');
        if (!container) return;
        var html = '';
        for (var i = 0; i < SPEND_CATEGORIES.length; i++) {
          var cat = SPEND_CATEGORIES[i];
          html +=
            '<div class="cat-row">' +
              '<div class="cat-row-top">' +
                '<span class="cat-name">' + escapeHtml(cat.label) + '</span>' +
                '<span class="cat-values tabular">' +
                  '<span class="cat-amount" data-cat-amount="' + cat.id + '">₹0</span>' +
                  '<span class="cat-pct" data-cat-pct="' + cat.id + '">0%</span>' +
                '</span>' +
              '</div>' +
              '<div class="cat-bar-track" aria-hidden="true">' +
                '<div class="cat-bar-fill ' + cat.barClass + '" data-cat-fill="' + cat.id + '"></div>' +
              '</div>' +
            '</div>';
        }
        container.innerHTML = html;
      }

      function renderBudgetRollupTable() {
        var tbody = document.getElementById('budget-rollup-tbody');
        var html = '';

        /* Fixed Accommodation Group */
        html += '<tr class="rollup-group-row"><td colspan="6">Fixed Accommodation (7 Nights)</td></tr>';
        for (var i = 0; i < FIXED_STAYS.length; i++) {
          var st = FIXED_STAYS[i];
          var title = st.id === 'stay_atoll' ? getAtollStayTitle() : st.title;
          var est = st.id === 'stay_atoll' ? getAtollStayEst() : st.est;
          var rawVal = state.actuals[st.id] !== undefined ? String(state.actuals[st.id]) : '';
          var payMode = getItemPaymentMode(st.id, 0);

          html +=
            '<tr data-rollup-row="' + st.id + '">' +
              '<td data-cell="item"><strong' + (st.id === 'stay_atoll' ? ' id="rollup-atoll-title"' : '') + '>' + escapeHtml(title) + '</strong></td>' +
              '<td data-cell="scope" style="color:var(--muted);white-space:nowrap;">' + escapeHtml(st.scope) + '</td>' +
              '<td data-cell="mode">' +
                '<button type="button" class="pay-mode-btn" data-action="cycle-pay-mode" data-item-id="' + st.id + '" data-day="0" data-pay-mode="' + payMode + '" title="Tap to switch Pre-Paid / Goa UPI / Island Cash">' +
                  escapeHtml(PAYMENT_MODE_LABELS[payMode]) +
                '</button>' +
              '</td>' +
              '<td data-cell="est" class="rollup-num tabular"' + (st.id === 'stay_atoll' ? ' id="rollup-atoll-est"' : '') + '>' + formatINR(est) + '</td>' +
              '<td data-cell="actual" class="rollup-num rollup-input-cell">' +
                '<div class="actual-input-wrap rollup-input-wrap">' +
                  '<span class="actual-prefix" aria-hidden="true">₹</span>' +
                  '<input type="text" inputmode="numeric" id="actual-budget-' + st.id + '" class="actual-input tabular" data-input="actual" data-item-id="' + st.id + '" data-source="budget" placeholder="0" value="' + escapeHtml(rawVal) + '" aria-label="Actual cost for ' + escapeHtml(title) + '" />' +
                '</div>' +
              '</td>' +
              '<td data-cell="active" class="rollup-num tabular" data-rollup-active="' + st.id + '">' + formatINR(est) + '</td>' +
            '</tr>';
        }

        /* Day-by-Day Stops (Built-in + Custom Stops) */
        for (var dIdx = 0; dIdx < DAYS.length; dIdx++) {
          var d = DAYS[dIdx];
          var dayStops = getStopsForDay(d.day);
          html += '<tr class="rollup-group-row"><td colspan="6">Day ' + d.day + ' · ' + escapeHtml(d.shortDate) + ' — ' + escapeHtml(d.region) + '</td></tr>';

          for (var sIdx = 0; sIdx < dayStops.length; sIdx++) {
            var s = dayStops[sIdx];
            var sRaw = state.actuals[s.id] !== undefined ? String(state.actuals[s.id]) : '';
            var sPayMode = getItemPaymentMode(s.id, d.day);
            html +=
              '<tr data-rollup-row="' + s.id + '">' +
                '<td data-cell="item">' + escapeHtml(s.title) + (s.isCustom ? ' <span style="color:var(--teal-dark);font-size:12px;font-weight:600;">(Custom)</span>' : '') + '</td>' +
                '<td data-cell="scope" style="color:var(--muted);white-space:nowrap;">' + escapeHtml(s.slot) + '</td>' +
                '<td data-cell="mode">' +
                  '<button type="button" class="pay-mode-btn" data-action="cycle-pay-mode" data-item-id="' + s.id + '" data-day="' + d.day + '" data-pay-mode="' + sPayMode + '" title="Tap to switch Pre-Paid / Goa UPI / Island Cash">' +
                    escapeHtml(PAYMENT_MODE_LABELS[sPayMode]) +
                  '</button>' +
                '</td>' +
                '<td data-cell="est" class="rollup-num tabular">' + formatINR(s.est) + '</td>' +
                '<td data-cell="actual" class="rollup-num rollup-input-cell">' +
                  '<div class="actual-input-wrap rollup-input-wrap">' +
                    '<span class="actual-prefix" aria-hidden="true">₹</span>' +
                    '<input type="text" inputmode="numeric" id="actual-budget-' + s.id + '" class="actual-input tabular" data-input="actual" data-item-id="' + s.id + '" data-source="budget" placeholder="0" value="' + escapeHtml(sRaw) + '" aria-label="Actual cost for ' + escapeHtml(s.title) + '" />' +
                  '</div>' +
                '</td>' +
                '<td data-cell="active" class="rollup-num tabular" data-rollup-active="' + s.id + '">' + formatINR(s.est) + '</td>' +
              '</tr>';
          }
        }

        tbody.innerHTML = html;
      }

      /* ---------- In-Place Sync Functions (Zero DOM Replacement, Focus-Safe) ---------- */
      function syncClimateUI() {
        var btn = document.getElementById('climate-pill');
        var text = document.getElementById('climate-pill-text');
        if (!btn || !text) return;
        var region = state.climateRegion;
        btn.setAttribute('data-region', region);

        var live = liveWeather[region];
        if (live) {
          var isOfflineOrCached = (typeof navigator !== 'undefined' && navigator.onLine === false) || Boolean(live.fromCache);
          var prefix = isOfflineOrCached ? 'Cached' : 'Live';
          var ageSuffix = isOfflineOrCached && live.cachedAt ? ' · ' + formatWeatherAge(live.cachedAt) : '';
          btn.classList.add('is-live');
          if (region === 'agatti') {
            var windTag = live.wind > 30 ? 'Choppy' : (live.wind >= 20 ? 'Breezy' : 'Calm');
            var isChoppy = Boolean(live.seaCaution || live.wind > 30);
            btn.classList.toggle('is-wind-choppy', isChoppy);
            var agattiLabel = buildForecastSummaryText('Agatti', live);
            if (typeof live.waveHeightMax === 'number') {
              agattiLabel += ' · Swell ' + live.waveHeightMax + 'm';
            }
            if (isChoppy) agattiLabel += ' (Caution)';
            text.textContent = agattiLabel + (ageSuffix ? ' (' + formatWeatherAge(live.cachedAt) + ')' : '');
          } else {
            btn.classList.remove('is-wind-choppy');
            text.textContent = buildForecastSummaryText('North Goa', live) + (ageSuffix ? ' (' + formatWeatherAge(live.cachedAt) + ')' : '');
          }
        } else {
          btn.classList.remove('is-live');
          btn.classList.remove('is-wind-choppy');
          text.textContent = CLIMATE_MODES[region];
        }

        var toolsClimateSub = document.getElementById('tools-climate-sub');
        if (toolsClimateSub) {
          toolsClimateSub.textContent = text.textContent;
        }
      }

      function syncTabsUI() {
        var tabs = ['itinerary', 'logistics', 'budget'];
        for (var i = 0; i < tabs.length; i++) {
          var t = tabs[i];
          var isActive = state.activeTab === t;
          var btn = document.getElementById('tab-btn-' + t);
          var mobileBtn = document.getElementById('mobile-tab-btn-' + t);
          var panel = document.getElementById('panel-' + t);
          if (btn) {
            btn.classList.toggle('is-active', isActive);
            btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
          }
          if (mobileBtn) {
            mobileBtn.classList.toggle('is-active', isActive);
            mobileBtn.setAttribute('aria-selected', isActive ? 'true' : 'false');
          }
          if (panel) {
            panel.classList.toggle('is-active', isActive);
          }
        }
        var fabLog = document.getElementById('mobile-fab-log');
        if (fabLog) {
          fabLog.classList.toggle('is-hidden', state.activeTab === 'assistant');
        }
        syncTablistRoving(document.querySelector('.main-tabs'));
        syncTablistRoving(document.querySelector('.mobile-bottom-nav'));
      }

      /* ---------- Offline Trip Clock & Auto-Open Current Day ---------- */
      function getLocalDateKey(d) {
        var y = d.getFullYear();
        var m = String(d.getMonth() + 1);
        if (m.length < 2) m = '0' + m;
        var day = String(d.getDate());
        if (day.length < 2) day = '0' + day;
        return y + '-' + m + '-' + day;
      }

      function getTripClockInfo() {
        var now = new Date();
        var todayMid = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        var startMid = new Date(2027, 2, 6);
        var msPerDay = 86400000;
        var diffDays = Math.round((todayMid.getTime() - startMid.getTime()) / msPerDay);

        if (diffDays < 0) {
          var daysLeft = Math.abs(diffDays);
          return {
            phase: 'before',
            daysLeft: daysLeft,
            todayDay: null,
            dateKey: getLocalDateKey(todayMid),
            label: daysLeft === 1 ? ' · Tomorrow: Takeoff!' : ' · ' + daysLeft + ' days to takeoff'
          };
        }
        if (diffDays <= 7) {
          var tripDay = diffDays + 1;
          var region = DAYS[tripDay - 1] ? DAYS[tripDay - 1].region : 'Goa & Lakshadweep';
          return {
            phase: 'during',
            daysLeft: 0,
            todayDay: tripDay,
            dateKey: getLocalDateKey(todayMid),
            label: ' · Today: Day ' + tripDay + ' (' + region + ')'
          };
        }
        return {
          phase: 'after',
          daysLeft: 0,
          todayDay: null,
          dateKey: getLocalDateKey(todayMid),
          label: ' · Trip Completed'
        };
      }

      function applyTripAutoOpenIfNeeded() {
        var info = getTripClockInfo();
        if (info.phase === 'during' && info.todayDay && state.lastAutoOpenedDate !== info.dateKey) {
          state.activeDay = info.todayDay;
          state.showAllDays = false;
          state.lastAutoOpenedDate = info.dateKey;
          saveState();
        }
      }

      function syncTripClockUI() {
        var info = getTripClockInfo();
        var cdEl = document.getElementById('trip-countdown-text');
        if (cdEl) cdEl.textContent = info.label;

        var jumpTodayBtn = document.getElementById('btn-jump-today');
        if (jumpTodayBtn) {
          if (info.phase === 'during' && info.todayDay) {
            jumpTodayBtn.textContent = 'Today · Day ' + info.todayDay;
            jumpTodayBtn.style.display = (state.showAllDays || state.activeDay !== info.todayDay) ? '' : 'none';
          } else {
            jumpTodayBtn.style.display = 'none';
          }
        }
      }

      function triggerDayEnterAnimation(dayNum) {
        var sec = document.getElementById('day-section-' + dayNum);
        if (!sec) return;
        sec.classList.remove('is-entering');
        void sec.offsetWidth;
        sec.classList.add('is-entering');
      }

      function syncProtocolUI() {
        var btn = document.getElementById('protocol-toggle');
        var body = document.getElementById('protocol-body');
        if (!btn || !body) return;
        btn.setAttribute('aria-expanded', state.protocolOpen ? 'true' : 'false');
        body.classList.toggle('is-open', state.protocolOpen);
        body.setAttribute('aria-hidden', state.protocolOpen ? 'false' : 'true');
      }

      function syncPackingUI() {
        var btn = document.getElementById('packing-toggle');
        var body = document.getElementById('packing-body');
        if (!btn || !body) return;
        btn.setAttribute('aria-expanded', state.packingOpen ? 'true' : 'false');
        body.classList.toggle('is-open', state.packingOpen);
        body.setAttribute('aria-hidden', state.packingOpen ? 'false' : 'true');
      }

      function stopMatchesSearch(s, d, qLower) {
        if (!qLower) return true;
        var haystack = [
          s.title || '',
          s.desc || '',
          (s.highlights || []).join(' '),
          s.slot || '',
          s.time || '',
          d.region || '',
          d.shortDate || '',
          'day ' + d.day,
          state.stopNotes[s.id] || ''
        ].join(' ').toLowerCase();
        return haystack.indexOf(qLower) !== -1;
      }

      function syncDayAndFilterUI(shouldScrollDayPill) {
        var qTrimmed = String(searchQuery || '').trim();
        var qLower = qTrimmed.toLowerCase();
        var isSearching = qLower.length > 0;

        var clearBtn = document.getElementById('btn-clear-search');
        if (clearBtn) clearBtn.classList.toggle('is-visible', isSearching);

        var pills = document.querySelectorAll('.day-pill');
        for (var i = 0; i < pills.length; i++) {
          var pDay = Number(pills[i].getAttribute('data-day'));
          var active = !isSearching && !state.showAllDays && pDay === state.activeDay;
          pills[i].classList.toggle('is-active', active);
          pills[i].setAttribute('aria-current', active ? 'page' : 'false');
          if (active && shouldScrollDayPill && pills[i].scrollIntoView) {
            pills[i].scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
          }
        }

        var allBtn = document.getElementById('btn-show-all-days');
        if (allBtn) {
          allBtn.classList.toggle('is-active', state.showAllDays && !isSearching);
          allBtn.setAttribute('aria-pressed', state.showAllDays ? 'true' : 'false');
          allBtn.textContent = state.showAllDays ? 'Showing All 8 Days' : 'Show All 8 Days';
        }

        var fBtns = document.querySelectorAll('.filter-btn');
        for (var f = 0; f < fBtns.length; f++) {
          var fId = fBtns[f].getAttribute('data-filter');
          fBtns[f].classList.toggle('is-active', fId === state.activeFilter);
        }

        var activeFilterObj = EXPERIENCE_FILTERS.find(function (x) { return x.id === state.activeFilter; });
        var filterLabel = activeFilterObj ? activeFilterObj.label : 'All Stops';

        var totalSearchMatches = 0;
        var matchingDayCount = 0;

        for (var dIdx = 0; dIdx < DAYS.length; dIdx++) {
          var d = DAYS[dIdx];
          var section = document.getElementById('day-section-' + d.day);
          if (!section) continue;

          var allDayStops = getStopsForDay(d.day);
          var visibleCount = 0;
          var visibleStopIds = [];
          for (var sIdx = 0; sIdx < allDayStops.length; sIdx++) {
            var s = allDayStops[sIdx];
            var card = section.querySelector('[data-stop-card="' + s.id + '"]');
            var matchesFilter = state.activeFilter === 'all' || s.tags.indexOf(state.activeFilter) !== -1;
            var matchesSearch = stopMatchesSearch(s, d, qLower);
            var matches = matchesFilter && matchesSearch;
            if (card) {
              card.classList.toggle('is-filtered-out', !matches);
            }
            if (matches) {
              visibleCount++;
              visibleStopIds.push(s.id);
            }
          }

          if (visibleCount > 0) {
            totalSearchMatches += visibleCount;
            matchingDayCount++;
          }

          for (var tIdx = 0; tIdx < allDayStops.length; tIdx++) {
            var stopId = allDayStops[tIdx].id;
            var connector = section.querySelector('[data-transit-after="' + stopId + '"]');
            if (!connector) continue;
            var pos = visibleStopIds.indexOf(stopId);
            var showConn = pos !== -1 && pos < visibleStopIds.length - 1;
            connector.classList.toggle('is-filtered-out', !showConn);
          }

          var isVisibleDay = isSearching
            ? visibleCount > 0
            : (state.showAllDays || d.day === state.activeDay);

          if (!isSearching && state.showAllDays && state.activeFilter !== 'all' && visibleCount === 0) {
            isVisibleDay = false;
          }
          section.classList.toggle('screen-hidden', !isVisibleDay);

          var emptyBox = section.querySelector('[data-day-empty="' + d.day + '"]');
          var emptyMsg = section.querySelector('[data-day-empty-msg="' + d.day + '"]');
          if (emptyBox) {
            var showEmpty = !isSearching && visibleCount === 0 && !state.showAllDays;
            emptyBox.classList.toggle('is-visible', showEmpty);
            if (showEmpty && emptyMsg) {
              var matchingDays = [];
              for (var md = 0; md < DAYS.length; md++) {
                var daySt = getStopsForDay(DAYS[md].day);
                var hasMatch = daySt.some(function (st) {
                  return st.tags.indexOf(state.activeFilter) !== -1;
                });
                if (hasMatch) matchingDays.push('Day ' + DAYS[md].day);
              }
              emptyMsg.textContent =
                'No "' + filterLabel + '" stops on Day ' + d.day +
                (matchingDays.length ? '. Found on ' + matchingDays.join(', ') + '.' : '.');
            }
          }
        }

        var statusBar = document.getElementById('search-status-bar');
        var statusText = document.getElementById('search-status-text');
        if (statusBar && statusText) {
          statusBar.classList.toggle('is-visible', isSearching);
          if (isSearching) {
            statusText.textContent = totalSearchMatches === 0
              ? 'No stops matching "' + qTrimmed + '" across all 8 days'
              : totalSearchMatches + ' ' + (totalSearchMatches === 1 ? 'stop' : 'stops') +
                ' across ' + matchingDayCount + ' ' + (matchingDayCount === 1 ? 'day' : 'days') +
                ' matching "' + qTrimmed + '"' +
                (state.activeFilter !== 'all' ? ' · Filter: ' + filterLabel : '');
          }
        }

        var globalEmpty = document.getElementById('search-empty-state');
        var globalEmptyText = document.getElementById('search-empty-text');
        if (globalEmpty) {
          var showGlobalEmpty = isSearching && totalSearchMatches === 0;
          globalEmpty.classList.toggle('is-visible', showGlobalEmpty);
          if (showGlobalEmpty && globalEmptyText) {
            globalEmptyText.textContent =
              'No stops match "' + qTrimmed + '"' +
              (state.activeFilter !== 'all' ? ' under "' + filterLabel + '"' : '') +
              ' across all 8 days.';
          }
        }

        syncJumpChecklistButton();
        syncFilterToggleLabel();
        syncAllUpNextCards();
        syncTripClockUI();
      }

      function syncFilterToggleLabel() {
        var btn = document.getElementById('btn-toggle-filters');
        var labelEl = document.getElementById('filter-drawer-toggle-label');
        if (!btn || !labelEl) return;
        var activeCount = 0;
        if (String(searchQuery || '').trim().length > 0) activeCount++;
        if (state.activeFilter && state.activeFilter !== 'all') activeCount++;
        if (state.showAllDays) activeCount++;
        btn.classList.toggle('has-active-filters', activeCount > 0);
        labelEl.textContent = activeCount > 0
          ? ('Search & Filter · ' + activeCount)
          : 'Search & Filter';
      }

      function renderUpNextCard(dayNum) {
        var cardEl = document.getElementById('up-next-card-' + dayNum);
        if (!cardEl) return;
        var isSearching = String(searchQuery || '').trim().length > 0;
        if (isSearching) {
          cardEl.style.display = 'none';
          return;
        }
        cardEl.style.display = '';

        var dayStops = getStopsForDay(dayNum);
        var nextStop = null;
        for (var i = 0; i < dayStops.length; i++) {
          if (!state.checkedStops[dayStops[i].id]) {
            nextStop = dayStops[i];
            break;
          }
        }

        if (!nextStop) {
          cardEl.classList.add('is-complete');
          var nextDayBtn = dayNum < 8
            ? '<button type="button" class="btn btn-teal" data-action="up-next-next-day" data-day="' + (dayNum + 1) + '">Continue to Day ' + (dayNum + 1) + '</button>'
            : '';
          cardEl.innerHTML =
            '<div class="up-next-copy">' +
              '<p class="up-next-kicker">Day ' + dayNum + ' Complete</p>' +
              '<h3 class="up-next-title">All ' + dayStops.length + ' stops checked off</h3>' +
              '<p class="up-next-hint">Everything planned for today is complete. Relax or log any final bills below.</p>' +
            '</div>' +
            (nextDayBtn ? '<div class="up-next-actions">' + nextDayBtn + '</div>' : '');
          return;
        }

        cardEl.classList.remove('is-complete');
        var primaryQuery = nextStop.isCustom
          ? (nextStop.mapQuery || nextStop.title)
          : ((nextStop.maps && nextStop.maps[0] && nextStop.maps[0].query) || nextStop.title);
        var hintText = (nextStop.highlights && nextStop.highlights[0]) ? nextStop.highlights[0] : nextStop.desc;
        cardEl.innerHTML =
          '<div class="up-next-copy">' +
            '<p class="up-next-kicker">' +
              '<span>Up Next</span>' +
              '<span aria-hidden="true">·</span>' +
              '<span>' + escapeHtml(nextStop.slot) + '</span>' +
              '<span aria-hidden="true">·</span>' +
              '<span class="tabular">' + escapeHtml(nextStop.time) + '</span>' +
            '</p>' +
            '<h3 class="up-next-title">' + escapeHtml(nextStop.title) + '</h3>' +
            '<p class="up-next-hint">' + escapeHtml(hintText) + '</p>' +
          '</div>' +
          '<div class="up-next-actions">' +
            '<a class="btn" href="' + escapeHtml(mapsUrl(primaryQuery)) + '" target="_blank" rel="noopener noreferrer">Navigate</a>' +
            '<button type="button" class="btn btn-teal" data-action="up-next-done" data-item-id="' + escapeHtml(nextStop.id) + '" data-day="' + dayNum + '">Mark Done</button>' +
          '</div>';
      }

      function syncAllUpNextCards() {
        for (var i = 0; i < DAYS.length; i++) {
          renderUpNextCard(DAYS[i].day);
        }
      }

      function syncJumpChecklistButton() {
        var btn = document.getElementById('btn-jump-checklist');
        if (!btn) return;
        var targetDay = DAYS[state.activeDay - 1] || DAYS[0];
        var done = 0;
        for (var i = 0; i < targetDay.checklist.length; i++) {
          if (state.checkedDayItems[targetDay.checklist[i].id]) done++;
        }
        btn.textContent = 'Day ' + targetDay.day + ' Checklist (' + done + '/' + targetDay.checklist.length + ')';
      }

      function syncAllCheckboxesUI() {
        var totalStops = 0;
        var totalStopsDone = 0;

        for (var i = 0; i < DAYS.length; i++) {
          var d = DAYS[i];
          var dayStops = getStopsForDay(d.day);
          var dayStopsDone = 0;
          for (var j = 0; j < dayStops.length; j++) {
            var s = dayStops[j];
            totalStops++;
            var checked = Boolean(state.checkedStops[s.id]);
            if (checked) {
              dayStopsDone++;
              totalStopsDone++;
            }
            var card = document.querySelector('[data-stop-card="' + s.id + '"]');
            if (card) {
              card.classList.toggle('is-done', checked);
              var cb = card.querySelector('input[type="checkbox"]');
              if (cb) cb.checked = checked;
            }
          }
          var dayStopsEl = document.querySelector('[data-day-stops-done="' + d.day + '"]');
          if (dayStopsEl) dayStopsEl.textContent = dayStopsDone + '/' + dayStops.length;
          var dayStopsResetBtn = document.querySelector('[data-action="reset-day-stops"][data-day="' + d.day + '"]');
          if (dayStopsResetBtn) {
            dayStopsResetBtn.disabled = dayStopsDone === 0;
            if (dayStopsDone === 0) disarmResetButton(dayStopsResetBtn);
          }

          var dayCheckDone = 0;
          for (var c = 0; c < d.checklist.length; c++) {
            var ci = d.checklist[c];
            var ciChecked = Boolean(state.checkedDayItems[ci.id]);
            if (ciChecked) dayCheckDone++;
            var row = document.querySelector('[data-checklist-row="' + ci.id + '"]');
            if (row) {
              row.classList.toggle('is-done', ciChecked);
              var ccb = row.querySelector('input[type="checkbox"]');
              if (ccb) ccb.checked = ciChecked;
            }
          }
          var dayCheckEl = document.querySelector('[data-day-checklist-count="' + d.day + '"]');
          if (dayCheckEl) dayCheckEl.textContent = dayCheckDone + '/' + d.checklist.length + ' done';
          var dayResetBtn = document.querySelector('[data-action="reset-day-checklist"][data-day="' + d.day + '"]');
          if (dayResetBtn) {
            dayResetBtn.disabled = dayCheckDone === 0;
            if (dayCheckDone === 0) disarmResetButton(dayResetBtn);
          }

          var dayProgressFill = document.querySelector('[data-day-progress-fill="' + d.day + '"]');
          if (dayProgressFill) {
            var dayTotalItems = dayStops.length + d.checklist.length;
            var dayDoneItems = dayStopsDone + dayCheckDone;
            var dayRatio = dayTotalItems > 0 ? Math.min(1, Math.max(0, dayDoneItems / dayTotalItems)) : 0;
            dayProgressFill.style.transform = 'scaleX(' + dayRatio.toFixed(4) + ')';
          }
        }

        var tabItinCount = document.getElementById('tab-itinerary-count');
        if (tabItinCount) tabItinCount.textContent = totalStopsDone + '/' + totalStops;
        var mobileItinCount = document.getElementById('mobile-tab-itinerary-count');
        if (mobileItinCount) mobileItinCount.textContent = totalStopsDone + '/' + totalStops;
        syncAllUpNextCards();

        var masterDone = 0;
        for (var m = 0; m < MASTER_CHECKLIST.length; m++) {
          var mi = MASTER_CHECKLIST[m];
          var mChecked = Boolean(state.checkedMaster[mi.id]);
          if (mChecked) masterDone++;
          var mRow = document.querySelector('[data-master-row="' + mi.id + '"]');
          if (mRow) {
            mRow.classList.toggle('is-done', mChecked);
            var mcb = mRow.querySelector('input[type="checkbox"]');
            if (mcb) mcb.checked = mChecked;
          }
        }
        var masterProg = document.getElementById('master-checklist-progress');
        if (masterProg) masterProg.textContent = masterDone + '/' + MASTER_CHECKLIST.length + ' completed';
        var masterResetBtn = document.getElementById('btn-reset-master-checklist');
        if (masterResetBtn) {
          masterResetBtn.disabled = masterDone === 0;
          if (masterDone === 0) disarmResetButton(masterResetBtn);
        }

        var allPacking = getAllPackingItems();
        var packingDone = 0;
        for (var pk = 0; pk < allPacking.length; pk++) {
          var pki = allPacking[pk];
          var pkChecked = Boolean(state.checkedPacking[pki.id]);
          if (pkChecked) packingDone++;
          var pkRow = document.querySelector('[data-packing-row="' + pki.id + '"]');
          if (pkRow) {
            pkRow.classList.toggle('is-done', pkChecked);
            var pkcb = pkRow.querySelector('input[type="checkbox"]');
            if (pkcb) pkcb.checked = pkChecked;
          }
        }
        var packingCountEl = document.getElementById('packing-count-pill');
        if (packingCountEl) packingCountEl.textContent = packingDone + '/' + allPacking.length + ' packed';
        var packingBarEl = document.getElementById('packing-bar-fill');
        if (packingBarEl) {
          var pkRatio = allPacking.length > 0 ? Math.min(1, Math.max(0, packingDone / allPacking.length)) : 0;
          packingBarEl.style.transform = 'scaleX(' + pkRatio.toFixed(4) + ')';
        }
        var packingResetBtn = document.getElementById('btn-reset-packing');
        if (packingResetBtn) {
          packingResetBtn.disabled = packingDone === 0;
          if (packingDone === 0) disarmResetButton(packingResetBtn);
        }

        syncJumpChecklistButton();
      }

      function disarmResetButton(btn) {
        if (!btn) return;
        btn.classList.remove('is-confirming');
        btn.removeAttribute('data-confirm-armed');
        btn.textContent = btn.getAttribute('data-default-label') || 'Reset';
        if (btn._confirmTimer) {
          clearTimeout(btn._confirmTimer);
          btn._confirmTimer = null;
        }
      }

      function armOrRunReset(btn, onConfirm) {
        if (!btn || btn.disabled) return;
        if (btn.getAttribute('data-confirm-armed') === 'true') {
          disarmResetButton(btn);
          onConfirm();
          return;
        }
        btn.setAttribute('data-confirm-armed', 'true');
        btn.classList.add('is-confirming');
        btn.textContent = btn.getAttribute('data-confirm-label') || 'Confirm Reset?';
        if (btn._confirmTimer) clearTimeout(btn._confirmTimer);
        btn._confirmTimer = setTimeout(function () {
          disarmResetButton(btn);
        }, 4000);
      }

      function syncAtollTierUI() {
        var bBtn = document.getElementById('tier-btn-bangaram');
        var tBtn = document.getElementById('tier-btn-thinnakara');
        var isBangaram = state.atollTier === 'bangaram';
        if (bBtn) {
          bBtn.classList.toggle('is-active', isBangaram);
          bBtn.setAttribute('aria-checked', isBangaram ? 'true' : 'false');
        }
        if (tBtn) {
          tBtn.classList.toggle('is-active', !isBangaram);
          tBtn.setAttribute('aria-checked', !isBangaram ? 'true' : 'false');
        }

        var atollTitle = document.getElementById('rollup-atoll-title');
        var atollEst = document.getElementById('rollup-atoll-est');
        if (atollTitle) atollTitle.textContent = getAtollStayTitle();
        if (atollEst) atollEst.textContent = formatINR(getAtollStayEst());
      }

      function syncTotalsInPlace() {
        var items = getAllBudgetItems();
        var budgetCap = getBudgetCap();
        var estTotal = 0;
        var actualTotal = 0;
        var projectedTotal = 0;
        var loggedCount = 0;

        var dayEsts = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0, 8: 0 };
        var dayActuals = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0, 8: 0 };
        var dayLoggedCounts = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0, 8: 0 };

        var catTotals = { stays: 0, flights: 0, dining: 0, activities: 0, transit: 0 };

        var prepaidTotal = 0;
        var prepaidCount = 0;
        var goaUpiTotal = 0;
        var goaUpiCount = 0;
        var islandCashTotal = 0;
        var islandCashCount = 0;

        for (var i = 0; i < items.length; i++) {
          var item = items[i];
          var parsedActual = parseActualValue(state.actuals[item.id]);
          var activeCost = parsedActual !== null ? parsedActual : item.est;

          estTotal += item.est;
          projectedTotal += activeCost;

          var catId = getItemSpendCategory(item);
          if (catTotals[catId] !== undefined) {
            catTotals[catId] += activeCost;
          }

          if (parsedActual !== null) {
            actualTotal += parsedActual;
            loggedCount++;
          }

          if (item.day >= 1 && item.day <= 8) {
            dayEsts[item.day] += item.est;
            if (parsedActual !== null) {
              dayActuals[item.day] += parsedActual;
              dayLoggedCounts[item.day]++;
            }
          }

          var mode = getItemPaymentMode(item.id, item.day);
          if (mode === 'prepaid') {
            prepaidTotal += activeCost;
            if (activeCost > 0) prepaidCount++;
          } else if (mode === 'island_cash') {
            islandCashTotal += activeCost;
            if (activeCost > 0) islandCashCount++;
          } else {
            goaUpiTotal += activeCost;
            if (activeCost > 0) goaUpiCount++;
          }

          var activeCell = document.querySelector('[data-rollup-active="' + item.id + '"]');
          if (activeCell) {
            activeCell.textContent = formatINR(activeCost);
            activeCell.style.color = parsedActual !== null ? 'var(--teal-dark)' : 'var(--muted)';
            activeCell.style.fontWeight = parsedActual !== null ? '700' : '500';
          }

          var costInline = document.querySelector('[data-stop-cost-inline="' + item.id + '"]');
          if (costInline) {
            costInline.textContent = parsedActual !== null ? ('Logged ' + formatINR(parsedActual)) : ('Est. ' + formatINR(item.est));
            costInline.classList.toggle('has-actual', parsedActual !== null);
            syncStopNoteUI(item.id);
          }
        }

        /* Update per-day header Est, Actuals & Reset Amounts button */
        for (var dayNum = 1; dayNum <= 8; dayNum++) {
          var dEstEl = document.querySelector('[data-day-est="' + dayNum + '"]');
          if (dEstEl) dEstEl.textContent = formatINR(dayEsts[dayNum]);
          var dActEl = document.querySelector('[data-day-actual="' + dayNum + '"]');
          if (dActEl) dActEl.textContent = formatINR(dayActuals[dayNum]);
          var dAmtResetBtn = document.querySelector('[data-action="reset-day-amounts"][data-day="' + dayNum + '"]');
          if (dAmtResetBtn) {
            dAmtResetBtn.disabled = dayLoggedCounts[dayNum] === 0;
            if (dayLoggedCounts[dayNum] === 0) disarmResetButton(dAmtResetBtn);
          }
        }

        /* Update Primary KPI Cards & Tab Badge */
        var kpiEst = document.getElementById('kpi-estimated');
        var kpiEstSub = document.getElementById('kpi-estimated-sub');
        var kpiAct = document.getElementById('kpi-actual');
        var kpiActSub = document.getElementById('kpi-actual-sub');
        var kpiCapLabel = document.getElementById('kpi-cap-label');
        var kpiBuf = document.getElementById('kpi-buffer');
        var kpiBufSub = document.getElementById('kpi-buffer-sub');
        var barFill = document.getElementById('kpi-bar-fill');
        var tabBudgetBadge = document.getElementById('tab-budget-badge');
        var mobileBudgetBadge = document.getElementById('mobile-tab-budget-badge');

        var buffer = budgetCap - projectedTotal;
        var isOver = buffer < 0;

        var capBadgeText = formatCapBadge(budgetCap);
        if (tabBudgetBadge) tabBudgetBadge.textContent = capBadgeText;
        if (mobileBudgetBadge) mobileBudgetBadge.textContent = capBadgeText.replace(' Cap', '');
        if (kpiCapLabel) kpiCapLabel.textContent = 'Remaining Buffer';

        if (kpiEst) kpiEst.textContent = formatINR(estTotal);
        if (kpiEstSub) {
          kpiEstSub.textContent = state.atollTier === 'bangaram'
            ? 'With Bangaram Cottage (₹36,000)'
            : 'With Thinnakara Tent (₹24,000)';
        }
        if (kpiAct) kpiAct.textContent = formatINR(actualTotal);
        if (kpiActSub) kpiActSub.textContent = loggedCount + ' of ' + items.length + ' items logged';

        if (kpiBuf) {
          kpiBuf.textContent = formatINR(buffer);
          kpiBuf.classList.toggle('is-teal', !isOver);
          kpiBuf.classList.toggle('is-danger', isOver);
        }
        if (kpiBufSub) {
          kpiBufSub.textContent = isOver
            ? formatINR(Math.abs(buffer)) + ' over ' + formatINR(budgetCap) + ' cap'
            : (loggedCount > 0
              ? 'Of ' + formatINR(budgetCap) + ' cap · ' + formatINR(projectedTotal) + ' projected'
              : 'Of ' + formatINR(budgetCap) + ' trip cap');
        }
        if (barFill) {
          var pct = Math.min(100, Math.max(0, Math.round((projectedTotal / budgetCap) * 100)));
          barFill.style.width = pct + '%';
          barFill.classList.toggle('is-over', isOver);
        }

        /* Update 5-Category Spend Breakdown */
        for (var ci = 0; ci < SPEND_CATEGORIES.length; ci++) {
          var cId = SPEND_CATEGORIES[ci].id;
          var cVal = catTotals[cId] || 0;
          var cRatio = projectedTotal > 0 ? Math.min(1, Math.max(0, cVal / projectedTotal)) : 0;
          var cPct = Math.round(cRatio * 100);
          var cAmtEl = document.querySelector('[data-cat-amount="' + cId + '"]');
          var cPctEl = document.querySelector('[data-cat-pct="' + cId + '"]');
          var cFillEl = document.querySelector('[data-cat-fill="' + cId + '"]');
          if (cAmtEl) cAmtEl.textContent = formatINR(cVal);
          if (cPctEl) cPctEl.textContent = cPct + '%';
          if (cFillEl) cFillEl.style.transform = 'scaleX(' + cRatio.toFixed(4) + ')';
        }

        /* Update Cash to Carry vs. Pre-Paid Split */
        var cashBufNum = parseActualValue(state.islandCashBuffer) || 0;
        var elPre = document.getElementById('cash-prepaid-total');
        var elPreSub = document.getElementById('cash-prepaid-sub');
        var elGoa = document.getElementById('cash-goa-total');
        var elGoaSub = document.getElementById('cash-goa-sub');
        var elIsl = document.getElementById('cash-island-total');
        var elIslSub = document.getElementById('cash-island-sub');
        var elAtm = document.getElementById('cash-atm-recommend');

        if (elPre) elPre.textContent = formatINR(prepaidTotal);
        if (elPreSub) elPreSub.textContent = prepaidCount + ' items · Flights, stays & permits';
        if (elGoa) elGoa.textContent = formatINR(goaUpiTotal);
        if (elGoaSub) elGoaSub.textContent = goaUpiCount + ' items · UPI / cards accepted in Goa';
        if (elIsl) elIsl.textContent = formatINR(islandCashTotal);
        if (elIslSub) elIslSub.textContent = islandCashCount + ' items · Carry physical cash to Agatti';
        if (elAtm) elAtm.textContent = formatINR(islandCashTotal + cashBufNum);

        /* Update Reset All Amounts Button */
        var resetAllAmtBtn = document.getElementById('btn-reset-all-amounts');
        if (resetAllAmtBtn) {
          resetAllAmtBtn.disabled = loggedCount === 0;
          if (loggedCount === 0) disarmResetButton(resetAllAmtBtn);
        }

        /* Update Table Footer */
        var tEst = document.getElementById('tfoot-est');
        var tAct = document.getElementById('tfoot-actual');
        var tProj = document.getElementById('tfoot-active');
        if (tEst) tEst.textContent = formatINR(estTotal);
        if (tAct) tAct.textContent = formatINR(actualTotal);
        if (tProj) tProj.textContent = formatINR(projectedTotal);

        /* Render Daily Spend SVG Bar Chart */
        var chartEl = document.getElementById('daily-spend-chart-container');
        if (chartEl) {
          var chartBars = [];
          for (var cd = 1; cd <= DAYS.length; cd++) {
            var dStops = getStopsForDay(cd);
            var dEst = 0;
            var dAct = 0;
            for (var cs = 0; cs < dStops.length; cs++) {
              if (state.skippedStops && state.skippedStops[dStops[cs].id]) continue;
              dEst += Number(dStops[cs].est) || 0;
              var av = parseActualValue(state.actuals[dStops[cs].id]);
              if (av !== null) dAct += av;
            }
            chartBars.push({
              day: cd,
              label: 'D' + cd,
              region: cd <= 3 ? 'goa' : 'lakshadweep',
              estimated: dEst,
              actual: dAct
            });
          }
          chartEl.innerHTML = renderDailySpendChartSvg(chartBars);
        }

        /* Update Wallet Readiness Badge & Trip Readiness Card */
        var allWalletKeys = WALLET_FIELDS.concat(EMERGENCY_FIELDS);
        var filledWallet = allWalletKeys.filter(function (f) {
          return String((state.wallet && state.wallet[f.key]) || '').trim().length > 0;
        }).length;
        var walletBadge = document.getElementById('wallet-ready-badge');
        if (walletBadge) {
          walletBadge.textContent = filledWallet + '/' + allWalletKeys.length + ' ready';
        }

        var pnrKeys = ['pnr_del_gox', 'pnr_gox_agx', 'pnr_return'];
        var pnrCount = pnrKeys.filter(function (k) {
          return String((state.wallet && state.wallet[k]) || '').trim().length > 0;
        }).length;
        var permitSaved = String((state.wallet && state.wallet.permit_number) || '').trim().length > 0;
        var packList = getAllPackingItems();
        var packedCnt = packList.filter(function (p) { return Boolean(state.checkedPacking[p.id]); }).length;

        var rPnr = document.getElementById('readiness-pnrs-val');
        var rPnrBox = document.getElementById('readiness-pnrs-box');
        if (rPnr) rPnr.textContent = pnrCount + '/3';
        if (rPnrBox) rPnrBox.classList.toggle('is-ready', pnrCount === 3);

        var rPerm = document.getElementById('readiness-permit-val');
        var rPermBox = document.getElementById('readiness-permit-box');
        if (rPerm) rPerm.textContent = permitSaved ? 'Saved' : 'Pending';
        if (rPermBox) rPermBox.classList.toggle('is-ready', permitSaved);

        var rPack = document.getElementById('readiness-packing-val');
        var rPackBox = document.getElementById('readiness-packing-box');
        if (rPack) rPack.textContent = packedCnt + '/' + packList.length;
        if (rPackBox) rPackBox.classList.toggle('is-ready', packList.length > 0 && packedCnt === packList.length);

        var rCash = document.getElementById('readiness-cash-val');
        if (rCash) rCash.textContent = formatINR(islandCashTotal + cashBufNum);

        var heroCapEl = document.getElementById('hero-cap-display');
        if (heroCapEl) heroCapEl.textContent = formatINR(getBudgetCap());

        var chartCardEl = document.getElementById('daily-spend-chart-card');
        if (chartCardEl) chartCardEl.classList.toggle('is-hidden', actualTotal <= 0);

        /* Render clean read-friendly Booking Details list */
        var wSummaryEl = document.getElementById('wallet-summary-list');
        if (wSummaryEl) {
          var filledRows = allWalletKeys.filter(function (f) {
            return String((state.wallet && state.wallet[f.key]) || '').trim().length > 0;
          });
          if (!filledRows.length) {
            wSummaryEl.innerHTML = '<p class="wallet-summary-empty">No booking details yet — upload a ticket or permit above and we\'ll fill these automatically.</p>';
          } else {
            wSummaryEl.innerHTML = filledRows.map(function (f) {
              var v = String(state.wallet[f.key] || '').trim();
              var tel = f.isPhone ? sanitizePhoneForTel(v) : '';
              return (
                '<div class="wallet-summary-row">' +
                  '<div class="wallet-summary-copy">' +
                    '<span class="wallet-summary-label">' + escapeHtml(f.label) + '</span>' +
                    '<span class="wallet-summary-val tabular">' + escapeHtml(v) + '</span>' +
                  '</div>' +
                  '<div class="wallet-field-actions no-print">' +
                    (tel ? '<a class="btn btn-sm" href="tel:' + escapeHtml(tel) + '">Call</a>' : '') +
                    '<button type="button" class="wallet-copy-btn" data-action="copy-wallet" data-wallet-key="' + escapeHtml(f.key) + '">Copy</button>' +
                  '</div>' +
                '</div>'
              );
            }).join('');
          }
        }

        /* Compact 1-line Bookings readiness bar */
        var bReady = document.getElementById('bookings-readiness-line');
        if (bReady) {
          var todayIso = getLocalDateKey(new Date());
          var nextM = null;
          for (var mi = 0; mi < TRIP_CONFIG.milestones.length; mi++) {
            if (TRIP_CONFIG.milestones[mi].date >= todayIso) {
              nextM = TRIP_CONFIG.milestones[mi];
              break;
            }
          }
          var parts = [
            pnrCount + '/3 flight PNRs',
            permitSaved ? 'Permit saved' : 'Permit pending',
            packedCnt + '/' + packList.length + ' packed'
          ];
          if (nextM) parts.push('Next: ' + nextM.date + ' ' + nextM.label);
          bReady.textContent = parts.join(' · ');
        }

        /* Update sticky mobile daybar */
        var stickyLabel = document.getElementById('mobile-sticky-day-label');
        var stickyProg = document.getElementById('mobile-sticky-day-progress');
        var activeDayObj = DAYS[state.activeDay - 1];
        if (stickyLabel && activeDayObj) {
          stickyLabel.textContent = 'Day ' + activeDayObj.day + ' · ' + activeDayObj.shortDate + ' · ' + activeDayObj.region;
        }
        if (stickyProg && activeDayObj) {
          var dayStopsNow = getStopsForDay(activeDayObj.day);
          var doneNow = dayStopsNow.filter(function (st) { return Boolean(state.checkedStops[st.id]); }).length;
          stickyProg.textContent = doneNow + '/' + dayStopsNow.length + ' done';
        }
      }

      function syncStopNoteUI(stopId) {
        var val = (state.stopNotes[stopId] || '').trim();
        var hasNote = val.length > 0;
        var hasActual = parseActualValue(state.actuals[stopId]) !== null;
        var preview = document.querySelector('[data-stop-note-preview="' + stopId + '"]');
        var textEl = document.querySelector('[data-stop-note-text="' + stopId + '"]');
        var btn = document.querySelector('[data-note-btn="' + stopId + '"]');
        if (preview) preview.classList.toggle('has-note', hasNote);
        if (textEl) textEl.textContent = val;
        if (btn) {
          btn.classList.toggle('has-note', hasNote);
          btn.classList.toggle('has-content', hasNote || hasActual);
          btn.textContent = getStopDrawerButtonLabel(stopId);
        }
      }

      function syncAllInputsFromState() {
        var actualInputs = document.querySelectorAll('input[data-input="actual"]');
        for (var i = 0; i < actualInputs.length; i++) {
          var id = actualInputs[i].getAttribute('data-item-id');
          actualInputs[i].value = state.actuals[id] !== undefined ? String(state.actuals[id]) : '';
        }
        var walletInputs = document.querySelectorAll('input[data-input="wallet"]');
        for (var w = 0; w < walletInputs.length; w++) {
          var key = walletInputs[w].getAttribute('data-wallet-key');
          walletInputs[w].value = state.wallet[key] || '';
          syncPhoneLink(key, state.wallet[key] || '');
        }
        var bufInput = document.getElementById('island-cash-buffer');
        if (bufInput) {
          bufInput.value = state.islandCashBuffer !== undefined ? String(state.islandCashBuffer) : '';
        }
        var capInput = document.getElementById('budget-cap-input');
        if (capInput) {
          capInput.value = String(getBudgetCap());
        }
        var noteInputs = document.querySelectorAll('textarea[data-input="stop-note"]');
        for (var n = 0; n < noteInputs.length; n++) {
          var nid = noteInputs[n].getAttribute('data-item-id');
          noteInputs[n].value = state.stopNotes[nid] || '';
          syncStopNoteUI(nid);
        }
      }

      /* ---------- Export Actions ---------- */
      function exportCSV() {
        var items = getAllBudgetItems();
        var rows = [['Section', 'Scope', 'Item', 'Payment Mode', 'Estimated (INR)', 'Actual (INR)', 'Active Cost (INR)', 'Variance (Actual - Est)']];
        var estTotal = 0;
        var actTotal = 0;
        var projTotal = 0;

        for (var i = 0; i < items.length; i++) {
          var it = items[i];
          var act = parseActualValue(state.actuals[it.id]);
          var active = act !== null ? act : it.est;
          var variance = act !== null ? (act - it.est) : '';
          var mode = getItemPaymentMode(it.id, it.day);
          estTotal += it.est;
          if (act !== null) actTotal += act;
          projTotal += active;
          rows.push([
            it.group,
            it.scope,
            it.title + (it.isCustom ? ' (Custom)' : ''),
            PAYMENT_MODE_CSV_LABELS[mode] || mode,
            String(it.est),
            act !== null ? String(act) : '',
            String(active),
            variance !== '' ? String(variance) : ''
          ]);
        }
        var curCap = getBudgetCap();
        rows.push(['TOTAL', 'Budget Cap: ' + curCap, 'Grand Total', '', String(estTotal), String(actTotal), String(projTotal), String(curCap - projTotal) + ' remaining buffer']);

        var csv = rows.map(function (r) {
          return r.map(function (cell) {
            var s = String(cell == null ? '' : cell);
            if (/[",\n\r]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
            return s;
          }).join(',');
        }).join('\r\n');

        downloadFile(csv, 'astitva-irya-honeymoon-budget-2027.csv', 'text/csv;charset=utf-8;');
        showToast('Exported CSV expense sheet (including custom stops & payment modes).');
      }

      function copyBudgetSummary() {
        var items = getAllBudgetItems();
        var curCap = getBudgetCap();
        var estTotal = 0;
        var actTotal = 0;
        var projTotal = 0;
        var logged = 0;
        var prepaidTotal = 0;
        var goaUpiTotal = 0;
        var islandCashTotal = 0;

        for (var i = 0; i < items.length; i++) {
          var act = parseActualValue(state.actuals[items[i].id]);
          var active = act !== null ? act : items[i].est;
          estTotal += items[i].est;
          if (act !== null) {
            actTotal += act;
            logged++;
          }
          projTotal += active;
          var mode = getItemPaymentMode(items[i].id, items[i].day);
          if (mode === 'prepaid') prepaidTotal += active;
          else if (mode === 'island_cash') islandCashTotal += active;
          else goaUpiTotal += active;
        }

        var buffer = curCap - projTotal;
        var cashBuf = parseActualValue(state.islandCashBuffer) || 0;
        var lines = [
          'Astitva & Irya — Goa & Lakshadweep Honeymoon (Mar 6–13, 2027)',
          'Atoll Stay Tier: ' + getAtollStayTitle(),
          '----------------------------------------',
          'Budget Cap: ' + formatINR(curCap),
          'Estimated Total: ' + formatINR(estTotal),
          'Logged Actual Spend (' + logged + '/' + items.length + '): ' + formatINR(actTotal),
          'Active Projected Total: ' + formatINR(projTotal),
          'Remaining Buffer: ' + formatINR(buffer),
          '----------------------------------------',
          'Cash vs. Pre-Paid Split:',
          '• Already Paid Online (Pre-Paid): ' + formatINR(prepaidTotal),
          '• On-Trip UPI / Card (Goa): ' + formatINR(goaUpiTotal),
          '• Lakshadweep Cash Needed: ' + formatINR(islandCashTotal) + ' (+ ' + formatINR(cashBuf) + ' tips buffer = ' + formatINR(islandCashTotal + cashBuf) + ' to withdraw in Goa)',
          '----------------------------------------',
          'Key Wallet Details:'
        ];

        for (var w = 0; w < WALLET_FIELDS.length; w++) {
          var f = WALLET_FIELDS[w];
          if (state.wallet[f.key]) {
            lines.push('• ' + f.label + ': ' + state.wallet[f.key]);
          }
        }
        if (lines[lines.length - 1] === 'Key Wallet Details:') {
          lines.push('• (No PNRs or permits entered yet)');
        }

        copyToClipboard(lines.join('\n'), 'Budget & cash summary copied to clipboard.');
      }

      function downloadFile(content, filename, mimeType) {
        var blob = new Blob([content], { type: mimeType });
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(function () {
          URL.revokeObjectURL(url);
        }, 1000);
      }

      /* ---------- Universal Calendar Export (.ics & Google Calendar Quick-Add) ---------- */

      function buildCalendarEventsCatalog() {
        var w = state.wallet || {};
        var cashSnap = buildAiBudgetSnapshot();
        var cashLabel = formatINR(cashSnap.islandCashNeeded);

        function joinLines(arr) {
          return arr.filter(Boolean).join('\n');
        }

        var flights = [
          {
            id: 'flight-del-gox',
            group: 'flights',
            summary: 'Flight DEL -> GOX (Delhi IGI to Goa Mopa)',
            displayDate: 'Sat, Mar 6, 2027 · 08:30–11:15 IST',
            start: [2027, 3, 6, 8, 30],
            end: [2027, 3, 6, 11, 15],
            location: 'Indira Gandhi International Airport (DEL) -> Manohar International Airport (GOX)',
            alarms: ['-PT3H'],
            description: joinLines([
              'Leg 1 of Astitva & Irya Honeymoon (North Goa Days 1–3).',
              w.pnr_del_gox ? ('Booking PNR: ' + w.pnr_del_gox) : 'Booking PNR: Add in Booking Wallet & re-export to update.',
              w.goa_stay ? ('North Goa Stay: ' + w.goa_stay) : '',
              'Arrival note: Take prepaid Mopa cab with luggage straight to Assagao/Vagator stay first, then collect 3-day scooter.'
            ])
          },
          {
            id: 'flight-gox-agx',
            group: 'flights',
            summary: 'Flight GOX -> AGX · FLY91 IC 1702',
            displayDate: 'Tue, Mar 9, 2027 · 12:50–14:35 IST',
            start: [2027, 3, 9, 12, 50],
            end: [2027, 3, 9, 14, 35],
            location: 'Manohar International Airport (GOX) -> Agatti Airport (AGX)',
            alarms: ['-P1D', '-PT3H'],
            description: joinLines([
              'Leg 2: FLY91 IC 1702 ATR-72 direct flight to Lakshadweep.',
              w.pnr_gox_agx ? ('FLY91 PNR: ' + w.pnr_gox_agx) : 'FLY91 PNR: Add in Booking Wallet & re-export to update.',
              w.permit_number ? ('Lakshadweep Entry Permit: ' + w.permit_number) : 'Keep 2 printed copies of Lakshadweep Entry Permit handy.',
              'Strict ATR-72 baggage cap: 15 kg check-in + 7 kg cabin per passenger. Carry original physical Aadhaar/Passport/DL.'
            ])
          },
          {
            id: 'flight-agx-gox',
            group: 'flights',
            summary: 'Flight AGX -> GOX · FLY91 IC 1703',
            displayDate: 'Sat, Mar 13, 2027 · 14:55–17:05 IST',
            start: [2027, 3, 13, 14, 55],
            end: [2027, 3, 13, 17, 5],
            location: 'Agatti Airport (AGX) -> Manohar International Airport (GOX)',
            alarms: ['-P1D', '-PT330M'],
            description: joinLines([
              'Leg 3: FLY91 IC 1703 return to Goa Mopa (separate PNR from Delhi leg).',
              w.pnr_return ? ('Return PNRs: ' + w.pnr_return) : 'Return PNR: Add in Booking Wallet & re-export to update.',
              'Take 09:30 morning speedboat from Bangaram/Thinnakara to arrive at Agatti Airport by 12:30.',
              w.boat_coord ? ('Boat Coordinator: ' + w.boat_coord) : '',
              w.fly91_desk ? ('FLY91 Desk: ' + w.fly91_desk) : ''
            ])
          },
          {
            id: 'flight-gox-del',
            group: 'flights',
            summary: 'Flight GOX -> DEL · IndiGo 6E 2413',
            displayDate: 'Sat, Mar 13, 2027 · 22:00–00:25+1 IST',
            start: [2027, 3, 13, 22, 0],
            end: [2027, 3, 14, 0, 25],
            location: 'Manohar International Airport (GOX) -> Indira Gandhi International Airport (DEL)',
            alarms: ['-PT150M'],
            description: joinLines([
              'Leg 4: IndiGo 6E 2413 home to Delhi (4h 55m self-transfer buffer at Mopa after IC 1703 lands at 17:05).',
              w.pnr_return ? ('Return PNRs: ' + w.pnr_return) : 'Return PNR: Add in Booking Wallet & re-export to update.',
              'Collect bags from FLY91, enjoy terminal dinner at Mopa, and re-check in for Delhi.'
            ])
          }
        ];

        var deadlines = [
          {
            id: 'deadline-bookings-30d',
            group: 'deadlines',
            summary: 'Honeymoon 30-Day Check: SPORTS Bangaram, Agatti & Flights',
            displayDate: 'Sat, Feb 6, 2027 · 10:00 IST',
            start: [2027, 2, 6, 10, 0],
            end: [2027, 2, 6, 10, 30],
            location: 'Honeymoon Pocket Guide · Pre-Trip Checklist',
            alarms: ['-PT15M'],
            description: joinLines([
              '30 days before Goa & Lakshadweep departure:',
              '• Confirm 2N Bangaram/Thinnakara SPORTS booking & 2N Agatti full-board + scuba slot.',
              '• Verify all 4 flight PNRs (DEL->GOX, FLY91 IC 1702/1703, IndiGo 6E 2413) are saved in Booking Wallet.',
              '• Confirm North Goa boutique stay in Assagao/Vagator.'
            ])
          },
          {
            id: 'deadline-permit-14d',
            group: 'deadlines',
            summary: 'DEADLINE: Apply for Lakshadweep Entry Permit (>=14 Days Prior)',
            displayDate: 'Thu, Feb 18, 2027 · 10:00 IST',
            start: [2027, 2, 18, 10, 0],
            end: [2027, 2, 18, 10, 45],
            location: 'Lakshadweep ePermit / SPORTS Coordinator',
            alarms: ['-P2D', '-PT30M'],
            description: joinLines([
              'Mandatory Lakshadweep Entry Permit cutoff (set 16 days ahead for a 2-day safety buffer).',
              '• Permit MUST explicitly list all 3 islands: Agatti, Bangaram & Thinnakara.',
              '• Plan to carry 2 printed physical copies plus original Aadhaar/Passport.',
              w.permit_number ? ('Already saved in Wallet: ' + w.permit_number) : 'Scan the approved PDF/photo in Trip Assistant to auto-fill your Wallet.'
            ])
          },
          {
            id: 'deadline-atr72-weigh',
            group: 'deadlines',
            summary: 'ATR-72 Bag Weigh-In (15kg + 7kg) & Original ID Check',
            displayDate: 'Thu, Mar 4, 2027 · 19:00 IST',
            start: [2027, 3, 4, 19, 0],
            end: [2027, 3, 4, 19, 45],
            location: 'Home · Pre-Departure Packing',
            alarms: ['-PT30M'],
            description: joinLines([
              'Final packing audit 48 hours before departure:',
              '• Weigh bags strictly under FLY91 ATR-72 cap: <=15 kg check-in + <=7 kg cabin per passenger.',
              '• Pack original physical Aadhaar/Passport/DL (mandatory for Goa casinos & Agatti airport).',
              '• Pack 2 printed Lakshadweep Entry Permit copies, closed shoes for Goa casino, reef-safe sunscreen, 10L dry bag & power bank (cabin bag only).',
              w.permit_number ? ('Permit Number: ' + w.permit_number) : ''
            ])
          },
          {
            id: 'deadline-island-cash',
            group: 'deadlines',
            summary: 'Withdraw Lakshadweep Island Cash in Goa (' + cashLabel + ')',
            displayDate: 'Mon, Mar 8, 2027 · 16:00 IST',
            start: [2027, 3, 8, 16, 0],
            end: [2027, 3, 8, 16, 45],
            location: 'Panaji / North Goa ATM (Before Day 4 Flight)',
            alarms: ['-PT30M'],
            description: joinLines([
              'Day 3 Cash Readiness Check before flying to Agatti tomorrow morning:',
              '• Current planned Island Cash needed (including buffer): ' + cashLabel + '.',
              '• ATMs on Agatti are scarce and Bangaram/Thinnakara have no ATMs or reliable UPI.',
              '• Keep crisp ₹500 and ₹100 notes in a waterproof pouch for lagoon boats, scuba tips, and island transfers.'
            ])
          },
          {
            id: 'deadline-swell-check',
            group: 'deadlines',
            summary: '24-Hour Sea-Swell & Return Speedboat Check (Day 8 Protection)',
            displayDate: 'Fri, Mar 12, 2027 · 09:00 IST',
            start: [2027, 3, 12, 9, 0],
            end: [2027, 3, 12, 9, 30],
            location: 'Bangaram / Agatti Boat Coordinator',
            alarms: ['-PT15M'],
            description: joinLines([
              'Confirm Saturday Mar 13 lagoon swell and speedboat timing 24 hours before FLY91 IC 1703 (14:55):',
              '• If moderate chop is forecast, shift Saturday boat from 09:30 to the early 07:30–08:00 departure.',
              '• If a squall warning is issued, reposition to Agatti Island on Friday evening after sunset.',
              w.boat_coord ? ('Boat Coordinator: ' + w.boat_coord) : '',
              w.agatti_port ? ('Agatti Port / Resort Emergency: ' + w.agatti_port) : '',
              w.fly91_desk ? ('FLY91 Desk: ' + w.fly91_desk) : ''
            ])
          }
        ];

        var stays = [
          {
            id: 'stay-goa-checkin',
            group: 'stays',
            summary: 'Check-In: North Goa Stay (3 Nights)',
            displayDate: 'Sat, Mar 6, 2027 · 12:30–13:30 IST',
            start: [2027, 3, 6, 12, 30],
            end: [2027, 3, 6, 13, 30],
            location: w.goa_stay || 'Assagao / Vagator, North Goa',
            alarms: ['-PT30M'],
            description: joinLines([
              'Drop luggage from Mopa cab, check in for 3 nights (Mar 6–9), and collect 3-day scooter rental.',
              w.goa_stay ? ('Stay Details: ' + w.goa_stay) : ''
            ])
          },
          {
            id: 'stay-agatti-checkin',
            group: 'stays',
            summary: 'Check-In: Agatti Island Beachfront Stay (2 Nights)',
            displayDate: 'Tue, Mar 9, 2027 · 14:45–15:30 IST',
            start: [2027, 3, 9, 14, 45],
            end: [2027, 3, 9, 15, 30],
            location: 'Agatti Island, Lakshadweep',
            alarms: ['-PT15M'],
            description: joinLines([
              '10-minute island transfer from Agatti airstrip to beachfront stay (Mar 9–11).',
              'Note: Agatti is a dry island (no alcohol). Confirm Day 5 morning scuba slot with resort.',
              w.permit_number ? ('Entry Permit: ' + w.permit_number) : ''
            ])
          },
          {
            id: 'transfer-agatti-bangaram',
            group: 'stays',
            summary: 'Speedboat: Agatti -> Bangaram / Thinnakara (2 Nights)',
            displayDate: 'Thu, Mar 11, 2027 · 09:00–10:30 IST',
            start: [2027, 3, 11, 9, 0],
            end: [2027, 3, 11, 10, 30],
            location: 'Agatti Jetty -> Bangaram / Thinnakara Lagoon',
            alarms: ['-PT45M'],
            description: joinLines([
              'Scenic turquoise lagoon speedboat transfer to Bangaram / Thinnakara for 2 nights (Mar 11–13).',
              'Keep phones and permit copies inside the 10L dry bag during boat boarding.',
              w.boat_coord ? ('Boat Coordinator: ' + w.boat_coord) : ''
            ])
          },
          {
            id: 'transfer-bangaram-agx',
            group: 'stays',
            summary: 'Return Speedboat: Bangaram -> Agatti Airport (AGX)',
            displayDate: 'Sat, Mar 13, 2027 · 09:30–10:30 IST',
            start: [2027, 3, 13, 9, 30],
            end: [2027, 3, 13, 10, 30],
            location: 'Bangaram Jetty -> Agatti Airport (AGX)',
            alarms: ['-PT60M'],
            description: joinLines([
              '30–40 min speedboat + 10 min transfer to Agatti Airport terminal. Target arrival at AGX by 12:30 for 14:55 FLY91 IC 1703.',
              w.boat_coord ? ('Boat Coordinator: ' + w.boat_coord) : '',
              w.agatti_port ? ('Agatti Port / Emergency: ' + w.agatti_port) : ''
            ])
          }
        ];

        return {
          flights: flights,
          deadlines: deadlines,
          stays: stays
        };
      }

      function getSelectedCalendarEvents() {
        var catalog = buildCalendarEventsCatalog();
        var incFlights = (document.getElementById('cal-opt-flights') || { checked: true }).checked;
        var incDeadlines = (document.getElementById('cal-opt-deadlines') || { checked: true }).checked;
        var incStays = (document.getElementById('cal-opt-stays') || { checked: true }).checked;

        var list = [];
        if (incFlights) list = list.concat(catalog.flights);
        if (incDeadlines) list = list.concat(catalog.deadlines);
        if (incStays) list = list.concat(catalog.stays);

        list.sort(function (a, b) {
          var aTs = Date.UTC(a.start[0], a.start[1] - 1, a.start[2], a.start[3], a.start[4]);
          var bTs = Date.UTC(b.start[0], b.start[1] - 1, b.start[2], b.start[3], b.start[4]);
          return aTs - bTs;
        });
        return list;
      }


      function syncCalendarModalUI() {
        var w = state.wallet || {};
        var savedPnrCount = [w.pnr_del_gox, w.pnr_gox_agx, w.pnr_return].filter(function (v) {
          return String(v || '').trim().length > 0;
        }).length;
        var flightsSub = document.getElementById('cal-flights-sub');
        if (flightsSub) {
          flightsSub.textContent = savedPnrCount > 0
            ? ('DEL → GOX → AGX → GOX → DEL · includes ' + savedPnrCount + ' saved Wallet PNR' + (savedPnrCount === 1 ? '' : 's') + ' & pre-flight alerts.')
            : 'DEL → GOX → AGX → GOX → DEL with pre-flight alerts (add PNRs in Wallet anytime and re-export).';
        }

        var cashSnap = buildAiBudgetSnapshot();
        var deadlinesSub = document.getElementById('cal-deadlines-sub');
        if (deadlinesSub) {
          deadlinesSub.textContent = 'Feb 18 Entry Permit cutoff, Mar 4 ATR-72 weigh-in, Mar 8 Goa cash (' + formatINR(cashSnap.islandCashNeeded) + '), and Mar 12 sea-swell check.';
        }

        var selected = getSelectedCalendarEvents();
        var count = selected.length;
        var downloadBtn = document.getElementById('btn-download-ics');
        if (downloadBtn) {
          downloadBtn.disabled = count === 0;
          downloadBtn.textContent = count > 0 ? ('Download Calendar (' + count + ')') : 'Select at least 1 group';
        }

        var toggleLabel = document.getElementById('cal-preview-toggle-label');
        if (toggleLabel) {
          toggleLabel.textContent = 'Preview ' + count + ' event' + (count === 1 ? '' : 's') + ' & Google Calendar links';
        }

        var listEl = document.getElementById('cal-preview-list');
        if (listEl) {
          if (count === 0) {
            listEl.innerHTML = '<div class="cal-preview-row"><div class="cal-preview-meta">Select a group above to preview calendar events.</div></div>';
          } else {
            var html = '';
            for (var i = 0; i < selected.length; i++) {
              var ev = selected[i];
              html +=
                '<div class="cal-preview-row">' +
                  '<div class="cal-preview-copy">' +
                    '<div class="cal-preview-title">' + escapeHtml(ev.summary) + '</div>' +
                    '<div class="cal-preview-meta tabular">' + escapeHtml(ev.displayDate) + '</div>' +
                  '</div>' +
                  '<a class="cal-gcal-link" href="' + escapeHtml(buildGoogleCalendarUrl(ev)) + '" target="_blank" rel="noopener noreferrer" aria-label="Add ' + escapeHtml(ev.summary) + ' to Google Calendar">Google</a>' +
                '</div>';
            }
            listEl.innerHTML = html;
          }
        }
      }

      function setCalendarModalOpen(open) {
        var modal = document.getElementById('calendar-export-modal');
        if (!modal) return;
        if (open) {
          closeToolsPopover();
          syncCalendarModalUI();
          openManagedModal(modal);
        } else {
          closeManagedModal(modal);
        }
      }

      function exportTripCalendarIcs() {
        var selected = getSelectedCalendarEvents();
        if (selected.length === 0) {
          showToast('Select at least one calendar group first.');
          return;
        }
        var icsText = buildIcsCalendarText(selected);
        downloadFile(icsText, 'Goa-Lakshadweep-Honeymoon-2027.ics', 'text/calendar;charset=utf-8');
        setCalendarModalOpen(false);
        showToast('Exported ' + selected.length + ' trip events (.ics) for Apple & Google Calendar.');
      }

      /* ---------- Trip Assistant (Zero-Cost Gemini Backend) ---------- */
      var aiReceiptData = null;
      var aiPendingExpense = null;
      var aiWalletDocData = null;
      var aiPendingWalletScan = null;
      var aiConciergeSuggestions = [];
      var aiRecapStyle = 'journal';
      var aiLastRecapText = '';
      var aiBusy = { expense: false, walletScan: false, concierge: false, recap: false };

      function setAiStatus(elId, msg, isError) {
        var el = document.getElementById(elId);
        if (!el) return;
        el.textContent = msg || '';
        el.classList.toggle('is-error', Boolean(isError));
      }

      function syncAiOfflineControls() {
        var isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
        var banner = document.getElementById('ai-offline-banner');
        if (banner) banner.classList.toggle('is-visible', isOffline);

        var tabBadge = document.getElementById('tab-assistant-status');
        if (tabBadge) tabBadge.textContent = isOffline ? 'Offline' : 'AI';

        var controls = document.querySelectorAll('[data-ai-submit]');
        for (var i = 0; i < controls.length; i++) {
          var btn = controls[i];
          var isBtnBusy =
            (btn.id === 'btn-ai-expense' && aiBusy.expense) ||
            (btn.id === 'btn-ai-wallet-scan' && aiBusy.walletScan) ||
            ((btn.id === 'btn-ai-concierge' || btn.getAttribute('data-action') === 'ai-quick-prompt') && aiBusy.concierge) ||
            (btn.id === 'btn-ai-recap' && aiBusy.recap);
          btn.disabled = isOffline || isBtnBusy;
        }
      }

      function clearAiReceipt() {
        aiReceiptData = null;
        var input = document.getElementById('ai-receipt-input');
        if (input) input.value = '';
        var meta = document.getElementById('ai-receipt-meta');
        if (meta) meta.classList.remove('is-visible');
        var thumb = document.getElementById('ai-receipt-thumb');
        if (thumb) thumb.removeAttribute('src');
        var nameEl = document.getElementById('ai-receipt-name');
        if (nameEl) nameEl.textContent = '';
      }

      function compressReceiptImage(file) {
        if (!file) return;
        var allowed = ['image/jpeg', 'image/png', 'image/webp'];
        if (allowed.indexOf(file.type) === -1) {
          clearAiReceipt();
          setAiStatus('ai-expense-status', 'Please attach a JPG, PNG, or WebP receipt photo.', true);
          return;
        }
        setAiStatus('ai-expense-status', 'Preparing receipt photo…', false);

        var reader = new FileReader();
        reader.onload = function (ev) {
          var srcDataUrl = ev && ev.target ? ev.target.result : '';
          if (typeof srcDataUrl !== 'string' || !srcDataUrl) {
            clearAiReceipt();
            setAiStatus('ai-expense-status', 'Could not read that photo. Please try again.', true);
            return;
          }
          var img = new Image();
          img.onload = function () {
            try {
              var maxDim = 1280;
              var w = img.naturalWidth || img.width || 1;
              var h = img.naturalHeight || img.height || 1;
              var scale = Math.min(1, maxDim / Math.max(w, h));
              var outW = Math.max(1, Math.round(w * scale));
              var outH = Math.max(1, Math.round(h * scale));

              var canvas = document.createElement('canvas');
              canvas.width = outW;
              canvas.height = outH;
              var ctx = canvas.getContext('2d');
              if (!ctx) throw new Error('Canvas unavailable');
              ctx.fillStyle = '#ffffff';
              ctx.fillRect(0, 0, outW, outH);
              ctx.drawImage(img, 0, 0, outW, outH);

              var compressedUrl = canvas.toDataURL('image/jpeg', 0.82);
              var commaIdx = compressedUrl.indexOf(',');
              var base64 = commaIdx !== -1 ? compressedUrl.slice(commaIdx + 1) : '';
              if (!base64 || base64.length > 3500000) {
                clearAiReceipt();
                setAiStatus('ai-expense-status', 'Receipt image is still too large. Please crop or pick a smaller photo.', true);
                return;
              }

              aiReceiptData = {
                mimeType: 'image/jpeg',
                data: base64,
                name: String(file.name || 'Receipt photo').slice(0, 48),
                previewUrl: compressedUrl
              };

              var thumb = document.getElementById('ai-receipt-thumb');
              var nameEl = document.getElementById('ai-receipt-name');
              var meta = document.getElementById('ai-receipt-meta');
              if (thumb) thumb.src = compressedUrl;
              if (nameEl) nameEl.textContent = aiReceiptData.name;
              if (meta) meta.classList.add('is-visible');
              setAiStatus('ai-expense-status', 'Receipt ready. Tap "Scan & Extract" to read the bill.', false);
            } catch (_) {
              clearAiReceipt();
              setAiStatus('ai-expense-status', 'Could not compress that image. Try a standard JPG or PNG photo.', true);
            }
          };
          img.onerror = function () {
            clearAiReceipt();
            setAiStatus('ai-expense-status', 'Could not decode that photo. Please choose another image.', true);
          };
          img.src = srcDataUrl;
        };
        reader.onerror = function () {
          clearAiReceipt();
          setAiStatus('ai-expense-status', 'Could not read that file. Please try again.', true);
        };
        reader.readAsDataURL(file);
      }

      function buildAiBudgetSnapshot() {
        var items = getAllBudgetItems();
        var cap = getBudgetCap();
        var estTotal = 0;
        var actualLogged = 0;
        var projectedTotal = 0;
        var islandCashBase = 0;

        for (var i = 0; i < items.length; i++) {
          var item = items[i];
          var actualVal = parseActualValue(state.actuals[item.id]);
          var activeAmt = actualVal !== null ? actualVal : item.est;
          estTotal += item.est;
          if (actualVal !== null) actualLogged += actualVal;
          projectedTotal += activeAmt;
          if (getItemPaymentMode(item.id, item.day) === 'island_cash') {
            islandCashBase += activeAmt;
          }
        }
        var cashBuf = parseActualValue(state.islandCashBuffer);
        return {
          budgetCap: cap,
          estimatedTotal: estTotal,
          actualLogged: actualLogged,
          projectedTotal: projectedTotal,
          remainingBuffer: cap - projectedTotal,
          islandCashNeeded: islandCashBase + (cashBuf !== null ? cashBuf : 0)
        };
      }

      function buildAiTripContext(scopeFilter) {
        /* Privacy rule: state.wallet (PNRs, permit numbers, emergency contacts) is intentionally omitted */
        var budget = buildAiBudgetSnapshot();
        var completedStops = [];
        var remainingStops = [];
        var notes = [];
        var customStopsSummary = [];
        var minDay = scopeFilter === 'lakshadweep' ? 4 : 1;
        var maxDay = scopeFilter === 'goa' ? 3 : 8;

        for (var dIdx = 0; dIdx < DAYS.length; dIdx++) {
          var d = DAYS[dIdx];
          if (d.day < minDay || d.day > maxDay) continue;
          var dayStops = getStopsForDay(d.day);
          for (var sIdx = 0; sIdx < dayStops.length; sIdx++) {
            var s = dayStops[sIdx];
            var actualVal = parseActualValue(state.actuals[s.id]);
            var stopSummary = 'Day ' + d.day + ' (' + s.slot + '): ' + s.title + (actualVal !== null ? ' [Actual ₹' + actualVal + ']' : '');
            if (state.checkedStops[s.id]) {
              completedStops.push(stopSummary);
            } else {
              remainingStops.push(stopSummary);
            }
            if (state.stopNotes && state.stopNotes[s.id]) {
              notes.push('Day ' + d.day + ' ' + s.title + ': ' + state.stopNotes[s.id]);
            }
            if (s.isCustom) {
              customStopsSummary.push('Day ' + d.day + ': ' + s.title + ' (' + s.slot + ')');
            }
          }
        }

        var allPack = getAllPackingItems();
        var packedCount = 0;
        for (var p = 0; p < allPack.length; p++) {
          if (state.checkedPacking[allPack[p].id]) packedCount++;
        }

        return {
          activeDay: state.activeDay,
          todayPhase: getTripClockInfo().label.replace(/^\s*·\s*/, ''),
          atollTier: state.atollTier,
          budgetCap: budget.budgetCap,
          estimatedTotal: budget.estimatedTotal,
          actualLogged: budget.actualLogged,
          projectedTotal: budget.projectedTotal,
          remainingBuffer: budget.remainingBuffer,
          islandCashNeeded: budget.islandCashNeeded,
          goaWeather: liveWeather.goa
            ? ('North Goa ' + liveWeather.goa.temp + '°C, wind ' + liveWeather.goa.wind + ' km/h')
            : CLIMATE_MODES.goa,
          agattiWeather: liveWeather.agatti
            ? ('Agatti ' + liveWeather.agatti.temp + '°C, wind ' + liveWeather.agatti.wind + ' km/h')
            : CLIMATE_MODES.agatti,
          completedStops: completedStops.slice(0, 40),
          remainingStops: remainingStops.slice(0, 40),
          notes: notes.slice(0, 25),
          customStops: customStopsSummary.slice(0, 20),
          packingSummary: packedCount + '/' + allPack.length + ' ATR-72 packing items checked'
        };
      }

      function postAiEndpoint(payload) {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          return Promise.reject(new Error('You are currently offline. Trip Assistant will resume as soon as you reconnect.'));
        }
        return fetch('./api/ai', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        }).then(function (res) {
          return res.text().then(function (txt) {
            var data = null;
            try {
              data = txt ? JSON.parse(txt) : null;
            } catch (_) {
              data = null;
            }
            if (!res.ok) {
              var errMsg = (data && data.error)
                ? String(data.error)
                : ((res.status === 404 || res.status === 405)
                  ? 'Auto-extraction is not available on this host yet. Files stay saved offline and you can edit details anytime.'
                  : 'Trip Assistant could not complete that request right now (HTTP ' + res.status + ').');
              throw new Error(errMsg);
            }
            return data || {};
          });
        });
      }

      function syncExpenseTargetFields() {
        var targetSel = document.getElementById('ai-rev-target');
        var dayWrap = document.getElementById('ai-rev-day-wrap');
        var titleWrap = document.getElementById('ai-rev-title-wrap');
        if (!targetSel) return;
        var isNew = targetSel.value === '__new__';
        if (dayWrap) dayWrap.style.display = isNew ? '' : 'none';
        if (titleWrap) titleWrap.style.display = isNew ? '' : 'none';
      }

      function populateExpenseReviewCard(expense) {
        var reviewCard = document.getElementById('ai-expense-review');
        var confEl = document.getElementById('ai-expense-confidence');
        var amountEl = document.getElementById('ai-rev-amount');
        var payEl = document.getElementById('ai-rev-paymode');
        var targetSel = document.getElementById('ai-rev-target');
        var daySel = document.getElementById('ai-rev-day');
        var titleEl = document.getElementById('ai-rev-title');
        var noteEl = document.getElementById('ai-rev-note');
        if (!reviewCard || !targetSel || !daySel) return;

        var items = getAllBudgetItems();
        var targetHtml = '<option value="__new__">+ Add as New Custom Stop</option>';
        targetHtml += '<optgroup label="Fixed Accommodation">';
        for (var i = 0; i < items.length; i++) {
          if (items[i].day === 0) {
            targetHtml += '<option value="' + escapeHtml(items[i].id) + '">' + escapeHtml(items[i].title) + '</option>';
          }
        }
        targetHtml += '</optgroup>';

        for (var dIdx = 0; dIdx < DAYS.length; dIdx++) {
          var d = DAYS[dIdx];
          targetHtml += '<optgroup label="Day ' + d.day + ' · ' + escapeHtml(d.shortDate) + '">';
          for (var j = 0; j < items.length; j++) {
            if (items[j].day === d.day) {
              targetHtml += '<option value="' + escapeHtml(items[j].id) + '">Day ' + d.day + ' · ' + escapeHtml(items[j].title) + '</option>';
            }
          }
          targetHtml += '</optgroup>';
        }
        targetSel.innerHTML = targetHtml;

        var dayHtml = '';
        for (var k = 0; k < DAYS.length; k++) {
          dayHtml += '<option value="' + DAYS[k].day + '">Day ' + DAYS[k].day + ' · ' + escapeHtml(DAYS[k].shortDate) + ' (' + escapeHtml(DAYS[k].region) + ')</option>';
        }
        daySel.innerHTML = dayHtml;

        var matchedId = expense.matchedItemId || '';
        var hasMatch = false;
        if (matchedId) {
          for (var m = 0; m < items.length; m++) {
            if (items[m].id === matchedId) {
              hasMatch = true;
              break;
            }
          }
        }

        if (confEl) confEl.textContent = expense.confidenceNote || 'Review the details below before applying to your budget.';
        if (amountEl) amountEl.value = String(Math.max(0, Math.round(Number(expense.amount) || 0)));
        if (payEl) payEl.value = PAYMENT_MODE_ORDER.indexOf(expense.paymentMode) !== -1 ? expense.paymentMode : 'goa_upi';
        targetSel.value = hasMatch ? matchedId : '__new__';
        var sugDay = Number(expense.suggestedDay);
        daySel.value = String(sugDay >= 1 && sugDay <= 8 ? sugDay : state.activeDay);
        if (titleEl) titleEl.value = expense.title || 'Honeymoon Expense';
        if (noteEl) noteEl.value = expense.note || '';

        syncExpenseTargetFields();
        reviewCard.classList.add('is-visible');
      }

      function runAiExpenseScan() {
        if (aiBusy.expense) return;
        var noteInput = document.getElementById('ai-expense-note');
        var noteText = noteInput ? noteInput.value.trim() : '';
        if (!noteText && !aiReceiptData) {
          setAiStatus('ai-expense-status', 'Type an expense note or attach a receipt photo first.', true);
          if (noteInput) noteInput.focus();
          return;
        }

        var btn = document.getElementById('btn-ai-expense');
        aiBusy.expense = true;
        if (btn) btn.textContent = 'Scanning…';
        syncAiOfflineControls();
        setAiStatus('ai-expense-status', aiReceiptData ? 'Reading receipt photo with Gemini…' : 'Extracting expense details…', false);

        var catalog = getAllBudgetItems().map(function (it) {
          return { id: it.id, day: it.day, title: it.title, est: it.est };
        });

        var payload = {
          mode: 'expense',
          note: noteText,
          activeDay: state.activeDay,
          catalog: catalog
        };
        if (aiReceiptData) {
          payload.image = {
            mimeType: aiReceiptData.mimeType,
            data: aiReceiptData.data
          };
        }

        postAiEndpoint(payload)
          .then(function (data) {
            if (!data || !data.expense) {
              throw new Error('Could not parse expense details from the response.');
            }
            aiPendingExpense = data.expense;
            populateExpenseReviewCard(data.expense);
            setAiStatus('ai-expense-status', 'Expense extracted — review below and tap "Apply to Budget".', false);
          })
          .catch(function (err) {
            setAiStatus('ai-expense-status', (err && err.message) ? err.message : 'Expense scan failed. Please try again.', true);
          })
          .finally(function () {
            aiBusy.expense = false;
            if (btn) btn.textContent = 'Scan & Extract';
            syncAiOfflineControls();
          });
      }

      function applyExtractedExpense() {
        var amountEl = document.getElementById('ai-rev-amount');
        var payEl = document.getElementById('ai-rev-paymode');
        var targetSel = document.getElementById('ai-rev-target');
        var daySel = document.getElementById('ai-rev-day');
        var titleEl = document.getElementById('ai-rev-title');
        var noteEl = document.getElementById('ai-rev-note');
        if (!amountEl || !payEl || !targetSel) return;

        var cleanAmt = String(amountEl.value || '').replace(/[^0-9]/g, '');
        if (cleanAmt === '') {
          setAiStatus('ai-expense-status', 'Enter a valid amount in ₹ before applying.', true);
          amountEl.focus();
          return;
        }
        var amountNum = parseInt(cleanAmt, 10);
        if (!isFinite(amountNum) || amountNum < 0) {
          setAiStatus('ai-expense-status', 'Enter a valid whole rupee amount.', true);
          amountEl.focus();
          return;
        }

        var payMode = PAYMENT_MODE_ORDER.indexOf(payEl.value) !== -1 ? payEl.value : 'goa_upi';
        var targetVal = targetSel.value || '__new__';
        var noteText = noteEl ? noteEl.value.trim().slice(0, 400) : '';

        captureUndoSnapshot('logged AI expense');

        if (targetVal === '__new__') {
          var dayNum = Number(daySel ? daySel.value : state.activeDay);
          if (!(dayNum >= 1 && dayNum <= 8)) dayNum = state.activeDay;
          var titleText = titleEl ? titleEl.value.trim() : '';
          if (!titleText) {
            setAiStatus('ai-expense-status', 'Enter a stop or vendor name for the new custom stop.', true);
            if (titleEl) titleEl.focus();
            return;
          }

          var newStop = sanitizeCustomStop({
            id: 'cs_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 5),
            day: dayNum,
            slot: (aiPendingExpense && aiPendingExpense.slot) || 'Afternoon',
            time: 'Flexible',
            title: titleText,
            desc: noteText ? ('Logged via Trip Assistant · ' + noteText) : ('Expense logged via Trip Assistant on Day ' + dayNum + '.'),
            highlights: noteText ? [noteText.slice(0, 60)] : ['Logged via Trip Assistant'],
            mapQuery: titleText + (dayNum <= 3 ? ' North Goa' : ' Lakshadweep'),
            est: amountNum,
            tags: [(aiPendingExpense && aiPendingExpense.tag) || 'cafes']
          });

          if (!newStop) return;
          state.customStops.push(newStop);
          state.actuals[newStop.id] = String(amountNum);
          state.paymentModes[newStop.id] = payMode;
          if (noteText) state.stopNotes[newStop.id] = noteText;
          saveState();

          renderDayStopsFlow(dayNum);
          renderBudgetRollupTable();
          syncAtollTierUI();
          syncAllCheckboxesUI();
          syncDayAndFilterUI(false);
          syncTotalsInPlace();
          showToast('Logged ' + formatINR(amountNum) + ' as "' + newStop.title + '" on Day ' + dayNum + '.', { undoable: true });
        } else {
          state.actuals[targetVal] = String(amountNum);
          state.paymentModes[targetVal] = payMode;
          if (noteText) {
            var existingNote = state.stopNotes[targetVal] ? (state.stopNotes[targetVal] + ' · ') : '';
            state.stopNotes[targetVal] = (existingNote + noteText).slice(0, 400);
          }
          saveState();
          refreshEntireUIFromState(false);

          var matchedLabel = targetSel.options[targetSel.selectedIndex]
            ? targetSel.options[targetSel.selectedIndex].textContent
            : 'selected stop';
          showToast('Logged ' + formatINR(amountNum) + ' to ' + matchedLabel + '.', { undoable: true });
        }

        aiPendingExpense = null;
        var reviewCard = document.getElementById('ai-expense-review');
        if (reviewCard) reviewCard.classList.remove('is-visible');
        var noteInput = document.getElementById('ai-expense-note');
        if (noteInput) noteInput.value = '';
        clearAiReceipt();
        setAiStatus('ai-expense-status', 'Saved to your trip budget.', false);
      }

      /* ---------- Ticket, Hotel & Permit Scanner (Booking Wallet) ---------- */
      function getWalletFieldMeta(key) {
        for (var i = 0; i < WALLET_FIELDS.length; i++) {
          if (WALLET_FIELDS[i].key === key) return WALLET_FIELDS[i];
        }
        for (var j = 0; j < EMERGENCY_FIELDS.length; j++) {
          if (EMERGENCY_FIELDS[j].key === key) return EMERGENCY_FIELDS[j];
        }
        return null;
      }

      function getMasterChecklistLabel(id) {
        for (var i = 0; i < MASTER_CHECKLIST.length; i++) {
          if (MASTER_CHECKLIST[i].id === id) return MASTER_CHECKLIST[i].text;
        }
        return '';
      }

      function openWalletScannerView() {
        state.activeTab = 'assistant';
        saveState();
        syncTabsUI();
        var card = document.getElementById('ai-wallet-scanner-card');
        if (card) {
          card.scrollIntoView({ behavior: 'smooth', block: 'start' });
          card.classList.remove('is-highlighted');
          void card.offsetWidth;
          card.classList.add('is-highlighted');
          if (card._hlTimer) clearTimeout(card._hlTimer);
          card._hlTimer = setTimeout(function () {
            card.classList.remove('is-highlighted');
          }, 1600);
        }
      }

      function jumpToBookingWallet() {
        state.activeTab = 'logistics';
        saveState();
        syncTabsUI();
        var walletCard = document.getElementById('wallet-section-card');
        if (walletCard) {
          walletCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      }

      function clearAiWalletDoc() {
        aiWalletDocData = null;
        var input = document.getElementById('ai-wallet-doc-input');
        if (input) input.value = '';
        var meta = document.getElementById('ai-wallet-doc-meta');
        if (meta) meta.classList.remove('is-visible');
        var thumb = document.getElementById('ai-wallet-doc-thumb');
        if (thumb) {
          thumb.removeAttribute('src');
          thumb.style.display = 'none';
        }
        var pdfIcon = document.getElementById('ai-wallet-pdf-icon');
        if (pdfIcon) pdfIcon.classList.remove('is-visible');
        var nameEl = document.getElementById('ai-wallet-doc-name');
        if (nameEl) nameEl.textContent = '';
      }

      function prepareAiWalletDocFile(file) {
        if (!file) return;
        var allowedImages = ['image/jpeg', 'image/png', 'image/webp'];
        var isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '');
        var isImage = allowedImages.indexOf(file.type) !== -1;

        if (!isPdf && !isImage) {
          clearAiWalletDoc();
          setAiStatus('ai-wallet-scan-status', 'Please attach a JPG, PNG, WebP photo, or a PDF ticket/permit.', true);
          return;
        }

        if (isPdf) {
          if (file.size > 2600000) {
            clearAiWalletDoc();
            setAiStatus('ai-wallet-scan-status', 'PDF is larger than 2.5 MB. Try a smaller PDF or take a screenshot instead.', true);
            return;
          }
          setAiStatus('ai-wallet-scan-status', 'Preparing PDF document…', false);
          var pdfReader = new FileReader();
          pdfReader.onload = function (ev) {
            var dataUrl = ev && ev.target ? ev.target.result : '';
            var commaIdx = typeof dataUrl === 'string' ? dataUrl.indexOf(',') : -1;
            var base64 = commaIdx !== -1 ? dataUrl.slice(commaIdx + 1) : '';
            if (!base64 || base64.length > 3500000) {
              clearAiWalletDoc();
              setAiStatus('ai-wallet-scan-status', 'PDF is too large to scan. Try a screenshot of the booking details.', true);
              return;
            }
            aiWalletDocData = {
              mimeType: 'application/pdf',
              data: base64,
              name: String(file.name || 'Booking PDF').slice(0, 48)
            };
            var thumb = document.getElementById('ai-wallet-doc-thumb');
            var pdfIcon = document.getElementById('ai-wallet-pdf-icon');
            var nameEl = document.getElementById('ai-wallet-doc-name');
            var meta = document.getElementById('ai-wallet-doc-meta');
            if (thumb) {
              thumb.removeAttribute('src');
              thumb.style.display = 'none';
            }
            if (pdfIcon) pdfIcon.classList.add('is-visible');
            if (nameEl) nameEl.textContent = aiWalletDocData.name;
            if (meta) meta.classList.add('is-visible');
            setAiStatus('ai-wallet-scan-status', 'PDF ready. Tap "Scan Document" to extract booking details.', false);
          };
          pdfReader.onerror = function () {
            clearAiWalletDoc();
            setAiStatus('ai-wallet-scan-status', 'Could not read that PDF. Please try again.', true);
          };
          pdfReader.readAsDataURL(file);
          return;
        }

        setAiStatus('ai-wallet-scan-status', 'Preparing document image…', false);
        var reader = new FileReader();
        reader.onload = function (ev) {
          var srcDataUrl = ev && ev.target ? ev.target.result : '';
          if (typeof srcDataUrl !== 'string' || !srcDataUrl) {
            clearAiWalletDoc();
            setAiStatus('ai-wallet-scan-status', 'Could not read that image. Please try again.', true);
            return;
          }
          var img = new Image();
          img.onload = function () {
            try {
              var maxDim = 1280;
              var w = img.naturalWidth || img.width || 1;
              var h = img.naturalHeight || img.height || 1;
              var scale = Math.min(1, maxDim / Math.max(w, h));
              var outW = Math.max(1, Math.round(w * scale));
              var outH = Math.max(1, Math.round(h * scale));

              var canvas = document.createElement('canvas');
              canvas.width = outW;
              canvas.height = outH;
              var ctx = canvas.getContext('2d');
              if (!ctx) throw new Error('Canvas unavailable');
              ctx.fillStyle = '#ffffff';
              ctx.fillRect(0, 0, outW, outH);
              ctx.drawImage(img, 0, 0, outW, outH);

              var compressedUrl = canvas.toDataURL('image/jpeg', 0.84);
              var commaIdx = compressedUrl.indexOf(',');
              var base64 = commaIdx !== -1 ? compressedUrl.slice(commaIdx + 1) : '';
              if (!base64 || base64.length > 3500000) {
                clearAiWalletDoc();
                setAiStatus('ai-wallet-scan-status', 'Image is still too large. Please crop or pick a smaller screenshot.', true);
                return;
              }

              aiWalletDocData = {
                mimeType: 'image/jpeg',
                data: base64,
                name: String(file.name || 'Booking screenshot').slice(0, 48)
              };

              var thumb = document.getElementById('ai-wallet-doc-thumb');
              var pdfIcon = document.getElementById('ai-wallet-pdf-icon');
              var nameEl = document.getElementById('ai-wallet-doc-name');
              var meta = document.getElementById('ai-wallet-doc-meta');
              if (pdfIcon) pdfIcon.classList.remove('is-visible');
              if (thumb) {
                thumb.src = compressedUrl;
                thumb.style.display = 'block';
              }
              if (nameEl) nameEl.textContent = aiWalletDocData.name;
              if (meta) meta.classList.add('is-visible');
              setAiStatus('ai-wallet-scan-status', 'Image ready. Tap "Scan Document" to extract booking details.', false);
            } catch (_) {
              clearAiWalletDoc();
              setAiStatus('ai-wallet-scan-status', 'Could not prepare that image. Try a standard JPG or PNG screenshot.', true);
            }
          };
          img.onerror = function () {
            clearAiWalletDoc();
            setAiStatus('ai-wallet-scan-status', 'Could not decode that image. Please choose another file.', true);
          };
          img.src = srcDataUrl;
        };
        reader.onerror = function () {
          clearAiWalletDoc();
          setAiStatus('ai-wallet-scan-status', 'Could not read that file. Please try again.', true);
        };
        reader.readAsDataURL(file);
      }

      function syncWalletReviewSaveButton() {
        var listEl = document.getElementById('ai-wallet-review-list');
        var saveBtn = document.getElementById('btn-apply-wallet-scan');
        if (!listEl || !saveBtn) return;
        var boxes = listEl.querySelectorAll('input[data-wallet-review-cb]');
        var checkedCount = 0;
        for (var i = 0; i < boxes.length; i++) {
          var cb = boxes[i];
          var row = cb.closest('.ai-wallet-review-row');
          if (row) row.classList.toggle('is-unchecked', !cb.checked);
          if (cb.checked) checkedCount++;
        }
        saveBtn.disabled = checkedCount === 0;
        saveBtn.textContent = checkedCount > 0 ? ('Save ' + checkedCount + ' to Wallet') : 'Save to Wallet';
      }

      function populateWalletScanReview(scan) {
        var reviewCard = document.getElementById('ai-wallet-scan-review');
        var titleEl = document.getElementById('ai-wallet-review-title');
        var summaryEl = document.getElementById('ai-wallet-review-summary');
        var checkBanner = document.getElementById('ai-wallet-review-check');
        var listEl = document.getElementById('ai-wallet-review-list');
        var checkWrap = document.getElementById('ai-wallet-checklist-wrap');
        var checkCb = document.getElementById('ai-wallet-checklist-cb');
        var checkLabel = document.getElementById('ai-wallet-checklist-label');
        var saveBtn = document.getElementById('btn-apply-wallet-scan');
        if (!reviewCard || !listEl) return;

        if (titleEl) {
          titleEl.textContent = scan.documentType ? ('Review ' + scan.documentType) : 'Review Extracted Booking Details';
        }
        if (summaryEl) {
          summaryEl.textContent = scan.summary || 'Verify each extracted field before saving to your Booking Wallet.';
        }
        if (checkBanner) {
          var checkMsg = String(scan.documentCheck || '').trim();
          checkBanner.textContent = checkMsg;
          checkBanner.classList.toggle('is-visible', Boolean(checkMsg));
        }

        var fields = Array.isArray(scan.fields) ? scan.fields : [];
        if (fields.length === 0) {
          listEl.innerHTML = '<p class="ai-wallet-empty-note">No matching PNRs, permit IDs, stay addresses, or phone numbers were found. Try cropping closer to the booking reference or pasting the confirmation SMS.</p>';
          if (checkWrap) checkWrap.classList.remove('is-visible');
          if (saveBtn) {
            saveBtn.disabled = true;
            saveBtn.textContent = 'Save to Wallet';
          }
          reviewCard.classList.add('is-visible');
          return;
        }

        var html = '';
        for (var i = 0; i < fields.length; i++) {
          var f = fields[i];
          var meta = getWalletFieldMeta(f.key);
          if (!meta) continue;
          var existingVal = String((state.wallet && state.wallet[f.key]) || '').trim();
          var diffText = existingVal ? ('Replaces: ' + existingVal.slice(0, 44) + (existingVal.length > 44 ? '…' : '')) : 'New';
          var inputId = 'ai-wrev-val-' + f.key;
          html +=
            '<div class="ai-wallet-review-row">' +
              '<div class="ai-wallet-row-top">' +
                '<label class="ai-wallet-row-check">' +
                  '<input type="checkbox" data-wallet-review-cb="' + escapeHtml(f.key) + '" checked />' +
                  '<span>' + escapeHtml(meta.label) + '</span>' +
                '</label>' +
                '<span class="ai-wallet-diff' + (existingVal ? ' is-replace' : '') + '">' + escapeHtml(diffText) + '</span>' +
              '</div>' +
              '<label class="sr-only" for="' + escapeHtml(inputId) + '">' + escapeHtml(meta.label) + ' value</label>' +
              '<input type="text" id="' + escapeHtml(inputId) + '" class="text-input tabular" data-wallet-review-input="' + escapeHtml(f.key) + '" maxlength="180" value="' + escapeHtml(f.value) + '" />' +
              (f.note ? ('<p class="ai-wallet-row-note">' + escapeHtml(f.note) + '</p>') : '') +
            '</div>';
        }
        listEl.innerHTML = html;

        var sugCheckId = String(scan.suggestedMasterCheckId || '').trim();
        var sugCheckText = sugCheckId ? getMasterChecklistLabel(sugCheckId) : '';
        var showCheckOpt = Boolean(sugCheckText && !state.checkedMaster[sugCheckId]);
        if (checkWrap && checkCb && checkLabel) {
          if (showCheckOpt) {
            checkCb.checked = true;
            checkCb.setAttribute('data-master-check-id', sugCheckId);
            checkLabel.textContent = 'Also check off "' + sugCheckText + '" in Pre-Trip Checklist';
            checkWrap.classList.add('is-visible');
          } else {
            checkCb.checked = false;
            checkCb.removeAttribute('data-master-check-id');
            checkWrap.classList.remove('is-visible');
          }
        }

        syncWalletReviewSaveButton();
        reviewCard.classList.add('is-visible');
      }

      function runAiWalletScan() {
        if (aiBusy.walletScan) return;
        var textInput = document.getElementById('ai-wallet-scan-text');
        var pastedText = textInput ? textInput.value.trim() : '';
        if (!pastedText && !aiWalletDocData) {
          setAiStatus('ai-wallet-scan-status', 'Attach a ticket/permit photo or PDF, or paste confirmation text first.', true);
          if (textInput) textInput.focus();
          return;
        }

        var btn = document.getElementById('btn-ai-wallet-scan');
        aiBusy.walletScan = true;
        if (btn) btn.textContent = 'Scanning…';
        syncAiOfflineControls();
        setAiStatus(
          'ai-wallet-scan-status',
          aiWalletDocData ? 'Reading booking document with Gemini…' : 'Extracting booking details…',
          false
        );

        var payload = {
          mode: 'wallet_scan',
          text: pastedText,
          currentWallet: state.wallet || {}
        };
        if (aiWalletDocData) {
          payload.document = {
            mimeType: aiWalletDocData.mimeType,
            data: aiWalletDocData.data
          };
        }

        postAiEndpoint(payload)
          .then(function (data) {
            if (!data || !data.scan) {
              throw new Error('Could not parse booking details from the response.');
            }
            aiPendingWalletScan = data.scan;
            populateWalletScanReview(data.scan);
            var count = Array.isArray(data.scan.fields) ? data.scan.fields.length : 0;
            setAiStatus(
              'ai-wallet-scan-status',
              count > 0
                ? ('Found ' + count + ' wallet detail' + (count === 1 ? '' : 's') + ' — review below before saving.')
                : 'No wallet fields detected in this document.',
              false
            );
          })
          .catch(function (err) {
            setAiStatus('ai-wallet-scan-status', (err && err.message) ? err.message : 'Document scan failed. Please try again.', true);
          })
          .finally(function () {
            aiBusy.walletScan = false;
            if (btn) btn.textContent = 'Scan Document';
            syncAiOfflineControls();
          });
      }

      function applyExtractedWalletScan() {
        var listEl = document.getElementById('ai-wallet-review-list');
        if (!listEl) return;

        var checkboxes = listEl.querySelectorAll('input[data-wallet-review-cb]');
        var updates = [];
        for (var i = 0; i < checkboxes.length; i++) {
          var cb = checkboxes[i];
          if (!cb.checked) continue;
          var key = cb.getAttribute('data-wallet-review-cb');
          var valInput = listEl.querySelector('input[data-wallet-review-input="' + key + '"]');
          var val = valInput ? valInput.value.trim().slice(0, 180) : '';
          if (key && val) {
            updates.push({ key: key, value: val });
          }
        }

        if (updates.length === 0) {
          setAiStatus('ai-wallet-scan-status', 'Select at least one non-empty field to save to your Wallet.', true);
          return;
        }

        captureUndoSnapshot('scanned booking wallet details');
        if (!state.wallet || typeof state.wallet !== 'object') state.wallet = {};
        for (var u = 0; u < updates.length; u++) {
          state.wallet[updates[u].key] = updates[u].value;
        }

        var checkCb = document.getElementById('ai-wallet-checklist-cb');
        var checkWrap = document.getElementById('ai-wallet-checklist-wrap');
        if (checkWrap && checkWrap.classList.contains('is-visible') && checkCb && checkCb.checked) {
          var mcId = checkCb.getAttribute('data-master-check-id');
          if (mcId) {
            state.checkedMaster[mcId] = true;
          }
        }

        saveState();
        renderWalletFields('wallet-grid', WALLET_FIELDS);
        renderWalletFields('emergency-wallet-grid', EMERGENCY_FIELDS);
        syncAllInputsFromState();
        syncAllCheckboxesUI();

        aiPendingWalletScan = null;
        var reviewCard = document.getElementById('ai-wallet-scan-review');
        if (reviewCard) reviewCard.classList.remove('is-visible');
        var textInput = document.getElementById('ai-wallet-scan-text');
        if (textInput) textInput.value = '';
        clearAiWalletDoc();

        var statusEl = document.getElementById('ai-wallet-scan-status');
        if (statusEl) {
          statusEl.classList.remove('is-error');
          statusEl.innerHTML =
            'Saved ' + updates.length + ' field' + (updates.length === 1 ? '' : 's') + ' to your Booking Wallet. ' +
            '<button type="button" class="btn btn-sm ai-status-link-btn" data-action="jump-booking-wallet">Open Wallet</button>';
        }
        showToast('Saved ' + updates.length + ' booking detail' + (updates.length === 1 ? '' : 's') + ' to Wallet.', { undoable: true });
      }

      function renderConciergeSuggestions(list) {
        var box = document.getElementById('ai-concierge-suggestions');
        if (!box) return;
        if (!Array.isArray(list) || list.length === 0) {
          box.innerHTML = '';
          box.style.display = 'none';
          return;
        }
        var html = '';
        for (var i = 0; i < list.length; i++) {
          var s = list[i];
          var metaParts = [
            'Day ' + s.day,
            s.slot,
            s.time || 'Flexible',
            s.est > 0 ? ('Est. ' + formatINR(s.est)) : 'Free / Pay-as-you-go'
          ];
          html +=
            '<div class="ai-suggestion-item">' +
              '<div class="ai-suggestion-copy">' +
                '<div class="ai-suggestion-title">' + escapeHtml(s.title) + '</div>' +
                '<div class="ai-suggestion-meta">' + escapeHtml(metaParts.join(' · ')) + '</div>' +
                (s.reason ? '<div class="ai-suggestion-reason">' + escapeHtml(s.reason) + '</div>' : '') +
              '</div>' +
              '<button type="button" class="btn btn-sm btn-teal" data-action="add-ai-suggestion" data-suggestion-idx="' + i + '">+ Add to Day ' + s.day + '</button>' +
            '</div>';
        }
        box.innerHTML = html;
        box.style.display = 'flex';
      }

      function runAiConciergeQuery(questionText) {
        if (aiBusy.concierge) return;
        var q = String(questionText || '').trim();
        var inputEl = document.getElementById('ai-concierge-input');
        if (!q) {
          setAiStatus('ai-concierge-status', 'Ask a question or pick one of the starter prompts above.', true);
          if (inputEl) inputEl.focus();
          return;
        }
        if (inputEl) inputEl.value = q;

        var btn = document.getElementById('btn-ai-concierge');
        aiBusy.concierge = true;
        if (btn) btn.textContent = 'Thinking…';
        syncAiOfflineControls();
        setAiStatus('ai-concierge-status', 'Checking your itinerary, weather, and budget…', false);

        postAiEndpoint({
          mode: 'concierge',
          question: q,
          tripContext: buildAiTripContext('all')
        })
          .then(function (data) {
            var answerEl = document.getElementById('ai-concierge-answer');
            var resultCard = document.getElementById('ai-concierge-result');
            if (answerEl) answerEl.textContent = (data && data.answer) ? String(data.answer) : 'No advice returned.';
            aiConciergeSuggestions = (data && Array.isArray(data.suggestions)) ? data.suggestions : [];
            renderConciergeSuggestions(aiConciergeSuggestions);
            if (resultCard) resultCard.classList.add('is-visible');
            setAiStatus('ai-concierge-status', '', false);
          })
          .catch(function (err) {
            setAiStatus('ai-concierge-status', (err && err.message) ? err.message : 'Concierge request failed. Please try again.', true);
          })
          .finally(function () {
            aiBusy.concierge = false;
            if (btn) btn.textContent = 'Ask Concierge';
            syncAiOfflineControls();
          });
      }

      function addConciergeSuggestion(idx, btnEl) {
        var s = aiConciergeSuggestions[idx];
        if (!s) return;
        var dayNum = Number(s.day);
        if (!(dayNum >= 1 && dayNum <= 8)) dayNum = state.activeDay;

        var highlights = String(s.highlights || '')
          .split(',')
          .map(function (x) { return x.trim(); })
          .filter(Boolean);
        if (highlights.length === 0) highlights = ['Concierge backup stop'];

        var newStop = sanitizeCustomStop({
          id: 'cs_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 5),
          day: dayNum,
          slot: s.slot || 'Afternoon',
          time: s.time || 'Flexible',
          title: s.title,
          desc: s.reason || ('Added from Trip Concierge to Day ' + dayNum + '.'),
          highlights: highlights,
          mapQuery: s.mapQuery || (s.title + (dayNum <= 3 ? ' North Goa' : ' Lakshadweep')),
          est: Number(s.est) || 0,
          tags: [s.tag || 'cafes']
        });
        if (!newStop) return;

        captureUndoSnapshot('added concierge stop');
        state.customStops.push(newStop);
        saveState();

        renderDayStopsFlow(dayNum);
        renderBudgetRollupTable();
        syncAtollTierUI();
        syncAllCheckboxesUI();
        syncDayAndFilterUI(false);
        syncTotalsInPlace();

        if (btnEl) {
          btnEl.disabled = true;
          btnEl.textContent = 'Added to Day ' + dayNum + ' ✓';
        }
        showToast('Added "' + newStop.title + '" to Day ' + dayNum + '.', { undoable: true });
      }

      function runAiRecapGeneration() {
        if (aiBusy.recap) return;
        var scopeSel = document.getElementById('ai-recap-scope');
        var scopeVal = scopeSel ? scopeSel.value : 'all';
        var btn = document.getElementById('btn-ai-recap');

        aiBusy.recap = true;
        if (btn) btn.textContent = 'Writing…';
        syncAiOfflineControls();
        setAiStatus('ai-recap-status', aiRecapStyle === 'whatsapp' ? 'Drafting your WhatsApp update…' : 'Writing your romantic honeymoon journal…', false);

        postAiEndpoint({
          mode: 'recap',
          style: aiRecapStyle,
          scope: scopeVal,
          tripContext: buildAiTripContext(scopeVal)
        })
          .then(function (data) {
            var recap = data && data.recap ? data.recap : null;
            if (!recap || !recap.body) {
              throw new Error('Could not draft a recap right now. Please try again.');
            }
            var badgeEl = document.getElementById('ai-recap-style-badge');
            var headlineEl = document.getElementById('ai-recap-headline');
            var bodyEl = document.getElementById('ai-recap-body');
            var resultCard = document.getElementById('ai-recap-result');

            if (badgeEl) {
              badgeEl.textContent = recap.style === 'whatsapp' ? 'WhatsApp Recap Draft' : 'Romantic Journal Draft';
            }
            if (headlineEl) headlineEl.textContent = recap.headline || '';
            if (bodyEl) bodyEl.textContent = recap.body || '';
            aiLastRecapText = (recap.headline ? (recap.headline + '\n\n') : '') + (recap.body || '');
            state.savedRecap = {
              headline: String(recap.headline || '').slice(0, 120),
              body: String(recap.body || '').slice(0, 3500),
              style: recap.style === 'whatsapp' ? 'whatsapp' : 'journal'
            };
            saveState();

            if (resultCard) resultCard.classList.add('is-visible');
            setAiStatus('ai-recap-status', '', false);
          })
          .catch(function (err) {
            setAiStatus('ai-recap-status', (err && err.message) ? err.message : 'Recap generation failed. Please try again.', true);
          })
          .finally(function () {
            aiBusy.recap = false;
            if (btn) btn.textContent = 'Generate Recap';
            syncAiOfflineControls();
          });
      }

      function closeToolsPopover() {
        var toolsPop = document.getElementById('header-tools-popover');
        var toolsBtn = document.getElementById('btn-tools-menu');
        var toolsBackdrop = document.getElementById('tools-sheet-backdrop');
        if (toolsPop) toolsPop.classList.remove('is-open');
        if (toolsBtn) toolsBtn.setAttribute('aria-expanded', 'false');
        if (toolsBackdrop) toolsBackdrop.classList.remove('is-open');
      }

      /* ---------- Centralized Document Event Delegation ---------- */
      document.addEventListener('click', function (e) {
        var clickedToolsWrap = e.target && e.target.closest ? e.target.closest('#tools-menu-wrap') : null;
        var clickedToolsItem = e.target && e.target.closest ? e.target.closest('.tools-menu-item') : null;
        if (!clickedToolsWrap || clickedToolsItem) {
          closeToolsPopover();
        }

        /* Instant resilient fallback if modular upgrades bundle is still loading or blocked */
        var upgradeTarget = e.target && e.target.closest ? e.target.closest('[data-upgrade-action]') : null;
        if (upgradeTarget && !window.__HONEYMOON_UPGRADES__) {
          var upAction = upgradeTarget.getAttribute('data-upgrade-action');
          if (upAction === 'set-itinerary-view') {
            var isMap = upgradeTarget.getAttribute('data-view') === 'map';
            var mp = document.getElementById('itinerary-route-map-panel');
            var sr = document.getElementById('itinerary-days-root');
            var sb = document.getElementById('itinerary-search-bar');
            var fr = document.getElementById('filter-row');
            var fd = document.getElementById('itinerary-filter-drawer');
            var ft = document.getElementById('btn-toggle-filters');
            var ds = document.getElementById('day-strip');
            var sh = document.querySelector('.mobile-swipe-hint');
            var bSched = document.getElementById('btn-view-schedule');
            var bMap = document.getElementById('btn-view-map');
            if (bSched) { bSched.classList.toggle('is-active', !isMap); bSched.setAttribute('aria-pressed', !isMap ? 'true' : 'false'); }
            if (bMap) { bMap.classList.toggle('is-active', isMap); bMap.setAttribute('aria-pressed', isMap ? 'true' : 'false'); }
            if (mp) mp.classList.toggle('is-active', isMap);
            if (sr) sr.style.display = isMap ? 'none' : '';
            if (sb) sb.style.display = isMap ? 'none' : '';
            if (fr) fr.style.display = isMap ? 'none' : '';
            if (fd) fd.style.display = isMap ? 'none' : '';
            if (ft) ft.style.display = isMap ? 'none' : '';
            if (ds) ds.style.display = isMap ? 'none' : '';
            if (sh) sh.style.display = isMap ? 'none' : '';
            if (isMap) renderFallbackRouteDirectory('goa');
            return;
          }
          if (upAction === 'map-scope') {
            renderFallbackRouteDirectory(upgradeTarget.getAttribute('data-scope') || 'goa');
            return;
          }
          if (upAction === 'open-sync-sheet') {
            var sm = document.getElementById('sync-sheet-modal');
            if (sm) { sm.classList.add('is-open'); sm.setAttribute('aria-hidden', 'false'); }
            return;
          }
          if (upAction === 'close-sync-sheet') {
            var smc = document.getElementById('sync-sheet-modal');
            if (smc) { smc.classList.remove('is-open'); smc.setAttribute('aria-hidden', 'true'); }
            return;
          }
          if (upAction === 'open-print-modal') {
            var pm = document.getElementById('print-keepsake-modal');
            if (pm) { pm.classList.add('is-open'); pm.setAttribute('aria-hidden', 'false'); }
            return;
          }
          if (upAction === 'close-print-modal') {
            var pmc = document.getElementById('print-keepsake-modal');
            if (pmc) { pmc.classList.remove('is-open'); pmc.setAttribute('aria-hidden', 'true'); }
            return;
          }
          if (upAction === 'run-keepsake-print') {
            var pmp = document.getElementById('print-keepsake-modal');
            if (pmp) { pmp.classList.remove('is-open'); pmp.setAttribute('aria-hidden', 'true'); }
            setTimeout(function () { window.print(); }, 80);
            return;
          }
        }

        var target = e.target.closest('[data-action]');
        if (!target) return;
        var action = target.getAttribute('data-action');

        if (action === 'toggle-climate') {
          state.climateRegion = state.climateRegion === 'goa' ? 'agatti' : 'goa';
          saveState();
          syncClimateUI();
          return;
        }

        if (action === 'print-guide') {
          window.print();
          return;
        }

        if (action === 'switch-tab') {
          var nextTab = target.getAttribute('data-tab');
          if (nextTab && nextTab !== state.activeTab) {
            state.activeTab = nextTab;
            saveState();
            syncTabsUI();
            if (target.classList.contains('mobile-tab-btn')) {
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }
          }
          return;
        }

        if (action === 'select-day') {
          var dayNum = Number(target.getAttribute('data-day'));
          if (dayNum >= 1 && dayNum <= 8) {
            state.activeDay = dayNum;
            state.showAllDays = false;
            saveState();
            syncDayAndFilterUI(true);
            triggerDayEnterAnimation(dayNum);
            var section = document.getElementById('day-section-' + dayNum);
            if (section && target.classList.contains('day-nav-btn')) {
              section.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }
          }
          return;
        }

        if (action === 'jump-today') {
          var clockInfo = getTripClockInfo();
          if (clockInfo.phase === 'during' && clockInfo.todayDay) {
            state.activeDay = clockInfo.todayDay;
            state.showAllDays = false;
            saveState();
            syncDayAndFilterUI(true);
            triggerDayEnterAnimation(clockInfo.todayDay);
          }
          return;
        }

        if (action === 'toggle-all-days') {
          state.showAllDays = !state.showAllDays;
          saveState();
          syncDayAndFilterUI(false);
          return;
        }

        if (action === 'jump-checklist') {
          var checklistEl = document.getElementById('day-checklist-' + state.activeDay);
          if (checklistEl) {
            checklistEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }
          return;
        }

        if (action === 'set-filter') {
          var f = target.getAttribute('data-filter');
          if (f) {
            state.activeFilter = f;
            saveState();
            syncDayAndFilterUI(false);
          }
          return;
        }

        if (action === 'show-all-matching') {
          state.showAllDays = true;
          saveState();
          syncDayAndFilterUI(false);
          return;
        }

        if (action === 'toggle-add-stop') {
          var addDay = Number(target.getAttribute('data-day'));
          var drawerEl = document.getElementById('add-stop-drawer-' + addDay);
          var formEl = document.getElementById('add-stop-form-' + addDay);
          var triggerBtn = document.querySelector('.add-stop-trigger[data-day="' + addDay + '"]');
          if (drawerEl) {
            var opening = !drawerEl.classList.contains('is-open');
            drawerEl.classList.toggle('is-open', opening);
            drawerEl.setAttribute('aria-hidden', opening ? 'false' : 'true');
            if (triggerBtn) triggerBtn.setAttribute('aria-expanded', opening ? 'true' : 'false');
            if (opening && formEl) {
              var titleInput = formEl.querySelector('input[name="title"]');
              if (titleInput) titleInput.focus();
            }
          }
          return;
        }

        if (action === 'clear-search') {
          searchQuery = '';
          var searchEl = document.getElementById('itinerary-search-input');
          if (searchEl) searchEl.value = '';
          syncDayAndFilterUI(false);
          return;
        }

        if (action === 'close-tools-menu') {
          closeToolsPopover();
          return;
        }

        if (action === 'quick-log-expense') {
          state.activeTab = 'assistant';
          saveState();
          syncTabsUI();
          var expForm = document.getElementById('ai-expense-form');
          var expInput = document.getElementById('ai-expense-note');
          if (expForm && expForm.scrollIntoView) {
            expForm.scrollIntoView({ behavior: 'smooth', block: 'center' });
          } else {
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }
          if (expInput) {
            setTimeout(function () { expInput.focus(); }, 220);
          }
          return;
        }

        if (action === 'toggle-tools-menu') {
          var toolsPop = document.getElementById('header-tools-popover');
          var toolsBtn = document.getElementById('btn-tools-menu');
          var toolsBackdrop = document.getElementById('tools-sheet-backdrop');
          if (toolsPop && toolsBtn) {
            var openingTools = !toolsPop.classList.contains('is-open');
            toolsPop.classList.toggle('is-open', openingTools);
            toolsBtn.setAttribute('aria-expanded', openingTools ? 'true' : 'false');
            if (toolsBackdrop) toolsBackdrop.classList.toggle('is-open', openingTools);
          }
          return;
        }

        if (action === 'toggle-filter-drawer') {
          var filterDrawerEl = document.getElementById('itinerary-filter-drawer');
          var filterBtnEl = document.getElementById('btn-toggle-filters');
          if (filterDrawerEl && filterBtnEl) {
            var openingFilter = !filterDrawerEl.classList.contains('is-open');
            filterDrawerEl.classList.toggle('is-open', openingFilter);
            filterDrawerEl.setAttribute('aria-hidden', openingFilter ? 'false' : 'true');
            filterBtnEl.setAttribute('aria-expanded', openingFilter ? 'true' : 'false');
            if (openingFilter) {
              var sInput = document.getElementById('itinerary-search-input');
              if (sInput) setTimeout(function () { sInput.focus(); }, 120);
            }
          }
          return;
        }

        if (action === 'up-next-done') {
          var nextStopId = target.getAttribute('data-item-id');
          if (nextStopId) {
            state.checkedStops[nextStopId] = true;
            saveState();
            syncAllCheckboxesUI();
            showToast('Stop marked done.');
          }
          return;
        }

        if (action === 'up-next-next-day') {
          var targetNextDay = Number(target.getAttribute('data-day'));
          if (targetNextDay >= 1 && targetNextDay <= 8) {
            state.activeDay = targetNextDay;
            state.showAllDays = false;
            saveState();
            syncDayAndFilterUI(true);
            triggerDayEnterAnimation(targetNextDay);
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }
          return;
        }

        if (action === 'toggle-stop-note') {
          var noteStopId = target.getAttribute('data-item-id');
          var noteDrawer = document.getElementById('stop-note-drawer-' + noteStopId);
          var noteBtn = document.querySelector('[data-note-btn="' + noteStopId + '"]');
          if (noteDrawer) {
            var openingNote = !noteDrawer.classList.contains('is-open');
            noteDrawer.classList.toggle('is-open', openingNote);
            noteDrawer.setAttribute('aria-hidden', openingNote ? 'false' : 'true');
            if (noteBtn) noteBtn.setAttribute('aria-expanded', openingNote ? 'true' : 'false');
            if (openingNote) {
              var actualInput = document.getElementById('actual-itinerary-' + noteStopId);
              var noteInput = document.getElementById('stop-note-input-' + noteStopId);
              if (actualInput && !actualInput.value) {
                actualInput.focus();
              } else if (noteInput) {
                noteInput.focus();
              }
            }
          }
          return;
        }

        if (action === 'clear-stop-note') {
          var clearNoteId = target.getAttribute('data-item-id');
          if (state.stopNotes[clearNoteId]) {
            captureUndoSnapshot('clear stop note');
          }
          delete state.stopNotes[clearNoteId];
          saveState();
          var clearTa = document.getElementById('stop-note-input-' + clearNoteId);
          if (clearTa) clearTa.value = '';
          syncStopNoteUI(clearNoteId);
          if (searchQuery.trim()) syncDayAndFilterUI(false);
          showToast('Stop note cleared.', { undoable: true });
          return;
        }

        if (action === 'toggle-edit-custom-stop') {
          var editId = target.getAttribute('data-item-id');
          var editDrawer = document.getElementById('edit-custom-drawer-' + editId);
          var editBtn = document.querySelector('[data-action="toggle-edit-custom-stop"][data-item-id="' + editId + '"]');
          if (editDrawer) {
            var openingEdit = !editDrawer.classList.contains('is-open');
            editDrawer.classList.toggle('is-open', openingEdit);
            editDrawer.setAttribute('aria-hidden', openingEdit ? 'false' : 'true');
            if (editBtn) editBtn.setAttribute('aria-expanded', openingEdit ? 'true' : 'false');
            if (openingEdit) {
              var editTitleInput = document.getElementById('ec-title-' + editId);
              if (editTitleInput) editTitleInput.focus();
            }
          }
          return;
        }

        if (action === 'delete-custom-stop') {
          var delId = target.getAttribute('data-item-id');
          var delDay = Number(target.getAttribute('data-day'));
          captureUndoSnapshot('remove custom stop');
          state.customStops = state.customStops.filter(function (s) { return s.id !== delId; });
          delete state.checkedStops[delId];
          delete state.actuals[delId];
          delete state.paymentModes[delId];
          delete state.stopNotes[delId];
          saveState();
          if (delDay >= 1 && delDay <= 8) renderDayStopsFlow(delDay);
          renderBudgetRollupTable();
          syncAtollTierUI();
          syncAllCheckboxesUI();
          syncDayAndFilterUI(false);
          syncTotalsInPlace();
          showToast('Custom stop removed.', { undoable: true });
          return;
        }

        if (action === 'remove-custom-packing') {
          var rmPackId = target.getAttribute('data-item-id');
          captureUndoSnapshot('remove packing item');
          state.customPacking = (state.customPacking || []).filter(function (item) { return item.id !== rmPackId; });
          delete state.checkedPacking[rmPackId];
          saveState();
          renderPackingChecklist();
          syncAllCheckboxesUI();
          showToast('Packing item removed.', { undoable: true });
          return;
        }

        if (action === 'toggle-stop-details') {
          var detId = target.getAttribute('data-item-id');
          var detPanel = detId ? document.getElementById('stop-details-' + detId) : null;
          if (detPanel) {
            var openingDet = !detPanel.classList.contains('is-open');
            detPanel.classList.toggle('is-open', openingDet);
            detPanel.setAttribute('aria-hidden', openingDet ? 'false' : 'true');
            target.setAttribute('aria-expanded', openingDet ? 'true' : 'false');
          }
          return;
        }

        if (action === 'toggle-accordion') {
          var accId = target.getAttribute('data-target');
          var accEl = accId ? document.getElementById(accId) : null;
          if (accEl) {
            var openingAcc = !accEl.classList.contains('is-open');
            accEl.classList.toggle('is-open', openingAcc);
            accEl.setAttribute('aria-hidden', openingAcc ? 'false' : 'true');
            target.setAttribute('aria-expanded', openingAcc ? 'true' : 'false');
          }
          return;
        }

        if (action === 'toggle-wallet-edit') {
          var wDrawer = document.getElementById('wallet-manual-drawer');
          var wLbl = document.getElementById('wallet-edit-label');
          if (wDrawer) {
            var openingW = !wDrawer.classList.contains('is-open');
            wDrawer.classList.toggle('is-open', openingW);
            wDrawer.setAttribute('aria-hidden', openingW ? 'false' : 'true');
            target.setAttribute('aria-expanded', openingW ? 'true' : 'false');
            if (wLbl) wLbl.textContent = openingW ? 'Done editing' : 'Edit details manually';
          }
          return;
        }

        if (action === 'open-reset-modal') {
          closeToolsPopover();
          openManagedModal(document.getElementById('reset-data-modal'));
          return;
        }

        if (action === 'close-reset-modal') {
          closeManagedModal(document.getElementById('reset-data-modal'));
          return;
        }

        if (action === 'apply-reset-selection') {
          var doChecks = Boolean(document.getElementById('reset-opt-checks') && document.getElementById('reset-opt-checks').checked);
          var doAmounts = Boolean(document.getElementById('reset-opt-amounts') && document.getElementById('reset-opt-amounts').checked);
          var doNotes = Boolean(document.getElementById('reset-opt-notes') && document.getElementById('reset-opt-notes').checked);
          if (!doChecks && !doAmounts && !doNotes) {
            showToast('Select at least one option to reset.');
            return;
          }
          captureUndoSnapshot('Reset selected data');
          if (doChecks) {
            state.checkedStops = {};
            state.checkedDayItems = {};
            state.checkedMaster = {};
            state.checkedPacking = {};
          }
          if (doAmounts) {
            state.actuals = {};
          }
          if (doNotes) {
            state.stopNotes = {};
            state.skippedStops = {};
            state.stopOrder = {};
          }
          saveState();
          refreshEntireUIFromState(false);
          closeManagedModal(document.getElementById('reset-data-modal'));
          ['reset-opt-checks', 'reset-opt-amounts', 'reset-opt-notes'].forEach(function (id) {
            var cb = document.getElementById(id);
            if (cb) cb.checked = false;
          });
          showToast('Selected data cleared.', { undoable: true });
          return;
        }

        if (action === 'toggle-skip-stop') {
          var skId = target.getAttribute('data-item-id');
          var skDay = Number(target.getAttribute('data-day'));
          if (skId && skDay) {
            captureUndoSnapshot('Toggle skip stop');
            if (!state.skippedStops) state.skippedStops = {};
            state.skippedStops[skId] = !state.skippedStops[skId];
            saveState();
            renderDayStopsFlow(skDay);
            syncAllCheckboxesUI();
            syncTotalsInPlace();
            showToast(state.skippedStops[skId] ? 'Stop skipped for now.' : 'Stop restored to day plan.', { undoable: true });
          }
          return;
        }

        if (action === 'move-stop') {
          var mvId = target.getAttribute('data-item-id');
          var mvDay = Number(target.getAttribute('data-day'));
          var mvDir = target.getAttribute('data-dir');
          if (mvId && mvDay && (mvDir === 'up' || mvDir === 'down')) {
            var curStops = getStopsForDay(mvDay).map(function (st) { return st.id; });
            var idx = curStops.indexOf(mvId);
            var swapIdx = mvDir === 'up' ? idx - 1 : idx + 1;
            if (idx !== -1 && swapIdx >= 0 && swapIdx < curStops.length) {
              captureUndoSnapshot('Reorder stop');
              var tmp = curStops[idx];
              curStops[idx] = curStops[swapIdx];
              curStops[swapIdx] = tmp;
              if (!state.stopOrder) state.stopOrder = {};
              state.stopOrder[String(mvDay)] = curStops;
              saveState();
              renderDayStopsFlow(mvDay);
              syncAllCheckboxesUI();
              if (window.__HONEYMOON_UPGRADES__) window.__HONEYMOON_UPGRADES__.refreshRouteMapIfVisible();
              showToast('Stop order updated.', { undoable: true });
            }
          }
          return;
        }

        if (action === 'export-json-backup') {
          var backupObj = sanitizeStateForFirestore(state);
          downloadFile(
            JSON.stringify({ app: TRIP_CONFIG.id, exportedAt: new Date().toISOString(), state: backupObj }, null, 2),
            'travel-guide-backup-' + getLocalDateKey(new Date()) + '.json',
            'application/json'
          );
          showToast('Full JSON backup downloaded.');
          return;
        }

        if (action === 'undo-last') {
          restoreUndoSnapshot();
          return;
        }

        if (action === 'toggle-theme') {
          var isDarkNow = document.documentElement.getAttribute('data-theme') === 'dark';
          applyTheme(isDarkNow ? 'light' : 'dark', true);
          return;
        }

        if (action === 'install-pwa') {
          handleInstallPWAClick();
          return;
        }

        if (action === 'close-ios-install') {
          setIOSInstallModalOpen(false);
          return;
        }

        if (action === 'dismiss-storage-warning') {
          storageWarningDismissed = true;
          syncStorageWarningUI();
          return;
        }

        if (action === 'cycle-pay-mode') {
          var itemId = target.getAttribute('data-item-id');
          var itemDay = Number(target.getAttribute('data-day')) || 0;
          var curMode = getItemPaymentMode(itemId, itemDay);
          var nextIdx = (PAYMENT_MODE_ORDER.indexOf(curMode) + 1) % PAYMENT_MODE_ORDER.length;
          var nextMode = PAYMENT_MODE_ORDER[nextIdx];
          state.paymentModes[itemId] = nextMode;
          saveState();
          target.setAttribute('data-pay-mode', nextMode);
          target.textContent = PAYMENT_MODE_LABELS[nextMode];
          syncTotalsInPlace();
          return;
        }

        if (action === 'toggle-protocol') {
          state.protocolOpen = !state.protocolOpen;
          saveState();
          syncProtocolUI();
          return;
        }

        if (action === 'toggle-packing') {
          state.packingOpen = !state.packingOpen;
          saveState();
          syncPackingUI();
          return;
        }

        if (action === 'copy-wallet') {
          var wKey = target.getAttribute('data-wallet-key');
          var wVal = (state.wallet[wKey] || '').trim();
          if (!wVal) {
            showToast('Enter a reference or number first to copy.');
            return;
          }
          copyToClipboard(wVal, 'Copied to clipboard.');
          target.classList.add('is-copied');
          target.textContent = 'Copied ✓';
          clearTimeout(target._copiedTimer);
          target._copiedTimer = setTimeout(function () {
            target.classList.remove('is-copied');
            target.textContent = 'Copy';
          }, 1600);
          return;
        }

        if (action === 'set-atoll-tier') {
          var tier = target.getAttribute('data-tier');
          if (tier === 'bangaram' || tier === 'thinnakara') {
            state.atollTier = tier;
            saveState();
            syncAtollTierUI();
            syncTotalsInPlace();
          }
          return;
        }

        if (action === 'copy-sync-link') {
          encodeSyncCode().then(function (code) {
            var baseUrl = window.location.href.split('#')[0];
            var shareUrl = baseUrl + '#sync=' + encodeURIComponent(code);
            var linkMsg = 'Share Link copied — paste in WhatsApp for Irya.';
            var linkDuration = 3200;
            if (shareUrl.length > 4000) {
              linkMsg = 'Share Link copied (' + shareUrl.length + ' chars — very long; use Copy Sync Code if WhatsApp trims it).';
              linkDuration = 5500;
            } else if (shareUrl.length > 2000) {
              linkMsg = 'Share Link copied (' + shareUrl.length + ' chars — tip: Copy Sync Code is shorter for WhatsApp).';
              linkDuration = 4500;
            }
            copyToClipboard(shareUrl, linkMsg, { duration: linkDuration });
          }).catch(function () {
            showToast('Could not build sync link.');
          });
          return;
        }

        if (action === 'copy-sync-code') {
          encodeSyncCode().then(function (code) {
            copyToClipboard(code, 'Sync Code copied — paste into WhatsApp or Import Sync Code.');
          }).catch(function () {
            showToast('Could not build sync code.');
          });
          return;
        }

        if (action === 'toggle-import-sync') {
          var drawer = document.getElementById('sync-import-drawer');
          var toggleBtn = document.getElementById('btn-toggle-import-sync');
          if (drawer) {
            var isOpen = !drawer.classList.contains('is-open');
            drawer.classList.toggle('is-open', isOpen);
            drawer.setAttribute('aria-hidden', isOpen ? 'false' : 'true');
            if (toggleBtn) toggleBtn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
            if (isOpen) {
              var ta = document.getElementById('sync-code-input');
              if (ta) ta.focus();
            }
          }
          return;
        }

        if (action === 'preview-pasted-sync') {
          var taEl = document.getElementById('sync-code-input');
          var rawText = taEl ? taEl.value : '';
          decodeSyncCode(rawText)
            .then(function (payload) {
              var syncModalEl = document.getElementById('sync-sheet-modal');
              if (syncModalEl && syncModalEl.classList.contains('is-open')) {
                syncModalEl.classList.remove('is-open');
                syncModalEl.setAttribute('aria-hidden', 'true');
              }
              showSyncPreviewBanner(payload);
            })
            .catch(function () {
              showToast('Invalid sync code or link — please copy the complete HONEYMOON27-... code.');
            });
          return;
        }

        if (action === 'apply-sync') {
          var syncMode = target.getAttribute('data-mode') === 'replace' ? 'replace' : 'merge';
          applyPendingSync(syncMode);
          return;
        }

        if (action === 'dismiss-sync') {
          dismissSyncBanner();
          showToast('Incoming sync dismissed.');
          return;
        }

        if (action === 'reset-day-stops') {
          var rsDay = Number(target.getAttribute('data-day'));
          if (!(rsDay >= 1 && rsDay <= 8)) return;
          armOrRunReset(target, function () {
            captureUndoSnapshot('Day ' + rsDay + ' stops reset');
            var dayStops = getStopsForDay(rsDay);
            for (var s = 0; s < dayStops.length; s++) {
              delete state.checkedStops[dayStops[s].id];
            }
            saveState();
            syncAllCheckboxesUI();
            showToast('Day ' + rsDay + ' stops reset.', { undoable: true });
          });
          return;
        }

        if (action === 'reset-day-amounts') {
          var raDay = Number(target.getAttribute('data-day'));
          if (!(raDay >= 1 && raDay <= 8)) return;
          armOrRunReset(target, function () {
            captureUndoSnapshot('Day ' + raDay + ' amounts reset');
            var dayStops = getStopsForDay(raDay);
            for (var s = 0; s < dayStops.length; s++) {
              var sid = dayStops[s].id;
              delete state.actuals[sid];
              var itinInput = document.getElementById('actual-itinerary-' + sid);
              if (itinInput) itinInput.value = '';
              var budInput = document.getElementById('actual-budget-' + sid);
              if (budInput) budInput.value = '';
            }
            saveState();
            syncTotalsInPlace();
            showToast('Day ' + raDay + ' amounts reset.', { undoable: true });
          });
          return;
        }

        if (action === 'reset-day-checklist') {
          var rDay = Number(target.getAttribute('data-day'));
          var dayObj = DAYS[rDay - 1];
          if (!dayObj) return;
          armOrRunReset(target, function () {
            captureUndoSnapshot('Day ' + rDay + ' checklist reset');
            for (var c = 0; c < dayObj.checklist.length; c++) {
              delete state.checkedDayItems[dayObj.checklist[c].id];
            }
            saveState();
            syncAllCheckboxesUI();
            showToast('Day ' + rDay + ' checklist reset.', { undoable: true });
          });
          return;
        }

        if (action === 'reset-master-checklist') {
          armOrRunReset(target, function () {
            captureUndoSnapshot('Pre-trip checklist reset');
            state.checkedMaster = {};
            saveState();
            syncAllCheckboxesUI();
            showToast('Pre-trip checklist reset.', { undoable: true });
          });
          return;
        }

        if (action === 'reset-packing-checklist') {
          armOrRunReset(target, function () {
            captureUndoSnapshot('ATR-72 packing checklist reset');
            state.checkedPacking = {};
            saveState();
            syncAllCheckboxesUI();
            showToast('ATR-72 packing checklist reset.', { undoable: true });
          });
          return;
        }

        if (action === 'toggle-edit-cap') {
          var capDrawer = document.getElementById('cap-edit-drawer');
          var capBtn = document.getElementById('btn-edit-cap');
          var capInputEl = document.getElementById('budget-cap-input');
          if (capDrawer) {
            var openingCap = !capDrawer.classList.contains('is-open');
            capDrawer.classList.toggle('is-open', openingCap);
            capDrawer.setAttribute('aria-hidden', openingCap ? 'false' : 'true');
            if (capBtn) capBtn.setAttribute('aria-expanded', openingCap ? 'true' : 'false');
            if (openingCap && capInputEl) {
              capInputEl.value = String(getBudgetCap());
              capInputEl.focus();
              capInputEl.select();
            }
          }
          return;
        }

        if (action === 'save-budget-cap') {
          var capIn = document.getElementById('budget-cap-input');
          var rawCap = capIn ? capIn.value.replace(/[^0-9]/g, '') : '';
          var numCap = Number(rawCap);
          if (!rawCap || !isFinite(numCap) || numCap < 10000) {
            showToast('Enter a budget cap of at least ₹10,000.');
            if (capIn) capIn.focus();
            return;
          }
          state.budgetCap = sanitizeBudgetCap(numCap);
          saveState();
          var closeCapDrawer = document.getElementById('cap-edit-drawer');
          var closeCapBtn = document.getElementById('btn-edit-cap');
          if (closeCapDrawer) {
            closeCapDrawer.classList.remove('is-open');
            closeCapDrawer.setAttribute('aria-hidden', 'true');
          }
          if (closeCapBtn) closeCapBtn.setAttribute('aria-expanded', 'false');
          syncTotalsInPlace();
          showToast('Budget cap updated to ' + formatINR(state.budgetCap) + '.');
          return;
        }

        if (action === 'reset-budget-cap') {
          state.budgetCap = DEFAULT_BUDGET_CAP;
          saveState();
          var defCapIn = document.getElementById('budget-cap-input');
          if (defCapIn) defCapIn.value = String(DEFAULT_BUDGET_CAP);
          var defCapDrawer = document.getElementById('cap-edit-drawer');
          var defCapBtn = document.getElementById('btn-edit-cap');
          if (defCapDrawer) {
            defCapDrawer.classList.remove('is-open');
            defCapDrawer.setAttribute('aria-hidden', 'true');
          }
          if (defCapBtn) defCapBtn.setAttribute('aria-expanded', 'false');
          syncTotalsInPlace();
          showToast('Budget cap reset to ₹1,60,000.');
          return;
        }

        if (action === 'reset-all-amounts') {
          armOrRunReset(target, function () {
            captureUndoSnapshot('all amounts reset');
            state.actuals = {};
            saveState();
            var allActualInputs = document.querySelectorAll('input[data-input="actual"]');
            for (var ai = 0; ai < allActualInputs.length; ai++) {
              allActualInputs[ai].value = '';
            }
            syncTotalsInPlace();
            showToast('All logged Actual ₹ amounts reset.', { undoable: true });
          });
          return;
        }

        if (action === 'export-csv') {
          exportCSV();
          return;
        }

        if (action === 'copy-summary') {
          copyBudgetSummary();
          return;
        }

        if (action === 'clear-ai-receipt') {
          clearAiReceipt();
          setAiStatus('ai-expense-status', '', false);
          return;
        }

        if (action === 'dismiss-ai-expense') {
          aiPendingExpense = null;
          var expReview = document.getElementById('ai-expense-review');
          if (expReview) expReview.classList.remove('is-visible');
          setAiStatus('ai-expense-status', '', false);
          return;
        }

        if (action === 'apply-ai-expense') {
          applyExtractedExpense();
          return;
        }

        if (action === 'open-wallet-scanner') {
          openWalletScannerView();
          return;
        }

        if (action === 'open-calendar-modal') {
          setCalendarModalOpen(true);
          return;
        }

        if (action === 'close-calendar-modal') {
          setCalendarModalOpen(false);
          return;
        }

        if (action === 'toggle-cal-preview') {
          var calDrawer = document.getElementById('cal-preview-drawer');
          var calToggle = document.getElementById('btn-toggle-cal-preview');
          if (calDrawer && calToggle) {
            var nextOpen = !calDrawer.classList.contains('is-open');
            calDrawer.classList.toggle('is-open', nextOpen);
            calDrawer.setAttribute('aria-hidden', nextOpen ? 'false' : 'true');
            calToggle.setAttribute('aria-expanded', nextOpen ? 'true' : 'false');
          }
          return;
        }

        if (action === 'download-ics') {
          exportTripCalendarIcs();
          return;
        }

        if (action === 'jump-booking-wallet') {
          jumpToBookingWallet();
          return;
        }

        if (action === 'clear-ai-wallet-doc') {
          clearAiWalletDoc();
          setAiStatus('ai-wallet-scan-status', '', false);
          return;
        }

        if (action === 'dismiss-ai-wallet-scan') {
          aiPendingWalletScan = null;
          var wReview = document.getElementById('ai-wallet-scan-review');
          if (wReview) wReview.classList.remove('is-visible');
          setAiStatus('ai-wallet-scan-status', '', false);
          return;
        }

        if (action === 'apply-ai-wallet-scan') {
          applyExtractedWalletScan();
          return;
        }

        if (action === 'ai-quick-prompt') {
          var qPrompt = target.getAttribute('data-prompt') || '';
          runAiConciergeQuery(qPrompt);
          return;
        }

        if (action === 'add-ai-suggestion') {
          var sugIdx = Number(target.getAttribute('data-suggestion-idx'));
          if (!isNaN(sugIdx)) {
            addConciergeSuggestion(sugIdx, target);
          }
          return;
        }

        if (action === 'set-recap-style') {
          var nextStyle = target.getAttribute('data-style') === 'whatsapp' ? 'whatsapp' : 'journal';
          aiRecapStyle = nextStyle;
          var btnJournal = document.getElementById('btn-recap-journal');
          var btnWa = document.getElementById('btn-recap-whatsapp');
          if (btnJournal) {
            btnJournal.classList.toggle('is-active', nextStyle === 'journal');
            btnJournal.setAttribute('aria-pressed', nextStyle === 'journal' ? 'true' : 'false');
          }
          if (btnWa) {
            btnWa.classList.toggle('is-active', nextStyle === 'whatsapp');
            btnWa.setAttribute('aria-pressed', nextStyle === 'whatsapp' ? 'true' : 'false');
          }
          return;
        }

        if (action === 'generate-ai-recap') {
          runAiRecapGeneration();
          return;
        }

        if (action === 'copy-ai-recap') {
          if (!aiLastRecapText) {
            showToast('Generate a recap draft first.');
            return;
          }
          copyToClipboard(aiLastRecapText, 'Memory recap copied to clipboard!');
          return;
        }
      });

      /* Close iOS install guide sheet when clicking dark backdrop */
      var iosModalEl = document.getElementById('ios-install-modal');
      if (iosModalEl) {
        iosModalEl.addEventListener('click', function (e) {
          if (e.target === iosModalEl) setIOSInstallModalOpen(false);
        });
      }

      /* Close Calendar Export sheet when clicking dark backdrop */
      var calModalEl = document.getElementById('calendar-export-modal');
      if (calModalEl) {
        calModalEl.addEventListener('click', function (e) {
          if (e.target === calModalEl) setCalendarModalOpen(false);
        });
      }

      /* Submit Handler for Inline "+ Add Custom Stop", "Edit Custom Stop", and "+ Add Packing Item" Forms */
      document.addEventListener('submit', function (e) {
        var form = e.target;
        if (!form) return;

        if (form.hasAttribute('data-ai-expense-form')) {
          e.preventDefault();
          runAiExpenseScan();
          return;
        }

        if (form.hasAttribute('data-ai-wallet-scan-form')) {
          e.preventDefault();
          runAiWalletScan();
          return;
        }

        if (form.hasAttribute('data-ai-concierge-form')) {
          e.preventDefault();
          var cInput = document.getElementById('ai-concierge-input');
          runAiConciergeQuery(cInput ? cInput.value : '');
          return;
        }

        if (form.hasAttribute('data-add-packing-form')) {
          e.preventDefault();
          var pkInput = document.getElementById('packing-add-input');
          var pkText = pkInput ? pkInput.value.trim().slice(0, 120) : '';
          if (!pkText) {
            showToast('Type a packing item first.');
            if (pkInput) pkInput.focus();
            return;
          }
          var newPack = {
            id: 'cp_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 5),
            text: pkText
          };
          if (!Array.isArray(state.customPacking)) state.customPacking = [];
          state.customPacking.push(newPack);
          saveState();
          renderPackingChecklist();
          syncAllCheckboxesUI();
          if (pkInput) {
            pkInput.value = '';
            pkInput.focus();
          }
          showToast('Added "' + pkText + '" to packing checklist.');
          return;
        }

        if (form.hasAttribute('data-edit-custom-form')) {
          e.preventDefault();
          var editId = form.getAttribute('data-edit-custom-form');
          var editDay = Number(form.getAttribute('data-day'));
          var idx = -1;
          for (var ci = 0; ci < state.customStops.length; ci++) {
            if (state.customStops[ci].id === editId) {
              idx = ci;
              break;
            }
          }
          if (idx === -1) return;

          var eTitleInput = form.querySelector('input[name="title"]');
          var eTitle = eTitleInput ? eTitleInput.value.trim() : '';
          if (!eTitle) {
            showToast('Please enter a stop name.');
            if (eTitleInput) eTitleInput.focus();
            return;
          }

          var eSlot = (form.querySelector('select[name="slot"]') || {}).value || 'Afternoon';
          var eTime = ((form.querySelector('input[name="time"]') || {}).value || '').trim();
          var eTag = (form.querySelector('select[name="tag"]') || {}).value || 'cafes';
          var eMapQuery = ((form.querySelector('input[name="mapQuery"]') || {}).value || '').trim();
          var eTryRaw = ((form.querySelector('input[name="highlights"]') || {}).value || '').trim();
          var eEstRaw = ((form.querySelector('input[name="est"]') || {}).value || '').replace(/[^0-9]/g, '');
          var targetDayRaw = Number((form.querySelector('select[name="targetDay"]') || {}).value);
          var targetDay = (targetDayRaw >= 1 && targetDayRaw <= 8) ? targetDayRaw : editDay;
          var movedDays = targetDay !== editDay;

          var eHighlights = eTryRaw
            ? eTryRaw.split(',').map(function (x) { return x.trim(); }).filter(Boolean)
            : ['Spontaneous honeymoon stop'];

          var updated = sanitizeCustomStop({
            id: editId,
            day: targetDay,
            slot: eSlot,
            time: eTime || 'Flexible',
            title: eTitle,
            desc: eTryRaw ? ('Added to Day ' + targetDay + ' · ' + eTryRaw) : ('Spontaneous custom stop added to Day ' + targetDay + '.'),
            highlights: eHighlights,
            mapQuery: eMapQuery || (eTitle + (targetDay <= 3 ? ' North Goa' : ' Lakshadweep')),
            est: eEstRaw ? Number(eEstRaw) : 0,
            tags: [eTag]
          });
          if (!updated) return;

          state.customStops[idx] = updated;
          if (movedDays && !state.showAllDays && !searchQuery.trim()) {
            state.activeDay = targetDay;
          }
          saveState();
          renderDayStopsFlow(editDay);
          if (movedDays) renderDayStopsFlow(targetDay);
          renderBudgetRollupTable();
          syncAtollTierUI();
          syncAllCheckboxesUI();
          syncDayAndFilterUI(false);
          syncTotalsInPlace();
          showToast(movedDays ? ('Moved "' + updated.title + '" to Day ' + targetDay + '.') : ('Updated "' + updated.title + '".'));
          return;
        }

        if (!form.hasAttribute('data-add-stop-form')) return;
        e.preventDefault();

        var dayNum = Number(form.getAttribute('data-add-stop-form'));
        var titleInput = form.querySelector('input[name="title"]');
        var title = titleInput ? titleInput.value.trim() : '';
        if (!title) {
          showToast('Please enter a stop name first.');
          if (titleInput) titleInput.focus();
          return;
        }

        var slot = (form.querySelector('select[name="slot"]') || {}).value || 'Afternoon';
        var time = ((form.querySelector('input[name="time"]') || {}).value || '').trim();
        var tag = (form.querySelector('select[name="tag"]') || {}).value || 'cafes';
        var mapQuery = ((form.querySelector('input[name="mapQuery"]') || {}).value || '').trim();
        var tryRaw = ((form.querySelector('input[name="highlights"]') || {}).value || '').trim();
        var estRaw = ((form.querySelector('input[name="est"]') || {}).value || '').replace(/[^0-9]/g, '');
        var actualRaw = ((form.querySelector('input[name="actual"]') || {}).value || '').replace(/[^0-9]/g, '');

        var highlights = tryRaw
          ? tryRaw.split(',').map(function (x) { return x.trim(); }).filter(Boolean)
          : ['Spontaneous honeymoon stop'];

        var newStop = sanitizeCustomStop({
          id: 'cs_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 5),
          day: dayNum,
          slot: slot,
          time: time || 'Flexible',
          title: title,
          desc: tryRaw ? ('Added to Day ' + dayNum + ' · ' + tryRaw) : ('Spontaneous custom stop added to Day ' + dayNum + '.'),
          highlights: highlights,
          mapQuery: mapQuery || (title + (dayNum <= 3 ? ' North Goa' : ' Lakshadweep')),
          est: estRaw ? Number(estRaw) : 0,
          tags: [tag]
        });

        if (!newStop) return;
        state.customStops.push(newStop);
        if (actualRaw !== '') {
          state.actuals[newStop.id] = actualRaw;
        }
        saveState();

        form.reset();
        var closeDrawer = document.getElementById('add-stop-drawer-' + dayNum);
        if (closeDrawer) {
          closeDrawer.classList.remove('is-open');
          closeDrawer.setAttribute('aria-hidden', 'true');
        }
        var triggerBtn = document.querySelector('.add-stop-trigger[data-day="' + dayNum + '"]');
        if (triggerBtn) triggerBtn.setAttribute('aria-expanded', 'false');

        renderDayStopsFlow(dayNum);
        renderBudgetRollupTable();
        syncAtollTierUI();
        syncAllCheckboxesUI();
        syncDayAndFilterUI(false);
        syncTotalsInPlace();
        showToast('Added "' + newStop.title + '" to Day ' + dayNum + '.');
      });

      /* Focus-Safe Input Delegation */
      document.addEventListener('input', function (e) {
        var el = e.target;
        if (!el || !el.getAttribute) return;

        if (el.id === 'ai-rev-amount') {
          var cleanRev = el.value.replace(/[^0-9]/g, '');
          if (el.value !== cleanRev) el.value = cleanRev;
          return;
        }

        var inputType = el.getAttribute('data-input');

        if (inputType === 'actual') {
          var itemId = el.getAttribute('data-item-id');
          var source = el.getAttribute('data-source');
          var sanitized = el.value.replace(/[^0-9]/g, '');
          if (el.value !== sanitized) {
            el.value = sanitized;
          }
          if (sanitized === '') {
            delete state.actuals[itemId];
          } else {
            state.actuals[itemId] = sanitized;
          }
          saveState();

          var siblingSelector = source === 'itinerary'
            ? '#actual-budget-' + itemId
            : '#actual-itinerary-' + itemId;
          var sibling = document.querySelector(siblingSelector);
          if (sibling && sibling !== el) {
            sibling.value = sanitized;
          }

          syncTotalsInPlace();
          return;
        }

        if (inputType === 'cash-buffer') {
          var cleanBuf = el.value.replace(/[^0-9]/g, '');
          if (el.value !== cleanBuf) el.value = cleanBuf;
          state.islandCashBuffer = cleanBuf;
          saveState();
          syncTotalsInPlace();
          return;
        }

        if (inputType === 'wallet') {
          var wKey = el.getAttribute('data-wallet-key');
          state.wallet[wKey] = el.value;
          saveState();
          syncPhoneLink(wKey, el.value);
          syncTotalsInPlace();
          return;
        }

        if (inputType === 'itinerary-search') {
          searchQuery = el.value || '';
          syncDayAndFilterUI(false);
          return;
        }

        if (inputType === 'stop-note') {
          var noteId = el.getAttribute('data-item-id');
          var noteVal = String(el.value || '').slice(0, 400);
          if (noteVal.trim() === '') {
            delete state.stopNotes[noteId];
          } else {
            state.stopNotes[noteId] = noteVal.trim();
          }
          saveState();
          syncStopNoteUI(noteId);
          return;
        }
      });

      document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') {
          var toolsPopEsc = document.getElementById('header-tools-popover');
          if (toolsPopEsc && toolsPopEsc.classList.contains('is-open')) {
            closeToolsPopover();
            return;
          }
          var iosModal = document.getElementById('ios-install-modal');
          if (iosModal && iosModal.classList.contains('is-open')) {
            setIOSInstallModalOpen(false);
            return;
          }
          var calModal = document.getElementById('calendar-export-modal');
          if (calModal && calModal.classList.contains('is-open')) {
            setCalendarModalOpen(false);
            return;
          }
        }
        var el = e.target;
        if (!el) return;
        if (el.id === 'itinerary-search-input' && e.key === 'Escape' && searchQuery) {
          searchQuery = '';
          el.value = '';
          syncDayAndFilterUI(false);
          return;
        }
        if (el.id === 'budget-cap-input') {
          if (e.key === 'Enter') {
            e.preventDefault();
            var saveCapBtn = document.querySelector('[data-action="save-budget-cap"]');
            if (saveCapBtn) saveCapBtn.click();
          } else if (e.key === 'Escape') {
            var cancelCapBtn = document.getElementById('btn-edit-cap');
            if (cancelCapBtn) cancelCapBtn.click();
          }
        }
      });

      /* Horizontal Touch Swipe Between Days 1–8 (Single-Day Itinerary Mode) */
      (function initItineraryDaySwipe() {
        var swipeZone = document.getElementById('itinerary-days-root');
        if (!swipeZone) return;
        var swipeActive = false;
        var startX = 0;
        var startY = 0;
        var startTime = 0;

        swipeZone.addEventListener('touchstart', function (e) {
          swipeActive = false;
          if (!e.touches || e.touches.length !== 1) return;
          if (state.activeTab !== 'itinerary' || state.showAllDays) return;
          if (String(searchQuery || '').trim().length > 0) return;
          var target = e.target;
          if (target && target.closest && target.closest('input, textarea, select, button, a, label, .day-strip, .table-scroll')) {
            return;
          }
          startX = e.touches[0].clientX;
          startY = e.touches[0].clientY;
          startTime = Date.now();
          swipeActive = true;
        }, { passive: true });

        swipeZone.addEventListener('touchcancel', function () {
          swipeActive = false;
        }, { passive: true });

        swipeZone.addEventListener('touchend', function (e) {
          if (!swipeActive) return;
          swipeActive = false;
          if (!e.changedTouches || !e.changedTouches.length) return;
          var dx = e.changedTouches[0].clientX - startX;
          var dy = e.changedTouches[0].clientY - startY;
          var dt = Date.now() - startTime;
          if (dt >= 700 || Math.abs(dx) < 56 || Math.abs(dx) <= Math.abs(dy) * 1.5) return;

          var maxDay = DAYS.length || 8;
          var nextDay = state.activeDay;
          if (dx < 0 && state.activeDay < maxDay) {
            nextDay = state.activeDay + 1;
          } else if (dx > 0 && state.activeDay > 1) {
            nextDay = state.activeDay - 1;
          }
          if (nextDay === state.activeDay) return;

          state.activeDay = nextDay;
          saveState();
          syncDayAndFilterUI(true);
          triggerDayEnterAnimation(state.activeDay);

          var dayStripEl = document.getElementById('day-strip');
          if (dayStripEl) {
            var rect = dayStripEl.getBoundingClientRect();
            if (rect.top < 0) {
              dayStripEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }
          }

          var dObj = DAYS[state.activeDay - 1];
          if (dObj) {
            showToast('Day ' + dObj.day + ' · ' + dObj.shortDate);
          }
        }, { passive: true });
      })();

      /* Checkbox Change Delegation */
      document.addEventListener('change', function (e) {
        var el = e.target;
        if (!el || !el.getAttribute) return;

        if (el.id === 'ai-receipt-input') {
          var file = el.files && el.files[0] ? el.files[0] : null;
          if (file) {
            compressReceiptImage(file);
          } else {
            clearAiReceipt();
          }
          return;
        }

        if (el.id === 'ai-wallet-doc-input') {
          var wFile = el.files && el.files[0] ? el.files[0] : null;
          if (wFile) {
            prepareAiWalletDocFile(wFile);
          } else {
            clearAiWalletDoc();
          }
          return;
        }

        if (el.hasAttribute('data-wallet-review-cb')) {
          syncWalletReviewSaveButton();
          return;
        }

        if (el.hasAttribute('data-cal-opt')) {
          syncCalendarModalUI();
          return;
        }

        if (el.id === 'ai-rev-target') {
          syncExpenseTargetFields();
          return;
        }

        var checkType = el.getAttribute('data-check-type');
        if (checkType) {
          var id = el.getAttribute('data-item-id');
          var isChecked = Boolean(el.checked);

          if (checkType === 'stop') {
            state.checkedStops[id] = isChecked;
          } else if (checkType === 'day-item') {
            state.checkedDayItems[id] = isChecked;
          } else if (checkType === 'master') {
            state.checkedMaster[id] = isChecked;
          } else if (checkType === 'packing') {
            state.checkedPacking[id] = isChecked;
          }

          if (isChecked && el.parentNode && el.parentNode.classList && el.parentNode.classList.contains('check-hit')) {
            var hitEl = el.parentNode;
            hitEl.classList.remove('is-animating');
            void hitEl.offsetWidth;
            hitEl.classList.add('is-animating');
            if (hitEl._checkAnimTimer) clearTimeout(hitEl._checkAnimTimer);
            hitEl._checkAnimTimer = setTimeout(function () {
              hitEl.classList.remove('is-animating');
            }, 440);
          }

          saveState();
          syncAllCheckboxesUI();
          return;
        }
      });

      /* ---------- Warm Dark Mode, Offline Indicator, Multi-Tab Sync & PWA Controller ---------- */
      function applyTheme(theme, persist) {
        var isDark = theme === 'dark';
        if (isDark) {
          document.documentElement.setAttribute('data-theme', 'dark');
        } else {
          document.documentElement.removeAttribute('data-theme');
        }
        var metaTheme = document.getElementById('meta-theme-color');
        if (metaTheme) metaTheme.setAttribute('content', isDark ? '#161412' : '#0d9488');
        var btn = document.getElementById('btn-theme-toggle');
        var label = document.getElementById('theme-toggle-label');
        var moon = document.getElementById('theme-icon-moon');
        var sun = document.getElementById('theme-icon-sun');
        if (btn) btn.setAttribute('aria-pressed', isDark ? 'true' : 'false');
        if (label) label.textContent = isDark ? 'Light' : 'Night';
        if (moon) moon.style.display = isDark ? 'none' : '';
        if (sun) sun.style.display = isDark ? '' : 'none';
        if (persist) {
          SafeStorage.set(THEME_KEY, isDark ? 'dark' : 'light');
        }
      }

      function syncOnlineStatusUI() {
        var bar = document.getElementById('offline-status-bar');
        var isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
        if (bar) bar.classList.toggle('is-visible', isOffline);
        syncClimateUI();
        syncAiOfflineControls();
      }

      function isRunningStandalone() {
        return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
          window.navigator.standalone === true;
      }

      function isIOSDevice() {
        var ua = (window.navigator.userAgent || '').toLowerCase();
        return /iphone|ipad|ipod/.test(ua) || (ua.indexOf('macintosh') !== -1 && 'ontouchend' in document);
      }

      function syncPWAInstallButtonUI() {
        var btn = document.getElementById('btn-install-app');
        var label = document.getElementById('install-app-label');
        if (!btn) return;
        if (isRunningStandalone()) {
          btn.classList.remove('is-visible');
          return;
        }
        if (deferredInstallPrompt) {
          if (label) label.textContent = 'Install App';
          btn.classList.add('is-visible');
        } else if (isIOSDevice()) {
          if (label) label.textContent = 'Add to Home';
          btn.classList.add('is-visible');
        } else {
          btn.classList.remove('is-visible');
        }
      }

      function setIOSInstallModalOpen(open) {
        var modal = document.getElementById('ios-install-modal');
        if (!modal) return;
        if (open) {
          openManagedModal(modal);
        } else {
          closeManagedModal(modal);
        }
      }

      function handleInstallPWAClick() {
        if (deferredInstallPrompt) {
          deferredInstallPrompt.prompt();
          deferredInstallPrompt.userChoice.then(function (choice) {
            if (choice && choice.outcome === 'accepted') {
              deferredInstallPrompt = null;
              syncPWAInstallButtonUI();
              showToast('Installed! Your pocket guide now works offline from your Home Screen.');
            }
          }).catch(function () {});
          return;
        }
        if (isIOSDevice()) {
          setIOSInstallModalOpen(true);
        }
      }

      function initPWA() {
        syncPWAInstallButtonUI();

        window.addEventListener('beforeinstallprompt', function (e) {
          e.preventDefault();
          deferredInstallPrompt = e;
          syncPWAInstallButtonUI();
        });

        window.addEventListener('appinstalled', function () {
          deferredInstallPrompt = null;
          syncPWAInstallButtonUI();
        });

        /* Register relative-path Service Worker (GitHub Pages subpath safe) */
        if ('serviceWorker' in navigator && (window.location.protocol === 'https:' || window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
          window.addEventListener('load', function () {
            navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(function () {
              /* Silently ignore if SW registration is unavailable in sandboxed previews */
            });
          });
        }
      }

      window.addEventListener('online', function () {
        syncOnlineStatusUI();
        fetchAllLiveWeatherNonBlocking();
      });
      window.addEventListener('offline', syncOnlineStatusUI);

      /* Multi-Tab Live State & Theme Sync */
      window.addEventListener('storage', function (e) {
        if (!e) return;
        if (e.key === THEME_KEY && (e.newValue === 'dark' || e.newValue === 'light')) {
          applyTheme(e.newValue, false);
          return;
        }
        if (e.key === STORAGE_KEY && e.newValue) {
          state = parseStateFromRaw(e.newValue);
          refreshEntireUIFromState(true);
        }
      });

      /* ---------- Boot ---------- */
      applyTheme(SafeStorage.get(THEME_KEY) === 'dark' ? 'dark' : 'light', false);
      loadCachedWeather();
      applyTripAutoOpenIfNeeded();

      renderDayStrip();
      renderFilterRow();
      renderItineraryDays();
      renderWalletFields('wallet-grid', WALLET_FIELDS);
      renderWalletFields('emergency-wallet-grid', EMERGENCY_FIELDS);
      renderMasterChecklist();
      renderPackingChecklist();
      renderCategoryBreakdown();
      renderBudgetRollupTable();

      syncClimateUI();
      syncTabsUI();
      syncProtocolUI();
      syncPackingUI();
      syncAtollTierUI();
      syncAllInputsFromState();
      syncAllCheckboxesUI();
      syncDayAndFilterUI(false);
      syncTripClockUI();
      syncTotalsInPlace();
      syncOnlineStatusUI();
      syncStorageWarningUI();
      initPWA();

      /* Expose clean bridge for modular upgrades (Cloud Sync, QR, Google Maps, Voice, Keepsake PDF) */
      window.__HONEYMOON_BRIDGE__ = {
        getState: function () {
          return state;
        },
        applyCloudState: function (remotePayload) {
          if (!remotePayload || typeof remotePayload !== 'object') return;
          var merged = parseStateFromRaw(JSON.stringify({
            version: remotePayload.version !== undefined ? remotePayload.version : state.version,
            activeTab: state.activeTab,
            activeDay: state.activeDay,
            showAllDays: state.showAllDays,
            activeFilter: state.activeFilter,
            climateRegion: state.climateRegion,
            protocolOpen: state.protocolOpen,
            packingOpen: state.packingOpen,
            lastAutoOpenedDate: state.lastAutoOpenedDate,
            atollTier: remotePayload.atollTier !== undefined ? remotePayload.atollTier : state.atollTier,
            budgetCap: remotePayload.budgetCap !== undefined ? remotePayload.budgetCap : state.budgetCap,
            islandCashBuffer: remotePayload.islandCashBuffer !== undefined ? remotePayload.islandCashBuffer : state.islandCashBuffer,
            checkedStops: remotePayload.checkedStops !== undefined ? remotePayload.checkedStops : state.checkedStops,
            checkedDayItems: remotePayload.checkedDayItems !== undefined ? remotePayload.checkedDayItems : state.checkedDayItems,
            checkedMaster: remotePayload.checkedMaster !== undefined ? remotePayload.checkedMaster : state.checkedMaster,
            checkedPacking: remotePayload.checkedPacking !== undefined ? remotePayload.checkedPacking : state.checkedPacking,
            actuals: remotePayload.actuals !== undefined ? remotePayload.actuals : state.actuals,
            wallet: remotePayload.wallet !== undefined ? remotePayload.wallet : state.wallet,
            paymentModes: remotePayload.paymentModes !== undefined ? remotePayload.paymentModes : state.paymentModes,
            stopNotes: remotePayload.stopNotes !== undefined ? remotePayload.stopNotes : state.stopNotes,
            skippedStops: remotePayload.skippedStops !== undefined ? remotePayload.skippedStops : state.skippedStops,
            stopOrder: remotePayload.stopOrder !== undefined ? remotePayload.stopOrder : state.stopOrder,
            customStops: remotePayload.customStops !== undefined ? remotePayload.customStops : state.customStops,
            customPacking: remotePayload.customPacking !== undefined ? remotePayload.customPacking : state.customPacking,
            savedRecap: remotePayload.savedRecap !== undefined ? remotePayload.savedRecap : state.savedRecap
          }));
          state = merged;
          try {
            SafeStorage.set(STORAGE_KEY, JSON.stringify(state));
          } catch (_) {
            /* Ignore */
          }
          refreshEntireUIFromState(true);
        },
        getStopsForMap: function (scope) {
          var out = [];
          var minDay = 1;
          var maxDay = 8;
          if (scope === 'goa') {
            minDay = 1;
            maxDay = 3;
          } else if (scope === 'lakshadweep') {
            minDay = 4;
            maxDay = 8;
          } else if (scope !== 'all') {
            var num = Number(scope);
            if (num >= 1 && num <= 8) {
              minDay = num;
              maxDay = num;
            }
          }
          for (var dIdx = 0; dIdx < DAYS.length; dIdx++) {
            var d = DAYS[dIdx];
            if (d.day < minDay || d.day > maxDay) continue;
            var dayStops = getStopsForDay(d.day);
            for (var sIdx = 0; sIdx < dayStops.length; sIdx++) {
              var s = dayStops[sIdx];
              out.push({
                id: s.id,
                day: d.day,
                dayDate: d.shortDate,
                region: d.region,
                slot: s.slot,
                time: s.time || 'Flexible',
                title: s.title,
                desc: s.desc || '',
                highlights: Array.isArray(s.highlights) ? s.highlights : [],
                mapQuery: s.mapQuery || (s.title + (d.day <= 3 ? ' North Goa' : ' Lakshadweep')),
                est: Number(s.est) || 0,
                actual: parseActualValue(state.actuals[s.id]),
                checked: Boolean(state.checkedStops[s.id]),
                note: (state.stopNotes && state.stopNotes[s.id]) || '',
                isCustom: Boolean(s.isCustom)
              });
            }
          }
          return out;
        },
        getOfflineShareUrl: function () {
          return encodeSyncCode().then(function (code) {
            return window.location.origin + window.location.pathname + '#sync=' + encodeURIComponent(code);
          });
        },
        toggleStopChecked: function (stopId) {
          state.checkedStops[stopId] = !state.checkedStops[stopId];
          saveState();
          syncAllCheckboxesUI();
        },
        extractFromUploadedDoc: function (doc) {
          if (!doc || !doc.dataUrl || !doc.mimeType) return Promise.resolve();
          var allowed = { 'image/jpeg': true, 'image/png': true, 'image/webp': true, 'application/pdf': true };
          if (!allowed[doc.mimeType]) {
            return Promise.resolve();
          }
          var commaIdx = doc.dataUrl.indexOf(',');
          var base64Data = commaIdx !== -1 ? doc.dataUrl.slice(commaIdx + 1) : doc.dataUrl;
          if (!base64Data || base64Data.length > 3500000) {
            setAiStatus('ai-wallet-scan-status', 'Saved offline — file is too large for automatic reading.', false);
            return Promise.resolve();
          }
          aiBusy.walletScan = true;
          setAiStatus('ai-wallet-scan-status', 'Reading "' + (doc.name || 'document') + '" for booking details…', false);
          return postAiEndpoint({
            mode: 'wallet_scan',
            text: '',
            currentWallet: state.wallet || {},
            document: { mimeType: doc.mimeType, data: base64Data }
          }).then(function (data) {
            if (!data || !data.scan) return;
            aiPendingWalletScan = data.scan;
            populateWalletScanReview(data.scan);
            var count = Array.isArray(data.scan.fields) ? data.scan.fields.length : 0;
            setAiStatus(
              'ai-wallet-scan-status',
              count > 0
                ? ('Found ' + count + ' detail' + (count === 1 ? '' : 's') + ' — tap Save Details to fill your bookings.')
                : 'File saved offline — no booking details found automatically.',
              false
            );
          }).catch(function (err) {
            setAiStatus(
              'ai-wallet-scan-status',
              'File saved offline. ' + ((err && err.message) ? err.message : 'You can tap Extract later when online.'),
              false
            );
          }).finally(function () {
            aiBusy.walletScan = false;
          });
        },
        switchTab: function (tab) {
          if (['itinerary', 'logistics', 'budget'].indexOf(tab) !== -1) {
            state.activeTab = tab;
            saveState();
            syncTabsUI();
          }
        },
        formatINR: formatINR,
        escapeHtml: escapeHtml,
        showToast: showToast,
        copyToClipboard: copyToClipboard
      };

      function renderFallbackRouteDirectory(scope) {
        var listEl = document.getElementById('route-map-stop-list');
        var statusEl = document.getElementById('route-map-status');
        var canvasEl = document.getElementById('route-map-canvas');
        var scopeBtns = document.querySelectorAll('[data-upgrade-action="map-scope"]');
        for (var bi = 0; bi < scopeBtns.length; bi++) {
          var isAct = scopeBtns[bi].getAttribute('data-scope') === scope;
          scopeBtns[bi].classList.toggle('is-active', isAct);
          scopeBtns[bi].setAttribute('aria-pressed', isAct ? 'true' : 'false');
        }
        if (canvasEl) canvasEl.style.display = 'none';
        if (statusEl) {
          statusEl.textContent = 'Route Stop Directory — tap Maps on any stop for turn-by-turn directions.';
          statusEl.style.display = '';
        }
        if (!listEl || !window.__HONEYMOON_BRIDGE__) return;
        listEl.innerHTML = renderRouteDirectoryHtml(window.__HONEYMOON_BRIDGE__.getStopsForMap(scope), { interactive: false });
      }

      /* Centralized Bottom-Sheet & Modal Background Scroll Lock (iOS + Android) */
      (function initSheetScrollLock() {
        var sheetIds = ['header-tools-popover', 'sync-sheet-modal', 'print-keepsake-modal', 'calendar-export-modal', 'ios-install-modal'];
        function syncScrollLock() {
          var isPhone = window.innerWidth <= 768;
          var anyOpen = false;
          for (var i = 0; i < sheetIds.length; i++) {
            var el = document.getElementById(sheetIds[i]);
            if (el && el.classList.contains('is-open')) {
              if (sheetIds[i] !== 'header-tools-popover' || isPhone) {
                anyOpen = true;
                break;
              }
            }
          }
          document.documentElement.classList.toggle('sheet-scroll-lock', anyOpen);
          document.body.classList.toggle('sheet-scroll-lock', anyOpen);
        }

        if (typeof MutationObserver !== 'undefined') {
          var observer = new MutationObserver(syncScrollLock);
          for (var j = 0; j < sheetIds.length; j++) {
            var targetEl = document.getElementById(sheetIds[j]);
            if (targetEl) {
              observer.observe(targetEl, { attributes: true, attributeFilter: ['class'] });
            }
          }
        }
        window.addEventListener('resize', syncScrollLock);
        syncScrollLock();
      })();

      try {
        window.dispatchEvent(new CustomEvent('honeymoon-bridge-ready'));
      } catch (_) {
        /* Ignore */
      }

      /* Hydrate title & date metadata from centralized tripConfig */
      var titleEl = document.getElementById('site-title');
      var dateEl = document.getElementById('site-date-label');
      if (titleEl) titleEl.textContent = TRIP_CONFIG.title;
      if (dateEl) dateEl.textContent = TRIP_CONFIG.dateLabel;

      /* Wire JSON backup import */
      var jsonImportInput = document.getElementById('json-backup-input');
      if (jsonImportInput) {
        jsonImportInput.addEventListener('change', function () {
          var file = jsonImportInput.files && jsonImportInput.files[0];
          if (!file) return;
          var reader = new FileReader();
          reader.onload = function () {
            try {
              var parsed = JSON.parse(String(reader.result || '{}'));
              var rawState = parsed && parsed.state && typeof parsed.state === 'object' ? parsed.state : parsed;
              var clean = sanitizeStateForFirestore(rawState);
              captureUndoSnapshot('Import JSON backup');
              state = parseStateFromRaw(JSON.stringify(Object.assign({}, state, clean)));
              saveState();
              refreshEntireUIFromState(false);
              showToast('Backup restored successfully.', { undoable: true });
            } catch (_) {
              showToast('Invalid JSON backup file.');
            }
          };
          reader.readAsText(file);
          jsonImportInput.value = '';
        });
      }

      /* Wire WAI-ARIA roving tabindex on both desktop & mobile tablists */
      wireRovingTablist(document.querySelector('.main-tabs'));
      wireRovingTablist(document.querySelector('.mobile-bottom-nav'));

      /* Global keyboard shortcuts: / or Ctrl/Cmd+K -> search, [ / ] -> previous/next day */
      document.addEventListener('keydown', function (e) {
        var tag = (e.target && e.target.tagName) ? e.target.tagName.toLowerCase() : '';
        var isEditing = tag === 'input' || tag === 'textarea' || tag === 'select' || (e.target && e.target.isContentEditable);
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
          e.preventDefault();
          state.activeTab = 'itinerary';
          syncTabsUI();
          var filterDrawer = document.getElementById('itinerary-filter-drawer');
          if (filterDrawer && !filterDrawer.classList.contains('is-open')) {
            filterDrawer.classList.add('is-open');
            filterDrawer.setAttribute('aria-hidden', 'false');
          }
          var sIn = document.getElementById('itinerary-search-input');
          if (sIn) sIn.focus();
          return;
        }
        if (isEditing) return;
        if (e.key === '/') {
          e.preventDefault();
          state.activeTab = 'itinerary';
          syncTabsUI();
          var fd = document.getElementById('itinerary-filter-drawer');
          if (fd && !fd.classList.contains('is-open')) {
            fd.classList.add('is-open');
            fd.setAttribute('aria-hidden', 'false');
          }
          var sEl = document.getElementById('itinerary-search-input');
          if (sEl) sEl.focus();
        } else if (e.key === '[' && state.activeTab === 'itinerary' && state.activeDay > 1) {
          state.activeDay -= 1;
          saveState();
          syncDayAndFilterUI(true);
          syncTotalsInPlace();
        } else if (e.key === ']' && state.activeTab === 'itinerary' && state.activeDay < DAYS.length) {
          state.activeDay += 1;
          saveState();
          syncDayAndFilterUI(true);
          syncTotalsInPlace();
        }
      });

      var resetModalEl = document.getElementById('reset-data-modal');
      if (resetModalEl) {
        resetModalEl.addEventListener('click', function (ev) {
          if (ev.target === resetModalEl) closeManagedModal(resetModalEl);
        });
      }
      document.addEventListener('keydown', function (ev) {
        if (ev.key === 'Escape' && resetModalEl && resetModalEl.classList.contains('is-open')) {
          closeManagedModal(resetModalEl);
        }
      });

      /* Sticky mobile day/progress indicator on scroll */
      var stickyBar = document.getElementById('mobile-sticky-daybar');
      var siteHeader = document.querySelector('.site-header');
      if (stickyBar && siteHeader && typeof window.addEventListener === 'function') {
        window.addEventListener('scroll', function () {
          if (window.innerWidth > 768 || state.activeTab !== 'itinerary') {
            stickyBar.classList.remove('is-visible');
            return;
          }
          var rect = siteHeader.getBoundingClientRect();
          stickyBar.classList.toggle('is-visible', rect.bottom < 0);
        }, { passive: true });
      }

      /* Non-blocking background tasks after synchronous offline render */
      fetchAllLiveWeatherNonBlocking();
    })();
