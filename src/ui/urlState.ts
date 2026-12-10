import { DEFAULT_PREFS } from '../routing/profileBuilder';
import type { RoutingPrefs, TravelMode, Waypoint } from '../types';

export const MAX_URL_WAYPOINTS = 6;

export interface ShareableState {
  waypoints: Waypoint[];
  prefs: RoutingPrefs;
}

function isValidCoordinate(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

function sanitizeNumberPct(value: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(0, Math.min(100, Math.round(value)));
}

function clampPct(value: string | null, fallback: number): number {
  if (value === null || value.trim() === '') return fallback;
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(100, Math.round(n)));
}

function safeDecodeLabel(raw: string | undefined): string {
  if (!raw) return '';
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export function encodeStateToUrl(
  waypoints: Waypoint[],
  prefs: RoutingPrefs,
  baseHref: string = window.location.href,
): string {
  const url = new URL(baseHref);
  url.search = '';

  const validWaypoints = waypoints
    .filter((w) => isValidCoordinate(w.lat, w.lng))
    .slice(0, MAX_URL_WAYPOINTS);

  if (validWaypoints.length > 0) {
    const pts = validWaypoints
      .map((w) => `${w.lat.toFixed(5)},${w.lng.toFixed(5)}`)
      .join(';');
    url.searchParams.set('pts', pts);
    url.searchParams.set(
      'labels',
      validWaypoints.map((w) => encodeURIComponent(w.label)).join('|'),
    );
  }

  const mode: TravelMode = prefs.travelMode === 'walk' ? 'walk' : 'bike';
  const cobble = sanitizeNumberPct(
    prefs.cobblestoneAversion,
    DEFAULT_PREFS.cobblestoneAversion,
  );
  const lights = sanitizeNumberPct(
    prefs.trafficLightAversion,
    DEFAULT_PREFS.trafficLightAversion,
  );

  url.searchParams.set('mode', mode);
  url.searchParams.set('cobble', String(cobble));
  url.searchParams.set('lights', String(lights));
  url.searchParams.set('pavers', prefs.avoidPavingStones ? '1' : '0');
  url.searchParams.set('quiet', prefs.preferQuietStreets ? '1' : '0');
  url.searchParams.set('steps', prefs.allowSteps ? '1' : '0');

  return url.toString();
}

export function decodeStateFromSearch(search: string): ShareableState | null {
  const params = new URLSearchParams(search);
  const ptsParam = params.get('pts');
  const hasPrefParams =
    params.has('mode') ||
    params.has('cobble') ||
    params.has('lights') ||
    params.has('pavers') ||
    params.has('quiet') ||
    params.has('steps');

  if (!ptsParam && !hasPrefParams) return null;

  const rawLabels = params.get('labels');
  const decodedLabels = rawLabels ? rawLabels.split('|').map(safeDecodeLabel) : [];
  const waypoints: Waypoint[] = [];

  if (ptsParam) {
    const pairs = ptsParam.split(';');
    for (let idx = 0; idx < pairs.length; idx++) {
      if (waypoints.length >= MAX_URL_WAYPOINTS) break;
      const pair = pairs[idx]?.trim();
      if (!pair) continue;

      const parts = pair.split(',');
      if (parts.length !== 2) continue;

      const latStr = parts[0]?.trim() ?? '';
      const lngStr = parts[1]?.trim() ?? '';
      if (!latStr || !lngStr) continue;

      const lat = Number(latStr);
      const lng = Number(lngStr);
      if (!isValidCoordinate(lat, lng)) continue;

      const label = decodedLabels[idx]?.trim() || `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
      waypoints.push({
        id: `wp-url-${waypoints.length}`,
        lat,
        lng,
        label,
      });
    }
  }

  if (waypoints.length === 0 && !hasPrefParams) {
    return null;
  }

  const prefs: RoutingPrefs = {
    travelMode: params.get('mode') === 'walk' ? 'walk' : 'bike',
    cobblestoneAversion: clampPct(
      params.get('cobble'),
      DEFAULT_PREFS.cobblestoneAversion,
    ),
    trafficLightAversion: clampPct(
      params.get('lights'),
      DEFAULT_PREFS.trafficLightAversion,
    ),
    avoidPavingStones: params.has('pavers')
      ? params.get('pavers') === '1'
      : DEFAULT_PREFS.avoidPavingStones,
    preferQuietStreets: params.has('quiet')
      ? params.get('quiet') === '1'
      : DEFAULT_PREFS.preferQuietStreets,
    allowSteps: params.has('steps')
      ? params.get('steps') === '1'
      : DEFAULT_PREFS.allowSteps,
  };

  return { waypoints, prefs };
}

export function decodeStateFromUrl(): ShareableState | null {
  return decodeStateFromSearch(window.location.search);
}
