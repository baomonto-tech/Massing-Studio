import * as THREE from 'three';
import SunCalc from 'suncalc';
import type {
  DaylightSummary,
  LngLat,
  Point2D,
  ProposedBuilding,
  SiteDefinition,
  SunHeatmapCell,
} from '../types/studio';
import { pointInPolygon, polygonBounds } from './geo';
import { computeBuildingOwnHeight } from './kpi';

export interface SolarArcTick {
  hour: number;
  label: string;
  position: [number, number, number];
  altitudeDeg: number;
}

export interface SolarArcData {
  points: [number, number, number][];
  ticks: SolarArcTick[];
  sunriseHour: number | null;
  sunsetHour: number | null;
  maxAltitudeDeg: number;
}

/**
 * Compute Three.js directional sun vector (pointing FROM origin TOWARD the sun)
 * for a given WGS84 center, date (month 1..12, day 1..31), local clock hour,
 * and explicit UTC timezone offset in hours (falls back to longitude approximation).
 */
export function getSunDirection(
  center: LngLat,
  month: number,
  day: number,
  hour: number,
  timezoneOffsetHours?: number
): { direction: THREE.Vector3; altitudeDeg: number; azimuthDeg: number; isDaytime: boolean } {
  const [lng, lat] = center;
  const tzOffset =
    typeof timezoneOffsetHours === 'number' && Number.isFinite(timezoneOffsetHours)
      ? timezoneOffsetHours
      : Math.round(lng / 15);
  const utcHour = hour - tzOffset;
  const wholeHours = Math.floor(utcHour);
  const mins = Math.round((utcHour - wholeHours) * 60);
  const date = new Date(Date.UTC(2026, month - 1, day, wholeHours, mins, 0));

  const pos = SunCalc.getPosition(date, lat, lng);
  const alt = pos.altitude;
  const az = pos.azimuth; // radians measured from South toward West

  // Convert to Three.js ENU coords: +X = East, +Y = Up, +Z = South
  const cosAlt = Math.cos(alt);
  const x = -Math.sin(az) * cosAlt; // West is -X, East is +X
  const y = Math.sin(alt);
  const z = Math.cos(az) * cosAlt; // South is +Z, North is -Z

  return {
    direction: new THREE.Vector3(x, y, z).normalize(),
    altitudeDeg: (alt * 180) / Math.PI,
    azimuthDeg: (((az * 180) / Math.PI + 180) % 360 + 360) % 360,
    isDaytime: alt > 0.03,
  };
}

/**
 * Compute 3D points along the daily sunrise-to-sunset solar trajectory arc
 * and hourly tick positions for the 3D Heliodon overlay.
 */
export function getSolarArcPoints(
  center: LngLat,
  month: number,
  day: number,
  timezoneOffsetHours?: number,
  radiusM = 120
): SolarArcData {
  const r = Math.max(10, radiusM);
  const points: [number, number, number][] = [];
  const ticks: SolarArcTick[] = [];
  let sunriseHour: number | null = null;
  let sunsetHour: number | null = null;
  let maxAltitudeDeg = -90;

  let prevSample: { hour: number; alt: number; dir: THREE.Vector3 } | null = null;

  for (let h = 0; h <= 24; h += 0.25) {
    const s = getSunDirection(center, month, day, h, timezoneOffsetHours);
    if (s.altitudeDeg > maxAltitudeDeg) maxAltitudeDeg = s.altitudeDeg;

    if (s.altitudeDeg > 0) {
      // Interpolate horizon entry point for a clean ground-level start
      if (prevSample && prevSample.alt <= 0) {
        const denom = s.altitudeDeg - prevSample.alt;
        const t = denom > 1e-6 ? -prevSample.alt / denom : 0;
        const hx = prevSample.dir.x + (s.direction.x - prevSample.dir.x) * t;
        const hz = prevSample.dir.z + (s.direction.z - prevSample.dir.z) * t;
        const hLen = Math.hypot(hx, hz) || 1;
        points.push([(hx / hLen) * r, 0.2, (hz / hLen) * r]);
        if (sunriseHour === null) {
          sunriseHour = Number((prevSample.hour + 0.25 * t).toFixed(2));
        }
      } else if (sunriseHour === null) {
        sunriseHour = Number(h.toFixed(2));
      }

      points.push([
        s.direction.x * r,
        Math.max(0.2, s.direction.y * r),
        s.direction.z * r,
      ]);
      sunsetHour = Number(h.toFixed(2));
    } else if (prevSample && prevSample.alt > 0) {
      // Interpolate horizon exit point for a clean ground-level end
      const denom = prevSample.alt - s.altitudeDeg;
      const t = denom > 1e-6 ? prevSample.alt / denom : 0;
      const hx = prevSample.dir.x + (s.direction.x - prevSample.dir.x) * t;
      const hz = prevSample.dir.z + (s.direction.z - prevSample.dir.z) * t;
      const hLen = Math.hypot(hx, hz) || 1;
      points.push([(hx / hLen) * r, 0.2, (hz / hLen) * r]);
      sunsetHour = Number((prevSample.hour + 0.25 * t).toFixed(2));
    }

    prevSample = { hour: h, alt: s.altitudeDeg, dir: s.direction };
  }

  for (let h = 0; h <= 23; h++) {
    const s = getSunDirection(center, month, day, h, timezoneOffsetHours);
    if (s.altitudeDeg > 0.5) {
      ticks.push({
        hour: h,
        label: `${String(h).padStart(2, '0')}:00`,
        position: [s.direction.x * r, s.direction.y * r, s.direction.z * r],
        altitudeDeg: Number(s.altitudeDeg.toFixed(1)),
      });
    }
  }

  return {
    points,
    ticks,
    sunriseHour,
    sunsetHour,
    maxAltitudeDeg: Number(Math.max(0, maxAltitudeDeg).toFixed(1)),
  };
}

function buildExtrudedMeshForRaycast(
  footprint: Point2D[],
  height: number,
  sharedMaterial: THREE.Material,
  baseElev = 0,
  hole?: Point2D[]
): THREE.Mesh | null {
  if (footprint.length < 3 || height <= 0.1) return null;
  const shape = new THREE.Shape();
  footprint.forEach(([x, z], idx) => {
    if (idx === 0) shape.moveTo(x, -z);
    else shape.lineTo(x, -z);
  });
  shape.closePath();

  if (hole && hole.length >= 3) {
    const holePath = new THREE.Path();
    hole.forEach(([x, z], idx) => {
      if (idx === 0) holePath.moveTo(x, -z);
      else holePath.lineTo(x, -z);
    });
    holePath.closePath();
    shape.holes.push(holePath);
  }

  const geom = new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false });
  geom.rotateX(-Math.PI / 2);
  if (baseElev !== 0) geom.translate(0, baseElev, 0);
  return new THREE.Mesh(geom, sharedMaterial);
}

/**
 * Cosine-weighted Fibonacci upper-hemisphere ray bundle (N rays).
 * Each ray carries equal weight 1/N for exact horizontal Sky View Factor (SVF = unobstructed / N).
 */
function buildFibonacciHemisphereRays(count = 24): THREE.Vector3[] {
  const rays: THREE.Vector3[] = [];
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < count; i++) {
    const u = (i + 0.5) / count;
    const y = Math.sqrt(u); // cosine-weighted elevation sin(alt) = cos(zenith)
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const phi = i * goldenAngle;
    rays.push(new THREE.Vector3(Math.cos(phi) * r, y, Math.sin(phi) * r).normalize());
  }
  return rays;
}

interface OutwardSkyRaySample {
  /** Local coordinates: u = facade tangent, v = up (+Y), w = outward normal */
  u: number;
  v: number;
  w: number;
  cieWeight: number;
  vertSvfWeight: number;
}

/**
 * Equal-solid-angle quarter-sphere ray bundle (upper hemisphere facing outward from a vertical facade).
 * Precomputes CIE Standard Overcast Sky weights (1 + 2*sin(alt)) * cos(incidence)
 * and vertical hemisphere SVF weights (each unobstructed ray contributes to svf_vert in [0, 0.5]).
 */
function buildOutwardFacadeRayTemplate(count = 20): {
  samples: OutwardSkyRaySample[];
  totalCieWeight: number;
  totalVertWeight: number;
} {
  const samples: OutwardSkyRaySample[] = [];
  const goldenRatio = 0.6180339887498949;
  let totalCieWeight = 0;
  let totalVertWeight = 0;

  for (let i = 0; i < count; i++) {
    // Uniform in sin(alt) = v in (0, 1) and azimuth offset phi in (-pi/2, pi/2)
    const v = (i + 0.5) / count;
    const cosAlt = Math.sqrt(Math.max(0, 1 - v * v));
    const frac = ((i + 0.5) * goldenRatio) % 1;
    const phi = (frac - 0.5) * Math.PI; // -pi/2 .. +pi/2
    const w = Math.max(0.01, cosAlt * Math.cos(phi)); // outward component > 0
    const u = cosAlt * Math.sin(phi); // tangent component

    // CIE Standard Overcast Sky luminance proportional to (1 + 2 * sin(alt))
    const cieWeight = (1 + 2 * v) * w;
    // Uniform-sky vertical view factor weight proportional to cos(incidence) = w
    const vertSvfWeight = w;

    samples.push({ u, v, w, cieWeight, vertSvfWeight });
    totalCieWeight += cieWeight;
    totalVertWeight += vertSvfWeight;
  }

  return { samples, totalCieWeight, totalVertWeight };
}

// Analytical CIE Standard Overcast Sky unobstructed vertical daylight factor:
// E_v / E_h = (pi/2 + 4/3) / (7*pi/3) = 0.39617 (~39.62%)
const CIE_UNOBSTRUCTED_VERTICAL_SC_PCT = 39.62;

/**
 * Compute real direct-sun-hours, hemispherical Sky View Factor (SVF) across open site/courtyards,
 * AND CIE Standard Overcast Sky Vertical Daylight Factor (VDF %) across proposed building facades
 * (including low 25%, mid 55%, high 85% tiers and inner courtyard hole faces).
 */
export function computeSunHoursAnalysis(
  site: SiteDefinition,
  buildings: ProposedBuilding[],
  month: number,
  day: number,
  startHour = 6,
  endHour = 19
): DaylightSummary {
  const occluders: THREE.Mesh[] = [];
  const geometries: THREE.BufferGeometry[] = [];
  const sharedMaterial = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });

  try {
    // Add proposed buildings as occluders
    for (const b of buildings) {
      const h = computeBuildingOwnHeight(b);
      const mesh = buildExtrudedMeshForRaycast(
        b.footprint,
        h,
        sharedMaterial,
        b.baseElevation,
        b.hole
      );
      if (mesh) {
        mesh.updateMatrixWorld(true);
        occluders.push(mesh);
        geometries.push(mesh.geometry);
      }
    }

    // Add nearby visible surrounding context buildings (within 200m) as occluders
    for (const cb of site.contextBuildings) {
      if (cb.hidden) continue;
      const b = polygonBounds(cb.footprint);
      if (Math.hypot(b.cx, b.cz) > 200) continue;
      const mesh = buildExtrudedMeshForRaycast(cb.footprint, cb.height, sharedMaterial, 0);
      if (mesh) {
        mesh.updateMatrixWorld(true);
        occluders.push(mesh);
        geometries.push(mesh.geometry);
      }
    }

    // Sample solar vectors every 0.5 hour across custom [startHour, endHour] window
    const sH = Math.max(0, Math.min(23.5, Math.min(startHour, endHour)));
    const eH = Math.max(sH + 0.5, Math.min(24, Math.max(startHour, endHour)));
    const fmtHr = (hr: number) => `${String(Math.floor(hr)).padStart(2, '0')}:00`;
    const sunWindowLabel = `${fmtHr(sH)}–${fmtHr(eH)}`;

    const sunStepHours = 0.5;
    const sunVectors: THREE.Vector3[] = [];
    for (let h = sH; h <= eH + 1e-6; h += sunStepHours) {
      const s = getSunDirection(site.center, month, day, h, site.timezoneOffsetHours);
      if (s.altitudeDeg > 5) {
        sunVectors.push(s.direction);
      }
    }

    const svfRays = buildFibonacciHemisphereRays(24);
    const facadeBundle = buildOutwardFacadeRayTemplate(20);
    const raycaster = new THREE.Raycaster();

    const bounds = polygonBounds(site.boundary);
    const span = Math.max(bounds.width, bounds.depth);
    const cellSize = Math.max(4, Math.min(8, Math.round(span / 20)));

    const cells: SunHeatmapCell[] = [];
    let sumHours = 0;
    let sumSvf = 0;
    let meet2h = 0;
    let meet4h = 0;

    const origin = new THREE.Vector3();
    const rayDir = new THREE.Vector3();

    for (let x = bounds.minX + cellSize / 2; x <= bounds.maxX - cellSize / 2; x += cellSize) {
      for (let z = bounds.minZ + cellSize / 2; z <= bounds.maxZ - cellSize / 2; z += cellSize) {
        const pt: Point2D = [x, z];
        if (!pointInPolygon(pt, site.boundary)) continue;

        // Skip points covered by ground-level proposed building footprints (except inside courtyard holes)
        let covered = false;
        for (const pb of buildings) {
          if (pb.baseElevation > 0.5) continue;
          if (pointInPolygon(pt, pb.footprint)) {
            if (pb.hole && pointInPolygon(pt, pb.hole)) {
              covered = false;
            } else {
              covered = true;
              break;
            }
          }
        }
        if (covered) continue;

        origin.set(x, 0.8, z);

        let directHours = 0;
        for (const dir of sunVectors) {
          raycaster.set(origin, dir);
          const hits = raycaster.intersectObjects(occluders, false);
          if (hits.length === 0) directHours += sunStepHours;
        }

        // 24-ray Fibonacci upper-hemisphere Sky View Factor
        let skyHits = 0;
        for (const dir of svfRays) {
          raycaster.set(origin, dir);
          const hits = raycaster.intersectObjects(occluders, false);
          if (hits.length === 0) skyHits++;
        }
        const svf = skyHits / svfRays.length;

        cells.push({
          x,
          z,
          hours: Number(directHours.toFixed(1)),
          svf: Number(svf.toFixed(3)),
        });
        sumHours += directHours;
        sumSvf += svf;
        if (directHours >= 2) meet2h++;
        if (directHours >= 4) meet4h++;
      }
    }

    // Evaluate per-building facade direct sun hours AND CIE Overcast Sky VDF (%)
    // Sampling low (25%), mid (55%), and high (85%) tiers across outer perimeter AND inner courtyard hole faces
    const buildingSunScores: Record<string, number> = {};
    const buildingVdfScores: Record<string, number> = {};
    const buildingVscScores: Record<string, number> = {};
    const heightFractions = [0.25, 0.55, 0.85];

    let totalFacadeSamples = 0;
    let totalFacadeAreaSqm = 0;
    let sumAllVdfPct = 0;
    let sumAllVscPct = 0;
    let facadesMeeting8Vdf = 0;
    let facadesMeeting4Vdf = 0;
    let facadesMeeting27Vsc = 0;

    // Histogram buckets (Hektar Direct Sun Hours 0-11h+ & VSC % distribution)
    const sunBins = Array.from({ length: 12 }, (_, idx) => ({
      binLabel: idx === 11 ? '11h+' : `${idx}–${idx + 1}h`,
      minH: idx,
      maxH: idx === 11 ? 24 : idx + 1,
      areaSqm: 0,
    }));
    const vscBins = [
      { binLabel: '0–10%', minPct: 0, maxPct: 10, areaSqm: 0 },
      { binLabel: '10–20%', minPct: 10, maxPct: 20, areaSqm: 0 },
      { binLabel: '20–27%', minPct: 20, maxPct: 27, areaSqm: 0 },
      { binLabel: '27–35%', minPct: 27, maxPct: 35, areaSqm: 0 },
      { binLabel: '35%+', minPct: 35, maxPct: 100, areaSqm: 0 },
    ];

    for (const pb of buildings) {
      const ownH = computeBuildingOwnHeight(pb);
      let bSunTotal = 0;
      let bVdfTotal = 0;
      let bVscTotal = 0;
      let bSamples = 0;

      const evaluateRing = (ring: Point2D[], isHole: boolean) => {
        if (ring.length < 3) return;
        for (let i = 0; i < ring.length; i++) {
          const p1 = ring[i];
          const p2 = ring[(i + 1) % ring.length];
          const dx = p2[0] - p1[0];
          const dz = p2[1] - p1[1];
          const len = Math.hypot(dx, dz);
          if (len < 1.0) continue;

          const mx = (p1[0] + p2[0]) / 2;
          const mz = (p1[1] + p2[1]) / 2;

          // Candidate unit normal perpendicular to edge
          let nx = dz / len;
          let nz = -dx / len;
          const testPt: Point2D = [mx + nx * 0.6, mz + nz * 0.6];

          if (isHole) {
            // Courtyard hole facade must point INTO the open courtyard hole
            if (!pointInPolygon(testPt, ring)) {
              nx = -nx;
              nz = -nz;
            }
          } else {
            // Outer facade must point OUTSIDE the building footprint
            if (pointInPolygon(testPt, ring)) {
              nx = -nx;
              nz = -nz;
            }
          }

          // Tangent vector perpendicular to outward normal in XZ plane
          const tx = -nz;
          const tz = nx;

          for (const hFrac of heightFractions) {
            const sampleY = pb.baseElevation + Math.max(1.2, ownH * hFrac);
            origin.set(mx + nx * 0.65, sampleY, mz + nz * 0.65);

            // Direct sun hours on this facade point (only test sun rays in front of facade)
            let direct = 0;
            for (const dir of sunVectors) {
              if (dir.x * nx + dir.z * nz <= 0.02) continue;
              raycaster.set(origin, dir);
              const hits = raycaster.intersectObjects(occluders, false);
              if (hits.length === 0) direct += sunStepHours;
            }

            // CIE Standard Overcast Sky VDF = SC_CIE + ERC
            let cieVisible = 0;
            let vertVisible = 0;
            for (const s of facadeBundle.samples) {
              rayDir.set(
                tx * s.u + nx * s.w,
                s.v,
                tz * s.u + nz * s.w
              ).normalize();
              raycaster.set(origin, rayDir);
              const hits = raycaster.intersectObjects(occluders, false);
              if (hits.length === 0) {
                cieVisible += s.cieWeight;
                vertVisible += s.vertSvfWeight;
              }
            }

            const cieFraction =
              facadeBundle.totalCieWeight > 0 ? cieVisible / facadeBundle.totalCieWeight : 0;
            const scCiePct = cieFraction * CIE_UNOBSTRUCTED_VERTICAL_SC_PCT;

            // svf_vert in [0, 0.5] (vertical hemisphere sky view factor)
            const svfVert =
              facadeBundle.totalVertWeight > 0
                ? 0.5 * (vertVisible / facadeBundle.totalVertWeight)
                : 0;

            // Externally Reflected Component (ERC):
            // Blocked vertical sky fraction (0.5 - svf_vert) weighted by 0.22 facade reflectance
            // and obstruction daylight factor (~0.2 + 0.6 * svfVert) so completely enclosed shafts stay realistic (<4%)
            const obstructedSky = Math.max(0, 0.5 - svfVert);
            const obstructionExposure = 0.2 + 0.6 * svfVert;
            const ercPct = 0.22 * obstructedSky * obstructionExposure * 100;

            const vdfPct = Math.min(45, scCiePct + ercPct);
            const vscPct = Math.min(39.62, scCiePct);
            const tierAreaSqm = (len * ownH) / heightFractions.length;

            bSunTotal += direct;
            bVdfTotal += vdfPct;
            bVscTotal += vscPct;
            bSamples++;

            sumAllVdfPct += vdfPct;
            sumAllVscPct += vscPct;
            totalFacadeSamples++;
            totalFacadeAreaSqm += tierAreaSqm;
            if (vdfPct >= 8.0) facadesMeeting8Vdf++;
            if (vdfPct >= 4.0) facadesMeeting4Vdf++;
            if (vscPct >= 27.0) facadesMeeting27Vsc++;

            const sunIdx = Math.min(11, Math.max(0, Math.floor(direct)));
            sunBins[sunIdx].areaSqm += tierAreaSqm;
            const vBin =
              vscBins.find((vb) => vscPct >= vb.minPct && vscPct < vb.maxPct) ??
              vscBins[vscBins.length - 1];
            vBin.areaSqm += tierAreaSqm;
          }
        }
      };

      evaluateRing(pb.footprint, false);
      if (pb.hole && pb.hole.length >= 3) {
        evaluateRing(pb.hole, true);
      }

      buildingSunScores[pb.id] = bSamples > 0 ? Number((bSunTotal / bSamples).toFixed(1)) : 0;
      buildingVdfScores[pb.id] = bSamples > 0 ? Number((bVdfTotal / bSamples).toFixed(1)) : 0;
      buildingVscScores[pb.id] = bSamples > 0 ? Number((bVscTotal / bSamples).toFixed(1)) : 0;
    }

    const monthNames = [
      'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
      'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
    ];

    const cellCount = Math.max(1, cells.length);
    const maxSunHours = Number(Math.max(1, sunVectors.length * sunStepHours).toFixed(1));
    const avgVdfPct =
      totalFacadeSamples > 0 ? Number((sumAllVdfPct / totalFacadeSamples).toFixed(1)) : 0;
    const avgVscPct =
      totalFacadeSamples > 0 ? Number((sumAllVscPct / totalFacadeSamples).toFixed(1)) : 0;
    const pctFacadesMeeting8Vdf =
      totalFacadeSamples > 0 ? Math.round((facadesMeeting8Vdf / totalFacadeSamples) * 100) : 100;
    const pctFacadesMeeting4Vdf =
      totalFacadeSamples > 0 ? Math.round((facadesMeeting4Vdf / totalFacadeSamples) * 100) : 100;
    const pctFacadesMeeting27Vsc =
      totalFacadeSamples > 0 ? Math.round((facadesMeeting27Vsc / totalFacadeSamples) * 100) : 100;

    const safeArea = Math.max(1, totalFacadeAreaSqm);
    const sunFacadeHistogram = sunBins.map((b) => ({
      binLabel: b.binLabel,
      minH: b.minH,
      maxH: b.maxH,
      areaSqm: Math.round(b.areaSqm),
      pct: totalFacadeAreaSqm > 0 ? Number(((b.areaSqm / safeArea) * 100).toFixed(1)) : 0,
    }));
    const vscFacadeHistogram = vscBins.map((b) => ({
      binLabel: b.binLabel,
      minPct: b.minPct,
      maxPct: b.maxPct,
      areaSqm: Math.round(b.areaSqm),
      pct: totalFacadeAreaSqm > 0 ? Number(((b.areaSqm / safeArea) * 100).toFixed(1)) : 0,
    }));

    return {
      computedAt: Date.now(),
      dateLabel: `${monthNames[month - 1] ?? 'Jun'} ${day}`,
      sunWindowLabel,
      avgCourtyardSunHours: Number((sumHours / cellCount).toFixed(1)),
      avgCourtyardSvf: Number((sumSvf / cellCount).toFixed(3)),
      pctMeeting2h: Math.round((meet2h / cellCount) * 100),
      pctMeeting4h: Math.round((meet4h / cellCount) * 100),
      maxSunHours,
      cells,
      cellSize,
      buildingSunScores,
      buildingVdfScores,
      buildingVscScores,
      avgVdfPct,
      avgVscPct,
      pctFacadesMeeting8Vdf,
      pctFacadesMeeting4Vdf,
      pctFacadesMeeting27Vsc,
      sunFacadeHistogram,
      vscFacadeHistogram,
    };
  } finally {
    geometries.forEach((g) => g.dispose());
    sharedMaterial.dispose();
  }
}

/** Map direct sun hours (0..max) to an architectural thermal color (deep blue -> teal -> amber -> bright gold) */
export function sunHoursToHex(hours: number, maxHours = 10): string {
  const t = Math.max(0, Math.min(1, hours / Math.max(4, maxHours)));
  if (t < 0.25) {
    const k = t / 0.25;
    return lerpColor('#1e3a8a', '#0284c7', k);
  }
  if (t < 0.55) {
    const k = (t - 0.25) / 0.3;
    return lerpColor('#0284c7', '#22c55e', k);
  }
  if (t < 0.8) {
    const k = (t - 0.55) / 0.25;
    return lerpColor('#22c55e', '#f59e0b', k);
  }
  const k = (t - 0.8) / 0.2;
  return lerpColor('#f59e0b', '#fef08a', k);
}

/** Map Sky View Factor (0..1) to sky-exposure ramp (deep indigo -> cobalt -> sky cyan -> bright sky) */
export function svfToHex(svf: number): string {
  const t = Math.max(0, Math.min(1, svf));
  if (t < 0.3) {
    return lerpColor('#1e1b4b', '#1d4ed8', t / 0.3);
  }
  if (t < 0.65) {
    return lerpColor('#1d4ed8', '#0ea5e9', (t - 0.3) / 0.35);
  }
  return lerpColor('#0ea5e9', '#bae6fd', (t - 0.65) / 0.35);
}

/**
 * Map Vertical Daylight Factor (%) to PNAP APP-130 compliance ramp:
 * < 4% crimson (fail kitchen), 4–8% amber (kitchen only), 8–18% emerald (habitable pass), > 18% bright sky cyan.
 */
export function vdfToHex(vdfPct: number): string {
  const v = Math.max(0, Math.min(40, vdfPct));
  if (v < 4) {
    return lerpColor('#991b1b', '#ef4444', v / 4);
  }
  if (v < 8) {
    return lerpColor('#ef4444', '#f59e0b', (v - 4) / 4);
  }
  if (v < 18) {
    return lerpColor('#22c55e', '#10b981', (v - 8) / 10);
  }
  return lerpColor('#10b981', '#38bdf8', Math.min(1, (v - 18) / 18));
}

/**
 * Map BRE 209 Vertical Sky Component (%) to Hektar's navy -> sky blue -> ice white gradient (0%..40%).
 */
export function vscToHex(vscPct: number): string {
  const v = Math.max(0, Math.min(40, vscPct));
  if (v < 15) {
    return lerpColor('#0f172a', '#1d4ed8', v / 15);
  }
  if (v < 27) {
    return lerpColor('#1d4ed8', '#0284c7', (v - 15) / 12);
  }
  return lerpColor('#0284c7', '#e0f2fe', Math.min(1, (v - 27) / 13));
}

function lerpColor(hexA: string, hexB: string, t: number): string {
  const clamped = Math.max(0, Math.min(1, t));
  const a = parseInt(hexA.slice(1), 16);
  const b = parseInt(hexB.slice(1), 16);
  const ar = (a >> 16) & 255;
  const ag = (a >> 8) & 255;
  const ab = a & 255;
  const br = (b >> 16) & 255;
  const bg = (b >> 8) & 255;
  const bb = b & 255;
  const r = Math.round(ar + (br - ar) * clamped);
  const g = Math.round(ag + (bg - ag) * clamped);
  const bl = Math.round(ab + (bb - ab) * clamped);
  return `#${((1 << 24) + (r << 16) + (g << 8) + bl).toString(16).slice(1)}`;
}
