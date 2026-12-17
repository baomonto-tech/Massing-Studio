---
name: rhino-model-audit
description: Perform strictly read-only Rhino (.3dm) model hygiene audits using rhino3dm in Node.js to trace massing evolution, verify unit consistency (catch mm-in-m paste bugs), inspect layer/phase organization, check named-view bloat, and reconcile 3D massing volumes against area schedules.
---

# Read-Only Rhino (`.3dm`) Model Hygiene & Design Evolution Audit

Use this skill whenever inspecting Rhino `.3dm` files from an architectural project server (`L:\` or local archives) to audit geometry, trace design evolution, or reconcile 3D models with Excel/BIM area schedules.

## 1. Strict Read-Only Safety Rule
- **NEVER** modify, overwrite, save, or create temp files inside the source project folder (especially shared network drives like `L:\`).
- Read `.3dm` buffers into memory from an external scratch/tool directory (`fs.readFileSync(path)` → `rhino.File3dm.fromByteArray(buf)`), then call `doc.delete()` when done.

## 2. Standard `rhino3dm` Inspection Checks
Run a Node.js inspection script extracting:
1. **Model Unit System & Tolerance**: Verify `doc.settings().modelUnitSystem` (`Meters` vs `Millimeters`) — mixed mm Grasshopper bakes pasted into Meter site models cause 1000× scale errors (e.g., `Z[-9000..4500]`).
2. **Layer Hierarchy & Object Counts**: Group objects by `layer.fullPath`, flag `Make2D::*` bloat, flag hidden legacy context layers (`SITE - STRUCTURE`), and verify explicit phase separation (`PHASE 1`, `PHASE 1B`, `PHASE 2`, `EXPANSION`).
3. **Bounding Box & Z-Height Audit**: Compute `minZ` and `maxZ` per layer relative to the project formation datum (`+mPD`) and flag:
   - Outlier coordinates (`Z < -50m` or `Z > 500m` in meter models).
   - Tallest building Z exceeding statutory height cap (`Max mPD - Formation Datum`).
   - Zero-object or zero-area podium/block layers.
4. **Named View Hygiene**: Count `doc.views().count()` / `doc.namedViews().count()`. Flag bloated view accumulation (`> 15` views) and verify canonical set (`Top`, `4-Corner Aerials`, `Hero Perspectives`).
5. **Chronological Evolution Matrix**: Compare multiple dated `.3dm` milestones side-by-side (`objs`, `layers`, `namedViews`, `maxZ` by phase) to document how client budget/review loops reshaped the massing over time.
6. **3D-to-Schedule CFA Reconciliation**: Compare summed layer volumes / floorplate × floor counts against the QS / Area Schedule workbook (`±2.0%` tolerance) and report any program overshoot (e.g., Hostel `>15%` cap).
