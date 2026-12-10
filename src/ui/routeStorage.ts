import { DEFAULT_PREFS } from '../routing/profileBuilder';
import type {
  ColorSchemePreference,
  RoutingPrefs,
  SavedRoute,
  TravelMode,
  Waypoint,
} from '../types';

const RECENT_KEY = 'fahrradam:recent:v1';
const FAVORITES_KEY = 'fahrradam:favorites:v1';
const PREFS_KEY = 'fahrradam:prefs:v1';
const COLOR_SCHEME_KEY = 'fahrradam:color-scheme';

const MAX_RECENT = 6;
const MAX_FAVORITES = 12;

export interface RouteSummary {
  distanceMeters?: number;
  smoothnessScore?: number;
}

function safeGetItem(key: string): string | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSetItem(key: string, value: string): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore blocked storage or QuotaExceededError gracefully
  }
}

function safeRemoveItem(key: string): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.removeItem(key);
  } catch {
    // Ignore blocked storage gracefully
  }
}

function parseTravelMode(raw: unknown): TravelMode {
  return raw === 'walk' ? 'walk' : 'bike';
}

function isValidCoord(lat: unknown, lng: unknown): boolean {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

function parseWaypoint(raw: unknown, idx: number): Waypoint | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (!isValidCoord(obj['lat'], obj['lng'])) return null;
  const lat = obj['lat'] as number;
  const lng = obj['lng'] as number;
  const id =
    typeof obj['id'] === 'string' && obj['id'].trim().length > 0
      ? obj['id']
      : `wp-saved-${idx}`;
  const label =
    typeof obj['label'] === 'string' && obj['label'].trim().length > 0
      ? obj['label']
      : `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
  return { id, lat, lng, label };
}

function parsePrefs(raw: unknown): RoutingPrefs | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;

  const clampPct = (val: unknown, fallback: number): number => {
    if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
    return Math.max(0, Math.min(100, Math.round(val)));
  };

  return {
    travelMode: parseTravelMode(obj['travelMode']),
    cobblestoneAversion: clampPct(
      obj['cobblestoneAversion'],
      DEFAULT_PREFS.cobblestoneAversion,
    ),
    trafficLightAversion: clampPct(
      obj['trafficLightAversion'],
      DEFAULT_PREFS.trafficLightAversion,
    ),
    avoidPavingStones:
      typeof obj['avoidPavingStones'] === 'boolean'
        ? obj['avoidPavingStones']
        : DEFAULT_PREFS.avoidPavingStones,
    preferQuietStreets:
      typeof obj['preferQuietStreets'] === 'boolean'
        ? obj['preferQuietStreets']
        : DEFAULT_PREFS.preferQuietStreets,
    allowSteps:
      typeof obj['allowSteps'] === 'boolean'
        ? obj['allowSteps']
        : DEFAULT_PREFS.allowSteps,
  };
}

function parseSavedRoute(raw: unknown): SavedRoute | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj['id'] !== 'string' || !obj['id']) return null;
  if (typeof obj['name'] !== 'string' || !obj['name']) return null;
  if (!Array.isArray(obj['waypoints'])) return null;

  const waypoints: Waypoint[] = [];
  for (let i = 0; i < obj['waypoints'].length && waypoints.length < 6; i++) {
    const wp = parseWaypoint(obj['waypoints'][i], i);
    if (wp) waypoints.push(wp);
  }
  if (waypoints.length < 2) return null;

  const prefs = parsePrefs(obj['prefs']) ?? {
    ...DEFAULT_PREFS,
    travelMode: parseTravelMode(DEFAULT_PREFS.travelMode),
  };
  const savedAt =
    typeof obj['savedAt'] === 'number' && Number.isFinite(obj['savedAt'])
      ? obj['savedAt']
      : Date.now();
  const distanceMeters =
    typeof obj['distanceMeters'] === 'number' && Number.isFinite(obj['distanceMeters'])
      ? obj['distanceMeters']
      : undefined;
  const smoothnessScore =
    typeof obj['smoothnessScore'] === 'number' && Number.isFinite(obj['smoothnessScore'])
      ? obj['smoothnessScore']
      : undefined;

  return {
    id: obj['id'],
    name: obj['name'],
    waypoints,
    prefs,
    savedAt,
    distanceMeters,
    smoothnessScore,
  };
}

function readRouteList(key: string, maxItems: number): SavedRoute[] {
  const raw = safeGetItem(key);
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const routes: SavedRoute[] = [];
    for (const item of parsed) {
      const route = parseSavedRoute(item);
      if (route) routes.push(route);
      if (routes.length >= maxItems) break;
    }
    return routes;
  } catch {
    return [];
  }
}

function writeRouteList(key: string, routes: SavedRoute[]): void {
  safeSetItem(key, JSON.stringify(routes));
}

function sanitizeWaypoints(waypoints: Waypoint[]): Waypoint[] {
  const valid = waypoints
    .filter((w) => isValidCoord(w.lat, w.lng))
    .slice(0, 6);
  return valid.map((w, idx, arr) => ({
    id: idx === 0 ? 'wp-start' : idx === arr.length - 1 ? 'wp-end' : `wp-via-${idx}`,
    lat: w.lat,
    lng: w.lng,
    label: w.label.trim() || `${w.lat.toFixed(4)}, ${w.lng.toFixed(4)}`,
  }));
}

export function routeFingerprint(waypoints: Waypoint[]): string {
  const valid = waypoints.filter((w) => isValidCoord(w.lat, w.lng)).slice(0, 6);
  if (valid.length < 2) return '';
  return valid.map((w) => `${w.lat.toFixed(4)},${w.lng.toFixed(4)}`).join(';');
}

function shortenLabel(label: string): string {
  const firstPart = label.split(',')[0]?.trim() || label.trim();
  return firstPart.length > 26 ? `${firstPart.slice(0, 25)}…` : firstPart;
}

function buildRouteName(waypoints: Waypoint[]): string {
  const start = shortenLabel(waypoints[0]?.label || 'Start');
  const end = shortenLabel(waypoints[waypoints.length - 1]?.label || 'Destination');
  const viaCount = Math.max(0, waypoints.length - 2);
  return viaCount > 0 ? `${start} → ${end} (+${viaCount} via)` : `${start} → ${end}`;
}

export function loadRecentRoutes(): SavedRoute[] {
  return readRouteList(RECENT_KEY, MAX_RECENT);
}

export function recordRecentRoute(
  waypoints: Waypoint[],
  prefs: RoutingPrefs,
  summary?: RouteSummary,
): SavedRoute[] {
  const valid = sanitizeWaypoints(waypoints);
  if (valid.length < 2) return loadRecentRoutes();

  const fp = routeFingerprint(valid);
  const existing = loadRecentRoutes().filter((r) => routeFingerprint(r.waypoints) !== fp);

  const entry: SavedRoute = {
    id: `recent-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name: buildRouteName(valid),
    waypoints: valid,
    prefs: { ...prefs, travelMode: parseTravelMode(prefs.travelMode) },
    savedAt: Date.now(),
    distanceMeters: summary?.distanceMeters,
    smoothnessScore: summary?.smoothnessScore,
  };

  const next = [entry, ...existing].slice(0, MAX_RECENT);
  writeRouteList(RECENT_KEY, next);
  return next;
}

export function loadFavoriteRoutes(): SavedRoute[] {
  return readRouteList(FAVORITES_KEY, MAX_FAVORITES);
}

export function isRouteFavorited(waypoints: Waypoint[]): boolean {
  const fp = routeFingerprint(waypoints);
  if (!fp) return false;
  return loadFavoriteRoutes().some((r) => routeFingerprint(r.waypoints) === fp);
}

export function toggleFavoriteRoute(
  waypoints: Waypoint[],
  prefs: RoutingPrefs,
  summary?: RouteSummary,
): { favorited: boolean; favorites: SavedRoute[] } {
  const valid = sanitizeWaypoints(waypoints);
  const current = loadFavoriteRoutes();
  if (valid.length < 2) {
    return { favorited: false, favorites: current };
  }

  const fp = routeFingerprint(valid);
  const exists = current.some((r) => routeFingerprint(r.waypoints) === fp);

  if (exists) {
    const next = current.filter((r) => routeFingerprint(r.waypoints) !== fp);
    writeRouteList(FAVORITES_KEY, next);
    return { favorited: false, favorites: next };
  }

  const entry: SavedRoute = {
    id: `fav-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name: buildRouteName(valid),
    waypoints: valid,
    prefs: { ...prefs, travelMode: parseTravelMode(prefs.travelMode) },
    savedAt: Date.now(),
    distanceMeters: summary?.distanceMeters,
    smoothnessScore: summary?.smoothnessScore,
  };

  const next = [entry, ...current].slice(0, MAX_FAVORITES);
  writeRouteList(FAVORITES_KEY, next);
  return { favorited: true, favorites: next };
}

export function deleteFavoriteRoute(id: string): SavedRoute[] {
  const next = loadFavoriteRoutes().filter((r) => r.id !== id);
  writeRouteList(FAVORITES_KEY, next);
  return next;
}

export function loadSavedPrefs(): RoutingPrefs | null {
  const raw = safeGetItem(PREFS_KEY);
  if (!raw) return null;
  try {
    return parsePrefs(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function savePrefs(prefs: RoutingPrefs): void {
  const normalized: RoutingPrefs = {
    ...prefs,
    travelMode: parseTravelMode(prefs.travelMode),
  };
  safeSetItem(PREFS_KEY, JSON.stringify(normalized));
}

export function loadColorSchemePref(): ColorSchemePreference {
  const raw = safeGetItem(COLOR_SCHEME_KEY);
  if (raw === 'light' || raw === 'dark') {
    return raw;
  }
  return 'system';
}

export function saveColorSchemePref(pref: ColorSchemePreference): void {
  if (pref === 'light' || pref === 'dark') {
    safeSetItem(COLOR_SCHEME_KEY, pref);
  } else {
    safeRemoveItem(COLOR_SCHEME_KEY);
  }
}
