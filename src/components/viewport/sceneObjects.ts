import * as THREE from 'three';
import type {
  HkCadastralLot,
  HkOzpZone,
  LayerVisibility,
  Point2D,
  ProposedBuilding,
  ReferenceOverlay,
  SiteDefinition,
  SiteSurface,
  TerrainGridData,
  TerrainPad,
  TreeLine,
  UnitTemplate,
  ViewportColorMode,
} from '../../types/studio';
import type { SelectedObjectRef } from '../../store/useStudioStore';
import {
  lngLatToLocal,
  lngLatToTile,
  polygonBounds,
  polygonCentroid,
  signedPolygonArea,
  tileToLngLatBounds,
} from '../../engine/geo';
import { computeBuildingTotalHeight } from '../../engine/kpi';
import {
  filletPolygonCorners,
  generateProceduralContextTrees,
  sampleExistingTerrainOffsetM,
  sampleTreeLinePositions,
} from '../../engine/siteObjects';
import { solveBuildingFloorplan } from '../../engine/floorplanSolver';
import { solveParkingLayout } from '../../engine/parkingSolver';
import { applyTerrainPadsToGrid, sampleTerrainHeight } from '../../engine/terrain';

function createFlatExtrude(pts: Point2D[], height: number): THREE.ExtrudeGeometry | null {
  if (pts.length < 3 || height <= 0.02) return null;
  const shape = new THREE.Shape();
  pts.forEach(([x, z], i) => {
    if (i === 0) shape.moveTo(x, -z);
    else shape.lineTo(x, -z);
  });
  shape.closePath();
  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: height,
    bevelEnabled: false,
    curveSegments: 1,
  });
  geom.rotateX(-Math.PI / 2);
  return geom;
}

function createOutline(
  pts: Point2D[],
  y: number,
  color: number,
  dashed = false
): THREE.Line {
  const closed = [...pts, pts[0]];
  const verts = closed.map(([x, z]) => new THREE.Vector3(x, y, z));
  const geom = new THREE.BufferGeometry().setFromPoints(verts);
  const mat = dashed
    ? new THREE.LineDashedMaterial({ color, dashSize: 2.0, gapSize: 1.2 })
    : new THREE.LineBasicMaterial({ color });
  const line = new THREE.Line(geom, mat);
  if (dashed) line.computeLineDistances();
  return line;
}

/**
 * Render sculpted 3D triangulated DEM/procedural topography mesh with physical Cut/Fill batters.
 */
export function renderTerrain3DMesh(
  group: THREE.Group,
  baseGrid: TerrainGridData,
  terrainPads: TerrainPad[],
  visible: boolean
): TerrainGridData {
  const { sculpted } = applyTerrainPadsToGrid(baseGrid, terrainPads);
  if (!visible) return sculpted;

  const { cols, rows, minX, maxX, minZ, maxZ, heights } = sculpted;
  const width = maxX - minX;
  const depth = maxZ - minZ;

  const geo = new THREE.PlaneGeometry(width, depth, cols - 1, rows - 1);
  geo.rotateX(-Math.PI / 2);

  const pos = geo.getAttribute('position');
  const colors = new Float32Array(pos.count * 3);
  const col = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const r = Math.floor(i / cols);
    const c = i % cols;
    const h = heights[r * cols + c] ?? 0;
    const baseH = baseGrid.heights[r * cols + c] ?? 0;
    const delta = h - baseH;
    pos.setY(i, h - 0.18);

    if (delta < -0.25) {
      // Sculpted Cut face — warm terracotta sand
      col.setHex(0xead0b3);
    } else if (delta > 0.25) {
      // Sculpted Fill terrace — soft sage turf
      col.setHex(0xd4e8d8);
    } else if (h > 4) {
      // Hillside slopes — subtle green-grey architectural relief
      const t = Math.min(1, (h - 4) / 22);
      col.setHex(0xe2e7e2).lerp(new THREE.Color(0xcbd6c8), t);
    } else {
      col.setHex(0xe8ecf1);
    }
    colors[i * 3] = col.r;
    colors[i * 3 + 1] = col.g;
    colors[i * 3 + 2] = col.b;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.94,
    metalness: 0.01,
    polygonOffset: true,
    polygonOffsetFactor: 2,
    polygonOffsetUnits: 2,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set((minX + maxX) / 2, 0, (minZ + maxZ) / 2);
  mesh.receiveShadow = true;
  group.add(mesh);

  return sculpted;
}

/**
 * Render Parks, Roads, Parking (with real geometric 2.5m x 5m stalls & aisles!),
 * Generative Zones, Statistics Zones, and Cut/Fill Terrain Pads.
 */
export function renderSiteSurfacesGroup(
  group: THREE.Group,
  surfaces: SiteSurface[],
  terrainPads: TerrainPad[],
  selectedRef: SelectedObjectRef | null,
  showSurfaces: boolean
): void {
  if (showSurfaces) {
    for (const s of surfaces) {
      if (s.polygon.length < 3) continue;
      const isSelected = selectedRef?.kind === 'surface' && selectedRef.id === s.id;
      const isZone = s.kind === 'generative-zone' || s.kind === 'statistics-zone';

      let fillColor = 0x86efac;
      let outlineColor = 0x16a34a;
      let height = 0.14;
      let opacity = 0.9;
      let yBase = 0.04;

      if (s.kind === 'road') {
        fillColor = 0x475569;
        outlineColor = 0x1e293b;
        height = 0.11;
        yBase = 0.03;
      } else if (s.kind === 'parking') {
        fillColor =
          s.parkingKind === 'underground'
            ? 0x64748b
            : s.parkingKind === 'elevated-courtyard'
              ? 0xa8a29e
              : 0xcbd5e1;
        outlineColor = 0x334155;
        height =
          s.parkingKind === 'multi-storey' || s.parkingKind === 'elevated-courtyard'
            ? Math.max(0.35, (s.levels ?? 1) * 3.0)
            : 0.18;
        yBase = s.parkingKind === 'elevated-courtyard' ? 4.2 : 0.05;
      } else if (s.kind === 'generative-zone') {
        fillColor = 0x8b5cf6;
        outlineColor = 0x6d28d9;
        height = 0.08;
        opacity = 0.18;
        yBase = 0.14;
      } else if (s.kind === 'statistics-zone') {
        fillColor = 0x06b6d4;
        outlineColor = 0x0e7490;
        height = 0.08;
        opacity = 0.15;
        yBase = 0.14;
      }

      if (isSelected) outlineColor = 0xf59e0b;

      const geom = createFlatExtrude(s.polygon, height);
      if (geom) {
        const mat = isZone
          ? new THREE.MeshBasicMaterial({
              color: fillColor,
              transparent: true,
              opacity,
              depthWrite: false,
            })
          : new THREE.MeshStandardMaterial({
              color: fillColor,
              roughness: s.kind === 'park' ? 0.92 : 0.78,
              metalness: 0.04,
            });
        const mesh = new THREE.Mesh(geom, mat);
        mesh.position.y = yBase;
        mesh.receiveShadow = true;
        mesh.castShadow = height > 0.5;
        mesh.userData = { objectKind: 'surface', objectId: s.id };
        group.add(mesh);
      }

      // Real geometric 2.5m x 5.0m parking bay line markings on top of parking surface/deck
      if (s.kind === 'parking') {
        const layout = solveParkingLayout(s);
        const topY = yBase + height + 0.04;
        const linePts: THREE.Vector3[] = [];
        for (const stall of layout.stalls) {
          for (let i = 0; i < stall.length; i++) {
            const p1 = stall[i];
            const p2 = stall[(i + 1) % stall.length];
            linePts.push(new THREE.Vector3(p1[0], topY, p1[1]));
            linePts.push(new THREE.Vector3(p2[0], topY, p2[1]));
          }
        }
        if (linePts.length >= 2) {
          group.add(
            new THREE.LineSegments(
              new THREE.BufferGeometry().setFromPoints(linePts),
              new THREE.LineBasicMaterial({ color: 0xf8fafc, transparent: true, opacity: 0.85 })
            )
          );
        }
      }

      group.add(createOutline(s.polygon, yBase + height + 0.05, outlineColor, isZone || isSelected));
    }
  }

  for (const pad of terrainPads) {
    const padPoly = filletPolygonCorners(pad.polygon, pad.cornerRadiusM ?? 0);
    if (padPoly.length < 3) continue;
    const isSelected = selectedRef?.kind === 'terrain' && selectedRef.id === pad.id;
    const isCut = pad.targetElevationM < 0 || pad.gradingMode === 'cut-only';
    const outlineColor = isSelected ? 0xf59e0b : isCut ? 0xea580c : 0x059669;

    const geom = createFlatExtrude(padPoly, 0.14);
    if (geom) {
      const mat = new THREE.MeshBasicMaterial({
        color: isCut ? 0xf97316 : 0x10b981,
        transparent: true,
        opacity: 0.22,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(geom, mat);
      mesh.position.y = pad.targetElevationM + 0.04;
      mesh.userData = { objectKind: 'terrain', objectId: pad.id };
      group.add(mesh);
    }
    group.add(createOutline(padPoly, pad.targetElevationM + 0.12, outlineColor, true));
  }
}

/**
 * Render planted user Tree Lines + lightweight instanced Context Trees seated on 3D topography.
 */
export function renderTreeLinesAndContextTrees(
  group: THREE.Group,
  site: SiteDefinition,
  treeLines: TreeLine[],
  showContextTrees: boolean,
  showSiteSurfaces: boolean,
  selectedRef: SelectedObjectRef | null,
  sculptedTerrain?: TerrainGridData,
  useTerrainHeight = false
): void {
  const trunkGeo = new THREE.CylinderGeometry(0.18, 0.28, 1, 7);
  const canopyGeo = new THREE.IcosahedronGeometry(1, 1);

  const groundY = (x: number, z: number) =>
    useTerrainHeight && sculptedTerrain ? sampleTerrainHeight(sculptedTerrain, x, z) : 0;

  if (showSiteSurfaces && treeLines.length > 0) {
    for (const tl of treeLines) {
      const pts = sampleTreeLinePositions(tl);
      const isSelected = selectedRef?.kind === 'tree-line' && selectedRef.id === tl.id;
      const trunkMat = new THREE.MeshStandardMaterial({ color: 0x78350f, roughness: 0.9 });
      const canopyMat = new THREE.MeshStandardMaterial({
        color: isSelected ? 0x22c55e : 0x16a34a,
        roughness: 0.85,
      });

      if (tl.points.length >= 2) {
        const lineVerts = tl.points.map(([x, z]) => new THREE.Vector3(x, groundY(x, z) + 0.25, z));
        const line = new THREE.Line(
          new THREE.BufferGeometry().setFromPoints(lineVerts),
          new THREE.LineDashedMaterial({
            color: isSelected ? 0xf59e0b : 0x15803d,
            dashSize: 1.5,
            gapSize: 1.0,
          })
        );
        line.computeLineDistances();
        group.add(line);
      }

      const h = Math.max(3, tl.heightM || 8);
      const trunkH = h * 0.36;
      const r = h * 0.32;

      for (const [x, z] of pts) {
        const gy = groundY(x, z);
        const trunk = new THREE.Mesh(trunkGeo, trunkMat);
        trunk.scale.set(1, trunkH, 1);
        trunk.position.set(x, gy + trunkH * 0.5, z);
        trunk.castShadow = true;
        trunk.userData = { objectKind: 'tree-line', objectId: tl.id };
        group.add(trunk);

        const canopy = new THREE.Mesh(canopyGeo, canopyMat);
        canopy.scale.set(r, r * 1.18, r);
        canopy.position.set(x, gy + trunkH + r * 0.78, z);
        canopy.castShadow = true;
        canopy.userData = { objectKind: 'tree-line', objectId: tl.id };
        group.add(canopy);
      }
    }
  }

  if (showContextTrees) {
    const ctxTrees = generateProceduralContextTrees(site, 200);
    if (ctxTrees.length > 0) {
      const trunkInst = new THREE.InstancedMesh(
        trunkGeo,
        new THREE.MeshStandardMaterial({ color: 0x92400e, roughness: 0.95 }),
        ctxTrees.length
      );
      const canopyInst = new THREE.InstancedMesh(
        canopyGeo,
        new THREE.MeshStandardMaterial({ color: 0x86efac, roughness: 0.9 }),
        ctxTrees.length
      );
      const dummy = new THREE.Object3D();

      for (let i = 0; i < ctxTrees.length; i++) {
        const t = ctxTrees[i];
        const gy = groundY(t.x, t.z);
        const trunkH = t.height * 0.35;
        dummy.position.set(t.x, gy + trunkH * 0.5, t.z);
        dummy.scale.set(0.85, trunkH, 0.85);
        dummy.updateMatrix();
        trunkInst.setMatrixAt(i, dummy.matrix);

        dummy.position.set(t.x, gy + trunkH + t.radius * 0.8, t.z);
        dummy.scale.set(t.radius, t.radius * 1.15, t.radius);
        dummy.updateMatrix();
        canopyInst.setMatrixAt(i, dummy.matrix);
      }
      trunkInst.instanceMatrix.needsUpdate = true;
      canopyInst.instanceMatrix.needsUpdate = true;
      group.add(trunkInst, canopyInst);
    }
  }
}

/**
 * Render optional 2m Contour Lines, Satellite, Clickable HK CSDI Lots, HK OZP Statutory Zones,
 * and uploaded Reference Image Overlays.
 */
export function renderGisAndReferenceOverlays(
  group: THREE.Group,
  site: SiteDefinition,
  layers: LayerVisibility,
  referenceOverlays: ReferenceOverlay[],
  hkLots: HkCadastralLot[] = [],
  hkOzpZones: HkOzpZone[] = [],
  layerOpacities: Record<string, number> = {}
): void {
  const bounds = polygonBounds(site.boundary);

  // 1. 2m / 10m Height Contours
  if (layers.contours2m) {
    const span = Math.max(bounds.width, bounds.depth, 180) * 1.1;
    const step = 12;
    const levels = [-1.8, -0.9, 0.0, 0.9, 1.8];
    const lineMat = new THREE.LineBasicMaterial({
      color: 0xb45309,
      transparent: true,
      opacity: layerOpacities.contours2m ?? 0.55,
    });

    for (const lv of levels) {
      const segPts: THREE.Vector3[] = [];
      for (let x = bounds.cx - span; x < bounds.cx + span; x += step) {
        for (let z = bounds.cz - span; z < bounds.cz + span; z += step) {
          const v00 = sampleExistingTerrainOffsetM(x, z) - lv;
          const v10 = sampleExistingTerrainOffsetM(x + step, z) - lv;
          const v11 = sampleExistingTerrainOffsetM(x + step, z + step) - lv;
          const v01 = sampleExistingTerrainOffsetM(x, z + step) - lv;

          const hits: Point2D[] = [];
          const interp = (a: Point2D, b: Point2D, va: number, vb: number) => {
            if ((va >= 0 && vb < 0) || (va < 0 && vb >= 0)) {
              const t = Math.abs(va) / (Math.abs(va) + Math.abs(vb) + 1e-6);
              hits.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
            }
          };
          interp([x, z], [x + step, z], v00, v10);
          interp([x + step, z], [x + step, z + step], v10, v11);
          interp([x + step, z + step], [x, z + step], v11, v01);
          interp([x, z + step], [x, z], v01, v00);

          if (hits.length >= 2) {
            segPts.push(new THREE.Vector3(hits[0][0], 0.16, hits[0][1]));
            segPts.push(new THREE.Vector3(hits[1][0], 0.16, hits[1][1]));
          }
        }
      }
      if (segPts.length >= 2) {
        group.add(
          new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(segPts), lineMat)
        );
      }
    }
  }

  // 2. HK OZP Statutory Zoning Vector Polygons
  if (layers.hkOzp) {
    const ozpOp = layerOpacities.hkOzp ?? 0.28;
    for (const z of hkOzpZones) {
      const geom = createFlatExtrude(z.polygon, 0.06);
      if (geom) {
        const mesh = new THREE.Mesh(
          geom,
          new THREE.MeshBasicMaterial({
            color: new THREE.Color(z.color),
            transparent: true,
            opacity: ozpOp,
            depthWrite: false,
          })
        );
        mesh.position.y = 0.15;
        group.add(mesh);
      }
      group.add(createOutline(z.polygon, 0.23, new THREE.Color(z.color).getHex(), true));
    }
  }

  // 3. Clickable HK CSDI Cadastral Lots (click any lot to adopt as site boundary!)
  if (layers.hkCsdiLots) {
    const csdiOp = layerOpacities.hkCsdiLots ?? 0.22;
    for (const lot of hkLots) {
      const geom = createFlatExtrude(lot.polygon, 0.05);
      if (geom) {
        const mesh = new THREE.Mesh(
          geom,
          new THREE.MeshBasicMaterial({
            color: 0x0284c7,
            transparent: true,
            opacity: csdiOp,
            depthWrite: false,
          })
        );
        mesh.position.y = 0.19;
        mesh.userData = { hkLotId: lot.id, hkLotLabel: lot.lotNumber };
        group.add(mesh);
      }
      group.add(createOutline(lot.polygon, 0.26, 0x0369a1, false));
    }
  }

  // 4. Satellite Imagery tiles (graceful offline fallback)
  if (layers.satelliteImagery) {
    const satOp = layerOpacities.satelliteImagery ?? 0.72;
    const zoom = 16;
    const centerTile = lngLatToTile(site.center[0], site.center[1], zoom);
    const loader = new THREE.TextureLoader();
    loader.setCrossOrigin('anonymous');

    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const tx = centerTile.x + dx;
        const ty = centerTile.y + dz;
        const tb = tileToLngLatBounds(tx, ty, zoom);
        const sw = lngLatToLocal([tb.west, tb.south], site.center);
        const ne = lngLatToLocal([tb.east, tb.north], site.center);
        const w = Math.abs(ne[0] - sw[0]);
        const h = Math.abs(sw[1] - ne[1]);
        const geo = new THREE.PlaneGeometry(w, h);
        geo.rotateX(-Math.PI / 2);
        const mat = new THREE.MeshBasicMaterial({
          color: 0xffffff,
          transparent: true,
          opacity: 0,
          depthWrite: false,
        });
        const tileUrl = `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${zoom}/${ty}/${tx}`;
        loader.load(
          tileUrl,
          (tex) => {
            tex.colorSpace = THREE.SRGBColorSpace;
            mat.map = tex;
            mat.opacity = satOp;
            mat.needsUpdate = true;
          },
          undefined,
          () => mat.dispose()
        );
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.set((sw[0] + ne[0]) / 2, -0.05, (sw[1] + ne[1]) / 2);
        group.add(mesh);
      }
    }
  }

  // 5. User-uploaded Reference Image Overlays
  if (layers.referenceOverlays && referenceOverlays.length > 0) {
    const texLoader = new THREE.TextureLoader();
    for (const ov of referenceOverlays) {
      if (!ov.visible || !ov.dataUrl) continue;
      const geo = new THREE.PlaneGeometry(ov.widthM, ov.heightM);
      geo.rotateX(-Math.PI / 2);
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: ov.opacity,
        depthWrite: false,
      });
      texLoader.load(ov.dataUrl, (tex) => {
        tex.colorSpace = THREE.SRGBColorSpace;
        mat.map = tex;
        mat.needsUpdate = true;
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(ov.center[0], 0.08, ov.center[1]);
      mesh.rotation.y = -(ov.rotationDeg * Math.PI) / 180;
      mesh.userData = { objectKind: 'overlay', objectId: ov.id };
      group.add(mesh);
    }
  }
}

/**
 * Render Geometric Floorplan Subdivision (Individual Apartments, Corridors & Circulation Cores)
 * in 2D Ortho Plan or Unit-Mix color mode, plus translucent core shafts when Circulation Cores layer is ON.
 */
export function renderCirculationCores(
  group: THREE.Group,
  buildings: ProposedBuilding[],
  visibleCores: boolean,
  unitMix: UnitTemplate[] = [],
  colorMode: ViewportColorMode = 'program',
  isOrthoPlan = false,
  showFloorplanUnits = true
): void {
  const showUnitCells = showFloorplanUnits && (colorMode === 'unit-mix' || isOrthoPlan);
  if (!visibleCores && !showUnitCells) return;

  const coreMat = new THREE.MeshStandardMaterial({
    color: 0x334155,
    transparent: true,
    opacity: isOrthoPlan ? 0.85 : 0.58,
    roughness: 0.6,
  });
  const corridorMat = new THREE.MeshBasicMaterial({
    color: 0xe2e8f0,
    transparent: true,
    opacity: 0.85,
  });

  for (const b of buildings) {
    const fp = solveBuildingFloorplan(b, unitMix);
    const totalH = computeBuildingTotalHeight(b);

    // Multi-core shafts placed at HK MoE spacing
    if (visibleCores || showUnitCells) {
      for (const corePoly of fp.cores) {
        const coreH = isOrthoPlan ? 0.45 : totalH + 1.2;
        const geom = createFlatExtrude(corePoly, coreH);
        if (geom) {
          const mesh = new THREE.Mesh(geom, coreMat);
          mesh.position.y = isOrthoPlan ? totalH + 0.18 : b.baseElevation;
          group.add(mesh);
        }
      }
    }

    // Individual geometric apartment unit cells, corridor strips & gallery balconies
    if (showUnitCells) {
      const planY = totalH + 0.14;
      for (const corrPoly of fp.corridors) {
        const geom = createFlatExtrude(corrPoly, 0.25);
        if (geom) {
          const m = new THREE.Mesh(geom, corridorMat);
          m.position.y = planY;
          group.add(m);
        }
      }

      for (const balPoly of fp.balconies) {
        const geom = createFlatExtrude(balPoly, 0.18);
        if (geom) {
          const m = new THREE.Mesh(
            geom,
            new THREE.MeshBasicMaterial({ color: 0x94a3b8, transparent: true, opacity: 0.78 })
          );
          m.position.y = planY;
          group.add(m);
        }
        group.add(createOutline(balPoly, planY + 0.2, 0x475569, false));
      }

      for (const cell of fp.unitsPerFloor) {
        const geom = createFlatExtrude(cell.polygon, isOrthoPlan ? 0.32 : 0.45);
        if (geom) {
          const mat = new THREE.MeshStandardMaterial({
            color: new THREE.Color(cell.color),
            roughness: 0.72,
          });
          const m = new THREE.Mesh(geom, mat);
          m.position.y = planY;
          group.add(m);
        }
        group.add(createOutline(cell.polygon, planY + 0.48, 0xffffff, false));
      }
    }
  }
}

/**
 * Render Hektar-style Mid-Facade Push/Pull Wall Handles and Interactive Rotate Ring
 * around the currently selected unlocked building.
 */
export function renderFacadeAndRotateGizmos(
  gGroup: THREE.Group,
  b: ProposedBuilding,
  topY: number,
  mode: 'select' | 'rotate'
): void {
  if (b.locked || b.footprint.length < 3) return;
  const areaSigned = signedPolygonArea(b.footprint);
  const sign = areaSigned >= 0 ? 1 : -1;
  const handleY = Math.max(b.baseElevation + 2.5, Math.min(topY - 1.5, b.baseElevation + 14));

  const pillGeo = new THREE.BoxGeometry(1.7, 0.9, 1.7);
  const arrowGeo = new THREE.ConeGeometry(0.7, 1.6, 10);
  const handleMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b });
  const n = b.footprint.length;

  for (let i = 0; i < n; i++) {
    const p1 = b.footprint[i];
    const p2 = b.footprint[(i + 1) % n];
    const dx = p2[0] - p1[0];
    const dz = p2[1] - p1[1];
    const len = Math.hypot(dx, dz);
    if (len < 3) continue;

    const outX = (sign * dz) / len;
    const outZ = (-sign * dx) / len;
    const mx = (p1[0] + p2[0]) / 2 + outX * 1.4;
    const mz = (p1[1] + p2[1]) / 2 + outZ * 1.4;

    const pill = new THREE.Mesh(pillGeo, handleMat);
    pill.position.set(mx, handleY, mz);
    pill.userData = {
      gizmo: 'facade-edge',
      buildingId: b.id,
      edgeIndex: i,
      outX,
      outZ,
    };
    gGroup.add(pill);

    const tip = new THREE.Mesh(arrowGeo, handleMat);
    tip.position.set(mx + outX * 1.2, handleY, mz + outZ * 1.2);
    tip.quaternion.setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      new THREE.Vector3(outX, 0, outZ).normalize()
    );
    tip.userData = {
      gizmo: 'facade-edge',
      buildingId: b.id,
      edgeIndex: i,
      outX,
      outZ,
    };
    gGroup.add(tip);
  }

  // Interactive Rotate Ring
  const [cx, cz] = polygonCentroid(b.footprint);
  const bounds = polygonBounds(b.footprint);
  const radius = Math.max(14, Math.hypot(bounds.width, bounds.depth) * 0.58);
  const ringGeo = new THREE.RingGeometry(radius - 0.9, radius + 0.9, 64);
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshBasicMaterial({
    color: mode === 'rotate' ? 0x4f46e5 : 0x6366f1,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: mode === 'rotate' ? 0.88 : 0.42,
  });
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.position.set(cx, 0.36, cz);
  ring.userData = {
    gizmo: 'rotate-ring',
    buildingId: b.id,
    cx,
    cz,
  };
  gGroup.add(ring);
}
