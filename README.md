# Goa & Lakshadweep Pocket Travel Guide

An offline-first Progressive Web App (PWA) for planning and tracking a 7-night / 8-day itinerary across North Goa and Lakshadweep. It combines a day-by-day schedule, flight logistics, booking wallet, offline boarding-pass vault, budget tracker, interactive route map, two-device sync, calendar/PDF exports, and an optional Gemini-powered Trip Assistant.

## Features

- **Day-by-Day Itinerary:** 8-day schedule with region accent stripes, experience filters, instant cross-day search (`/` or `Ctrl/Cmd+K`), keyboard day switching (`[` / `]`), trip clock / auto-open current day, sticky mobile day/progress bar, custom stops, skip/restore and up/down reordering for any stop, per-stop notes, and a 10-step undo stack.
- **Trip Readiness Overview:** At-a-glance card tracking saved flight PNRs, entry permit status, packing completion, island cash target, and the next upcoming milestone from `src/data/tripConfig.js`.
- **Interactive Route Map:** Google Maps Platform integration with Places resolution, driving routes for Goa days, lagoon transfer arcs for island days, segmented region controls + compact day dropdown, and automatic fallback to an offline stop directory with direct Maps links.
- **Flights, Wallet & Offline Document Vault:**
  - 4-leg flight table (`DEL -> GOX -> AGX -> GOX -> DEL`).
  - Live Booking & Permit Wallet with readiness badge (`X/Y ready`), one-tap `tel:` links, and one-tap Copy buttons.
  - Local-only **IndexedDB Document Vault** for saving boarding passes, entry permits, hotel vouchers, and ID images/PDFs (max 5 MB each) with full-screen offline preview — never uploaded to cloud sync.
  - Rain/rough-sea backup protocol, ATR-72 smart packing checklist, and regional travel rules.
- **Budget & Checklist:** Configurable budget cap, **Day-by-Day Spend Pacing SVG bar chart** (estimated vs. actual, flagging over-budget days), 5-category spend breakdown, payment mode tracking (`Prepaid`, `Goa UPI`, `Island Cash` / ATM planner), stay tier toggle, master pre-trip checklist, CSV export, and clipboard summary.
- **Trip Assistant (Optional AI):**
  - Expense & receipt photo parser (JPG, PNG, WebP).
  - Ticket, hotel, and permit document scanner (JPG, PNG, WebP, PDF) for populating the Booking Wallet.
  - Practical trip concierge with weather-aware backup stop suggestions.
  - Memory recap generator (keepsake journal or short messaging update).
  - Hybrid voice input using Web Speech API with `MediaRecorder` + server-side transcription fallback.
  - Live status badges synced across both desktop and mobile navigation (`GET ./api/health`).
- **Offline-First, Weather & Multi-Device Sync:**
  - Local persistence with storage health detection (`SafeStorage`), warm dark mode, and unified system sans typography throughout.
  - Enriched non-blocking weather via Open-Meteo (daily min/max, rain probability, UV index, sunset time) plus Open-Meteo Marine API wave height and rough-sea caution alerts for Agatti (cached locally offline).
  - Build-time service worker precaching (`public/sw.js` + `scripts/generate-sw-precache.mjs`) and PWA launch shortcuts (`Wallet`, `Map`, `Log`, `Budget`).
  - Real-time cloud sync via **lazy-loaded** Firebase Auth (Google Sign-In) and Firestore with field-level diff updates, background flush on `visibilitychange`/`pagehide`/`online`, CSPRNG invite codes, owner cleanup, and QR invite pairing.
  - Fully offline snapshot sync via compressed `#sync=` links, QR codes, and full **JSON Backup Export/Import**.
- **Exports & Accessibility:**
  - Universal `.ics` calendar export with IST-to-UTC conversion and RFC 5545 line folding, plus Google Calendar quick-add links.
  - Printable Keepsake PDF view and a **1-Page Passport Cheat Sheet** option (flights, PNRs, permit ID, emergency contacts).
  - Skip-to-main-content link, WAI-ARIA roving `tabindex` keyboard navigation across desktop/mobile tablists, and modal focus trapping with focus restoration on close.

## Architecture

```mermaid
flowchart LR
  subgraph Client["Browser / PWA (Offline-First)"]
    HTML["index.html\nMarkup, a11y landmarks & FOUC guard"]
    CSS["src/styles/app.css\nUnified sans theme & print sheets"]
    CFG["src/data/tripConfig.js\nCentralized trip metadata"]
    DATA["src/data/tripData.js"]
    APP["src/core/appController.js\nUI, state, undo stack & exports"]
    CORE["src/core/{format,calendar,syncCodec}.ts\nsrc/shared/{stateSchema,routeDirectory,\nmodalFocus,spendChart,weatherMarine,docVault}.ts"]
    UPG["src/upgrades.ts\nwindow.__HONEYMOON_BRIDGE__"]
    FB["src/firebaseCloud.ts (lazy)\nFirestore field-diff sync + flush"]
    QR["src/qrSync.ts (lazy)\nQRCode SVG pairing"]
    MAP["src/routeMap.ts\nGoogle Maps JS API"]
    VOICE["src/voiceInput.ts\nSpeech + MediaRecorder"]
    IDB["IndexedDB\nLocal-only Document Vault"]
    SW["public/sw.js\nPrecached offline SW"]
  end

  subgraph Server["Backend (Dual Runtime)"]
    EXPRESS["server.ts\nExpress + Vite dev/prod"]
    VERCEL_AI["api/ai.ts\nServerless AI handler"]
    VERCEL_H["api/health.ts\nHealth probe"]
  end

  subgraph External["External Services"]
    GEMINI["Gemini API (@google/genai)"]
    FIRESTORE["Firebase Auth + Firestore"]
    GMAPS["Google Maps Platform"]
    METEO["Open-Meteo Weather & Marine APIs"]
  end

  HTML --> APP
  CSS --> HTML
  CFG --> APP
  CFG --> UPG
  DATA --> APP
  CORE --> APP
  CORE --> FB
  CORE --> UPG
  APP -->|"honeymoon-bridge-ready"| UPG
  UPG -.->|"dynamic import()"| FB
  UPG -.->|"dynamic import()"| QR
  UPG --> MAP
  UPG --> VOICE
  UPG --> IDB
  APP -->|"GET forecast & marine"| METEO
  APP -->|"POST ./api/ai"| VERCEL_AI
  VOICE -->|"POST ./api/ai"| VERCEL_AI
  UPG -->|"GET ./api/health"| VERCEL_H
  EXPRESS --> VERCEL_AI
  EXPRESS --> VERCEL_H
  VERCEL_AI --> GEMINI
  FB --> FIRESTORE
  MAP --> GMAPS
  SW -.->|"precaches dist/assets/*"| HTML
```

### Key Files

| Path | Responsibility |
| --- | --- |
| `index.html` | App markup, skip link, readiness card, vault UI, modals, and initial theme guard |
| `src/styles/app.css` | Light/dark theme styles, unified sans font tokens, chart/vault styles, and print layouts |
| `src/data/tripConfig.js` | Single config module for title, dates, storage keys, regions, coordinates, and milestones |
| `src/data/tripData.js` | Itinerary stops, stays, checklists, spend categories, and defaults |
| `src/core/appController.js` | State management, 10-step undo, rendering, search/filters, weather, backups, exports, AI UI |
| `src/core/{format,calendar,syncCodec}.ts` | Pure, unit-tested helpers for formatting, `.ics` export, and offline sync codes |
| `src/shared/stateSchema.ts` | Shared Firestore allowlist (incl. `skippedStops`, `stopOrder`), CSPRNG codes, and diff sync |
| `src/shared/docVault.ts` | Local-only IndexedDB boarding-pass & permit storage with MIME/size validation |
| `src/shared/weatherMarine.ts` | Open-Meteo daily forecast & Marine API wave-height parser with sea-caution detection |
| `src/shared/spendChart.ts` | Zero-dependency inline SVG daily spend bar chart renderer |
| `src/shared/modalFocus.ts` | Modal focus trap, focus restoration, and WAI-ARIA roving `tabindex` tablist wiring |
| `src/shared/routeDirectory.ts` | Shared offline stop directory renderer |
| `src/upgrades.ts` | Progressive enhancement layer lazy-loading Firebase & QRCode, vault UI, shortcuts, health probe |
| `src/firebaseCloud.ts` | Google Sign-In, live Firestore listener, field-level diff updates, background flush, owner cleanup |
| `src/routeMap.ts` | Google Maps loader, Places lookup, driving routes, lagoon arcs, configurable Map ID & quota guard |
| `src/voiceInput.ts` | Hybrid browser speech recognition and audio upload fallback |
| `src/qrSync.ts` | SVG QR code generator for live invite links and offline snapshots |
| `api/ai.ts` | Serverless/Express AI handler (5 MB cap, origin guard, rate limiter, schema validation) |
| `api/health.ts` | Non-secret AI availability probe (`{ ok, aiConfigured }`) |
| `server.ts` | Local/Node Express server wrapping Vite middleware (dev) or `dist/` (prod) |
| `scripts/generate-sw-precache.mjs` | Build step injecting all Vite-hashed `dist/assets/*` files and hash version into `dist/sw.js` |
| `firestore.rules` & `security_spec.md` | Hardened Firestore security rules and security specification |
| `.github/workflows/ci.yml` | Automated CI running `npm ci`, `lint`, `test`, `test:rules`, and `build` |

### Bundle Splitting

Firebase Auth/Firestore and `qrcode` are dynamically imported only when needed (or automatically on boot when `?join=` is present or a returning signed-in session hint is stored). This keeps the initial JS bundle compact (`~197 kB` raw / `~60 kB` gzip) while still precaching all chunks in `dist/sw.js` for offline use.

## Getting Started

### Prerequisites

- **Node.js `>=22.18.0`** (Node 24 LTS recommended for Firebase 13 engine compatibility)
- **npm** (used by `vercel.json` and GitHub Actions CI)

### Local Setup

```bash
npm install
cp .env.example .env
npm run dev
```

Open `http://localhost:3000`. All itinerary, logistics, document vault, budget, export, and offline sync features work immediately without API keys. To adapt the guide for another trip, edit `src/data/tripConfig.js` and `src/data/tripData.js`.

### Environment Variables

| Variable | Required | Description |
| --- | --- | --- |
| `GEMINI_API_KEY` | For AI tab | Server-side Gemini API key used by `api/ai.ts` and `api/health.ts` |
| `GEMINI_MODEL` | Optional | Override default text/vision model ID |
| `GEMINI_TRANSCRIBE_MODEL` | Optional | Override default audio transcription model ID |
| `ALLOWED_ORIGINS` | Optional | Comma-separated allowlist of `Origin` headers accepted by `POST /api/ai` |
| `VITE_GOOGLE_MAPS_API_KEY` | For live map | Browser key for Google Maps JavaScript, Places, and Routes APIs |
| `VITE_GOOGLE_MAPS_MAP_ID` | Optional | Custom Google Maps Platform Map ID (defaults to `DEMO_MAP_ID`) |
| `APP_URL` | Optional | Public URL where the app is hosted |

### Scripts

| Command | Action |
| --- | --- |
| `npm run dev` | Start Express + Vite dev server (`tsx server.ts`) |
| `npm run start` | Start the Node/Express server (`tsx server.ts`; set `NODE_ENV=production` after `npm run build`) |
| `npm run build` | Build production bundle into `dist/` and inject precache manifest into `dist/sw.js` |
| `npm run preview` | Preview the built static `dist/` bundle via Vite |
| `npm run lint` | Run TypeScript typechecking (`tsc --noEmit`) and Firestore rules linting (`eslint firestore.rules`) |
| `npm test` | Run unit tests (`tests/*.test.ts`) using Node's built-in test runner |
| `npm run test:rules` | Run Firestore security rules invariant checks (`firestore.rules.test.ts`) |
| `npm run clean` | Remove build artifacts (`dist`, `server.js`) |

## Deployment

### Vercel (Primary)

The repository includes `vercel.json`, which builds `dist/` and deploys `api/ai.ts` (with `maxDuration: 30`) and `api/health.ts` as serverless functions.

1. Connect the repository in Vercel.
2. Add `GEMINI_API_KEY` and (optionally) `VITE_GOOGLE_MAPS_API_KEY`, `VITE_GOOGLE_MAPS_MAP_ID`, and `ALLOWED_ORIGINS` under **Project Settings -> Environment Variables**.
3. Deploy. Vercel runs `npm run build` and serves both static assets and `/api/*` endpoints.

> **Note:** Rate limiting in `api/ai.ts` is best-effort per warm serverless instance. For strict distributed rate limiting on a public deployment, pair the endpoint with Vercel Firewall/WAF rules or an external store (e.g., Upstash Redis).

### Local / Node Express Hosting

```bash
npm run build
NODE_ENV=production npm start
```

### Static Hosting (e.g., GitHub Pages)

The app uses relative asset paths (`./manifest.webmanifest`, `./sw.js`, `./api/ai`) so it can be served statically from a subpath. When hosted on a static-only host, the itinerary, logistics, offline document vault, budget, calendar export, print keepsake, JSON backup, offline QR sync, and Firebase sync all work client-side/offline, while the AI Trip Assistant gracefully reports that `/api/ai` is unavailable.

### Firebase Configuration

1. Update `firebase-applet-config.json` with your own Firebase project settings if self-hosting.
2. Deploy `firestore.rules` to your Firestore database.
3. Add your hosting domain(s) under **Firebase Console -> Authentication -> Settings -> Authorized domains**.
4. Restrict browser API keys (Firebase & Google Maps) by HTTP referrer in Google Cloud Console.

## Security & Data Model

See [`security_spec.md`](security_spec.md), [`firebase-blueprint.json`](firebase-blueprint.json), and [`firestore.rules`](firestore.rules) for the full specification:

- **Default deny:** All unmatched Firestore paths are explicitly denied.
- **Private user pointers (`/users/{userId}`):** Readable and writable only by the matching verified user; collection listing disabled.
- **Shared trip spaces (`/trips/{tripId}`):** Capped at `1..4` verified members with immutable `ownerUid` and `inviteCode`, server-timestamp checks (`request.time`), strict key allowlists (including `skippedStops` and `stopOrder`), CSPRNG-generated invite codes, background sync flush, and field-level diff updates to protect concurrent offline edits.
- **Local-only document vault:** Uploaded boarding passes and permits reside strictly in browser IndexedDB (`docVault.ts`) and are never transmitted to Firestore.
- **API hardening:** `api/ai.ts` validates request modes/MIME types/schemas, caps request bodies at 5 MB (including streaming reads), blocks `Sec-Fetch-Site: cross-site` browser requests, supports `ALLOWED_ORIGINS`, and applies per-IP rate limiting.

## License

Licensed under the [Apache License 2.0](LICENSE).
