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

  it('passes timode=3, includes profile:processUnusedTags=1 on fastbike, and caches fastbike baseline across prefs-only changes', async () => {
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
    expect(first.smooth.name).toBe('FahrrAdam Smooth');
    expect(first.smooth.travelMode).toBe('bike');
    expect(first.standard.name).toBe('Standard Bike');
    expect(first.standard.travelMode).toBe('bike');
    expect(second.smooth.profileUsed).toBe('custom_2');
    expect(second.standard.travelMode).toBe('bike');

    const routeGets = requestedUrls.filter((u) => u.includes('format=geojson'));
    expect(routeGets.length).toBeGreaterThanOrEqual(3);
    for (const url of routeGets) {
      expect(new URL(url).searchParams.get('timode')).toBe('3');
    }

    const fastbikeGets = requestedUrls.filter((u) => u.includes('profile=fastbike'));
    expect(fastbikeGets).toHaveLength(1);
    expect(new URL(fastbikeGets[0]).searchParams.get('profile:processUnusedTags')).toBe('1');
  });

  it('deduplicates concurrent profile uploads for identical preferences', async () => {
    let profilePostCount = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === 'POST' && url.includes('/profile')) {
        profilePostCount += 1;
        await new Promise((resolve) => setTimeout(resolve, 15));
        return jsonResponse({ profileid: 'custom_dedup' });
      }
      return jsonResponse(makeSampleGeoJson('3100'));
    });

    vi.stubGlobal('fetch', fetchMock);

    const [a, b] = await Promise.all([
      calculateRouteComparison(WAYPOINTS, DEFAULT_PREFS),
      calculateRouteComparison(WAYPOINTS, { ...DEFAULT_PREFS }),
    ]);

    expect(profilePostCount).toBe(1);
    expect(a.smooth.profileUsed).toBe('custom_dedup');
    expect(b.smooth.profileUsed).toBe('custom_dedup');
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

  it('throws a clear error on non-JSON responses and rejects non-FeatureCollection payloads', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        return new Response('<html><body>502 Bad Gateway</body></html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        });
      }),
    );

    await expect(
      calculateRouteComparison(WAYPOINTS, DEFAULT_PREFS),
    ).rejects.toThrow(/BRouter|JSON|unexpected|invalid/i);

    clearBRouterCaches();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (init?.method === 'POST' && url.includes('/profile')) {
          return jsonResponse({ profileid: 'custom_1' });
        }
        return jsonResponse({ type: 'Point', coordinates: [9.99, 53.55] });
      }),
    );

    await expect(
      calculateRouteComparison(WAYPOINTS, DEFAULT_PREFS),
    ).rejects.toThrow(/unexpected|payload|FeatureCollection/i);
  });

  it('does not retry when aborted with Error or DOMException AbortError', async () => {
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
      throw new DOMException('The operation was aborted.', 'AbortError');
    });

    vi.stubGlobal('fetch', fetchMock);

    await expect(
      calculateRouteComparison(WAYPOINTS, DEFAULT_PREFS),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(uploadCount).toBe(1);
  });

  it('uses hiking-beta baseline with processUnusedTags=1 in walk mode and isolates bike vs walk caches', async () => {
    let profileSeq = 0;
    const requestedUrls: string[] = [];
    const uploadedProfiles: string[] = [];

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      requestedUrls.push(url);

      if (init?.method === 'POST' && url.includes('/profile')) {
        profileSeq += 1;
        uploadedProfiles.push(String(init.body ?? ''));
        return jsonResponse({ profileid: `custom_${profileSeq}` });
      }
      if (url.includes('profile=fastbike')) {
        return jsonResponse(makeSampleGeoJson('3000'));
      }
      if (url.includes('profile=hiking-beta')) {
        return jsonResponse(makeSampleGeoJson('2800'));
      }
      return jsonResponse(makeSampleGeoJson('2950'));
    });

    vi.stubGlobal('fetch', fetchMock);

    const bikeRes = await calculateRouteComparison(WAYPOINTS, {
      ...DEFAULT_PREFS,
      travelMode: 'bike',
    });
    const walkRes = await calculateRouteComparison(WAYPOINTS, {
      ...DEFAULT_PREFS,
      travelMode: 'walk',
    });
    // Second walk call with same waypoints but different slider should reuse hiking-beta baseline
    const walkRes2 = await calculateRouteComparison(WAYPOINTS, {
      ...DEFAULT_PREFS,
      travelMode: 'walk',
      allowSteps: true,
    });

    expect(bikeRes.smooth.name).toBe('FahrrAdam Smooth');
    expect(bikeRes.smooth.travelMode).toBe('bike');
    expect(bikeRes.standard.name).toBe('Standard Bike');
    expect(bikeRes.standard.profileUsed).toBe('fastbike');
    expect(bikeRes.standard.travelMode).toBe('bike');

    expect(walkRes.smooth.name).toBe('FahrrAdam Walk');
    expect(walkRes.smooth.travelMode).toBe('walk');
    expect(walkRes.standard.name).toBe('Standard Walk');
    expect(walkRes.standard.profileUsed).toBe('hiking-beta');
    expect(walkRes.standard.travelMode).toBe('walk');
    expect(walkRes.smooth.profileUsed).not.toBe(bikeRes.smooth.profileUsed);
    expect(walkRes2.smooth.travelMode).toBe('walk');
    expect(walkRes2.standard.profileUsed).toBe('hiking-beta');

    // Verify uploaded BRF bodies match their mode
    expect(uploadedProfiles[0]).toContain('assign validForBikes = true');
    expect(uploadedProfiles[1]).toContain('assign validForFoot = true');

    // Verify fastbike and hiking-beta were each fetched once and both passed profile:processUnusedTags=1
    const fastbikeGets = requestedUrls.filter((u) => u.includes('profile=fastbike'));
    const hikingGets = requestedUrls.filter((u) => u.includes('profile=hiking-beta'));
    expect(fastbikeGets).toHaveLength(1);
    expect(hikingGets).toHaveLength(1);
    expect(new URL(hikingGets[0]).searchParams.get('profile:processUnusedTags')).toBe('1');
  });
});
