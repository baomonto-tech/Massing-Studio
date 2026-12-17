# Step-by-Step Autonomous MLP Competition Reproduction Playbook (7 Stages + QA Gates)

Execute this 7-stage runbook to conduct a complete Master Layout Plan (MLP) architectural feasibility study independently, maintaining 100% alignment between 3D massing, statutory controls, area schedules, QS budgets, and presentation boards.

## Stage 1 — Brief, Statutory & GIS Intake
- **Inputs**: Client Fee Proposal / Brief, Guidance Notes, OZP (`S/HSK/3`), LandsD `iB1000` CAD / GeoJSON / DXF boundary, CEDD site formation levels (`mPD`), GI borehole summary, Government Query Q&As.
- **Actions**: Define `SiteDefinition` (`center`, `timezoneOffsetHours`, `siteFormationMpd`, `boundary`), `ProjectRequirements` (`jurisdiction`, `siteClass`, `maxHeightMpd`, `maxFar`, `maxAccommodationPct`, `setbackM`), and surrounding 3D context (OSM Overpass / `FULL SITE`).
- **QA Gate 1**: Verify `netMaxHeightAglM = maxHeightMpd - siteFormationMpd`; confirm site area matches brief (`±2%`); confirm no overlapping Railway/Utility protection constraints.

## Stage 2 — Dynamic Area Program & Budget Baseline
- **Inputs**: Student/user headcount or program brief, institutional NOFA→GFA→CFA multipliers, QS unit rates, client CapEx / MOD ceiling.
- **Actions**: Lock `Academic (NOFA/CFA=0.52, GFA/CFA=0.81)` and `Accommodation (NOFA/CFA=0.75, GFA/CFA=0.88)` ratios; split total PR into Phase 1A, Phase 1B, and Phase 2 targets; compute constant price + MOD escalation (`+2%` yr1 + `3.5%/yr` base S-curve).
- **QA Gate 2**: Assert Phase 1 MOD ≤ Client Budget Cap; assert Hostel GFA ≤ Statutory Cap (`15%`); assert `MOD(3.0%) < MOD(3.5%) < MOD(4.0%)`.

## Stage 3 — Multi-Option 3D Massing & Pareto Sweep
- **Actions**: Generate 4–6 OBB site-aligned architectural options (`Courtyard`, `Solar Slabs`, `Podium+Towers`, `Urban L-Blocks`, `Point Towers`, `Stepped Terraces`) or run the 24-scheme Multi-Objective Pareto Optimizer. Assign explicit `phase` (`1A`/`1B`/`2`) and `futureExtraFloors` to every volume. Use unified `15m` (3F) podiums for heavy labs and people-vehicle separation.
- **QA Gate 3**: Run `computeScenarioKPIs`:
  - 3D CFA per phase within `±2%` of target schedule (or click **Auto-Rebalance 3D**).
  - Zero setback encroachments, zero same-tier overlaps, zero `0 m²` podiums, `Top mPD ≤ maxHeightMpd`.
  - Podium & Tower Site Coverage compliant with B(P)R First Schedule.

## Stage 4 — Technical & Environmental Appraisal
- **Actions**: Compute **Daylight** (`Sun-Hours`, `SVF`, CIE `VDF%` against `PNAP APP-130` 8%/4%), **AVA Wind** (`FAR_θ` across 8 azimuths, podium permeability, breezeways), **SBDG (`PNAP APP-152`)** Low/Mid/High separation (`Lp` & `P%`), Primary/Overall Greenery (`SCG`), **APP-151** 10% Concession Cap, and **EVA (`≥6.0m`)** clearance.
- **QA Gate 4**: Verify `SBDG` separation & greenery pass, `FAR_θ < 0.60` (avoid wall effect), `EVA ≥ 6.0m`, and `VDF%` meets habitable/kitchen targets.

## Stage 5 — Client / CDO Review Loop & Live Rebalancing
- **Actions**: Present Option 1 vs Option 2 (or Scheme 1 vs Scheme 2) with CDO PR Ledger. Log every red-ink comment (e.g., *podium height/headroom*, *view step-down*, *faculty relabeling*, *streetscape edits*). Update `phase1TargetPr`, `maxFar`, or building floors/uses, then re-run **Auto-Rebalance** and **QA Gates 2–4**.
- **QA Gate 5**: Confirm every numbered client redline has a concrete tracked change in 3D massing, area schedule, and cost summary.

## Stage 6 — Parametric Facade, Diagrams & Multi-Pass AI Rendering
- **Actions**: Toggle procedural facade (`corner_r`, terracotta/glass `panel_ratio`, horizontal fins), verify zero mm-in-m unit anomalies, capture canonical `Top + 4-Corner Aerials` + `AI Multi-Pass Pack (Beauty/Clay + Depth + Mat-ID)`. Apply visual red-box prompts for Gemini AI rendering and composite phase wireframes & callouts.
- **QA Gate 6**: Cross-check **2D Plan labels == 3D Render geometry == PR Ledger == QS Cost table** (zero stale annotations like removed highways, footbridges, or retired phases).

## Stage 7 — Board-Ready Submission Package
- **Actions**: Export **Rhino `.3dm`**, **OpenBIM `IFC4`** (`WITHVOIDS` + `Pset_HK_MLPCompliance`), **AutoCAD `.dxf`**, **`.glb`/`.obj`**, **`.geojson`**, **`.csv`**, and **Board-Ready MLP Feasibility Dossier (`.html` → PDF)** containing the SVG Master Layout Plan, Unfolded Elevation SVG, CDO PR Phasing Ledger, SBDG Scorecard, and QS MOD Cost Table.
