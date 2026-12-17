# Massing Studio — Agent Handoff Guide

## Project Summary
`Massing Studio` is a local, offline-capable 3D architectural Master Layout Plan (MLP) feasibility and massing web app (`React + TypeScript + Vite + Three.js + Zustand + Turf.js + rhino3dm`).

- **Location**: `C:\Users\clt\.gemini\antigravity\scratch\massing-studio`
- **Verification commands** (do not leave dev servers running unless asked):
  - `node --check server/index.mjs`
  - `npm run typecheck`
  - `npm run test`
  - `npm run build`

## Completed Features
1. **100% Hektar (v6.20.1) Functional Parity (62/62 Vitest tests passing)**:
   - Interactive 3D massing (slab, courtyard, tower, L-shape, podium-tower, detailed spine, push-pull roof/wall, vertex editing, per-floor overrides, underground basements, mono-pitch/gabled/stepped roofs).
   - Type Plan floorplan solver (`sectional`, `corridor`, `gallery` + balconies + cores) & angled parking bay solver (`90°–30°`, double-rows / perimeter).
   - HK B(P)R First Schedule, SBDG (APP-152), APP-151 GFA concessions, Phasing Ledger (`1A / 1B / 2 / Ultimate`), MOD QS Cost Escalation, Financial Pro-Forma (GDV / RLV).
   - Heliodon sun/shadow, Direct Sun Hours, SVF, VDF%, BRE VSC%, AVA Wind streamlines & Wind Rose, Terrain Pads (Cut/Fill), Tree Lines, HK CSDI/OZP GIS overlays, AI Studio Agent.
   - Exporters: `.dxf`, `.ifc` (IFC4 with voids), `.3dm` (Rhino), `.glb`, `.obj`, `.geojson`, `.xlsx` (5-sheet OpenXML), 1-page `.pdf`, HTML Dossier, `.csv`, AI multi-pass renders.

2. **"Beyond Hektar" Expansion Tracks — Already Implemented**:
   - **Track 1 (3D Model & PDF Importer)**: `src/engine/modelImporter.ts` (`.obj`, `.ifc` with `IFCLOCALPLACEMENT` & voids, `.3dm` via `rhino3dm`, geodetic auto-centering, `.pdf` reference plan preview) + `src/components/ImportModelModal.tsx`.
   - **Track 2 (Client Area Schedule Sync & Auto-Fit)**: `src/engine/briefSync.ts` (`.csv`/`.xlsx` parser using `readZipEntries` in `src/engine/xlsxExport.ts`, reconciliation, `autoFitBuildingsToBrief`) + `ClientBriefTab` in `src/components/inspector/UnitsFinanceTabs.tsx` and 3-tab Program bar in `src/components/RightInspector.tsx`.
   - **Track 5 (Carbon/PV, 3D Statutory Envelope & View Corridors)**: `src/engine/carbon.ts` (BEAM Plus Embodied Carbon + Rooftop Solar PV + View-Corridor sightline piercing), wired into `src/engine/kpi.ts`, `KpiMlpTab.tsx`, `EnvironmentTab.tsx`, `ObjectsLayersTab.tsx`, and rendered in `Viewport3D.tsx`.
   - **Store Multi-Project Vault & Turntable Video Recorder**: Multi-project vault (`massing-studio-projects-v1`) and actions in `src/store/useStudioStore.ts`, plus 360° `.webm` `MediaRecorder` hook in `Viewport3D.tsx`.

## Remaining Work for Next Agent (Steps 5–7)
1. **Track 3 & 6 Exports**:
   - Create `src/engine/pptxExport.ts` (`buildCompetitionPptxBytes` 6-slide OpenXML `.pptx` reusing `buildZipArchiveBytes` from `xlsxExport.ts`, plus `buildA3CompetitionBoardPdfBytes` 2-page A3 Landscape PDF).
   - Add `buildArchitectural2DPlanDxfString` & `exportArchitectural2DPlanDXF` in `src/engine/dxf.ts` emitting `A-CORE`, `A-CORRIDOR`, `A-UNIT`, `A-BALCONY`, `A-PARK-BAY` from `solveBuildingFloorplan` & `solveParkingLayout`.
   - Wire all new exports (`.pptx`, A3 `.pdf`, 2D Plan `.dxf`, 360° `.webm`) into `src/components/ExportModal.tsx`.
2. **Track 4 & 6 UI Modals**:
   - Create `src/components/Compare3DSplitView.tsx` (lockstep dual Three.js 3D canvases) and wire into `src/components/CompareModal.tsx`.
   - Create `src/components/ProjectsModal.tsx` (multi-project vault dashboard) and wire `Projects` & `Import 3D` buttons into `src/components/TopBar.tsx` and mount `<ProjectsModal />` + `<ImportModelModal />` in `src/App.tsx`.
3. **Tests & Final Build**:
   - Add `src/engine/__tests__/beyond-hektar-suite.test.ts` covering `modelImporter`, `briefSync`, `carbon`, `pptxExport`, and 2D architectural `dxf`.
   - Run `npm run typecheck`, `npm run test`, and `npm run build`.
