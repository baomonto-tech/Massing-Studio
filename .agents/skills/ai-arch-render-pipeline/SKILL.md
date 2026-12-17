---
name: ai-arch-render-pipeline
description: Produce consistent architectural visualization packs from 3D massing models using canonical camera rigs, synchronized multi-pass exports (Beauty/Clay, Linear Depth, Material-ID), visual red-box region prompting for AI rendering (Gemini), and post-production QA.
---

# Architectural 3D & Multi-Pass AI Rendering Pipeline

Use this skill when turning early-stage 3D massing into client-ready competition renders, massing diagrams, and visualization handoffs without losing geometric or phasing accuracy.

## 1. Canonical Camera Pack (Preventing View Bloat)
Always lock a standardized 7-camera set before exporting views across options or phases:
1. `Top Plan (Orthographic)` — Zero perspective distortion, North up.
2. `Aerial_NE`, `Aerial_NW`, `Aerial_SE`, `Aerial_SW` — 4-corner bird's-eye axonometric/perspective views at consistent altitude & FOV.
3. `Hero_Main_Entrance` — Eye-level or low-aerial from primary transit/arrival node.
4. `Courtyard_Plaza` — Human-scale view verifying podium scale, greenery, and sky-garden porosity.

## 2. Synchronized Multi-Pass Export (Ground Truth for AI)
From `Massing Studio` (Export Modal → **AI Multi-Pass Pack**) or Rhino/Enscape, always export **three aligned PNGs** from the exact same camera frame:
- `*_beauty_clay.png` — Architectural clay/program render with cast shadows and facade mullions/fins.
- `*_depth.png` — Linear depth pass preserving exact perspective, roofline step-downs, and foreground/background separation.
- `*_material_id.png` — Flat unlit color IDs distinguishing Ground Context, Podium, Academic Towers, Accommodation, Green/Plazas, and Roads.

## 3. Visual Red-Box Region Prompting (For Gemini Image-to-Image)
When refining rough massing or clay renders with an image generation model:
1. Keep the Depth/Beauty composition fixed; draw **high-contrast bounding boxes** only around specific facades, service cores, sky gardens, or foreground plazas needing material articulation.
2. Specify explicit architectural DNA in the prompt (e.g., *terracotta red brick grid `#9E2335` mullions, 55% solid unitized cladding / 45% clear low-iron glass, 700mm horizontal shading fins, stepped green terrace roofs, subtropical HK street trees*).
3. Explicitly list **negative constraints** from client redlines (e.g., *no elevated highway viaduct, no pedestrian footbridge, no running track around football pitch*).

## 4. Compositing & Cross-Deliverable QA
- Overlay crisp dashed **Phase 2 / Future Expansion** boundaries, block faculty labels (`FENG`, `FCMS`, `FCE`, `Global Academy`), North arrow, and scale bar cleanly after rendering.
- **Mandatory QA Check**: Before issuing a deck, verify that every road, transit station, building height step-down (e.g. `19F+10F`), and phase boundary shown in the **3D Hero Render** matches the **2D Master Layout Plan** 1:1.
- For external rendering studio handoff, package: cleaned site/massing `.3dm` (in **meters**, stripped of temp curves), cleaned survey `.dwg`, camera list, and target mood PDF.
