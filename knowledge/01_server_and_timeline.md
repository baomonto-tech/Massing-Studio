# J033590 Server Anatomy, File Hygiene & Chronological Timeline

## Server Folder Reality (`L:\J033590`)

Inspection of all 1,404 non-temp files across `L:\J033590` showed that formal top-level BIM/Model folders (`3D Rendering`, `Model`, `BIM`, `Doc`, `Management`) remained empty. **100% of active MLP competition production** occurred under `Drawing\Arch_Shared\` and `Graphic\`.

| Folder Path | Role in MLP Studio Workflow | Key Artifacts |
|---|---|---|
| `Drawing\Arch_Shared\Site Information\` | Statutory & GIS Inputs | LandsD `iB1000` 1:1000 DWG tiles (9 tiles), OZP `S/HSK/3`, CEDD `1. Finished Ground Profile (LSLD).pdf`, `HSKTL10` tender benchmark, LegCo PWSC papers |
| `Drawing\Arch_Shared\Reference\` | Institutional Precedent Benchmarks | `CUHK IIB Technical Proposal`, `HKUST NTM Medical School + Hospital` & `TFS`, `CityU Campus Master Plan`, `Hung Siu Kiu Unitown CUHK`, `JD.com GI info` |
| `Drawing\Arch_Shared\_Incoming\` | Client Briefs, Queries, QS Cost & Markups | PolyU briefs, Govt Query No. 1–15 responses, RLB Excel cost estimates, CDO red-ink markups (`20261204`, `20261210`, `20261211`) |
| `Drawing\Arch_Shared\_Working\3D Model\` | Core Rhino Massing & Parametric Facade | `FULL SITE.3dm`, `20261029`–`20261209` `.3dm` milestones, `Facade_Native.gh`, `V3_parametric.3dm`, `J033590_Massing_Evolution_20261029-20261125.3dm` |
| `Drawing\Arch_Shared\_Working\Area Calculation\` | NOFA / GFA / CFA & Phasing Schedules | `GFA_CFA Calculation_Updated.xlsx`, `Area Calculation_261124.xlsx`, `261127_Area Schedule.xlsx`, `20261209_Area Calculation.xlsx` |
| `Drawing\Arch_Shared\_Working\CAD\` & `Diagrams\` | 1:1000 Plans, Elevations & Vector Diagrams | `G/F`, `1/F`, `R/F`, `Phasing` 1:1000 plans, `Unfolded Elevation`, `Make2D -> DWG -> Illustrator` diagrams |
| `Drawing\Arch_Shared\_Working\PS\` & `Render\` | Multi-Pass AI Rendering & Post-Production | Enscape Beauty/Alpha/Depth/MatID/ObjID -> Red-Box Prompts -> Gemini AI -> Layered `.psd` comps (`AI RENDER_final.png`) |
| `Drawing\Arch_Shared\_Outgoing\` | Client & External Studio Handoffs | `20261104_MLP First Draft`, `20261116_Renderings`, `20261118_Massing Diagrams`, `WT SZ Rendering Team` (`Site Model.3dm` + `SITE_REF_CLEAN.dwg`) |
| `Drawing\Arch_Shared\Presentation Deck\` | Dated Milestone Decks | `20261023` Kick-off → `20261104` → `20261109/10` → `20261122/24/27` → `20261201/04/07` → `20261211` Final |

## Chronological `LastWriteTime` Design-Process Timeline

1. **Pre-Project Archive & GIS Base (2016 – Oct 13, 2026)**: Orthophotos, precedent proposals (`CUHK IIB` 2022, `HKUST NTM` Jun/Aug 2026), `iB1000` DWG tiles (Aug–Sep 2026), Draft OZP `S/HSK/3` & Guidance Notes (Sep 24–30), Fee Proposal & P&W/Snøhetta tender refs (Oct 12–13).
2. **Week 1 — Kick-Off & Massing v1 (Oct 21–30)**: Kick-off meeting (Oct 23); CAD cleanup `SITE_REF_CLEAN.dwg` (Oct 28); `20261029 Massing.3dm` (8 tower blocks) + first `GFA_CFA Calculation.xlsx`; `FULL SITE.3dm` (1,484 context meshes in HK1980 Grid); Spine vs Courtyard (`20261030_PolyU HSKUT MLP_R2.pptx`).
3. **Week 2 — Courtyard & First Draft PR 5.0 (Nov 2–6)**: `20261103 Massing.3dm` (courtyard + Make2D + first Gemini AI renders); `20261104_PolyU HSKUT MLP.pptx` (*Poly-Talent Campus*: Valley vs Interlink, PR 5.0 = 218,500 m²); JD.com GI boreholes & RLB cost estimate.
4. **Week 3 — Inno-Village & Parametric Facade (Nov 8–13)**: 6-block courtyard cluster (`20261109/10`); native Grasshopper `Facade_Native.gh` + `V3_parametric.3dm` (Nov 11, 8,320 panels); `Part V 20261113.docx` SDP draft.
5. **Week 4 — Client Renderings & Budget Reset (Nov 16–21)**: First client renders (`20261116`); East-edge Phase 1 + wireframe Phase 2–4 (`20261118`); Govt Queries Q1–15; **Nov 20–21 Peak Sprint (153 files)** — `PHASE 1_CLEAN.3dm` hygiene reset (75→31 MB, 8 layers, +4.9 mPD datum), *Interlocking Rings*, Enscape 5-pass -> Red-box -> Gemini AI -> PSDs.
6. **Week 5 — SZ Handoff & 3 Options (Nov 23–30)**: External `WT SZ Rendering Team` handoff pack; `J033590_Massing_Evolution_20261029-20261125.3dm` (18-stage matrix); `Options 1/2/3` + `_Expansion` (`261127_Area Schedule.xlsx`, Phase 1 PR 2.01).
7. **Week 6 — Squares & Circles, Scheme 1/2 & Final Bilingual MLP (Dec 1–11)**: **「規矩方圓」** narrative; RLB Dec 1 (`HK$6.718B` MOD); Dec 4 CDO Red-Ink Markup; Dec 7 R2 Scheme 1 (`2.0+3.0`) vs Scheme 2 (`2.0+1.5+1.5`); `Render_CLT.3dm` (78 views) & `Render.psd` (431 MB); Dec 9 reconciliation (`20261209_Massing_Option 2.3dm`); Dec 10–11 CDO markups & final `20261211_PolyU HSKUT MLP.pptx/.pdf`.

## Canonical Deliverable Checklist & 12 Diagram Types

A complete institutional MLP submission deck integrates **12 drawing/diagram categories**:
1. Macro Land Use & Urban Connectivity (MTR, SGMTS, Cross-border links)
2. OZP Building Height & View Corridor Envelope
3. Site Opportunities / Challenges & CEDD Site Formation Levels (`+7–9` → `+12–13 mPD`)
4. Vision Pillars, Design Strategies & Material DNA (e.g., PolyU Red Brick `#9E2335`, Terrazzo, Waffle Slab)
5. 3-Step Massing Generation & Multi-Option / Multi-Scheme Comparisons
6. Master Layout Plans (`G/F`, `1/F`, `R/F`, `Phasing` at `1:1000` with block floors, entrances, north arrow, scale bar)
7. Horizontal & Vertical Programme Stacking Cutaways by Phase (against `+12 mPD` datum & `+110 mPD` ceiling)
8. Phasing Strategy (Phase 1A/1B solid vs Phase 2 Future Expansion wireframe) + Investment Cap Chart
9. People-Traffic Separation (人車分流: G/F Vehicular vs 1/F–2/F Pedestrian/Cycling Podium Deck) & Skylinks
10. Multi-Level Landscape, Themed Plazas & Sky Gardens
11. Microclimate, Noise-Shield Stepping & Construction Innovations (MiC, HSLC, Low-Carbon Concrete, FBG Sensors)
12. Diagrammatic Cross-Sections, Unfolded Elevations, 4-Corner Aerials, Photoreal Renders & CDO PR/Cost Ledgers
