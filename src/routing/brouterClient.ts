import type { RouteComparison, RoutingPrefs, Waypoint } from '../types';
import { buildFahrrAdamProfile, prefsCacheKey } from './profileBuilder';
import { analyzeBRouterGeoJson, type BRouterGeoJson } from './routeAnalyzer';

const BROUTER_BASE = 'https://brouter.de/brouter';
const profileIdCache = new Map<string, string>();
const standardBaselineCache = new Map<string, BRouterGeoJson>();

interface ProfileUploadResponse {
  profileid?: string;
  error?: string;
}

export function clearBRouterCaches(): void {
  profileIdCache.clear();
  standardBaselineCache.clear();
}

async function parseJsonResponse<T>(res: Response, context: string): Promise<T> {
  const text = await res.text();
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(`BRouter returned an invalid non-JSON response during ${context}.`);
  }
}

async function ensureCustomProfile(
  prefs: RoutingPrefs,
  signal?: AbortSignal,
): Promise<string> {
  const key = prefsCacheKey(prefs);
  const cached = profileIdCache.get(key);
  if (cached) return cached;

  const brfSource = buildFahrrAdamProfile(prefs);
  const res = await fetch(`${BROUTER_BASE}/profile`, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    body: brfSource,
    signal,
  });

  if (!res.ok) {
    throw new Error(`BRouter profile upload failed (${res.status})`);
  }

  const data = await parseJsonResponse<ProfileUploadResponse>(res, 'profile upload');
  if (data.error) {
    throw new Error(`BRouter profile syntax error: ${data.error}`);
  }
  if (!data.profileid) {
    throw new Error('BRouter did not return a profile ID.');
  }

  profileIdCache.set(key, data.profileid);
  return data.profileid;
}

function buildLonLats(waypoints: Waypoint[]): string {
  return waypoints
    .map((w) => `${w.lng.toFixed(6)},${w.lat.toFixed(6)}`)
    .join('|');
}

async function fetchRouteGeoJson(
  waypoints: Waypoint[],
  profileId: string,
  signal?: AbortSignal,
): Promise<BRouterGeoJson> {
  const lonlats = buildLonLats(waypoints);

  const params = new URLSearchParams({
    lonlats,
    profile: profileId,
    alternativeidx: '0',
    format: 'geojson',
    timode: '3',
  });

  const res = await fetch(`${BROUTER_BASE}?${params.toString()}`, { signal });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(
      errText.trim() || `BRouter routing request failed (${res.status})`,
    );
  }

  const data = await parseJsonResponse<BRouterGeoJson>(res, 'route calculation');
  if (!data || data.type !== 'FeatureCollection' || !Array.isArray(data.features)) {
    throw new Error('BRouter returned an unexpected route payload.');
  }
  return data;
}

async function fetchStandardBaseline(
  waypoints: Waypoint[],
  signal?: AbortSignal,
): Promise<BRouterGeoJson> {
  const key = buildLonLats(waypoints);
  const cached = standardBaselineCache.get(key);
  if (cached) return cached;

  const geojson = await fetchRouteGeoJson(waypoints, 'fastbike', signal);
  if (standardBaselineCache.size > 24) {
    const oldestKey = standardBaselineCache.keys().next().value;
    if (oldestKey) standardBaselineCache.delete(oldestKey);
  }
  standardBaselineCache.set(key, geojson);
  return geojson;
}

/**
 * Calculates BOTH the custom FahrrAdam smooth route and a standard bicycle baseline
 * (BRouter `fastbike`) in parallel for immediate side-by-side comparison.
 */
export async function calculateRouteComparison(
  waypoints: Waypoint[],
  prefs: RoutingPrefs,
  signal?: AbortSignal,
): Promise<RouteComparison> {
  if (waypoints.length < 2) {
    throw new Error('At least 2 waypoints are required to calculate a route.');
  }

  const [initialProfileId, standardGeoJson] = await Promise.all([
    ensureCustomProfile(prefs, signal),
    fetchStandardBaseline(waypoints, signal),
  ]);

  let activeProfileId = initialProfileId;
  let smoothGeoJson: BRouterGeoJson;
  try {
    smoothGeoJson = await fetchRouteGeoJson(waypoints, activeProfileId, signal);
  } catch (err) {
    // If BRouter evicted an older cached custom profile ID, re-upload once
    if (
      err instanceof Error &&
      err.name !== 'AbortError' &&
      /profile/i.test(err.message)
    ) {
      profileIdCache.delete(prefsCacheKey(prefs));
      activeProfileId = await ensureCustomProfile(prefs, signal);
      smoothGeoJson = await fetchRouteGeoJson(waypoints, activeProfileId, signal);
    } else {
      throw err;
    }
  }

  const smooth = analyzeBRouterGeoJson(
    smoothGeoJson,
    'smooth',
    'FahrrAdam Smooth',
    activeProfileId,
  );
  const standard = analyzeBRouterGeoJson(
    standardGeoJson,
    'standard',
    'Standard Bike',
    'fastbike',
  );

  return { smooth, standard };
}
