import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { BuildingUse, DevelopmentPhase, Point2D, Scenario, ScenarioKPIs, SiteDefinition } from '../types/studio';
import { polygonBounds, scalePolygon } from '../engine/geo';
import { computeBuildingTotalHeight, getBuildingFloorStack } from '../engine/kpi';

const USE_COLORS: Record<BuildingUse, number> = {
  residential: 0xf4f1ea,
  commercial: 0xf59e0b,
  office: 0x60a5fa,
  mixed: 0x2dd4bf,
  civic: 0xa78bfa,
  parking: 0x94a3b8,
};

const PHASE_COLORS: Record<DevelopmentPhase, number> = {
  '1A': 0x10b981,
  '1B': 0x0ea5e9,
  '2': 0xa855f7,
  future: 0x94a3b8,
};

function makeExtrudedGeom(fp: Point2D[], h: number, hole?: Point2D[]): THREE.ExtrudeGeometry | null {
  if (fp.length < 3 || h <= 0.05) return null;
  const shape = new THREE.Shape();
  fp.forEach(([x, z], i) => {
    if (i === 0) shape.moveTo(x, -z);
    else shape.lineTo(x, -z);
  });
  shape.closePath();
  if (hole && hole.length >= 3) {
    const hPath = new THREE.Path();
    hole.forEach(([x, z], i) => {
      if (i === 0) hPath.moveTo(x, -z);
      else hPath.lineTo(x, -z);
    });
    hPath.closePath();
    shape.holes.push(hPath);
  }
  const geom = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false, curveSegments: 1 });
  geom.rotateX(-Math.PI / 2);
  return geom;
}

function populateScenarioScene(
  scene: THREE.Scene,
  site: SiteDefinition,
  scenario: Scenario,
  shadeMode: 'program' | 'phase' | 'height'
) {
  scene.background = new THREE.Color(0xf1f5f9);
  scene.add(new THREE.HemisphereLight(0xffffff, 0xcbd5e1, 0.95));
  const dir = new THREE.DirectionalLight(0xfffbeb, 1.05);
  dir.position.set(140, 220, 120);
  scene.add(dir);

  // Ground plane
  const groundGeo = new THREE.PlaneGeometry(1600, 1600);
  groundGeo.rotateX(-Math.PI / 2);
  const ground = new THREE.Mesh(
    groundGeo,
    new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.95 })
  );
  ground.position.y = -0.15;
  scene.add(ground);

  // Site pad
  const siteGeo = makeExtrudedGeom(site.boundary, 0.15);
  if (siteGeo) {
    scene.add(
      new THREE.Mesh(siteGeo, new THREE.MeshStandardMaterial({ color: 0xd1fae5, roughness: 0.9 }))
    );
  }

  // Context
  const ctxMat = new THREE.MeshStandardMaterial({ color: 0xdbe2ea, roughness: 0.9 });
  for (const cb of site.contextBuildings) {
    if (cb.hidden) continue;
    const g = makeExtrudedGeom(cb.footprint, cb.height);
    if (g) scene.add(new THREE.Mesh(g, ctxMat));
  }

  // Surfaces
  for (const s of scenario.surfaces ?? []) {
    if (s.kind === 'generative-zone' || s.kind === 'statistics-zone') continue;
    const color = s.kind === 'park' ? 0x86efac : s.kind === 'road' ? 0x94a3b8 : 0xcbd5e1;
    const g = makeExtrudedGeom(s.polygon, 0.25);
    if (g) {
      const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color, roughness: 0.85 }));
      m.position.y = 0.05;
      scene.add(m);
    }
  }

  // Proposed Buildings
  const maxH = Math.max(20, scenario.requirements.maxHeightM);
  for (const b of scenario.buildings) {
    const totalH = computeBuildingTotalHeight(b);
    const stack = getBuildingFloorStack(b).filter((lv) => !lv.isBasement);
    let currY = b.baseElevation;
    for (let f = 0; f < stack.length; f++) {
      const lv = stack[f];
      const isStep = b.roofStyle === 'stepped' && b.floors >= 5 && f >= b.floors - 2;
      const fp = isStep
        ? scalePolygon(b.footprint, f === b.floors - 1 ? 0.78 : 0.89, f === b.floors - 1 ? 0.78 : 0.89)
        : b.footprint;
      const hole = !isStep ? b.hole : undefined;
      const geom = makeExtrudedGeom(fp, Math.max(0.2, lv.heightM - 0.05), hole);
      if (!geom) {
        currY += lv.heightM;
        continue;
      }

      let colorHex = USE_COLORS[lv.use] ?? 0xf4f1ea;
      if (shadeMode === 'phase') {
        colorHex = PHASE_COLORS[b.phase ?? '1A'];
      } else if (shadeMode === 'height') {
        const t = Math.max(0, Math.min(1, totalH / maxH));
        const c = new THREE.Color().setHSL(0.45 - t * 0.42, 0.65, 0.56);
        colorHex = c.getHex();
      }

      const mesh = new THREE.Mesh(
        geom,
        new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.68, metalness: 0.05 })
      );
      mesh.position.y = currY;
      scene.add(mesh);

      const edges = new THREE.LineSegments(
        new THREE.EdgesGeometry(geom, 35),
        new THREE.LineBasicMaterial({ color: 0x64748b, transparent: true, opacity: 0.35 })
      );
      edges.position.y = currY;
      scene.add(edges);
      currY += lv.heightM;
    }
  }
}

interface Props {
  site: SiteDefinition;
  evaluated: Array<{ scenario: Scenario; kpis: ScenarioKPIs }>;
  leftId: string;
  rightId: string;
  onChangeLeft: (id: string) => void;
  onChangeRight: (id: string) => void;
}

export const Compare3DSplitView: React.FC<Props> = ({
  site,
  evaluated,
  leftId,
  rightId,
  onChangeLeft,
  onChangeRight,
}) => {
  const leftMountRef = useRef<HTMLDivElement | null>(null);
  const rightMountRef = useRef<HTMLDivElement | null>(null);
  const [shadeMode, setShadeMode] = useState<'program' | 'phase' | 'height'>('program');

  const leftEntry = useMemo(
    () => evaluated.find((e) => e.scenario.id === leftId) ?? evaluated[0],
    [evaluated, leftId]
  );
  const rightEntry = useMemo(
    () => evaluated.find((e) => e.scenario.id === rightId) ?? evaluated[Math.min(1, evaluated.length - 1)] ?? evaluated[0],
    [evaluated, rightId]
  );

  useEffect(() => {
    const elL = leftMountRef.current;
    const elR = rightMountRef.current;
    if (!elL || !elR || !leftEntry || !rightEntry) return;

    const wL = Math.max(200, elL.clientWidth);
    const hL = Math.max(200, elL.clientHeight);
    const wR = Math.max(200, elR.clientWidth);
    const hR = Math.max(200, elR.clientHeight);

    const b = polygonBounds(site.boundary);
    const radius = Math.max(70, Math.hypot(b.width, b.depth) * 1.15);

    const setupPane = (container: HTMLDivElement, w: number, h: number, sc: Scenario) => {
      const renderer = new THREE.WebGLRenderer({ antialias: true });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(w, h);
      container.innerHTML = '';
      container.appendChild(renderer.domElement);

      const scene = new THREE.Scene();
      populateScenarioScene(scene, site, sc, shadeMode);

      const cam = new THREE.PerspectiveCamera(42, w / h, 1, 3000);
      cam.position.set(b.cx + radius * 0.9, radius * 0.72, b.cz + radius * 1.15);

      const ctrl = new OrbitControls(cam, renderer.domElement);
      ctrl.enableDamping = true;
      ctrl.target.set(b.cx, 10, b.cz);
      ctrl.update();

      return { renderer, scene, cam, ctrl };
    };

    const paneL = setupPane(elL, wL, hL, leftEntry.scenario);
    const paneR = setupPane(elR, wR, hR, rightEntry.scenario);

    let syncing = false;
    const syncCam = (src: typeof paneL, dst: typeof paneR) => {
      if (syncing) return;
      syncing = true;
      dst.cam.position.copy(src.cam.position);
      dst.cam.quaternion.copy(src.cam.quaternion);
      dst.ctrl.target.copy(src.ctrl.target);
      dst.ctrl.update();
      syncing = false;
    };

    const onChangeL = () => syncCam(paneL, paneR);
    const onChangeR = () => syncCam(paneR, paneL);
    paneL.ctrl.addEventListener('change', onChangeL);
    paneR.ctrl.addEventListener('change', onChangeR);

    const ro = new ResizeObserver(() => {
      const nwL = Math.max(200, elL.clientWidth);
      const nhL = Math.max(200, elL.clientHeight);
      paneL.cam.aspect = nwL / nhL;
      paneL.cam.updateProjectionMatrix();
      paneL.renderer.setSize(nwL, nhL);

      const nwR = Math.max(200, elR.clientWidth);
      const nhR = Math.max(200, elR.clientHeight);
      paneR.cam.aspect = nwR / nhR;
      paneR.cam.updateProjectionMatrix();
      paneR.renderer.setSize(nwR, nhR);
    });
    ro.observe(elL);
    ro.observe(elR);

    let raf = 0;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      paneL.ctrl.update();
      paneR.ctrl.update();
      paneL.renderer.render(paneL.scene, paneL.cam);
      paneR.renderer.render(paneR.scene, paneR.cam);
    };
    loop();

    const disposePane = (p: typeof paneL) => {
      p.ctrl.dispose();
      p.scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments) {
          obj.geometry.dispose();
          const ms = Array.isArray(obj.material) ? obj.material : [obj.material];
          ms.forEach((m) => m.dispose());
        }
      });
      p.renderer.dispose();
    };

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      paneL.ctrl.removeEventListener('change', onChangeL);
      paneR.ctrl.removeEventListener('change', onChangeR);
      disposePane(paneL);
      disposePane(paneR);
      elL.innerHTML = '';
      elR.innerHTML = '';
    };
  }, [site, leftEntry, rightEntry, shadeMode]);

  if (!leftEntry || !rightEntry) return null;

  const dGfa = rightEntry.kpis.totalGfaSqm - leftEntry.kpis.totalGfaSqm;
  const dFar = rightEntry.kpis.far - leftEntry.kpis.far;
  const dUnits = rightEntry.kpis.totalUnits - leftEntry.kpis.totalUnits;
  const dCarb = rightEntry.kpis.carbon.embodiedCarbonTco2e - leftEntry.kpis.carbon.embodiedCarbonTco2e;
  const dRlv = rightEntry.kpis.finance.residualLandValueM - leftEntry.kpis.finance.residualLandValueM;
  const sym = rightEntry.kpis.finance.currencySymbol;

  return (
    <div className="flex flex-1 flex-col overflow-hidden p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs">
          <span className="font-bold text-indigo-700">Left (Reference):</span>
          <select
            value={leftEntry.scenario.id}
            onChange={(e) => onChangeLeft(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-semibold text-slate-800"
          >
            {evaluated.map((e) => (
              <option key={e.scenario.id} value={e.scenario.id}>
                {e.scenario.name} (FAR {e.kpis.far.toFixed(2)})
              </option>
            ))}
          </select>
          <span className="ml-2 font-bold text-emerald-700">Right (Compared):</span>
          <select
            value={rightEntry.scenario.id}
            onChange={(e) => onChangeRight(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-semibold text-slate-800"
          >
            {evaluated.map((e) => (
              <option key={e.scenario.id} value={e.scenario.id}>
                {e.scenario.name} (FAR {e.kpis.far.toFixed(2)})
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 text-[11px]">
          {(['program', 'phase', 'height'] as const).map((m) => (
            <button
              key={m}
              onClick={() => setShadeMode(m)}
              className={`rounded-md px-2.5 py-1 font-semibold capitalize transition ${
                shadeMode === m ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              {m}
            </button>
          ))}
        </div>
      </div>

      {/* Synchronized Split 3D Canvases */}
      <div className="grid min-h-[380px] flex-1 grid-cols-2 gap-3">
        <div className="relative overflow-hidden rounded-xl border border-indigo-200 bg-slate-100">
          <div className="pointer-events-none absolute top-2.5 left-2.5 z-10 rounded-md bg-indigo-900/85 px-2.5 py-1 text-[11px] font-bold text-white">
            {leftEntry.scenario.name} · {Math.round(leftEntry.kpis.totalGfaSqm).toLocaleString()} m²
          </div>
          <div ref={leftMountRef} className="h-full w-full" />
        </div>

        <div className="relative overflow-hidden rounded-xl border border-emerald-200 bg-slate-100">
          <div className="pointer-events-none absolute top-2.5 left-2.5 z-10 rounded-md bg-emerald-900/85 px-2.5 py-1 text-[11px] font-bold text-white">
            {rightEntry.scenario.name} · {Math.round(rightEntry.kpis.totalGfaSqm).toLocaleString()} m²
          </div>
          <div ref={rightMountRef} className="h-full w-full" />
        </div>
      </div>

      {/* Live Delta Strip */}
      <div className="mt-3 grid grid-cols-5 gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-center font-mono-num text-xs">
        <div>
          <div className="font-sans text-[10px] text-slate-500">Δ GFA (Right vs Left)</div>
          <div className={`font-bold ${dGfa >= 0 ? 'text-emerald-700' : 'text-rose-600'}`}>
            {dGfa >= 0 ? '+' : ''}{Math.round(dGfa).toLocaleString()} m²
          </div>
        </div>
        <div>
          <div className="font-sans text-[10px] text-slate-500">Δ Plot Ratio</div>
          <div className="font-bold text-slate-900">
            {dFar >= 0 ? '+' : ''}{dFar.toFixed(2)}
          </div>
        </div>
        <div>
          <div className="font-sans text-[10px] text-slate-500">Δ Units</div>
          <div className="font-bold text-slate-900">
            {dUnits >= 0 ? '+' : ''}{dUnits.toLocaleString()} u
          </div>
        </div>
        <div>
          <div className="font-sans text-[10px] text-slate-500">Δ Embodied Carbon</div>
          <div className={`font-bold ${dCarb <= 0 ? 'text-emerald-700' : 'text-amber-700'}`}>
            {dCarb >= 0 ? '+' : ''}{dCarb.toFixed(0)} tCO₂e
          </div>
        </div>
        <div>
          <div className="font-sans text-[10px] text-slate-500">Δ RLV</div>
          <div className={`font-bold ${dRlv >= 0 ? 'text-emerald-700' : 'text-rose-600'}`}>
            {dRlv >= 0 ? '+' : ''}{sym}{dRlv.toFixed(1)}M
          </div>
        </div>
      </div>
    </div>
  );
};
