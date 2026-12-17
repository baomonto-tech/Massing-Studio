# Massing Studio — Master Layout Plan (MLP) Architectural Feasibility Platform

A 100% local, clean-room web application + agent knowledge base for early-stage **Master Layout Plan (MLP)** architectural competition & feasibility studies — covering multi-phase massing, statutory compliance (Hong Kong B(P)R / SBDG / HKPSG + international standards), NOFA→GFA→CFA & QS MOD budgeting, daylight/wind diagnostics, multi-objective Pareto optimization, multi-pass AI rendering exports, and CAD/BIM interoperability.

---

## Core Capabilities

### 1. Site Finder, GIS Context & Parcel Import
- Interactive **MapLibre GL** map with global OpenStreetMap Nominatim search, click-to-draw parcel boundaries, **"Update Current Site Boundary (Keep Scenarios)"**, and **GeoJSON + AutoCAD `.dxf`** parcel import.
- Curated presets: **Kai Tak Waterfront (NKIL)**, **PolyU HSK University Town (Area 3, Site 3-29)** (`43,700 m²`, `+13 mPD → 110 mPD`, Phase 1A/1B/2 blocks), Stockholm Hammarby, London Canary Wharf, Singapore Marina South, and Tokyo Toyosu.
- Live **OpenStreetMap Overpass API** fetcher for surrounding 3D buildings & roads, plus procedural fallback context and draped real-world ground tiles.

### 2. Interactive 3D Architectural Studio & Single-Model Multi-Phase Engine
- **Direct 3D Push/Pull**: Select any volume and drag the emerald roof cone handle vertically to adjust storeys live (single-snapshot Undo safe).
- **Direct 3D Footprint Vertex Editing (`E`)**: Drag outer footprint & courtyard hole corners, click edge midpoints to insert new vertices, or Alt+click / right-click to delete corners, with live adjacent edge-length HUD readouts.
- **Single-Model Phasing & Procedural Facade**: Tag every block by phase (`1A`, `1B`, `2`, `future`), add `futureExtraFloors` vertical overbuild previews, toggle **All / Ph 1A / 1A+1B / Ph 1 + Wireframe**, and overlay procedural terracotta/glass horizontal-fin facades (`Facade` mode).
- **Rapid Drawing & Tools**: Draw Rectangle (`R`), Draw Polygon (`P`), Stamp Courtyard/Slab/Tower/L-Shape (`C`/`S`/`T`/`L`), **Distance Measure Tape (`M`)**, **3D Section Cut Clipping Planes (`X`)**, **True Orthographic Top Plan Camera**, and 8 color modes (`Program`, `Phase`, `Unit Mix`, `Clay`, `Height`, `Sun`, `VDF%`, `Wind`).

### 3. Statutory MLP, Phasing PR Ledger, QS MOD & Auto-Rebalancer
- **CDO PR & Phasing Ledger (`src/engine/phasing.ts`)**: Live Phase 1A / 1B / 2 / Ultimate / Remaining PR table + **NOFA → GFA → CFA** conversion (`0.52/0.81` Academic, `0.75/0.88` Accommodation).
- **Institutional QS Constant & 6-Year MOD Escalation**: Computes RLB-calibrated CapEx, F&E (`16.5%`/`12.5%`), Consultancy (`8%`), Contingency (`10%`), and monotonic `3.0% / 3.5% / 4.0%` MOD S-curve totals against a configurable Phase 1 budget ceiling (`HK$7,000M`).
- **Live Brief ↔ 3D QA Reconciliation & Auto-Rebalancer**: Flags >15% accommodation quota breaches, `mPD` height breaches, Phase 1A PR drift, and zero-area blocks, with one-click **Auto-Rebalance 3D to Target PR & Cap** (preserving locked blocks).
- **Hong Kong B(P)R First Schedule & SBDG (`src/engine/kpi.ts`, `src/engine/sbdg.ts`)**: 12-band Classes A/B/C, Composite Domestic/Non-Domestic PR, unioned Podium (`≤15m`) vs Tower (`>15m`) coverage, `PNAP APP-152` Low/Mid/High separation & greenery, `APP-151` 10% concession cap, `EVA ≥ 6.0m`, and `HKPSG` open space & parking.

### 4. Environmental Diagnostics, Pro-Forma & Pareto Optimizer
- **Daylight (`src/engine/daylight.ts`)**: 3D Solar Path Arc (Heliodon), timezone-exact `SunCalc`, 30-min direct sun-hours + 24-ray hemispherical **Sky View Factor (`SVF`)**, and CIE **Vertical Daylight Factor (`VDF%`)** vs `PNAP APP-130` (8% habitable / 4% kitchen).
- **AVA Wind (`src/engine/wind.ts`)**: 8-direction **Frontal Area Ratio (`FAR_θ`)** polar wind rose, Podium Permeability, Breezeway Width, pedestrian velocity ratio heatmap, and **3D Wind Streamlines**.
- **Development Pro-Forma (`src/engine/finance.ts`)** & **24-Scheme Multi-Objective Pareto Optimizer (`src/engine/generator.ts`)**.

### 5. CAD, BIM, Multi-Pass AI Render & Board-Ready Dossier Exports
- **AI Render Multi-Pass Pack (`Beauty/Clay + Linear Depth + Flat Material-ID`)** + **4-Corner Canonical Aerial Batch Pack (`NE / NW / SE / SW`)**.
- **Rhino `.3dm`**, **OpenBIM `IFC4`** (`WITHVOIDS` + `Pset_HK_MLPCompliance`), **AutoCAD `.dxf`** (import/export), **`.obj`**, **`.glb`**, **`.geojson`**, **`.csv`**, **High-Res `.png`**, and **Board-Ready MLP Feasibility Dossier (`.html` → PDF)** with embedded orthographic **SVG Master Layout Plan**, **Diagrammatic Unfolded Elevation SVG (`+mPD`)**, **CDO Phasing Ledger**, and **QS MOD Table**.

---

## Agent Knowledge Base, Vector Index & Reusable Skills

Grounded in deep architectural competition analysis (`knowledge/` + `.agents/skills/`):

- **Knowledge Base (`knowledge/01_*.md` – `06_*.md`)**: Server workflow, timeline, statutory briefs, CUHK/HKUST/HSKTL10 benchmarks, NOFA/GFA/CFA & RLB QS rates, 4 client/CDO review loops, Rhino 3D & Enscape/Gemini AI rendering pipeline, and 7-stage MLP playbook.
- **Offline Vector-Ready Index & Semantic Query CLI**:
  ```bash
  node knowledge/build-vector-index.mjs
  node knowledge/query-kb.mjs "Phase 1 budget cap MOD plot ratio" 4
  ```
- **3 Reusable Antigravity Agent Skills**:
  - `.agents/skills/mlp-competition-study/SKILL.md`
  - `.agents/skills/ai-arch-render-pipeline/SKILL.md`
  - `.agents/skills/rhino-model-audit/SKILL.md`

---

## Moving to Your Server Machine & Running

Copy `massing-studio/` (you may omit `node_modules/` when transferring) to your target machine:

```bash
cd massing-studio
npm install

# Development server
npm run dev

# Or run tests & serve the pre-built production bundle from dist/
npm run test
npm run build
npm run preview
```

> **Static Hosting:** `dist/` is already built and verified — you can serve `dist/` directly via Nginx, Caddy, IIS, or `npx serve dist`.
