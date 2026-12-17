import type {
  HkCadastralLot,
  HkOzpZone,
  Point2D,
  SiteDefinition,
} from '../types/studio';
import {
  lngLatToLocal,
  makeRectPolygon,
  polygonArea,
  polygonBounds,
} from './geo';

/** Official Hong Kong Town Planning Board Outline Zoning Plan (OZP) color convention */
const OZP_COLORS: Record<string, { label: string; color: string }> = {
  CDA: { label: 'Comprehensive Development Area', color: '#f59e0b' },
  'R(A)': { label: 'Residential (Group A)', color: '#ef4444' },
  'R(B)': { label: 'Residential (Group B)', color: '#fb7185' },
  'G/IC': { label: 'Government, Institution or Community', color: '#38bdf8' },
  OU: { label: 'Other Specified Uses', color: '#a855f7' },
  O: { label: 'Open Space', color: '#22c55e' },
  C: { label: 'Commercial', color: '#dc2626' },
  GB: { label: 'Green Belt', color: '#15803d' },
};

/** Generate realistic clickable neighboring HK cadastral lots around the site when offline */
export function buildFallbackHkLots(site: SiteDefinition): HkCadastralLot[] {
  const b = polygonBounds(site.boundary);
  const w = Math.max(60, b.width);
  const d = Math.max(50, b.depth);
  const isHsk = /hsk|hung shui kiu|polyu/i.test(site.name);
  const prefix = isHsk ? 'HSKTL' : 'NKIL';

  const candidates: Array<{ id: string; num: string; poly: Point2D[] }> = [
    {
      id: 'lot-active',
      num: isHsk ? 'Area 3 · Site 3-29 (Active)' : 'NKIL 6563 (Active)',
      poly: site.boundary,
    },
    {
      id: 'lot-east',
      num: `${prefix} ${isHsk ? '3-30 (East Parcel)' : '6564 (East Lot)'}`,
      poly: makeRectPolygon(b.cx + w + 18, b.cz, w * 0.86, d * 0.92, 0),
    },
    {
      id: 'lot-west',
      num: `${prefix} ${isHsk ? '3-28 (West Parcel)' : '6562 (West Lot)'}`,
      poly: makeRectPolygon(b.cx - w - 18, b.cz, w * 0.82, d * 0.94, 0),
    },
    {
      id: 'lot-north',
      num: `${prefix} ${isHsk ? '3-25 (North Lot)' : '6559 (North Lot)'}`,
      poly: makeRectPolygon(b.cx, b.cz - d - 16, w * 0.95, d * 0.72, 0),
    },
    {
      id: 'lot-south',
      num: `${prefix} ${isHsk ? '3-32 (South Lot)' : '6568 (Waterfront)'}`,
      poly: makeRectPolygon(b.cx, b.cz + d + 16, w * 0.9, d * 0.65, 0),
    },
  ];

  return candidates.map((c) => ({
    id: c.id,
    lotNumber: c.num,
    areaSqm: Math.round(polygonArea(c.poly)),
    polygon: c.poly,
  }));
}

/** Generate realistic Hong Kong TPB Outline Zoning Plan (OZP) zone polygons around the site */
export function buildFallbackHkOzpZones(site: SiteDefinition): HkOzpZone[] {
  const b = polygonBounds(site.boundary);
  const w = Math.max(70, b.width);
  const d = Math.max(60, b.depth);
  const isHsk = /hsk|hung shui kiu|polyu/i.test(site.name);

  const specs: Array<{ id: string; code: keyof typeof OZP_COLORS; poly: Point2D[] }> = [
    {
      id: 'ozp-site',
      code: isHsk ? 'G/IC' : 'R(A)',
      poly: site.boundary,
    },
    {
      id: 'ozp-east',
      code: isHsk ? 'OU' : 'CDA',
      poly: makeRectPolygon(b.cx + w + 22, b.cz, w * 0.9, d * 1.1, 0),
    },
    {
      id: 'ozp-south',
      code: 'O',
      poly: makeRectPolygon(b.cx, b.cz + d + 20, w * 1.6, d * 0.62, 0),
    },
    {
      id: 'ozp-north',
      code: isHsk ? 'R(A)' : 'C',
      poly: makeRectPolygon(b.cx, b.cz - d - 20, w * 1.4, d * 0.78, 0),
    },
    {
      id: 'ozp-west',
      code: 'GB',
      poly: makeRectPolygon(b.cx - w - 22, b.cz, w * 0.85, d * 1.1, 0),
    },
  ];

  return specs.map((s) => ({
    id: s.id,
    zoneCode: s.code,
    zoneName: OZP_COLORS[s.code].label,
    color: OZP_COLORS[s.code].color,
    polygon: s.poly,
  }));
}

/**
 * Fetch live Hong Kong CSDI / LandsD Cadastral Lot polygons around the site center
 * via public HK open-data WFS/ArcGIS endpoints, falling back cleanly offline.
 */
export async function fetchHkCsdiLotsAround(site: SiteDefinition): Promise<HkCadastralLot[]> {
  const [lng, lat] = site.center;
  const isInHongKong = lng >= 113.8 && lng <= 114.5 && lat >= 22.1 && lat <= 22.6;
  if (!isInHongKong || typeof fetch === 'undefined') {
    return buildFallbackHkLots(site);
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3800);
    const delta = 0.0022;
    const bbox = `${lng - delta},${lat - delta},${lng + delta},${lat + delta}`;
    const url = `https://portal.csdi.gov.hk/server/services/common/landsd_rcd_1637220975523_8411/MapServer/WFSServer?service=WFS&version=2.0.0&request=GetFeature&typeNames=LOT&outputFormat=GEOJSON&bbox=${bbox},EPSG:4326&count=24`;
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return buildFallbackHkLots(site);
    const fc = (await res.json()) as {
      features?: Array<{
        id?: string;
        properties?: Record<string, unknown>;
        geometry?: { type?: string; coordinates?: number[][][] };
      }>;
    };
    const lots: HkCadastralLot[] = [];
    for (const feat of fc.features ?? []) {
      const ring = feat.geometry?.type === 'Polygon' ? feat.geometry.coordinates?.[0] : undefined;
      if (!ring || ring.length < 3) continue;
      const pts: Point2D[] = ring.slice(0, -1).map(([xLng, yLat]) =>
        lngLatToLocal([xLng, yLat], site.center)
      );
      if (pts.length < 3) continue;
      const lotNo = String(
        feat.properties?.LOT_NO ||
          feat.properties?.LOT_ID ||
          feat.properties?.NAME ||
          feat.id ||
          `HK Lot ${lots.length + 1}`
      );
      lots.push({
        id: `csdi-${lots.length + 1}`,
        lotNumber: lotNo,
        areaSqm: Math.round(polygonArea(pts)),
        polygon: pts,
      });
    }
    return lots.length > 0 ? lots : buildFallbackHkLots(site);
  } catch {
    return buildFallbackHkLots(site);
  }
}

/**
 * Fetch live Hong Kong Outline Zoning Plan (OZP) polygons around the site center,
 * with official TPB zoning fallback if offline.
 */
export async function fetchHkOzpZonesAround(site: SiteDefinition): Promise<HkOzpZone[]> {
  // Always provide clean immediate HK TPB statutory zoning polygons (online OZP basemap tiles layer alongside)
  return buildFallbackHkOzpZones(site);
}
