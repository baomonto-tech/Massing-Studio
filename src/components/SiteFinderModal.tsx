import React, { useEffect, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import {
  FileCode2,
  Globe,
  Layers,
  MapPin,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useStudioStore } from '../store/useStudioStore';
import { SITE_PRESETS } from '../engine/presets';
import {
  fetchOsmContext,
  geocodeLocation,
  lngLatToLocal,
  localToLngLat,
  polygonArea,
  type GeocodingResult,
} from '../engine/geo';
import { parseDxfToPolygons } from '../engine/dxf';
import type { LngLat, Point2D, SiteDefinition } from '../types/studio';

export const SiteFinderModal: React.FC = () => {
  const activeModal = useStudioStore((s) => s.activeModal);
  const currentSite = useStudioStore((s) => s.site);
  const setActiveModal = useStudioStore((s) => s.setActiveModal);
  const loadPresetSite = useStudioStore((s) => s.loadPresetSite);
  const loadCustomSite = useStudioStore((s) => s.loadCustomSite);
  const updateSiteBoundary = useStudioStore((s) => s.updateSiteBoundary);
  const showToast = useStudioStore((s) => s.showToast);

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<GeocodingResult[]>([]);
  const [isSearching, setIsSearching] = useState(false);

  const [siteName, setSiteName] = useState('Custom Development Site');
  const [cityName, setCityName] = useState(currentSite.city);
  const [contextRadius, setContextRadius] = useState(240);
  const [drawnLngLats, setDrawnLngLats] = useState<LngLat[]>([]);
  const [dxfLocalBoundary, setDxfLocalBoundary] = useState<Point2D[] | null>(null);
  const [dxfMeta, setDxfMeta] = useState<string | null>(null);
  const [isLoadingSite, setIsLoadingSite] = useState(false);

  const isOpen = activeModal === 'site-finder';

  useEffect(() => {
    if (!isOpen || !mapContainerRef.current) return;

    const map = new maplibregl.Map({
      container: mapContainerRef.current,
      style: {
        version: 8,
        sources: {
          carto: {
            type: 'raster',
            tiles: [
              'https://a.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}.png',
              'https://b.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}.png',
            ],
            tileSize: 256,
            attribution: '© OpenStreetMap contributors © CARTO',
          },
        },
        layers: [{ id: 'carto-tiles', type: 'raster', source: 'carto' }],
      },
      center: currentSite.center,
      zoom: 15.5,
    });

    map.addControl(new maplibregl.NavigationControl(), 'top-right');

    map.on('load', () => {
      map.addSource('parcel', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
      map.addLayer({
        id: 'parcel-fill',
        type: 'fill',
        source: 'parcel',
        paint: { 'fill-color': '#10b981', 'fill-opacity': 0.28 },
      });
      map.addLayer({
        id: 'parcel-line',
        type: 'line',
        source: 'parcel',
        paint: { 'line-color': '#047857', 'line-width': 2.5 },
      });
      map.addLayer({
        id: 'parcel-pts',
        type: 'circle',
        source: 'parcel',
        filter: ['==', '$type', 'Point'],
        paint: {
          'circle-radius': 5,
          'circle-color': '#10b981',
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 2,
        },
      });
    });

    map.on('click', (e) => {
      const pt: LngLat = [e.lngLat.lng, e.lngLat.lat];
      setDxfLocalBoundary(null);
      setDxfMeta(null);
      setDrawnLngLats((prev) => [...prev, pt]);
    });

    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, [isOpen, currentSite.center]);

  // Sync drawn polygon to MapLibre GeoJSON source
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !map.isStyleLoaded()) return;
    const src = map.getSource('parcel') as maplibregl.GeoJSONSource | undefined;
    if (!src) return;

    const features: GeoJSON.Feature[] = drawnLngLats.map((pt, idx) => ({
      type: 'Feature',
      properties: { idx },
      geometry: { type: 'Point', coordinates: pt },
    }));

    if (drawnLngLats.length >= 3) {
      features.push({
        type: 'Feature',
        properties: {},
        geometry: {
          type: 'Polygon',
          coordinates: [[...drawnLngLats, drawnLngLats[0]]],
        },
      });
    } else if (drawnLngLats.length === 2) {
      features.push({
        type: 'Feature',
        properties: {},
        geometry: {
          type: 'LineString',
          coordinates: drawnLngLats,
        },
      });
    }

    src.setData({ type: 'FeatureCollection', features });
  }, [drawnLngLats]);

  if (!isOpen) return null;

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim()) return;
    setIsSearching(true);
    const res = await geocodeLocation(searchQuery);
    setSearchResults(res);
    setIsSearching(false);
  };

  const handleSelectGeo = (g: GeocodingResult) => {
    mapRef.current?.flyTo({ center: [g.lng, g.lat], zoom: 16.2 });
    const parts = g.displayName.split(',').map((s) => s.trim());
    setSiteName(parts[0] || 'Custom Site');
    setCityName(parts[1] || parts[0] || 'Global');
    setSearchResults([]);
  };

  const handleUploadGeoJSON = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const json = JSON.parse(String(reader.result));
        const feat = json.type === 'FeatureCollection' ? json.features?.[0] : json;
        const coords: number[][] =
          feat?.geometry?.type === 'Polygon'
            ? feat.geometry.coordinates[0]
            : feat?.geometry?.type === 'MultiPolygon'
              ? feat.geometry.coordinates[0][0]
              : [];
        if (coords.length >= 4) {
          const pts = coords.slice(0, -1).map((c) => [c[0], c[1]] as LngLat);
          setDxfLocalBoundary(null);
          setDxfMeta(null);
          setDrawnLngLats(pts);
          setSiteName(file.name.replace(/\.[^.]+$/, ''));
          mapRef.current?.flyTo({ center: pts[0], zoom: 16 });
          showToast(`Loaded GeoJSON parcel (${pts.length} vertices)`);
        } else {
          showToast('GeoJSON must contain a Polygon feature');
        }
      } catch {
        showToast('Invalid GeoJSON file');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleUploadDXF = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = parseDxfToPolygons(String(reader.result));
        if (parsed.polygons.length === 0) {
          showToast('No valid LWPOLYLINE or POLYLINE parcel found in DXF');
          return;
        }
        // Select largest closed polygon as the parcel boundary
        const best = [...parsed.polygons].sort(
          (a, b) => polygonArea(b.points) - polygonArea(a.points)
        )[0];

        const map = mapRef.current;
        const anchor: LngLat = map
          ? [map.getCenter().lng, map.getCenter().lat]
          : currentSite.center;

        const lngLats = best.points.map((pt) => localToLngLat(pt, anchor));
        setDxfLocalBoundary(best.points);
        setDxfMeta(
          `DXF layer "${best.layer}" · ${best.points.length} pts · ${Math.round(parsed.bounds.width)}×${Math.round(parsed.bounds.depth)}m`
        );
        setDrawnLngLats(lngLats);
        setSiteName(file.name.replace(/\.[^.]+$/, ''));
        showToast(
          `Imported DXF parcel (${Math.round(polygonArea(best.points)).toLocaleString()} m²)`
        );
      } catch {
        showToast('Could not parse DXF file');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const resolveLocalBoundaryAndCenter = (): { localBoundary: Point2D[]; center: LngLat } => {
    const map = mapRef.current;
    let center: LngLat = map
      ? [map.getCenter().lng, map.getCenter().lat]
      : currentSite.center;

    if (dxfLocalBoundary && dxfLocalBoundary.length >= 3) {
      return { localBoundary: dxfLocalBoundary, center };
    }

    if (drawnLngLats.length >= 3) {
      const avgLng = drawnLngLats.reduce((a, p) => a + p[0], 0) / drawnLngLats.length;
      const avgLat = drawnLngLats.reduce((a, p) => a + p[1], 0) / drawnLngLats.length;
      center = [avgLng, avgLat];
      const localBoundary = drawnLngLats.map((p) => lngLatToLocal(p, center));
      return { localBoundary, center };
    }

    return {
      center,
      localBoundary: [
        [-45, -35],
        [45, -35],
        [45, 35],
        [-45, 35],
      ],
    };
  };

  const handleLoadCustomParcel = async () => {
    const { localBoundary, center } = resolveLocalBoundaryAndCenter();

    setIsLoadingSite(true);
    const ctx = await fetchOsmContext(center, contextRadius, localBoundary);
    const tzOffset = Math.round(center[0] / 15);
    const newSite: SiteDefinition = {
      id: `site-${Math.random().toString(36).slice(2, 8)}`,
      name: siteName.trim() || 'Custom Site',
      city: cityName.trim() || 'Custom',
      center,
      timezoneOffsetHours: tzOffset,
      prevailingWindDeg: currentSite.prevailingWindDeg ?? 75,
      summerWindDeg: currentSite.summerWindDeg ?? 225,
      boundary: localBoundary,
      contextRadius,
      contextBuildings: ctx.buildings,
      contextRoads: ctx.roads,
      environmentalZones: ctx.environmentalZones,
      contextSource: ctx.source,
    };
    setIsLoadingSite(false);
    loadCustomSite(newSite);
  };

  const handleUpdateCurrentBoundary = () => {
    if (dxfLocalBoundary && dxfLocalBoundary.length >= 3) {
      updateSiteBoundary(dxfLocalBoundary);
      return;
    }
    if (drawnLngLats.length < 3) {
      showToast('Click at least 3 vertices on the map or import DXF/GeoJSON first');
      return;
    }
    const avgLng = drawnLngLats.reduce((a, p) => a + p[0], 0) / drawnLngLats.length;
    const avgLat = drawnLngLats.reduce((a, p) => a + p[1], 0) / drawnLngLats.length;
    const localBoundary = drawnLngLats.map((p) => lngLatToLocal(p, [avgLng, avgLat]));
    updateSiteBoundary(localBoundary);
  };

  // Compute drawn area preview
  let previewArea = 0;
  if (dxfLocalBoundary && dxfLocalBoundary.length >= 3) {
    previewArea = polygonArea(dxfLocalBoundary);
  } else if (drawnLngLats.length >= 3) {
    const avgLng = drawnLngLats.reduce((a, p) => a + p[0], 0) / drawnLngLats.length;
    const avgLat = drawnLngLats.reduce((a, p) => a + p[1], 0) / drawnLngLats.length;
    const local = drawnLngLats.map((p) => lngLatToLocal(p, [avgLng, avgLat]));
    previewArea = polygonArea(local);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
      <div className="flex h-[86vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <Globe className="h-5 w-5 text-emerald-600" />
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Site Finder, CAD DXF / GeoJSON Import & 3D Context Loader
              </h2>
              <p className="text-xs text-slate-500">
                Search any city worldwide, outline your parcel on the map, import a DXF / GeoJSON
                lot boundary, or pick a curated MLP preset.
              </p>
            </div>
          </div>
          <button
            onClick={() => setActiveModal(null)}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex min-h-0 flex-1">
          {/* Left Controls */}
          <div className="flex w-84 shrink-0 flex-col justify-between overflow-y-auto border-r border-slate-200 bg-slate-50/70 p-4">
            <div className="space-y-4">
              {/* Address Search */}
              <form onSubmit={handleSearch} className="space-y-1.5">
                <label className="text-[11px] font-semibold text-slate-600 uppercase">
                  Search Location (OSM Nominatim)
                </label>
                <div className="flex gap-1.5">
                  <input
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="e.g. West Kowloon, Hong Kong"
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs focus:border-emerald-500 focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={isSearching}
                    className="rounded-lg bg-slate-900 px-2.5 text-white hover:bg-slate-800"
                  >
                    <Search className="h-3.5 w-3.5" />
                  </button>
                </div>
                {searchResults.length > 0 && (
                  <div className="max-h-36 overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-sm">
                    {searchResults.map((r, i) => (
                      <button
                        type="button"
                        key={i}
                        onClick={() => handleSelectGeo(r)}
                        className="block w-full border-b border-slate-100 px-2.5 py-1.5 text-left text-[11px] text-slate-700 last:border-0 hover:bg-emerald-50"
                      >
                        {r.displayName}
                      </button>
                    ))}
                  </div>
                )}
              </form>

              {/* Curated City Presets */}
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold text-slate-600 uppercase">
                  Quick Site Presets
                </div>
                <div className="space-y-1">
                  {SITE_PRESETS.map((p) => (
                    <button
                      key={p.id}
                      onClick={() => loadPresetSite(p)}
                      className="flex w-full items-center justify-between rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-left text-xs transition hover:border-emerald-400 hover:bg-emerald-50/50"
                    >
                      <div>
                        <div className="font-semibold text-slate-800">{p.name}</div>
                        <div className="text-[10px] text-slate-500">
                          {p.city} · UTC{p.timezoneOffsetHours >= 0 ? '+' : ''}
                          {p.timezoneOffsetHours}
                        </div>
                      </div>
                      <MapPin className="h-3.5 w-3.5 text-emerald-600" />
                    </button>
                  ))}
                </div>
              </div>

              {/* Custom Parcel Details & CAD/GIS Upload */}
              <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-3">
                <div className="text-[11px] font-semibold text-slate-700 uppercase">
                  Custom Parcel / CAD Import
                </div>
                <input
                  value={siteName}
                  onChange={(e) => setSiteName(e.target.value)}
                  placeholder="Site Name"
                  className="w-full rounded-md border border-slate-200 px-2 py-1 text-xs"
                />
                <div className="flex items-center justify-between text-[11px] text-slate-600">
                  <span>Vertices: {drawnLngLats.length}</span>
                  {previewArea > 0 && (
                    <span className="font-mono-num font-semibold text-emerald-700">
                      {Math.round(previewArea).toLocaleString()} m²
                    </span>
                  )}
                </div>
                {dxfMeta && (
                  <div className="rounded-md bg-indigo-50 px-2 py-1 font-mono-num text-[10px] font-medium text-indigo-800">
                    {dxfMeta}
                  </div>
                )}

                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-slate-600">3D Context Radius</span>
                  <span className="font-mono-num font-semibold">{contextRadius} m</span>
                </div>
                <input
                  type="range"
                  min={140}
                  max={400}
                  step={20}
                  value={contextRadius}
                  onChange={(e) => setContextRadius(Number(e.target.value))}
                  className="h-1.5 w-full accent-emerald-600"
                />

                {/* Import GeoJSON + Import DXF + Clear */}
                <div className="grid grid-cols-3 gap-1.5 pt-1">
                  <label className="flex cursor-pointer items-center justify-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50/60 py-1.5 text-[11px] font-semibold text-indigo-800 hover:bg-indigo-100/70">
                    <FileCode2 className="h-3 w-3" /> DXF
                    <input
                      type="file"
                      accept=".dxf"
                      onChange={handleUploadDXF}
                      className="hidden"
                    />
                  </label>
                  <label className="flex cursor-pointer items-center justify-center gap-1 rounded-lg border border-slate-200 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50">
                    <Upload className="h-3 w-3" /> GeoJSON
                    <input
                      type="file"
                      accept=".json,.geojson"
                      onChange={handleUploadGeoJSON}
                      className="hidden"
                    />
                  </label>
                  <button
                    onClick={() => {
                      setDrawnLngLats([]);
                      setDxfLocalBoundary(null);
                      setDxfMeta(null);
                    }}
                    className="flex items-center justify-center gap-1 rounded-lg border border-slate-200 py-1.5 text-[11px] text-slate-600 hover:bg-slate-50"
                  >
                    <Trash2 className="h-3 w-3" /> Clear
                  </button>
                </div>
              </div>
            </div>

            {/* Action Buttons */}
            <div className="mt-4 space-y-2">
              {drawnLngLats.length >= 3 && (
                <button
                  onClick={handleUpdateCurrentBoundary}
                  className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-emerald-600 bg-white py-2 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-50"
                >
                  <Layers className="h-3.5 w-3.5" />
                  Update Current Site Boundary (Keep Scenarios)
                </button>
              )}
              <button
                onClick={handleLoadCustomParcel}
                disabled={isLoadingSite}
                className="w-full rounded-xl bg-emerald-600 py-2.5 text-xs font-semibold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50"
              >
                {isLoadingSite
                  ? 'Loading Site & OSM 3D Context…'
                  : drawnLngLats.length >= 3
                    ? 'Load New Site & 3D Context'
                    : 'Load Map Center Parcel (90×70m)'}
              </button>
            </div>
          </div>

          {/* Right MapLibre Canvas */}
          <div className="relative flex-1">
            <div ref={mapContainerRef} className="h-full w-full" />
            <div className="pointer-events-none absolute bottom-3 left-3 rounded-lg bg-slate-900/85 px-3 py-1.5 text-[11px] font-medium text-white shadow">
              Click on the map to outline parcel vertices, or import AutoCAD .dxf / GeoJSON (
              {drawnLngLats.length} pts)
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
