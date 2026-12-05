<div align="center">

# SiteCheck AI

**Mobile-first, multimodal field inspection & compliance co-pilot.**  
Turn narrated job-site walkthrough videos and building code checklists into timestamped findings, frame snapshots, live compliance scores, and 1-click Google Sheets & Docs reports.

[![React 19](https://img.shields.io/badge/React-19.0-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![TypeScript 7](https://img.shields.io/badge/TypeScript-7.0-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Vite 8](https://img.shields.io/badge/Vite-8.3-646CFF?logo=vite&logoColor=white)](https://vite.dev/)
[![Tailwind CSS 4](https://img.shields.io/badge/Tailwind_CSS-4.3-06B6D4?logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)
[![Express 4](https://img.shields.io/badge/Express-4.21-000000?logo=express&logoColor=white)](https://expressjs.com/)
[![PostgreSQL + Drizzle](https://img.shields.io/badge/PostgreSQL-Drizzle_ORM-4169E1?logo=postgresql&logoColor=white)](https://orm.drizzle.team/)
[![Firebase Auth](https://img.shields.io/badge/Auth-Firebase-FFCA28?logo=firebase&logoColor=black)](https://firebase.google.com/)
[![PWA Ready](https://img.shields.io/badge/PWA-Installable-F59E0B?logo=pwa&logoColor=white)](./public/manifest.json)

</div>

---

## Core Features

- **Multimodal Video + Audio Auditing:** Upload walkthrough videos up to **250 MB** (`MP4`, `MOV`, `WebM`) via resumable 4 MB chunked uploads—or record live camera + microphone streams with real-time WebSocket transcription.
- **Built-In OSHA & Residential Code Presets:** Switch instantly between **OSHA 29 CFR 1926 Construction Safety** (12 rules) and **Residential Building Code / Home Inspection (`IRC / CBC / CEBC`)** (16 rules).
- **400+ Page Building Code PDF Extraction:** Upload municipal or state code books up to **25 MB** (e.g., *2025 California Existing Building Code*). Local `pdfjs-dist` text indexing filters boilerplate/matrix tables and streams extracted clauses into your active checklist with **Replace Preset** or **Merge with Preset** modes.
- **Auto-Captured Frame Snapshots & English Transcripts:** Automatically extracts HTML5 video frame thumbnails at each finding's exact `[MM:SS]` timestamp and translates non-English (e.g., French/Spanish) audio tracks into English.
- **Normalized Live Compliance Scoring:** Uses a severity-weighted formula (`Critical: 18`, `Major: 9`, `Minor: 3`, `Compliant: 0`) normalized across total inspected items—recalculating live as inspectors verify, edit, add, or dismiss findings.
- **1-Click Google Workspace & Local Exports:** Export structured audit logs directly to **Google Sheets** (with embedded `=IMAGE()` frame snapshots) and **Google Docs** executive summaries, or download **CSV** and print-ready **PDF** reports.

---

## App Walkthrough & Screenshots

| Screen & Workflow Stage | Context & Key Capabilities |
| :--- | :--- |
| **1. Landing Page & Interactive Demo**<br>[`docs/screenshots/landing-demo.png`](./docs/screenshots/landing-demo.png) | **Pre-Auth Product Experience:** Interactive 3-scenario walkthrough player (*Electrical Corridor*, *Trenching Safety*, *Scaffolding*) previewing synchronized video frames, `[MM:SS]` inspector transcripts, live compliance scores, and Google Sign-In. |
| **2. Field Inspection Log & History**<br>[`docs/screenshots/inspections-log.png`](./docs/screenshots/inspections-log.png) | **Portfolio Command Center:** Displays top-level KPI metrics (*Total Inspections*, *Average Compliance Score*, *Open Critical Findings*, *Verified Items*), search, category filters, and rotating 1-click sample walkthroughs. |
| **3. New Site Inspection**<br>[`docs/screenshots/new-inspection.png`](./docs/screenshots/new-inspection.png) | **Ingestion & Capture Pipeline:** Configures project metadata, OSHA/IRC presets, custom 400+ page PDF rule extraction with live section progress, 250 MB chunked video upload, and live WebSocket audio narration. |
| **4. Review Workspace**<br>[`docs/screenshots/review-workspace.png`](./docs/screenshots/review-workspace.png) | **Human-in-the-Loop Audit Workspace:** Combines the video player, auto-captured frame snapshots, clickable `[MM:SS]` English transcript, inline finding CRUD (*Verify / Edit / Add / Dismiss*), and 1-click Google Sheets & Docs exports. |
| **5. Compliance Standards Manager**<br>[`docs/screenshots/standards-manager.png`](./docs/screenshots/standards-manager.png) | **Rulebook & Preset Configuration:** Manage built-in OSHA 1926 and Residential IRC presets, upload 400+ page building code PDFs, toggle **Replace vs. Merge** rule modes, and create/edit individual clauses. |

### 1. Landing Page & Interactive Walkthrough Demo
![Landing Page & Interactive Demo](./docs/screenshots/landing-demo.png)
> **Workflow Context:** Visitors can test three realistic job-site scenarios before signing in, inspecting how spoken narration and visual frames map to specific code clauses and compliance grades.

### 2. Field Inspection Log & History
![Field Inspection Log & History](./docs/screenshots/inspections-log.png)
> **Workflow Context:** Central audit log backed by PostgreSQL (`Drizzle ORM`), allowing inspectors to filter by trade category (*Electrical*, *Fire Safety*, *Structural*, *General Property*) or load rotating sample scenarios.

### 3. New Site Inspection (Metadata, Presets, 400+ Page PDF & Chunked Video)
![New Site Inspection](./docs/screenshots/new-inspection.png)
> **Workflow Context:** Guides field engineers through three steps: **(01)** Project & inspector details, **(02)** Active standard selection or large building code PDF ingestion, and **(03)** Resumable 4 MB chunked video upload or live camera recording.

### 4. Review Workspace (Findings, Frame Snapshots, Transcript & Workspace Exports)
![Review Workspace](./docs/screenshots/review-workspace.png)
> **Workflow Context:** Clicking any finding card or transcript timestamp seeks the walkthrough video to that exact second, displays the captured frame snapshot, updates the normalized compliance score live, and exports to Google Sheets/Docs.

### 5. Compliance Standards Manager
![Compliance Standards Manager](./docs/screenshots/standards-manager.png)
> **Workflow Context:** Dedicated rule management hub supporting built-in **OSHA 1926** and **Residential IRC** presets, 400+ page PDF rule extraction (`gov.ca.bsc.existing.2025.pdf`), **Replace vs. Merge** toggles, and manual clause CRUD.

---

## Tech Stack

| Layer | Technology | Purpose |
| :--- | :--- | :--- |
| **Frontend** | React 19, TypeScript 7, Vite 8, Tailwind CSS 4, Lucide Icons, Motion | Responsive mobile-first SPA, interactive video/transcript review workspace, and live compliance scorecards. |
| **Backend** | Node.js, Express 4 (`tsx server.ts`), Multer, `ws` (WebSocketServer) | REST API, resumable 4 MB chunked upload sessions, signed media/thumbnail URLs, and live audio WebSocket bridge. |
| **AI & Multimodal** | `@google/genai` SDK, Gemini Multimodal & Files API, Live API | Simultaneous video + audio compliance auditing, large PDF rule synthesis, pre-recorded & live speech-to-text, and English translation. |
| **PDF & Media** | `pdfjs-dist` (`6.5`), `pdf-lib`, HTML5 Canvas Frame Capture | Fast local server-side text extraction across 400+ page code books, boilerplate filtering, and client-side frame snapshot extraction. |
| **Database** | Cloud SQL for PostgreSQL (`pg`), Drizzle ORM & Drizzle Kit | Persistent storage for `users`, `inspections`, and `findings` with automatic defect-to-code self-healing normalization. |
| **Auth & Workspace** | Firebase Auth (`firebase`, `firebase-admin`), Google Sheets & Docs REST APIs | Google Sign-In session verification and 1-click OAuth 2.0 export to formatted Google Sheets (`=IMAGE()` thumbnails) & Google Docs. |
| **PWA** | `vite-plugin-pwa`, Workbox Service Worker, Web App Manifest | Installable field inspection app on iOS, Android, and desktop with cached assets and offline shell support. |

---

## Running Locally

### 1. Prerequisites
- **Node.js** `>= 20.x` and `npm`
- **PostgreSQL** database instance (local Postgres or Google Cloud SQL)
- **Gemini API Key** from [Google AI Studio](https://aistudio.google.com/)
- **Firebase Project** configured with Google Sign-In (and Google Drive/Sheets/Docs OAuth scopes for Workspace export)

### 2. Clone & Install
```bash
git clone <your-repo-url> sitecheck-ai
cd sitecheck-ai
npm install
```

### 3. Environment Variables
Copy `.env.example` to `.env` and configure the following variables:

```bash
cp .env.example .env
```

| Variable | Required | Description |
| :--- | :---: | :--- |
| `GEMINI_API_KEY` | **Yes** | Server-side API key for multimodal video analysis, PDF rule extraction, and audio transcription. |
| `APP_URL` | **Yes** | Public base URL of the server (e.g., `http://localhost:3000`), used for signed media & thumbnail links. |
| `DATABASE_URL` | **Yes*** | PostgreSQL connection string (`postgresql://user:pass@localhost:5432/sitecheck`). *Alternatively set `DB_USER`, `DB_PASS`, `DB_NAME`, and `DB_HOST` / `INSTANCE_UNIX_SOCKET`.* |
| `MEDIA_TOKEN_SECRET` | Optional | HMAC secret used to sign temporary video stream and finding thumbnail URLs (auto-generated if omitted). |

### 4. Push Database Schema & Start Server
```bash
# Push Drizzle PostgreSQL schema (users, inspections, findings)
npx drizzle-kit push --config=src/db/drizzle.config.ts

# Start full-stack Express + Vite server on http://localhost:3000
npm run dev
```

### 5. Production Build & Type Check
```bash
# Type-check TypeScript across client and server
npm run lint

# Build production frontend bundle + PWA service worker into dist/
npm run build

# Start production server on port 3000
npm start
```

---

## Contributing Guide

1. **Fork & Branch:** Fork the repository and create a focused feature branch (`git checkout -b feat/your-feature`).
2. **Code Standards:**
   - Write strict TypeScript (`npm run lint` must pass with 0 errors).
   - Use Tailwind CSS utilities exclusively (no inline styles or separate component CSS files).
   - Keep all `@google/genai` SDK calls strictly server-side inside `src/lib/gemini.ts` and `server.ts`.
3. **Verify Build:** Run `npm run lint && npm run build` to confirm both TypeScript types and the Vite/PWA bundle compile cleanly.
4. **Open a Pull Request:** Submit a PR with a concise summary of the change and before/after screenshots for UI updates.
