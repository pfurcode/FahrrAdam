import type {
  AnalyzedRoute,
  RouteComparison,
  RoutingPrefs,
  TravelMode,
  Waypoint,
} from '../types';
import { buildFahrrAdamProfile, prefsCacheKey } from './profileBuilder';
import { analyzeBRouterGeoJson, type BRouterGeoJson } from './routeAnalyzer';

const BROUTER_BASE = 'https://brouter.de/brouter';
const MAX_CACHE_ENTRIES = 40;
const REQUEST_TIMEOUT_MS = 15_000;
const RETRY_DELAY_MS = 450;
const TRANSIENT_HTTP_STATUSES = new Set([429, 502, 503, 504]);

class LruCache<V> {
  private readonly store = new Map<string, V>();
  private readonly maxEntries: number;

  constructor(maxEntries: number) {
    this.maxEntries = maxEntries;
  }

  get(key: string): V | undefined {
    const val = this.store.get(key);
    if (val === undefined) return undefined;
    // Refresh recency
    this.store.delete(key);
    this.store.set(key, val);
    return val;
  }

  set(key: string, value: V): void {
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      }
    }
    this.store.set(key, value);
  }

  delete(key: string): void {
    this.store.delete(key);
  }

  clear(): void {
    this.store.clear();
  }
}

const profileIdCache = new LruCache<string>(MAX_CACHE_ENTRIES);
const baselineRouteCache = new LruCache<AnalyzedRoute>(MAX_CACHE_ENTRIES);
const smoothRouteCache = new LruCache<AnalyzedRoute>(MAX_CACHE_ENTRIES);
const inFlightProfileUploads = new Map<string, Promise<string>>();

interface ProfileUploadResponse {
  profileid?: string;
  error?: string;
}

export function clearBRouterCaches(): void {
  profileIdCache.clear();
  baselineRouteCache.clear();
  smoothRouteCache.clear();
  inFlightProfileUploads.clear();
}

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException || err instanceof Error) &&
    err.name === 'AbortError'
  );
}

function makeAbortError(signal?: AbortSignal): Error {
  if (signal?.reason instanceof Error) return signal.reason;
  return new DOMException('The operation was aborted.', 'AbortError');
}

function waypointsCacheKey(waypoints: Waypoint[]): string {
  return waypoints
    .map((w) => `${w.lng.toFixed(5)},${w.lat.toFixed(5)}`)
    .join('|');
}

function raceWithAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(makeAbortError(signal));

  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(makeAbortError(signal));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (val) => {
        signal.removeEventListener('abort', onAbort);
        resolve(val);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      },
    );
  });
}

function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(makeAbortError(signal));
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(makeAbortError(signal));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function fetchWithTimeoutAndRetry(
  url: string,
  init: RequestInit,
  callerSignal?: AbortSignal,
): Promise<Response> {
  const maxAttempts = 2;
  let lastError: unknown;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (callerSignal?.aborted) {
      throw makeAbortError(callerSignal);
    }

    const controller = new AbortController();
    let timedOut = false;

    const onCallerAbort = () => controller.abort(callerSignal?.reason);
    callerSignal?.addEventListener('abort', onCallerAbort, { once: true });

    const timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, REQUEST_TIMEOUT_MS);

    try {
      const res = await fetch(url, { ...init, signal: controller.signal });
      clearTimeout(timeoutId);
      callerSignal?.removeEventListener('abort', onCallerAbort);

      if (TRANSIENT_HTTP_STATUSES.has(res.status) && attempt + 1 < maxAttempts) {
        await sleepAbortable(RETRY_DELAY_MS, callerSignal);
        continue;
      }

      return res;
    } catch (err) {
      clearTimeout(timeoutId);
      callerSignal?.removeEventListener('abort', onCallerAbort);

      if (callerSignal?.aborted) {
        throw makeAbortError(callerSignal);
      }

      lastError = timedOut
        ? new Error(`BRouter request timed out after ${REQUEST_TIMEOUT_MS / 1000}s`)
        : err;

      // Never retry explicit AbortError unless it was our own timeout
      if (isAbortError(err) && !timedOut) {
        throw err;
      }

      if (attempt + 1 < maxAttempts) {
        await sleepAbortable(RETRY_DELAY_MS, callerSignal);
        continue;
      }
      throw lastError;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error('BRouter request failed.');
}

async function parseJsonSafe<T>(res: Response, contextLabel: string): Promise<T> {
  const rawText = await res.text();
  try {
    return JSON.parse(rawText) as T;
  } catch {
    const preview = rawText.replace(/\s+/g, ' ').trim().slice(0, 140);
    throw new Error(
      `BRouter returned invalid JSON for ${contextLabel}${preview ? `: ${preview}` : ''}`,
    );
  }
}

function isValidFeatureCollection(value: unknown): value is BRouterGeoJson {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<BRouterGeoJson>;
  return (
    candidate.type === 'FeatureCollection' && Array.isArray(candidate.features)
  );
}

async function uploadCustomProfile(prefs: RoutingPrefs): Promise<string> {
  const brfSource = buildFahrrAdamProfile(prefs);
  const res = await fetchWithTimeoutAndRetry(`${BROUTER_BASE}/profile`, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    body: brfSource,
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(
      errText.trim() || `BRouter profile upload failed (${res.status})`,
    );
  }

  const data = await parseJsonSafe<ProfileUploadResponse>(res, 'profile upload');
  if (data.error) {
    throw new Error(`BRouter profile syntax error: ${data.error}`);
  }
  if (!data.profileid) {
    throw new Error('BRouter did not return a profile ID.');
  }

  return data.profileid;
}

async function ensureCustomProfile(
  prefs: RoutingPrefs,
  signal?: AbortSignal,
): Promise<string> {
  const key = prefsCacheKey(prefs);
  const cached = profileIdCache.get(key);
  if (cached) return cached;

  let inFlight = inFlightProfileUploads.get(key);
  if (!inFlight) {
    inFlight = uploadCustomProfile(prefs)
      .then((profileId) => {
        profileIdCache.set(key, profileId);
        return profileId;
      })
      .finally(() => {
        inFlightProfileUploads.delete(key);
      });
    inFlightProfileUploads.set(key, inFlight);
  }

  return raceWithAbort(inFlight, signal);
}

async function fetchRouteGeoJson(
  waypoints: Waypoint[],
  profileId: string,
  signal?: AbortSignal,
): Promise<BRouterGeoJson> {
  const lonlats = waypoints
    .map((w) => `${w.lng.toFixed(6)},${w.lat.toFixed(6)}`)
    .join('|');

  const params = new URLSearchParams({
    lonlats,
    profile: profileId,
    alternativeidx: '0',
    format: 'geojson',
    timode: '3',
  });

  // Expose cycleway:surface & full OSM tags on built-in baseline profiles for fair surface parity
  if (profileId === 'fastbike' || profileId === 'hiking-beta') {
    params.set('profile:processUnusedTags', '1');
  }

  const res = await fetchWithTimeoutAndRetry(
    `${BROUTER_BASE}?${params.toString()}`,
    { method: 'GET' },
    signal,
  );

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(
      errText.trim() || `BRouter routing request failed (${res.status})`,
    );
  }

  const parsed = await parseJsonSafe<unknown>(res, 'route calculation');
  if (!isValidFeatureCollection(parsed)) {
    throw new Error(
      'BRouter returned an unexpected GeoJSON payload (expected FeatureCollection).',
    );
  }

  return parsed;
}

function resolveTravelMode(prefs: RoutingPrefs): TravelMode {
  return prefs.travelMode === 'walk' ? 'walk' : 'bike';
}

async function getOrFetchBaselineRoute(
  waypoints: Waypoint[],
  wpKey: string,
  travelMode: TravelMode,
  signal?: AbortSignal,
): Promise<AnalyzedRoute> {
  const baselineKey = `${wpKey}::${travelMode}`;
  const cached = baselineRouteCache.get(baselineKey);
  if (cached) return cached;

  const baselineProfile = travelMode === 'walk' ? 'hiking-beta' : 'fastbike';
  const baselineName = travelMode === 'walk' ? 'Standard Walk' : 'Standard Bike';

  const standardGeoJson = await fetchRouteGeoJson(waypoints, baselineProfile, signal);
  const analyzed = analyzeBRouterGeoJson(
    standardGeoJson,
    'standard',
    baselineName,
    baselineProfile,
  );
  analyzed.travelMode = travelMode;
  baselineRouteCache.set(baselineKey, analyzed);
  return analyzed;
}

async function getOrFetchSmoothRoute(
  waypoints: Waypoint[],
  prefs: RoutingPrefs,
  wpKey: string,
  travelMode: TravelMode,
  signal?: AbortSignal,
): Promise<AnalyzedRoute> {
  const pKey = prefsCacheKey(prefs);
  const smoothKey = `${wpKey}::${pKey}`;
  const cached = smoothRouteCache.get(smoothKey);
  if (cached) return cached;

  let activeProfileId = await ensureCustomProfile(prefs, signal);
  let smoothGeoJson: BRouterGeoJson;

  try {
    smoothGeoJson = await fetchRouteGeoJson(waypoints, activeProfileId, signal);
  } catch (err) {
    // If BRouter evicted an older cached custom profile ID, re-upload once
    if (
      err instanceof Error &&
      !isAbortError(err) &&
      !signal?.aborted &&
      /profile/i.test(err.message)
    ) {
      profileIdCache.delete(pKey);
      const freshId = await ensureCustomProfile(prefs, signal);
      activeProfileId = freshId;
      smoothGeoJson = await fetchRouteGeoJson(waypoints, freshId, signal);
    } else {
      throw err;
    }
  }

  const smoothName = travelMode === 'walk' ? 'FahrrAdam Walk' : 'FahrrAdam Smooth';
  const analyzed = analyzeBRouterGeoJson(
    smoothGeoJson,
    'smooth',
    smoothName,
    activeProfileId,
  );
  analyzed.travelMode = travelMode;
  smoothRouteCache.set(smoothKey, analyzed);
  return analyzed;
}

/**
 * Calculates BOTH the custom FahrrAdam route and a standard baseline
 * (`fastbike` for bicycle mode, `hiking-beta` for pedestrian mode) in parallel
 * for immediate side-by-side comparison.
 * Decoupled LRU caches avoid refetching the baseline when only preferences change.
 */
export async function calculateRouteComparison(
  waypoints: Waypoint[],
  prefs: RoutingPrefs,
  signal?: AbortSignal,
): Promise<RouteComparison> {
  if (waypoints.length < 2) {
    throw new Error('At least 2 waypoints are required to calculate a route.');
  }

  const wpKey = waypointsCacheKey(waypoints);
  const travelMode = resolveTravelMode(prefs);

  const [smooth, standard] = await Promise.all([
    getOrFetchSmoothRoute(waypoints, prefs, wpKey, travelMode, signal),
    getOrFetchBaselineRoute(waypoints, wpKey, travelMode, signal),
  ]);

  return { smooth, standard };
}
