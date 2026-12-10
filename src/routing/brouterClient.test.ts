import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Waypoint } from '../types';
import { calculateRouteComparison, clearBRouterCaches } from './brouterClient';
import { DEFAULT_PREFS } from './profileBuilder';
import type { BRouterGeoJson } from './routeAnalyzer';

const WAYPOINTS: Waypoint[] = [
  { id: 'wp-start', lng: 9.9518, lat: 53.5759, label: 'Start' },
  { id: 'wp-end', lng: 9.9841, lat: 53.5413, label: 'End' },
];

function makeSampleGeoJson(distance = '3200'): BRouterGeoJson {
  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {
          'track-length': distance,
          'total-time': '640',
          'filtered ascend': '12',
          messages: [
            ['Longitude', 'Latitude', 'Distance', 'WayTags', 'NodeTags', 'Time'],
            [
              '9984100',
              '53541300',
              distance,
              'highway=cycleway surface=asphalt',
              '',
              '640',
            ],
          ],
        },
        geometry: {
          type: 'LineString',
          coordinates: [
            [9.9518, 53.5759, 10],
            [9.9841, 53.5413, 12],
          ],
        },
      },
    ],
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('brouterClient', () => {
  beforeEach(() => {
    clearBRouterCaches();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('rejects when fewer than 2 waypoints are provided', async () => {
    await expect(
      calculateRouteComparison([WAYPOINTS[0]], DEFAULT_PREFS),
    ).rejects.toThrow();
  });

  it('passes timode=3 and caches fastbike baseline across prefs-only changes', async () => {
    let profileSeq = 0;
    const requestedUrls: string[] = [];

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      requestedUrls.push(url);

      if (init?.method === 'POST' && url.includes('/profile')) {
        profileSeq += 1;
        return jsonResponse({ profileid: `custom_${profileSeq}` });
      }
      if (url.includes('profile=fastbike')) {
        return jsonResponse(makeSampleGeoJson('3000'));
      }
      return jsonResponse(makeSampleGeoJson('3250'));
    });

    vi.stubGlobal('fetch', fetchMock);

    const first = await calculateRouteComparison(WAYPOINTS, DEFAULT_PREFS);
    const second = await calculateRouteComparison(WAYPOINTS, {
      ...DEFAULT_PREFS,
      cobblestoneAversion: 40,
    });

    expect(first.smooth.profileUsed).toBe('custom_1');
    expect(second.smooth.profileUsed).toBe('custom_2');

    const routeGets = requestedUrls.filter((u) => u.includes('format=geojson'));
    expect(routeGets.length).toBeGreaterThanOrEqual(3);
    for (const url of routeGets) {
      expect(url).toContain('timode=3');
    }

    const fastbikeGets = requestedUrls.filter((u) => u.includes('profile=fastbike'));
    expect(fastbikeGets).toHaveLength(1);
  });

  it('retries once on evicted profile error and updates smooth.profileUsed to freshId', async () => {
    let uploadCount = 0;
    let customGetCount = 0;

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === 'POST' && url.includes('/profile')) {
        uploadCount += 1;
        return jsonResponse({
          profileid: uploadCount === 1 ? 'custom_stale' : 'custom_fresh',
        });
      }
      if (url.includes('profile=fastbike')) {
        return jsonResponse(makeSampleGeoJson('3000'));
      }
      customGetCount += 1;
      if (customGetCount === 1 && url.includes('profile=custom_stale')) {
        return new Response('unknown profile custom_stale', { status: 500 });
      }
      return jsonResponse(makeSampleGeoJson('3300'));
    });

    vi.stubGlobal('fetch', fetchMock);

    const result = await calculateRouteComparison(WAYPOINTS, DEFAULT_PREFS);
    expect(uploadCount).toBe(2);
    expect(result.smooth.profileUsed).toBe('custom_fresh');
    expect(result.standard.profileUsed).toBe('fastbike');
  });

  it('throws a clear error on non-JSON responses', async () => {
    const fetchMock = vi.fn(async () => {
      return new Response('<html><body>502 Bad Gateway</body></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html' },
      });
    });

    vi.stubGlobal('fetch', fetchMock);

    await expect(
      calculateRouteComparison(WAYPOINTS, DEFAULT_PREFS),
    ).rejects.toThrow(/BRouter|JSON|unexpected|invalid/i);
  });

  it('does not retry when aborted with AbortError', async () => {
    let uploadCount = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === 'POST' && url.includes('/profile')) {
        uploadCount += 1;
        return jsonResponse({ profileid: 'custom_1' });
      }
      if (url.includes('profile=fastbike')) {
        return jsonResponse(makeSampleGeoJson('3000'));
      }
      const abortErr = new Error('The operation was aborted.');
      abortErr.name = 'AbortError';
      throw abortErr;
    });

    vi.stubGlobal('fetch', fetchMock);

    await expect(
      calculateRouteComparison(WAYPOINTS, DEFAULT_PREFS),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(uploadCount).toBe(1);
  });
});
