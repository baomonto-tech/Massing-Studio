# Rhino 3D Evolution, Grasshopper Facade & Multi-Pass AI Rendering Pipeline

## Lessons from Tracing 17 Chronological Rhino (`.3dm`) Milestones

1. **Avoid File-Fork Explosion via Single-Model Phasing**: In `J033590`, lack of native phase/option states forced parallel `.3dm` forks (`*_WORKING`, `*_CLEAN`, `*_CLEAN_COLOUR`, `*_CLEAN_VIEW`, `*_Expansion`, `*_1a`, `*_1b`), bloating storage and causing `20261209` area drift. Always tag each building with `phase` (`1A`, `1B`, `2`, `future`) and `futureExtraFloors`.
2. **Strict Unit & Datum Guard**: Site models are in **Meters** (`+4.9 mPD` or `+13.0 mPD` datum), while `Facade_Native.gh` / `V3_parametric.3dm` were authored in **Millimeters**. Mixing them caused `sec::window framing` in `Render_CLT.3dm` to paste at `Z[-9000..4500]`! Always enforce meter-native coordinates and reject `Z < -50m` or `Z > 500m` outliers.
3. **Canonical Camera Rig (Preventing Named View Bloat)**: Named views grew from 2 → 78 across sprints. Standardize 7 locked cameras per project:
   - `Top Plan (Orthographic)`
   - `Aerial_NE`, `Aerial_NW`, `Aerial_SE`, `Aerial_SW` (4-corner bird's-eye pack)
   - `Hero_Entrance_Perspective` + `Courtyard_EyeLevel`

## Parametric Facade Specification (`Facade_Native.gh`)

- **Core 14 Sliders**: `corner_r = 3000 mm`, `floor_h = 4500 mm`, `podium_h = 6000 mm`, `podium_floors = 2`, `skin_off = 150 mm`, `width = 900–2400 mm`, `joint = 30–180 mm`, `seed = 7`, `panel_ratio = 55% solid terracotta (#9E2335) / 45% glass`, `panel_gap = 40 mm`, `fin_depth = 700 mm`, `fin_h = 250 mm`.
- **5-Block Schedule**: Base curve → Fillet (`corner_r`) → Offset (`skin_off`) → Random panel widths + joints scaled to perimeter → 4-Point Surfaces → Seeded Solid/Glass split → Z-array per floor + slab-centered horizontal fin rings.

## Four Production Visual Pipelines

1. **Vector Diagram Pipeline**: Rhino `Make2D` (`Visible::Curves`, `Hidden::Curves`) → `.dwg` → Adobe Illustrator (`Site Plan`, `Phasing`, `Vehicle/Pedestrian`, `Green`, `Programme`, `Iso Diagram`) → `.png`/`.pdf`.
2. **Massing ViewCapture Batch**: Locked Named Views → `ViewCaptureToFile` → Photoshop `.psd` overlay with CAD landscape plans & shadows.
3. **Hybrid Enscape + Visual Red-Box + Gemini AI + Photoshop Pipeline (Hero Renders)**:
   - **Pass Export**: Export synchronized **Beauty/Clay**, **Linear Depth (`_depth.png`)**, **Material-ID (`_materialId.png`)**, **Object-ID**, and **Alpha Mask**.
   - **Visual Red-Box Prompting**: Draw crisp red bounding boxes directly over clay/rough renders to target specific facades, sky gardens, or un-cladded blocks before sending to Gemini image-to-image generation.
   - **Post-Production Compositing**: Mask multiple Gemini variants with `_materialId`/`_alphaMask`, add evening glow (`_light up`), PolyU branding, dashed Phase 2 boundary lines, and bilingual callouts (`AI RENDER_final.png`).
4. **External Studio Handoff (`WT SZ Rendering Team`)**: Package cleaned `Site Model.3dm` (31 MB stripped), `SITE_REF_CLEAN.dwg`, camera targets PDF, and material schedule.
