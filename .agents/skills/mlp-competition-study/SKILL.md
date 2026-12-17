---
name: mlp-competition-study
description: Execute an end-to-end Master Layout Plan (MLP) architectural competition and feasibility study from brief intake through phased 3D massing, NOFA/GFA/CFA reconciliation, QS MOD budgeting, SBDG/AVA/VDF appraisal, client redline loops, and board-ready CAD/BIM deliverables.
---

# MLP Architectural Competition Study Workflow

Use this skill when leading or reproducing a multi-phase Master Layout Plan (MLP) architectural design & feasibility exercise (university campuses, mixed-use developments, Northern Metropolis tenders, or urban blocks) inside `Massing Studio` or an architectural workspace.

## 1. Retrieve Domain Benchmarks First
Before estimating ratios, heights, or cost benchmarks, query the local MLP Knowledge Base:
```bash
node knowledge/query-kb.mjs "<topic or parameter>" 4
```
Key KB files:
- `knowledge/01_server_and_timeline.md` — Deliverables & 12 diagram categories
- `knowledge/02_statutory_brief_and_references.md` — HK EDB/B(P)R/OZP rules & CUHK/HKUST/HSKTL10 benchmarks
- `knowledge/03_nofa_gfa_cfa_and_qs_cost.md` — NOFA→GFA→CFA multipliers, RLB QS rates, MOD escalation
- `knowledge/04_phasing_and_review_loops.md` — Dynamic PR resets & CDO red-ink review patterns
- `knowledge/06_mlp_reproduction_playbook.md` — 7-stage execution runbook

## 2. Seven-Stage Execution Loop (With Mandatory QA Gates)

1. **Stage 1 — Brief, Statutory & GIS Intake**:
   - Lock `Site Area`, `OZP Zoning`, `Class A/B/C`, `Max PR`, `Height Cap (mPD)`, `Site Formation Level (mPD)` → `Net AGL Headroom = Max mPD - Formation mPD`, and `Program Quota Caps` (e.g., Hostel `≤15%`).
   - Load site boundary (`.dxf` / `.geojson` / MapLibre parcel) and surrounding 3D context (OSM Overpass or survey DWG).
   - **QA Gate 1**: Verify site area within `±2%` of brief and confirm transit/utility easements (e.g., SGMTS no RPZ vs MTR RPZ).

2. **Stage 2 — Dynamic Area Program & Budget Baseline**:
   - Convert client NOFA or headcount using institutional ratios:
     - Academic & Research: `NOFA/CFA = 0.52`, `GFA/CFA = 0.81–0.82` (`CFA = GFA / 0.81`).
     - Accommodation/Hostel: `NOFA/CFA = 0.75`, `GFA/CFA = 0.88` (`CFA = GFA / 0.88`).
   - Split total PR into explicit phases (e.g., `Phase 1A PR 2.0 + Phase 1B PR 1.5 + Phase 2 PR 1.5 = 5.0`) and evaluate QS Constant + MOD (`+2%` yr1 + `3.5%/yr` 6-yr S-curve).
   - **QA Gate 2**: Phase 1 MOD must stay `≤ Client Budget Cap`; `MOD(3.0%) < MOD(3.5%) < MOD(4.0%)`; unit rate denominator must use active phase CFA only.

3. **Stage 3 — Multi-Option 3D Massing & Pareto Sweep**:
   - Generate OBB site-aligned options (`Courtyard`, `Solar Slabs`, `Podium+Towers`, `Urban L-Blocks`, `Point Towers`, `Stepped Terraces`) or run the 24-scheme Pareto optimizer.
   - Assign `phase` (`1A`, `1B`, `2`, `future`), `futureExtraFloors`, and `facultyTag` to every block in one unified model (never fork separate phase files).
   - **QA Gate 3**: Run `computeScenarioKPIs` + `computePhasingAndReconciliation`: 3D CFA within `±2%` of target schedule (use `rebalanceBuildingsToTarget` if brief changed), zero `0 m²` podiums, `Top mPD ≤ Max mPD`, zero setback encroachment/overlaps.

4. **Stage 4 — Environmental & Statutory Appraisal**:
   - Compute Daylight (`Sun-Hours`, `SVF`, CIE `VDF%` vs `PNAP APP-130` 8%/4%), AVA Wind (`FAR_θ` across 8 azimuths, podium permeability, breezeways), SBDG (`PNAP APP-152` Low/Mid/High separation & greenery), `APP-151` 10% concessions, and `EVA ≥ 6.0m`.
   - **QA Gate 4**: Confirm SBDG passes, `FAR_θ < 0.60`, and EVA clearances hold.

5. **Stage 5 — Client / CDO Review Loop**:
   - Present 2 schemes side-by-side (`CompareModal`) with the 4-row CDO PR & Phasing Ledger.
   - Record every red-ink comment (podium headroom, stepping terraces, view-corridor step-downs, faculty tags, streetscape cleanups), update parameters, re-run Auto-Rebalance & QA Gates 2–4.

6. **Stage 6 — Facade, Diagrams & Multi-Pass AI Rendering**:
   - Enable procedural facade (`corner_r`, terracotta/glass `panel_ratio`, horizontal fins), export canonical `Top + 4-Corner Aerials` and `AI Multi-Pass Pack (Beauty/Clay + Depth + Mat-ID)`.
   - **QA Gate 6**: Verify 100% parity across 2D Plan labels, 3D Render geometry, PR Ledger, and QS Cost table.

7. **Stage 7 — Deliverables Export**:
   - Export Rhino `.3dm`, OpenBIM `IFC4`, AutoCAD `.dxf`, `.glb`/`.obj`, `.geojson`, `.csv`, and the Board-Ready Feasibility Dossier (with SVG Master Layout Plan & Unfolded Elevation SVG).
