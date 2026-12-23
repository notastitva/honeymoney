# Goa & Lakshadweep Pocket Travel Guide

A calm, offline-first Progressive Web App (PWA) for an 8-day North Goa and Lakshadweep trip. Designed around **3 simple tabs** — **Trip**, **Bookings**, and **Budget** — with zero-clutter progressive disclosure and automatic document extraction when online.

## Features

- **Trip Tab:**
  - Compact, tap-to-expand stop rows (checkbox, time, title, cost, and Maps pin) so Day 1 is immediately visible above the fold.
  - Tap any row to view highlights, log spend, add a personal note, reorder (`↑`/`↓`), skip/restore, or edit custom stops.
  - Day 1–8 strip, free offline **Route Stop Directory** (tap **Maps** for direct Google Maps links — zero API key or billing required), search (`/` or `Ctrl/Cmd+K`), keyboard day switching (`[`/`]`), and a sticky mobile day indicator.
  - 10-step undo stack on edits and resets.
- **Bookings Tab:**
  - 4-leg flight schedule (responsive cards on mobile) with one-tap **Share Summary** and **Add to Calendar** (`.ics` + Google Calendar links, with an `Added` indicator once exported).
  - **Unified Tickets & Docs:** Upload a boarding pass, permit, or hotel PDF/image **once** — it is saved privately on the device (IndexedDB) for instant offline viewing, auto-categorized without a manual dropdown, **and** automatically scanned (`POST ./api/ai`, `wallet_scan`) to extract PNRs, permit IDs, stays, and emergency contacts with zero manual double-entry. Saved files can also be re-extracted later when back online, and manual editing remains available in a quiet collapsible drawer.
  - **Unified Trip Checklist:** Single deduplicated checklist (36 items) grouped into **Pre-Trip**, **Mid-Trip**, and **End of Trip**, auto-opening the active trip phase, showing the next pre-trip deadline, and supporting custom items per phase.
  - Collapsed accordion for **Important Rules & Weather Backup**.
- **Budget Tab:**
  - Single hero spending card (logged spend vs. cap, progress bar, buffer, and island cash to withdraw).
  - Inline **Log Expense** bar (type a note like *"Dinner 3400 UPI"* or snap a receipt photo).
  - Collapsed accordions for **Breakdown & Cash Split** (with an inline SVG daily pacing chart that stays hidden until spend is logged), **Island Stay Option**, and **All Expenses & Export** (`CSV` / clipboard summary).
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
    IDB["IndexedDB\nLocal-only Ticket & Permit Vault"]
    SW["public/sw.js\nPrecached offline SW"]
  end

  subgraph Server["Backend (Dual Runtime)"]
    EXPRESS["server.ts\nExpress + Vite dev/prod"]
    VERCEL_AI["api/ai.ts\nwallet_scan & expense only"]
    VERCEL_H["api/health.ts\nHealth probe"]
  end

  subgraph External["External Services (Zero Paid APIs)"]
    GEMINI["Gemini API (@google/genai)"]
    FIRESTORE["Firebase Auth + Firestore"]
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
  UPG --> IDB
  UPG -->|"auto-extract on upload"| APP
  APP -->|"GET forecast & marine"| METEO
  APP -->|"POST ./api/ai"| VERCEL_AI
  EXPRESS --> VERCEL_AI
  EXPRESS --> VERCEL_H
  VERCEL_AI --> GEMINI
  FB --> FIRESTORE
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
| `ALLOWED_ORIGINS` | Optional | Comma-separated allowlist of `Origin` headers accepted by `POST /api/ai` (enforced strictly when set) |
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

### Vercel (Primary — Free Hobby Tier)

`vercel.json` builds `dist/`, deploys `api/ai.ts` (`maxDuration: 30`) and `api/health.ts`, and sets free HTTP security headers (`X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options`, `Permissions-Policy`, and `Content-Security-Policy-Report-Only`). Set optional `GEMINI_API_KEY` and `ALLOWED_ORIGINS` in **Project Settings -> Environment Variables**.

> **Note:** Rate limiting in `api/ai.ts` is best-effort per warm serverless instance (zero external paid infrastructure required).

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
4. Restrict browser API keys in Google Cloud Console by HTTP referrer.

## Security & Data Model

See [`security_spec.md`](security_spec.md), [`firebase-blueprint.json`](firebase-blueprint.json), and [`firestore.rules`](firestore.rules) for the full specification:

- **Default deny** Firestore rules with verified-user isolation on `/users/{userId}` and 1–4 member allowlist on `/trips/{tripId}`.
- **60-bit CSPRNG invite codes** (`12`-char suffix), immutable `ownerUid`/`inviteCode`, `request.time` checks, `skippedStops`/`stopOrder` allowlists, background sync flush, and field-level diff updates.
- **Local-only document vault:** Uploaded tickets and permits stay strictly inside browser IndexedDB, are validated for allowed MIME types and strict base64 `data:` URL prefixes, render PDFs via revocable `Blob` URLs, and are never synced to Firestore.
- **Lean, zero-cost hardened API & headers:** No paid Maps JS API or external font CDN; `api/ai.ts` supports only `wallet_scan` and `expense` with 5 MB streaming body cap, strict `ALLOWED_ORIGINS` enforcement, and spoof-resistant per-IP rate limiting; both `server.ts` (`x-powered-by` disabled) and `vercel.json` send baseline HTTP security headers plus `Content-Security-Policy-Report-Only`.

## License

Licensed under the [Apache License 2.0](LICENSE).
