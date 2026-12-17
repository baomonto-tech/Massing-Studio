# Massing Studio — Project Overview

`Massing Studio` is a local, offline-capable 3D architectural Master Layout Plan (MLP) feasibility and massing web application (`React + TypeScript + Vite + Three.js + Zustand + Turf.js + rhino3dm`).

- **Repository**: https://github.com/baomonto-tech/Massing-Studio
- **Verification commands**:
  - `node --check server/index.mjs`
  - `npm run typecheck`
  - `npm run test`
  - `npm run build`

## Completed Capabilities
1. **100% Hektar (`v6.20.1`) Functional Parity**:
   - Interactive 3D WebGL massing (slab, courtyard, tower, L-shape, podium-tower, detailed spine, push-pull storeys/facades, vertex editing, per-floor overrides, underground basements, mono-pitch/gabled/stepped roofs).
   - Type Plan floorplan solver (`sectional`, `corridor`, `gallery` + balconies + cores) & angled parking bay solver (`90°–30°`, double-rows / perimeter).
   - HK B(P)R First Schedule, SBDG (APP-152), APP-151 GFA concessions, Phasing Ledger (`1A / 1B / 2 / Ultimate`), MOD QS Cost Escalation, Financial Pro-Forma (GDV / RLV).
   - Heliodon sun/shadow, Direct Sun Hours, SVF, VDF%, BRE VSC%, AVA Wind streamlines & Wind Rose, Terrain Pads (Cut/Fill), Tree Lines, HK CSDI/OZP GIS overlays, Studio AI Agent.
2. **All 6 "Beyond Hektar" Expansion Tracks**:
   - **Track 1 — Bidirectional 3D Importer & PDF Draper**: `.3dm` (Rhino), `.obj`, `.ifc`, `.dxf` (`src/engine/modelImporter.ts`, `src/components/ImportModelModal.tsx`) + calibrated `.pdf` / image reference plan overlay loader in `TopBar.tsx`.
   - **Track 2 — Client Area Schedule Sync & Auto-Fit**: `.xlsx` / `.csv` department brief parser, deficit/surplus progress bars, and `autoFitBuildingsToBrief` solver (`src/engine/briefSync.ts`, `ClientBriefTab` in `UnitsFinanceTabs.tsx`).
   - **Track 3 — Competition Decks & A3 Boards**: Pure-TS 6-slide OpenXML `.pptx` presentation generator & 2-page A3 Landscape vector PDF board (`src/engine/pptxExport.ts`).
   - **Track 4 — Unlimited Multi-Project Workspace Vault**: Search/sort/duplicate/switch project hub with SVG thumbnails (`src/components/ProjectsModal.tsx`, `TopBar.tsx`).
   - **Track 5 — Carbon/PV, 3D Statutory Envelope & View Corridors**: HK BEAM Plus embodied carbon & rooftop solar PV calculator + interactive 3D sightline piercing cones & max-height envelope (`src/engine/carbon.ts`, `Viewport3D.tsx`, `KpiMlpTab.tsx`, `EnvironmentTab.tsx`).
   - **Track 6 — Dual 3D Sync Compare, 2D Floorplan DXF & 360° Turntable `.webm`**: Side-by-side lockstep Three.js 3D viewports (`Compare3DSplitView.tsx`), layered `A-CORE`/`A-UNIT`/`A-PARK-BAY` 2D CAD DXF (`src/engine/dxf.ts`), and Canvas `MediaRecorder` 360° turntable video export.
