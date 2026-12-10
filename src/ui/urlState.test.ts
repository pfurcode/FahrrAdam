import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PREFS } from '../routing/profileBuilder';
import type { RoutingPrefs, Waypoint } from '../types';
import {
  decodeStateFromSearch,
  decodeStateFromUrl,
  encodeStateToUrl,
} from './urlState';

function setMockLocation(urlStr: string): void {
  const parsed = new URL(urlStr);
  vi.stubGlobal('window', {
    location: {
      href: parsed.href,
      search: parsed.search,
      origin: parsed.origin,
      pathname: parsed.pathname,
      hash: parsed.hash,
    },
  });
}

describe('urlState', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('preserves DEFAULT_PREFS when cobble/lights/toggles are omitted from URL', () => {
    setMockLocation('https://fahrradam.app/?pts=53.5504,9.9924;53.5528,9.9325');
    const decoded = decodeStateFromUrl();

    expect(decoded).not.toBeNull();
    expect(decoded?.waypoints).toHaveLength(2);
    expect(decoded?.prefs).toEqual({
      ...DEFAULT_PREFS,
      travelMode: 'bike',
    });
  });

  it('rejects empty coordinate pairs (?pts=,) and out-of-range coordinates', () => {
    setMockLocation('https://fahrradam.app/?pts=,;');
    const emptyPts = decodeStateFromUrl();
    expect(emptyPts === null || emptyPts.waypoints.length === 0).toBe(true);

    setMockLocation(
      'https://fahrradam.app/?pts=95.0,10.0;53.55,200.0;53.5504,9.9924;53.5528,9.9325',
    );
    const mixed = decodeStateFromUrl();
    expect(mixed).not.toBeNull();
    expect(mixed?.waypoints).toHaveLength(2);
    expect(mixed?.waypoints[0].lat).toBeCloseTo(53.5504, 4);
    expect(mixed?.waypoints[1].lat).toBeCloseTo(53.5528, 4);
  });

  it('round-trips labels containing pipe characters and allowSteps cleanly', () => {
    setMockLocation('https://fahrradam.app/');
    const waypoints: Waypoint[] = [
      { id: 'wp-1', lat: 53.5504, lng: 9.9924, label: 'S-Bahn | U-Bahn Jungfernstieg' },
      { id: 'wp-2', lat: 53.5528, lng: 9.9325, label: 'Café | Bar & Grill' },
    ];
    const prefs: RoutingPrefs = {
      travelMode: 'bike',
      cobblestoneAversion: 60,
      trafficLightAversion: 35,
      avoidPavingStones: false,
      preferQuietStreets: false,
      allowSteps: true,
    };

    const encoded = encodeStateToUrl(waypoints, prefs);
    setMockLocation(encoded);
    const decoded = decodeStateFromUrl();

    expect(decoded).not.toBeNull();
    expect(decoded?.waypoints).toHaveLength(2);
    expect(decoded?.waypoints[0].label).toBe('S-Bahn | U-Bahn Jungfernstieg');
    expect(decoded?.waypoints[1].label).toBe('Café | Bar & Grill');
    expect(decoded?.prefs).toEqual(prefs);
  });

  it('caps decoded waypoints at <= 6', () => {
    const manyPts = Array.from({ length: 12 }, (_, i) =>
      `${(53.5 + i * 0.01).toFixed(4)},${(9.9 + i * 0.01).toFixed(4)}`,
    ).join(';');
    setMockLocation(`https://fahrradam.app/?pts=${manyPts}`);

    const decoded = decodeStateFromUrl();
    expect(decoded).not.toBeNull();
    expect(decoded?.waypoints.length).toBeLessThanOrEqual(6);
  });

  it('returns null when neither pts nor preference params are present, and decodes pref-only URLs', () => {
    setMockLocation('https://fahrradam.app/');
    expect(decodeStateFromUrl()).toBeNull();

    setMockLocation('https://fahrradam.app/?utm_source=test');
    expect(decodeStateFromUrl()).toBeNull();

    setMockLocation('https://fahrradam.app/?cobble=90');
    const prefOnly = decodeStateFromUrl();
    expect(prefOnly).not.toBeNull();
    expect(prefOnly?.waypoints).toEqual([]);
    expect(prefOnly?.prefs).toEqual({
      ...DEFAULT_PREFS,
      travelMode: 'bike',
      cobblestoneAversion: 90,
    });
  });

  it('encodes and decodes travelMode (mode=walk and mode=bike) and supports mode-only URLs', () => {
    const waypoints: Waypoint[] = [
      { id: 'wp-1', lat: 53.5504, lng: 9.9924, label: 'Start' },
      { id: 'wp-2', lat: 53.5528, lng: 9.9325, label: 'End' },
    ];

    const walkUrl = encodeStateToUrl(
      waypoints,
      { ...DEFAULT_PREFS, travelMode: 'walk' },
      'https://fahrradam.app/',
    );
    expect(new URL(walkUrl).searchParams.get('mode')).toBe('walk');
    const decodedWalk = decodeStateFromSearch(new URL(walkUrl).search);
    expect(decodedWalk?.prefs.travelMode).toBe('walk');

    const bikeUrl = encodeStateToUrl(
      waypoints,
      { ...DEFAULT_PREFS, travelMode: 'bike' },
      'https://fahrradam.app/',
    );
    expect(new URL(bikeUrl).searchParams.get('mode')).toBe('bike');
    const decodedBike = decodeStateFromSearch(new URL(bikeUrl).search);
    expect(decodedBike?.prefs.travelMode).toBe('bike');

    // Mode-only URL triggers hasPrefParams
    const modeOnly = decodeStateFromSearch('?mode=walk');
    expect(modeOnly).not.toBeNull();
    expect(modeOnly?.waypoints).toEqual([]);
    expect(modeOnly?.prefs).toEqual({
      ...DEFAULT_PREFS,
      travelMode: 'walk',
    });

    // Unknown mode falls back to 'bike'
    const invalidMode = decodeStateFromSearch('?mode=scooter');
    expect(invalidMode).not.toBeNull();
    expect(invalidMode?.prefs.travelMode).toBe('bike');
  });

  it('never emits NaN when encoding NaN preferences and falls back to DEFAULT_PREFS', () => {
    const encoded = encodeStateToUrl(
      [
        { id: 'wp-1', lat: 53.5504, lng: 9.9924, label: 'Start' },
        { id: 'wp-2', lat: 53.5528, lng: 9.9325, label: 'End' },
      ],
      {
        ...DEFAULT_PREFS,
        cobblestoneAversion: Number.NaN,
        trafficLightAversion: Number.NaN,
      },
      'https://fahrradam.app/',
    );

    expect(encoded).not.toContain('NaN');
    const parsed = new URL(encoded);
    const decoded = decodeStateFromSearch(parsed.search);
    expect(decoded?.prefs.cobblestoneAversion).toBe(DEFAULT_PREFS.cobblestoneAversion);
    expect(decoded?.prefs.trafficLightAversion).toBe(DEFAULT_PREFS.trafficLightAversion);
  });

  it('decodes legacy unencoded percent signs in labels without throwing URIError', () => {
    const decoded = decodeStateFromSearch(
      '?pts=53.5504,9.9924;53.5528,9.9325&labels=100%25%20Smooth|50%25Rough',
    );
    expect(decoded).not.toBeNull();
    expect(decoded?.waypoints[0].label).toBe('100% Smooth');

    // Malformed % sequence after URLSearchParams decoding (e.g. %ZZ passed to decodeURIComponent)
    const legacyDecoded = decodeStateFromSearch(
      '?pts=53.5504,9.9924;53.5528,9.9325&labels=100%25%20Smooth|100%25ZZ%20Raw',
    );
    expect(legacyDecoded).not.toBeNull();
    expect(legacyDecoded?.waypoints[1].label).toBe('100%ZZ Raw');
  });
});
