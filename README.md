# Goa & Lakshadweep Pocket Travel Guide

A calm, offline-first Progressive Web App (PWA) for an 8-day North Goa and Lakshadweep trip. Designed around **3 simple tabs** — **Trip**, **Bookings**, and **Budget** — with zero-clutter progressive disclosure and automatic document extraction when online.

## Features

- **Trip Tab:**
  - Compact, tap-to-expand stop rows (checkbox, time, title, cost, and Maps pin) so Day 1 is immediately visible above the fold.
  - Tap any row to view highlights, log spend, add a personal note, reorder (`↑`/`↓`), skip/restore, or edit custom stops.
  - Day 1–8 strip, optional **Map** view (Google Maps Platform with offline directory fallback), search (`/` or `Ctrl/Cmd+K`), keyboard day switching (`[`/`]`), and a sticky mobile day indicator.
  - 10-step undo stack on edits and resets.
- **Bookings Tab:**
  - 1-line readiness summary (flight PNRs, permit status, packing count, next milestone).
  - 4-leg flight schedule with one-tap **Add to Calendar** (`.ics` + Google Calendar links).
  - **Unified Tickets & Docs:** Upload a boarding pass, permit, or hotel PDF/image **once** — it is saved privately on the device (IndexedDB) for instant offline viewing **and** automatically scanned (`POST ./api/ai`, `wallet_scan`) to extract PNRs, permit IDs, stays, and emergency contacts with zero manual double-entry. Saved files can also be re-extracted later when back online, and manual editing remains available in a quiet collapsible drawer.
  - Collapsed accordions for **Packing List** and **Important Rules & Weather Backup**.
- **Budget Tab:**
  - Single hero spending card (logged spend vs. cap, progress bar, buffer, and island cash to withdraw).
  - Inline **Log Expense** bar (type a note like *"Dinner 3400 UPI"* or snap a receipt photo).
  - Collapsed accordions for **Breakdown & Cash Split** (with an inline SVG daily pacing chart that stays hidden until spend is logged), **Island Stay Option**, **Pre-Trip Booking Checklist**, and **All Expenses & Export** (`CSV` / clipboard summary).
- **Sync, Backup & Offline Reliability:**
  - Live two-device sync via **lazy-loaded** Firebase Auth & Firestore with field-level diff updates, background flush (`visibilitychange`/`pagehide`/`online`), CSPRNG join codes, and invite QR codes.
  - Full **`.json` Backup & Restore** inside the Sync modal.
  - Single consolidated **Reset Data** dialog inside `Options` (`⋯`).
  - Build-time service worker precaching (`public/sw.js` + `scripts/generate-sw-precache.mjs`), unified system sans typography, dark mode, enriched Open-Meteo weather + Agatti Marine wave-height alerts, printable full guide, and a **1-Page Passport Cheat Sheet** print mode.
  - Accessibility: skip-to-main-content link, WAI-ARIA roving `tabindex` tablists, and modal focus trapping/restoration.

## Architecture

```mermaid
flowchart LR
  subgraph Client["Browser / PWA (Offline-First)"]
    HTML["index.html\n3-tab markup & FOUC guard"]
    CSS["src/styles/app.css\nUnified sans theme & print sheets"]
    CFG["src/data/tripConfig.js\nCentralized trip config"]
    DATA["src/data/tripData.js"]
    APP["src/core/appController.js\nCompact rows, undo, exports & AI hooks"]
    CORE["src/core/{format,calendar}.ts\nsrc/shared/{stateSchema,routeDirectory,\nmodalFocus,spendChart,weatherMarine,docVault}.ts"]
    UPG["src/upgrades.ts\nwindow.__HONEYMOON_BRIDGE__"]
    FB["src/firebaseCloud.ts (lazy)\nFirestore field-diff sync + flush"]
    QR["src/qrSync.ts (lazy)\nInvite QR SVG"]
    MAP["src/routeMap.ts\nGoogle Maps JS API"]
    IDB["IndexedDB\nLocal-only Ticket & Permit Vault"]
    SW["public/sw.js\nPrecached offline SW"]
  end

  subgraph Server["Backend (Dual Runtime)"]
    EXPRESS["server.ts\nExpress + Vite dev/prod"]
    VERCEL_AI["api/ai.ts\nwallet_scan & expense only"]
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
  DATA --> APP
  CORE --> APP
  APP -->|"honeymoon-bridge-ready"| UPG
  UPG -.->|"dynamic import()"| FB
  UPG -.->|"dynamic import()"| QR
  UPG --> MAP
  UPG --> IDB
  UPG -->|"auto-extract on upload"| APP
  APP -->|"GET forecast & marine"| METEO
  APP -->|"POST ./api/ai"| VERCEL_AI
  EXPRESS --> VERCEL_AI
  EXPRESS --> VERCEL_H
  VERCEL_AI --> GEMINI
  FB --> FIRESTORE
  MAP --> GMAPS
  SW -.->|"precaches dist/assets/*"| HTML
```

## Getting Started

### Prerequisites

- **Node.js `>=22.18.0`** (Node 24 LTS recommended for Firebase 13 engine compatibility)
- **npm**

### Local Setup

```bash
npm install
cp .env.example .env
npm run dev
```

Open `http://localhost:3000`. All offline planning, saved tickets/documents, budget, exports, and backup features work immediately without API keys. To adapt the guide for another trip, edit `src/data/tripConfig.js` and `src/data/tripData.js`.

### Environment Variables

| Variable | Required | Description |
| --- | --- | --- |
| `GEMINI_API_KEY` | Optional | Enables auto-extraction from uploaded tickets/permits and receipt photos |
| `GEMINI_MODEL` | Optional | Override default Gemini model ID |
| `ALLOWED_ORIGINS` | Optional | Comma-separated allowlist of `Origin` headers accepted by `POST /api/ai` |
| `VITE_GOOGLE_MAPS_API_KEY` | Optional | Enables the interactive Google Maps route view |
| `VITE_GOOGLE_MAPS_MAP_ID` | Optional | Custom Google Maps Platform Map ID (defaults to `DEMO_MAP_ID`) |
| `APP_URL` | Optional | Public URL where the app is hosted |

### Scripts

| Command | Action |
| --- | --- |
| `npm run dev` | Start Express + Vite dev server (`tsx server.ts`) |
| `npm run start` | Start Node/Express server (`NODE_ENV=production npm start` after build) |
| `npm run build` | Build production bundle into `dist/` and inject precache manifest into `dist/sw.js` |
| `npm run preview` | Preview built static `dist/` bundle via Vite |
| `npm run lint` | Run TypeScript typechecking (`tsc --noEmit`) and Firestore rules linting (`eslint firestore.rules`) |
| `npm test` | Run unit tests (`tests/*.test.ts`) using Node's built-in test runner |
| `npm run test:rules` | Run Firestore security rules invariant checks (`firestore.rules.test.ts`) |
| `npm run clean` | Remove build artifacts (`dist`, `server.js`) |

## Deployment

### Vercel (Primary)

`vercel.json` builds `dist/` and deploys `api/ai.ts` (`maxDuration: 30`) and `api/health.ts`. Set optional `GEMINI_API_KEY`, `VITE_GOOGLE_MAPS_API_KEY`, `VITE_GOOGLE_MAPS_MAP_ID`, and `ALLOWED_ORIGINS` in **Project Settings -> Environment Variables**.

> **Note:** Rate limiting in `api/ai.ts` is best-effort per warm serverless instance. For strict distributed limiting, pair with Vercel Firewall/WAF rules or an external store.

### Local / Node Express Hosting

```bash
npm run build
NODE_ENV=production npm start
```

### Static Hosting (e.g., GitHub Pages)

Relative asset paths keep everything working from a subpath. On static-only hosts, the itinerary, saved offline tickets, budget, exports, JSON backups, and Firebase cloud sync work client-side; automatic ticket/receipt extraction gracefully stays disabled until a server/serverless host provides `/api/ai`.

### Firebase Configuration

1. Update `firebase-applet-config.json` with your own Firebase project settings if self-hosting.
2. Deploy `firestore.rules`.
3. Add your hosting domain(s) to **Firebase Console -> Authentication -> Settings -> Authorized domains**.
4. Restrict browser API keys (Firebase & Google Maps) by HTTP referrer in Google Cloud Console.

## Security & Data Model

See [`security_spec.md`](security_spec.md), [`firebase-blueprint.json`](firebase-blueprint.json), and [`firestore.rules`](firestore.rules) for the full specification:

- **Default deny** Firestore rules with verified-user isolation on `/users/{userId}` and 1–4 member allowlist on `/trips/{tripId}`.
- **CSPRNG invite codes**, immutable `ownerUid`/`inviteCode`, `request.time` checks, `skippedStops`/`stopOrder` allowlists, background sync flush, and field-level diff updates.
- **Local-only document vault:** Uploaded tickets and permits stay strictly inside browser IndexedDB and are never synced to Firestore.
- **Lean API surface:** `api/ai.ts` supports only `wallet_scan` and `expense` with 5 MB streaming body cap, origin checks, and per-IP rate limiting.

## License

Licensed under the [Apache License 2.0](LICENSE).
