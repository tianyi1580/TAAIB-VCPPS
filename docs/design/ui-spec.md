# UI Specification & Design System

This document specifies the user interface design system, visual styling guidelines, component specifications, and frontend application architecture across the TAAIB-vCPPS platform.

---

## 1. Frontend Technology Stack

The platform's client applications are built on modern web standards:

| Application | Path | Primary Framework | Styling & Component Libraries |
|---|---|---|---|
| **Tenant Dashboard** | `dashboard/client` | Vue 3 + TypeScript (Vite) | Tailwind CSS, Lucide / Feather Icons, Pinia |
| **BaSyx AAS Explorer** | `basyx-aas-web-ui/aas-web-ui` | Vue 3 + TypeScript (Vite) | Vuetify 3 (Material Design), BaSyx Web SDK |
| **Intelligence UI** | `frontend/` | Vue 3 + TypeScript (Vite) | Tailwind CSS, Headless UI, Chart.js / ApexCharts |
| **Node-RED Runtime UI** | `nodered/` (`/preprocessing`, etc.) | Vue / UIBUILDER | Custom Scoped Vanilla CSS & Component Widgets |

---

## 2. Visual Design System & Palette

The design system conveys an industrial, state-of-the-art telemetry control room aesthetic: high contrast, legible typography, and intuitive operational status cues.

### 2.1. Color Tokens

| Token | Hex / HSL | Usage |
|---|---|---|
| **Background Primary** | `#0f172a` (Slate 900) | Main application background (Dark mode default) |
| **Surface Card** | `#1e293b` (Slate 800) | Dashboard cards, data tables, modal dialogs |
| **Border / Divider** | `#334155` (Slate 700) | Structural borders, card outlines |
| **Primary Accent** | `#3b82f6` (Blue 500) | Action buttons, active tabs, primary links |
| **Brand Purple** | `#6366f1` (Indigo 500) | AI / Intelligence layer indicators |
| **Status: Running / Normal** | `#10b981` (Emerald 500) | Active simulation status, healthy sensors |
| **Status: Warning / Warning**| `#f59e0b` (Amber 500) | Throttled machines, WIP bin capacity warnings |
| **Status: Stopped / Error**  | `#ef4444` (Red 500) | Stopped simulations, emergency PLC trips, API errors |
| **Text Primary** | `#f8fafc` (Slate 50) | Main headings, primary values |
| **Text Muted** | `#94a3b8` (Slate 400) | Subtitles, labels, secondary metadata |

### 2.2. Typography
- **Primary Font Family:** `Inter`, `-apple-system`, `BlinkMacSystemFont`, `"Segoe UI"`, `Roboto`, sans-serif.
- **Monospace (Telemetry & IDs):** `JetBrains Mono`, `ui-monospace`, `SFMono-Regular`, `Consolas`, monospace.
- **Hierarchy:**
  - Page Title: `text-2xl font-bold tracking-tight text-white`
  - Section Header: `text-lg font-semibold text-slate-100`
  - Card Body / Data: `text-sm text-slate-300`
  - Meta / Timestamps: `text-xs text-slate-400 font-mono`

---

## 3. Application Layout Architecture

```
+-------------------------------------------------------------------------------+
| Top Header Bar: [Logo] | Current Company: [Acme Corp v] | [Help] | [User Menu] |
+---------------+---------------------------------------------------------------+
| Sidebar Nav:  | Main Content View Area                                        |
|               |                                                               |
| [Dashboard]   | +-----------------------------+  +--------------------------+ |
| [Processes]   | | Active Simulations (4)      |  | Real-Time Throughput     | |
| [Simulations] | | [Running] Bottling Line     |  | 1,240 units/hr           | |
| [Documents]   | +-----------------------------+  +--------------------------+ |
| [Analytics]   |                                                               |
| [Admin]       | +-----------------------------------------------------------+ |
|               | | Simulations Table (Paged)                 [+ Create Sim]  | |
|               | | Name          Status     Created        Actions           | |
|               | | Beverage Line Running    2026-10-01     [View] [Docs] [X] | |
|               | +-----------------------------------------------------------+ |
+---------------+---------------------------------------------------------------+
```

### 3.1. Navigation & Route Structure
- `/dashboard` — Master overview: active simulations, KPI tiles, server-side paginated tables.
- `/create-simulation` — Visual plant configuration wizard and AAS Projection submission.
- `/view-simulation` — Digital twin hierarchy explorer, live machine statuses, and sensor graphs.
- `/visualizations` — Embedded Grafana telemetry monitoring dashboard.
- `/processes` & `/main-modules` — Plant catalog and reusable process definitions.
- `/subscription/*` — Tenant billing, user seat management, and plan upgrade portal.
- `/assets-administration-shell` — Direct redirect / embed of BaSyx AAS Web UI.

---

## 4. Key UI Components & Specifications

### 4.1. Simulation Table with Server-Side Pagination (`Dashboard.vue`)
- **Pagination Controls:** Displays current page, total items count, page size selector (10, 25, 50), and Previous/Next buttons.
- **Status Indicators:** Pulsing Emerald badge for `running`, Slate badge for `stopped`, Amber badge for `draft`.
- **Action Buttons:**
  - **View:** Opens the plant digital twin viewer.
  - **Documents:** Opens `DocumentViewerModal` to browse/download engineering files.
  - **Upload:** Opens `UploadDocumentModal` to attach manuals and BOM files.
  - **Delete:** Triggers confirmation modal and cascades cleanup to projection tasks.

### 4.2. Document Management Modals

#### `UploadDocumentModal.vue`
- **File Input:** Drag-and-drop file zone supporting PDF, CAD drawings (`.dwg`, `.dxf`), and spreadsheets (`.xlsx`).
- **Form Controls:**
  - `docType` Dropdown: Populated strictly with the 9 approved platform document types.
  - Target Selector: Radio toggle between **Machinery** and **Process Area** (shown for Handover documents).
  - SKU Selector: Dropdown populated with plant SKUs (shown when `BOMSourceFile` is chosen).
  - Metadata Fields: Title, Version, Effective Date, Vendor, and Description.
- **Feedback:** Shows animated upload progress bar and surfaces self-healing messages if BaSyx submodels are dynamically provisioned during upload.

#### `DocumentViewerModal.vue`
- Fetches all submodels for the target simulation.
- Renders grouped tabs: **Machinery Handover**, **Process Area Handover**, **Maintenance**, and **BOMs (by SKU)**.
- Displays metadata cards with clean download links pointing directly to the proxy download endpoint.

### 4.3. Embedded Telemetry Dashboard (`Visualizations.vue`)
- Embeds Grafana dashboards via an `<iframe>` configured with `GF_AUTH_OAUTH_AUTO_LOGIN`.
- **vCPPS Selector:** Overview template v9 provides a unified `vcpps_id` dropdown populated from active TimescaleDB tenant records.
- **Stale ID Handling:** UI gracefully displays empty states if historical telemetry belongs to deleted simulation IDs.

### 4.4. Telemetry Console (`TelemetryConsole.vue`)
- Dedicated, secure in-browser SQL query tool for Tier 3+ operators (replacing external pgAdmin).
- **Constraints:** Enforces `SELECT`-only SQL execution against the tenant's isolated TimescaleDB schema (`taaib_tenant_{8hex}`).
- **Features:** Syntax highlighting, query execution timing, tabular results viewer, and CSV export.
