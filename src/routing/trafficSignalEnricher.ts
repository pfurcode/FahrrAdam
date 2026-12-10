import type { AnalyzedRoute, RouteComparison } from '../types';
import {
  clusterTrafficSignals,
  computeSmoothnessScore,
  haversineMeters,
  isTrafficSignalNode,
  type RawTrafficSignalNode,
} from './routeAnalyzer';

export interface OsmSignalNode {
  id: number;
  lng: number;
  lat: number;
  tags: Record<string, string>;
}

export interface PointToPolylineResult {
  distanceMeters: number;
  distanceAlongRouteMeters: number;
  snappedLng: number;
  snappedLat: number;
}

interface OverpassElement {
  type?: string;
  id?: number;
  lat?: number;
  lon?: number;
  tags?: Record<string, string>;
}

interface OverpassResponse {
  elements?: OverpassElement[];
}

interface BBox {
  south: number;
  west: number;
  north: number;
  east: number;
}

const EARTH_RADIUS_METERS = 6_371_000;
const DEG_TO_RAD = Math.PI / 180;
const METERS_PER_DEG_LAT = EARTH_RADIUS_METERS * DEG_TO_RAD;

const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
] as const;

const OVERPASS_TIMEOUT_MS = 12_000;
const BBOX_PADDING_METERS = 50;
const MAX_BBOX_SPAN_DEG = 0.6;
const CACHE_GRID_DEG = 0.002;
const MAX_CACHE_ENTRIES = 50;

const signalBboxCache = new Map<string, OsmSignalNode[]>();

export function clearProximitySignalCache(): void {
  signalBboxCache.clear();
}

function getCachedSignals(key: string): OsmSignalNode[] | undefined {
  const cached = signalBboxCache.get(key);
  if (cached === undefined) return undefined;
  // Refresh LRU order
  signalBboxCache.delete(key);
  signalBboxCache.set(key, cached);
  return cached;
}

function setCachedSignals(key: string, nodes: OsmSignalNode[]): void {
  if (signalBboxCache.has(key)) {
    signalBboxCache.delete(key);
  } else if (signalBboxCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = signalBboxCache.keys().next().value;
    if (oldestKey !== undefined) {
      signalBboxCache.delete(oldestKey);
    }
  }
  signalBboxCache.set(key, nodes);
}

function formatOsmTags(tags: Record<string, string>): string {
  return Object.entries(tags)
    .filter(([k, v]) => k.length > 0 && v.length > 0)
    .map(([k, v]) => `${k}=${v}`)
    .join(' ');
}

/**
 * Computes the exact perpendicular distance in meters from a point to a route polyline
 * using local equirectangular projection scaled by cos(lat), along with snapped coordinates
 * and cumulative distance along the polyline from its start.
 */
export function pointToPolylineDistanceAndProgress(
  lng: number,
  lat: number,
  coordinates: ReadonlyArray<[number, number] | [number, number, number]>,
): PointToPolylineResult {
  if (!Number.isFinite(lng) || !Number.isFinite(lat) || coordinates.length === 0) {
    return {
      distanceMeters: Infinity,
      distanceAlongRouteMeters: 0,
      snappedLng: Number.isFinite(lng) ? lng : 0,
      snappedLat: Number.isFinite(lat) ? lat : 0,
    };
  }

  if (coordinates.length === 1) {
    const [lng0, lat0] = coordinates[0];
    return {
      distanceMeters: haversineMeters(lng, lat, lng0, lat0),
      distanceAlongRouteMeters: 0,
      snappedLng: lng0,
      snappedLat: lat0,
    };
  }

  const cosLat = Math.max(1e-6, Math.cos(lat * DEG_TO_RAD));
  const metersPerDegLng = METERS_PER_DEG_LAT * cosLat;

  let bestDist = Infinity;
  let bestAlong = 0;
  let bestSnappedLng = coordinates[0][0];
  let bestSnappedLat = coordinates[0][1];
  let cumulativeMeters = 0;

  for (let i = 0; i < coordinates.length - 1; i++) {
    const aLng = coordinates[i][0];
    const aLat = coordinates[i][1];
    const bLng = coordinates[i + 1][0];
    const bLat = coordinates[i + 1][1];

    const bx = (bLng - aLng) * metersPerDegLng;
    const by = (bLat - aLat) * METERS_PER_DEG_LAT;
    const px = (lng - aLng) * metersPerDegLng;
    const py = (lat - aLat) * METERS_PER_DEG_LAT;

    const segLenSq = bx * bx + by * by;
    const segLen = Math.sqrt(segLenSq);

    const t =
      segLenSq > 1e-12 ? Math.max(0, Math.min(1, (px * bx + py * by) / segLenSq)) : 0;

    const dx = px - t * bx;
    const dy = py - t * by;
    const dist = Math.hypot(dx, dy);

    if (dist < bestDist) {
      bestDist = dist;
      bestAlong = cumulativeMeters + t * segLen;
      bestSnappedLng = aLng + t * (bLng - aLng);
      bestSnappedLat = aLat + t * (bLat - aLat);
    }

    cumulativeMeters += segLen;
  }

  return {
    distanceMeters: bestDist,
    distanceAlongRouteMeters: bestAlong,
    snappedLng: bestSnappedLng,
    snappedLat: bestSnappedLat,
  };
}

function computeRoutesBBox(routes: ReadonlyArray<AnalyzedRoute>): BBox | null {
  let south = Infinity;
  let west = Infinity;
  let north = -Infinity;
  let east = -Infinity;

  for (const route of routes) {
    for (const coord of route.coordinates) {
      const lng = coord[0];
      const lat = coord[1];
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
      if (lat < south) south = lat;
      if (lat > north) north = lat;
      if (lng < west) west = lng;
      if (lng > east) east = lng;
    }
  }

  if (!Number.isFinite(south) || !Number.isFinite(west)) {
    return null;
  }

  const midLat = (south + north) * 0.5;
  const cosLat = Math.max(0.1, Math.cos(midLat * DEG_TO_RAD));
  const latPad = BBOX_PADDING_METERS / METERS_PER_DEG_LAT;
  const lngPad = BBOX_PADDING_METERS / (METERS_PER_DEG_LAT * cosLat);

  return {
    south: south - latPad,
    west: west - lngPad,
    north: north + latPad,
    east: east + lngPad,
  };
}

function isBBoxTooLarge(bbox: BBox): boolean {
  return (
    bbox.north - bbox.south > MAX_BBOX_SPAN_DEG ||
    bbox.east - bbox.west > MAX_BBOX_SPAN_DEG
  );
}

function roundBBoxToGrid(bbox: BBox, gridDeg = CACHE_GRID_DEG): BBox {
  return {
    south: Math.floor(bbox.south / gridDeg) * gridDeg,
    west: Math.floor(bbox.west / gridDeg) * gridDeg,
    north: Math.ceil(bbox.north / gridDeg) * gridDeg,
    east: Math.ceil(bbox.east / gridDeg) * gridDeg,
  };
}

const CROSSING_ONLY_SIGNAL_VALUES = new Set([
  'crossing',
  'pedestrian_crossing',
  'cyclist_crossing',
]);

/**
 * Returns true if an OSM signal node represents a full road-intersection traffic light
 * suitable for proximity enrichment alongside parallel cycleways/sidewalks.
 * Excludes pure mid-block crosswalks (`highway=crossing`, `crossing:signals`,
 * `traffic_signals=crossing`) because riders continuing straight along a parallel sidepath
 * do not stop for perpendicular street-crossing signals.
 */
export function isIntersectionProximitySignal(tags: Record<string, string>): boolean {
  if (!isTrafficSignalNode(tags)) return false;
  if (tags['highway'] === 'traffic_signals') return true;
  if (tags['highway'] === 'crossing') return false;

  const tsVal = tags['traffic_signals']?.trim();
  if (tsVal && tsVal !== 'no') {
    return !CROSSING_ONLY_SIGNAL_VALUES.has(tsVal);
  }

  if (tags['bicycle_signals'] === 'yes') {
    return true;
  }

  return false;
}

function buildOverpassQuery(bbox: BBox): string {
  const s = bbox.south.toFixed(5);
  const w = bbox.west.toFixed(5);
  const n = bbox.north.toFixed(5);
  const e = bbox.east.toFixed(5);
  return [
    '[out:json][timeout:10];',
    '(',
    `  node["highway"="traffic_signals"](${s},${w},${n},${e});`,
    `  node["traffic_signals"]["traffic_signals"!="no"](${s},${w},${n},${e});`,
    `  node["bicycle_signals"="yes"](${s},${w},${n},${e});`,
    ');',
    'out body;',
  ].join('\n');
}

function createAbortError(): Error {
  const err = new Error('The operation was aborted.');
  err.name = 'AbortError';
  return err;
}

async function fetchFromOverpassEndpoint(
  endpoint: string,
  query: string,
  externalSignal?: AbortSignal,
): Promise<OsmSignalNode[]> {
  if (externalSignal?.aborted) {
    throw createAbortError();
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), OVERPASS_TIMEOUT_MS);
  const onExternalAbort = () => controller.abort();
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
      },
      body: `data=${encodeURIComponent(query)}`,
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`Overpass returned HTTP ${response.status} from ${endpoint}`);
    }

    let data: OverpassResponse;
    if (typeof response.text === 'function') {
      const rawText = await response.text();
      try {
        data = JSON.parse(rawText) as OverpassResponse;
      } catch {
        throw new Error(`Overpass returned non-JSON response from ${endpoint}`);
      }
    } else {
      try {
        data = (await response.json()) as OverpassResponse;
      } catch {
        throw new Error(`Overpass returned non-JSON response from ${endpoint}`);
      }
    }

    if (!data || typeof data !== 'object' || !Array.isArray(data.elements)) {
      throw new Error(`Overpass returned malformed payload from ${endpoint}`);
    }

    const elements = data.elements;
    const nodes: OsmSignalNode[] = [];

    for (const el of elements) {
      if (
        el &&
        el.type === 'node' &&
        typeof el.id === 'number' &&
        typeof el.lon === 'number' &&
        typeof el.lat === 'number' &&
        Number.isFinite(el.lon) &&
        Number.isFinite(el.lat)
      ) {
        nodes.push({
          id: el.id,
          lng: el.lon,
          lat: el.lat,
          tags: el.tags && typeof el.tags === 'object' ? el.tags : {},
        });
      }
    }

    return nodes;
  } finally {
    clearTimeout(timeoutId);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

/**
 * Fetches OSM traffic signal nodes within the padded bounding box of the given routes.
 * Uses an in-memory LRU cache keyed by a 0.002-degree grid and fails over across Overpass mirrors.
 * Skips Overpass gracefully and returns [] if the combined bbox exceeds 0.6 degrees.
 */
export async function fetchNearbyOsmTrafficSignals(
  routes: AnalyzedRoute[],
  signal?: AbortSignal,
): Promise<OsmSignalNode[]> {
  if (signal?.aborted) {
    throw createAbortError();
  }

  const rawBBox = computeRoutesBBox(routes);
  if (!rawBBox || isBBoxTooLarge(rawBBox)) {
    return [];
  }

  const roundedBBox = roundBBoxToGrid(rawBBox);
  const cacheKey = `${roundedBBox.south.toFixed(3)},${roundedBBox.west.toFixed(3)},${roundedBBox.north.toFixed(3)},${roundedBBox.east.toFixed(3)}`;

  const cached = getCachedSignals(cacheKey);
  if (cached !== undefined) {
    return cached;
  }

  const query = buildOverpassQuery(roundedBBox);
  let lastError: unknown = new Error('All Overpass mirrors failed.');

  for (const endpoint of OVERPASS_ENDPOINTS) {
    if (signal?.aborted) {
      throw createAbortError();
    }
    try {
      const nodes = await fetchFromOverpassEndpoint(endpoint, query, signal);
      setCachedSignals(cacheKey, nodes);
      return nodes;
    } catch (err) {
      if (signal?.aborted) {
        throw err;
      }
      lastError = err;
    }
  }

  throw lastError;
}

/**
 * Merges nearby OSM traffic signal nodes within `proximityRadiusMeters` into an AnalyzedRoute,
 * deduplicating intersections with existing route signals via `clusterTrafficSignals`
 * and recomputing `smoothnessScore`.
 */
export function mergeProximitySignalsIntoRoute(
  route: AnalyzedRoute,
  osmSignals: OsmSignalNode[],
  proximityRadiusMeters = 30,
  clusterRadiusMeters = 35,
): AnalyzedRoute {
  if (route.coordinates.length === 0) {
    return {
      ...route,
      proximitySignalsStatus: 'enriched',
      proximitySignalsAdded: 0,
    };
  }

  // Fast bounding-box prefilter around this specific route
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  for (const c of route.coordinates) {
    if (c[1] < minLat) minLat = c[1];
    if (c[1] > maxLat) maxLat = c[1];
    if (c[0] < minLng) minLng = c[0];
    if (c[0] > maxLng) maxLng = c[0];
  }
  const midLat = (minLat + maxLat) * 0.5;
  const cosLat = Math.max(0.1, Math.cos(midLat * DEG_TO_RAD));
  const latPad = (proximityRadiusMeters + 10) / METERS_PER_DEG_LAT;
  const lngPad = (proximityRadiusMeters + 10) / (METERS_PER_DEG_LAT * cosLat);

  const proximityCandidates: RawTrafficSignalNode[] = [];

  for (const sig of osmSignals) {
    if (!Number.isFinite(sig.lng) || !Number.isFinite(sig.lat)) continue;
    if (
      sig.lat < minLat - latPad ||
      sig.lat > maxLat + latPad ||
      sig.lng < minLng - lngPad ||
      sig.lng > maxLng + lngPad
    ) {
      continue;
    }
    if (Object.keys(sig.tags).length > 0 && !isIntersectionProximitySignal(sig.tags)) {
      continue;
    }

    const proj = pointToPolylineDistanceAndProgress(
      sig.lng,
      sig.lat,
      route.coordinates,
    );
    if (proj.distanceMeters <= proximityRadiusMeters) {
      proximityCandidates.push({
        lng: sig.lng,
        lat: sig.lat,
        tags: formatOsmTags(sig.tags),
        distanceFromStartMeters: Math.round(proj.distanceAlongRouteMeters),
        source: 'proximity',
        offsetMeters: Math.round(proj.distanceMeters),
      });
    }
  }

  const existingNodes: RawTrafficSignalNode[] = route.trafficLightJunctions.map((j) => ({
    lng: j.lng,
    lat: j.lat,
    tags: j.tags,
    distanceFromStartMeters: j.distanceFromStartMeters,
    source: j.source ?? 'route',
    offsetMeters: j.offsetMeters,
    nodeCount: j.nodeCount,
  }));

  const merged = clusterTrafficSignals(
    [...existingNodes, ...proximityCandidates],
    clusterRadiusMeters,
  );

  const smoothnessScore = computeSmoothnessScore(
    route.surfaceStats,
    route.distanceMeters,
    merged.length,
  );
  const proximitySignalsAdded = Math.max(
    0,
    merged.length - route.trafficLightJunctions.length,
  );

  return {
    ...route,
    trafficLightJunctions: merged,
    rawTrafficLightNodes: route.rawTrafficLightNodes + proximityCandidates.length,
    smoothnessScore,
    proximitySignalsStatus: 'enriched',
    proximitySignalsAdded,
  };
}

/**
 * Fetches nearby OSM traffic signals once for both smooth and standard routes and merges them in.
 * Degrades gracefully to `proximitySignalsStatus: 'unavailable'` on network failure (never throws
 * for non-abort errors).
 */
export async function enrichRouteComparisonWithProximitySignals(
  comparison: RouteComparison,
  signal?: AbortSignal,
): Promise<RouteComparison> {
  const routes = [comparison.smooth, comparison.standard];
  const rawBBox = computeRoutesBBox(routes);
  if (!rawBBox || isBBoxTooLarge(rawBBox)) {
    return {
      smooth: {
        ...comparison.smooth,
        proximitySignalsStatus: 'unavailable',
        proximitySignalsAdded: 0,
      },
      standard: {
        ...comparison.standard,
        proximitySignalsStatus: 'unavailable',
        proximitySignalsAdded: 0,
      },
    };
  }

  try {
    const osmSignals = await fetchNearbyOsmTrafficSignals(routes, signal);
    return {
      smooth: mergeProximitySignalsIntoRoute(comparison.smooth, osmSignals),
      standard: mergeProximitySignalsIntoRoute(comparison.standard, osmSignals),
    };
  } catch (err) {
    if (signal?.aborted) {
      throw err;
    }
    return {
      smooth: {
        ...comparison.smooth,
        proximitySignalsStatus: 'unavailable',
        proximitySignalsAdded: 0,
      },
      standard: {
        ...comparison.standard,
        proximitySignalsStatus: 'unavailable',
        proximitySignalsAdded: 0,
      },
    };
  }
}
