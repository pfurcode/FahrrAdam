import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PREFS } from '../routing/profileBuilder';
import type { RoutingPrefs, Waypoint } from '../types';
import {
  deleteFavoriteRoute,
  isRouteFavorited,
  loadColorSchemePref,
  loadFavoriteRoutes,
  loadRecentRoutes,
  loadSavedPrefs,
  recordRecentRoute,
  routeFingerprint,
  saveColorSchemePref,
  savePrefs,
  toggleFavoriteRoute,
} from './routeStorage';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

function createThrowingStorage(): Storage {
  const boom = () => {
    throw new Error('QuotaExceededError');
  };
  return {
    length: 0,
    clear: boom,
    getItem: boom,
    key: () => null,
    removeItem: boom,
    setItem: boom,
  };
}

function stubStorage(storage: Storage): void {
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('window', { localStorage: storage });
}

function makeWaypoints(idx: number): Waypoint[] {
  return [
    {
      id: `wp-a-${idx}`,
      lng: 9.95 + idx * 0.005,
      lat: 53.55 + idx * 0.005,
      label: `Start ${idx}`,
    },
    {
      id: `wp-b-${idx}`,
      lng: 9.99 + idx * 0.005,
      lat: 53.56 + idx * 0.005,
      label: `End ${idx}`,
    },
  ];
}

describe('routeStorage', () => {
  let memoryStorage: Storage;

  beforeEach(() => {
    memoryStorage = createMemoryStorage();
    stubStorage(memoryStorage);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('survives corrupted JSON and malformed entries in localStorage without throwing', () => {
    memoryStorage.setItem('fahrradam:recent:v1', '{not valid json');
    memoryStorage.setItem('fahrradam:favorites:v1', '[{"broken": true}, null, 42]');
    memoryStorage.setItem('fahrradam:prefs:v1', 'not-json');

    expect(loadRecentRoutes()).toEqual([]);
    expect(loadFavoriteRoutes()).toEqual([]);
    expect(loadSavedPrefs()).toBeNull();
  });

  it('survives throwing localStorage (private browsing / quota exceeded)', () => {
    stubStorage(createThrowingStorage());

    const wps = makeWaypoints(1);
    expect(() => loadRecentRoutes()).not.toThrow();
    expect(() => recordRecentRoute(wps, DEFAULT_PREFS)).not.toThrow();
    expect(() => loadFavoriteRoutes()).not.toThrow();
    expect(() => toggleFavoriteRoute(wps, DEFAULT_PREFS)).not.toThrow();
    expect(() => isRouteFavorited(wps)).not.toThrow();
    expect(() => deleteFavoriteRoute('missing-id')).not.toThrow();
    expect(() => savePrefs(DEFAULT_PREFS)).not.toThrow();
    expect(() => loadSavedPrefs()).not.toThrow();
    expect(() => saveColorSchemePref('dark')).not.toThrow();
    expect(() => saveColorSchemePref('system')).not.toThrow();
    expect(loadColorSchemePref()).toBe('system');
  });

  it('deduplicates and caps recent routes', () => {
    const wp0 = makeWaypoints(0);
    recordRecentRoute(wp0, DEFAULT_PREFS, { distanceMeters: 2500, smoothnessScore: 84 });
    recordRecentRoute(wp0, DEFAULT_PREFS, { distanceMeters: 2500, smoothnessScore: 84 });

    expect(loadRecentRoutes()).toHaveLength(1);

    for (let i = 1; i <= 15; i++) {
      recordRecentRoute(makeWaypoints(i), DEFAULT_PREFS, {
        distanceMeters: 1000 + i * 100,
        smoothnessScore: 80,
      });
    }

    const recents = loadRecentRoutes();
    expect(recents).toHaveLength(6);
    expect(recents[0].waypoints[0].label).toBe('Start 15');
  });

  it('toggles, checks, caps, and deletes favorite routes cleanly', () => {
    const wps = makeWaypoints(1);
    expect(isRouteFavorited(wps)).toBe(false);

    const addedRes = toggleFavoriteRoute(wps, DEFAULT_PREFS, {
      distanceMeters: 3100,
      smoothnessScore: 91,
    });
    expect(addedRes.favorited).toBe(true);
    expect(isRouteFavorited(wps)).toBe(true);
    expect(loadFavoriteRoutes()).toHaveLength(1);

    // Toggle off
    const removedRes = toggleFavoriteRoute(wps, DEFAULT_PREFS);
    expect(removedRes.favorited).toBe(false);
    expect(isRouteFavorited(wps)).toBe(false);
    expect(loadFavoriteRoutes()).toHaveLength(0);

    // Add again and delete by id
    const reAdded = toggleFavoriteRoute(wps, DEFAULT_PREFS, {
      distanceMeters: 3100,
      smoothnessScore: 91,
    });
    expect(reAdded.favorites).toHaveLength(1);
    deleteFavoriteRoute(reAdded.favorites[0].id);
    expect(loadFavoriteRoutes()).toHaveLength(0);
    expect(isRouteFavorited(wps)).toBe(false);

    // Cap favorites at 12
    for (let i = 1; i <= 16; i++) {
      toggleFavoriteRoute(makeWaypoints(i), DEFAULT_PREFS);
    }
    expect(loadFavoriteRoutes()).toHaveLength(12);
  });

  it('assigns id="wp-end" to Destination when an empty intermediate via slot is filtered out', () => {
    const withEmptyVia: Waypoint[] = [
      { id: 'wp-start', lng: 9.9518, lat: 53.5759, label: 'Osterstraße' },
      { id: 'wp-via-1', lng: Number.NaN, lat: Number.NaN, label: '' },
      { id: 'wp-end', lng: 9.9841, lat: 53.5413, label: 'Elbphilharmonie' },
    ];

    const recents = recordRecentRoute(withEmptyVia, DEFAULT_PREFS);
    expect(recents).toHaveLength(1);
    expect(recents[0].waypoints).toHaveLength(2);
    expect(recents[0].waypoints[0].id).toBe('wp-start');
    expect(recents[0].waypoints[1].id).toBe('wp-end');

    const favRes = toggleFavoriteRoute(withEmptyVia, DEFAULT_PREFS);
    expect(favRes.favorited).toBe(true);
    expect(favRes.favorites[0].waypoints).toHaveLength(2);
    expect(favRes.favorites[0].waypoints[0].id).toBe('wp-start');
    expect(favRes.favorites[0].waypoints[1].id).toBe('wp-end');

    expect(routeFingerprint(withEmptyVia)).toBe(
      routeFingerprint([withEmptyVia[0], withEmptyVia[2]]),
    );
  });

  it('round-trips saved routing preferences and clamps invalid stored pref values', () => {
    const custom: RoutingPrefs = {
      travelMode: 'walk',
      cobblestoneAversion: 55,
      trafficLightAversion: 30,
      avoidPavingStones: false,
      preferQuietStreets: false,
      allowSteps: true,
    };

    savePrefs(custom);
    expect(loadSavedPrefs()).toEqual(custom);

    // Legacy stored prefs without travelMode default to 'bike'
    memoryStorage.setItem(
      'fahrradam:prefs:v1',
      JSON.stringify({
        cobblestoneAversion: 999,
        trafficLightAversion: 'invalid',
        avoidPavingStones: false,
      }),
    );
    expect(loadSavedPrefs()).toEqual({
      travelMode: 'bike',
      cobblestoneAversion: 100,
      trafficLightAversion: DEFAULT_PREFS.trafficLightAversion,
      avoidPavingStones: false,
      preferQuietStreets: DEFAULT_PREFS.preferQuietStreets,
      allowSteps: DEFAULT_PREFS.allowSteps,
    });
  });

  it('persists travelMode in saved routes and defaults legacy routes without travelMode to bike', () => {
    const wps = makeWaypoints(3);
    const walkPrefs: RoutingPrefs = { ...DEFAULT_PREFS, travelMode: 'walk' };

    recordRecentRoute(wps, walkPrefs);
    const recents = loadRecentRoutes();
    expect(recents).toHaveLength(1);
    expect(recents[0].prefs.travelMode).toBe('walk');

    toggleFavoriteRoute(wps, walkPrefs);
    const favs = loadFavoriteRoutes();
    expect(favs).toHaveLength(1);
    expect(favs[0].prefs.travelMode).toBe('walk');

    // Legacy saved route missing travelMode defaults to 'bike'
    memoryStorage.setItem(
      'fahrradam:recent:v1',
      JSON.stringify([
        {
          id: 'legacy-1',
          name: 'Legacy Route',
          waypoints: wps,
          prefs: {
            cobblestoneAversion: 80,
            trafficLightAversion: 50,
            avoidPavingStones: true,
            preferQuietStreets: true,
            allowSteps: false,
          },
          savedAt: 1700000000000,
        },
      ]),
    );
    const loadedLegacy = loadRecentRoutes();
    expect(loadedLegacy).toHaveLength(1);
    expect(loadedLegacy[0].prefs.travelMode).toBe('bike');

    // Legacy favorite route with invalid travelMode also defaults to 'bike'
    memoryStorage.setItem(
      'fahrradam:favorites:v1',
      JSON.stringify([
        {
          id: 'legacy-fav-1',
          name: 'Legacy Fav',
          waypoints: wps,
          prefs: {
            travelMode: 'car',
            cobblestoneAversion: 75,
            trafficLightAversion: 60,
            avoidPavingStones: false,
            preferQuietStreets: true,
            allowSteps: false,
          },
          savedAt: 1700000000000,
        },
      ]),
    );
    const loadedFavs = loadFavoriteRoutes();
    expect(loadedFavs).toHaveLength(1);
    expect(loadedFavs[0].prefs.travelMode).toBe('bike');

    // Saving a route with omitted travelMode normalizes to 'bike'
    const { travelMode: _omitted, ...prefsWithoutMode } = DEFAULT_PREFS;
    const saved = recordRecentRoute(makeWaypoints(4), prefsWithoutMode);
    expect(saved[0].prefs.travelMode).toBe('bike');
  });

  it('persists and loads color scheme preference using fahrradam:color-scheme and removes key on system', () => {
    expect(loadColorSchemePref()).toBe('system');

    saveColorSchemePref('dark');
    expect(memoryStorage.getItem('fahrradam:color-scheme')).toBe('dark');
    expect(loadColorSchemePref()).toBe('dark');

    saveColorSchemePref('light');
    expect(memoryStorage.getItem('fahrradam:color-scheme')).toBe('light');
    expect(loadColorSchemePref()).toBe('light');

    saveColorSchemePref('system');
    expect(memoryStorage.getItem('fahrradam:color-scheme')).toBeNull();
    expect(loadColorSchemePref()).toBe('system');

    // Invalid stored value falls back to 'system'
    memoryStorage.setItem('fahrradam:color-scheme', 'sepia');
    expect(loadColorSchemePref()).toBe('system');
  });
});
