import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AnalyzedRoute, RouteComparison } from '../types';
import { computeSmoothnessScore, haversineMeters } from './routeAnalyzer';
import {
  clearProximitySignalCache,
  enrichRouteComparisonWithProximitySignals,
  fetchNearbyOsmTrafficSignals,
  mergeProximitySignalsIntoRoute,
  pointToPolylineDistanceAndProgress,
  type OsmSignalNode,
} from './trafficSignalEnricher';

const METERS_PER_DEG_LAT = (6_371_000 * Math.PI) / 180;

function offsetNorthLat(lat: number, meters: number): number {
  return lat + meters / METERS_PER_DEG_LAT;
}

function makeMockRoute(overrides: Partial<AnalyzedRoute> = {}): AnalyzedRoute {
  const coordinates: [number, number, number][] = overrides.coordinates ?? [
    [9.99, 53.55, 10],
    [9.995, 53.55, 10],
    [10.0, 53.55, 10],
  ];
  const distanceMeters = overrides.distanceMeters ?? 662;
  const surfaceStats = overrides.surfaceStats ?? {
    smooth: distanceMeters,
    paving_stones: 0,
    cobblestone: 0,
    unpaved: 0,
    unknown: 0,
  };
  const trafficLightJunctions = overrides.trafficLightJunctions ?? [];
  return {
    id: 'smooth',
    name: 'FahrrAdam Smooth',
    distanceMeters,
    durationSeconds: 140,
    ascendMeters: 0,
    descendMeters: 0,
    elevationStats: {
      ascendMeters: 0,
      descendMeters: 0,
      minElevationMeters: 10,
      maxElevationMeters: 10,
      maxGradePercent: 0,
      minGradePercent: 0,
    },
    elevationProfile: [],
    turnInstructions: [],
    knownSurfaceFraction: 1,
    coordinates,
    segments: [],
    surfaceStats,
    roughMeters: 0,
    stoneAndPaverMeters: 0,
    trafficLightJunctions,
    rawTrafficLightNodes: trafficLightJunctions.length,
    smoothnessScore: computeSmoothnessScore(
      surfaceStats,
      distanceMeters,
      trafficLightJunctions.length,
    ),
    profileUsed: 'custom_smooth',
    ...overrides,
  };
}

describe('pointToPolylineDistanceAndProgress', () => {
  it('computes accurate perpendicular distance, snapped point, and progress along an east-west cycleway at Hamburg latitude', () => {
    const polyline: [number, number, number][] = [
      [9.99, 53.55, 10],
      [10.0, 53.55, 10],
    ];
    // Point directly north of the midpoint by 14 meters
    const targetLng = 9.995;
    const targetLat = offsetNorthLat(53.55, 14);

    const res = pointToPolylineDistanceAndProgress(targetLng, targetLat, polyline);
    expect(res.distanceMeters).toBeCloseTo(14, 1);
    expect(res.snappedLng).toBeCloseTo(9.995, 6);
    expect(res.snappedLat).toBeCloseTo(53.55, 6);

    const halfLength = haversineMeters(9.99, 53.55, 9.995, 53.55);
    expect(res.distanceAlongRouteMeters).toBeCloseTo(halfLength, 0);
  });

  it('clamps projection to segment endpoints and accumulates distance across multiple segments', () => {
    const polyline: [number, number][] = [
      [9.99, 53.55],
      [9.993, 53.55],
      [9.993, 53.552],
    ];
    const seg1Len = haversineMeters(9.99, 53.55, 9.993, 53.55);

    // Point just east of the middle of the second (northbound) segment
    const res = pointToPolylineDistanceAndProgress(9.99315, 53.551, polyline);
    expect(res.snappedLng).toBeCloseTo(9.993, 5);
    expect(res.snappedLat).toBeCloseTo(53.551, 5);
    expect(res.distanceMeters).toBeCloseTo(
      haversineMeters(9.993, 53.551, 9.99315, 53.551),
      0,
    );
    expect(res.distanceAlongRouteMeters).toBeCloseTo(
      seg1Len + haversineMeters(9.993, 53.55, 9.993, 53.551),
      0,
    );

    // Point before the start of the route clamps to vertex 0
    const beforeStart = pointToPolylineDistanceAndProgress(9.989, 53.55, polyline);
    expect(beforeStart.snappedLng).toBe(9.99);
    expect(beforeStart.snappedLat).toBe(53.55);
    expect(beforeStart.distanceAlongRouteMeters).toBe(0);
  });
});

describe('mergeProximitySignalsIntoRoute', () => {
  it('catches a traffic light 14m away on an adjacent main carriageway parallel to a cycleway', () => {
    const route = makeMockRoute();
    const osmSignals: OsmSignalNode[] = [
      {
        id: 101,
        lng: 9.995,
        lat: offsetNorthLat(53.55, 14),
        tags: { highway: 'traffic_signals' },
      },
    ];

    const enriched = mergeProximitySignalsIntoRoute(route, osmSignals);

    expect(enriched.proximitySignalsStatus).toBe('enriched');
    expect(enriched.proximitySignalsAdded).toBe(1);
    expect(enriched.trafficLightJunctions).toHaveLength(1);
    expect(enriched.trafficLightJunctions[0].source).toBe('proximity');
    expect(enriched.trafficLightJunctions[0].offsetMeters).toBe(14);
    expect(enriched.trafficLightJunctions[0].tags).toContain('highway=traffic_signals');
    expect(enriched.trafficLightJunctions[0].distanceFromStartMeters).toBeGreaterThan(250);
    expect(enriched.smoothnessScore).toBe(
      computeSmoothnessScore(enriched.surfaceStats, enriched.distanceMeters, 1),
    );
    expect(enriched.smoothnessScore).toBeLessThan(route.smoothnessScore);
  });

  it('deduplicates when a BRouter route signal and an Overpass signal are at the same intersection (within 35m)', () => {
    const existingRoute = makeMockRoute({
      trafficLightJunctions: [
        {
          id: 'sig-0',
          lng: 9.995,
          lat: 53.55,
          nodeCount: 1,
          distanceFromStartMeters: 331,
          tags: 'highway=crossing crossing=traffic_signals',
          source: 'route',
        },
      ],
    });

    const osmSignals: OsmSignalNode[] = [
      {
        id: 201,
        lng: 9.995,
        lat: offsetNorthLat(53.55, 16), // 16m away -> within 24m proximity & 35m cluster radius
        tags: { highway: 'traffic_signals' },
      },
    ];

    const enriched = mergeProximitySignalsIntoRoute(existingRoute, osmSignals);

    expect(enriched.trafficLightJunctions).toHaveLength(1);
    expect(enriched.proximitySignalsAdded).toBe(0);
    expect(enriched.trafficLightJunctions[0].source).toBe('route');
    expect(enriched.trafficLightJunctions[0].offsetMeters).toBeUndefined();
    expect(enriched.trafficLightJunctions[0].nodeCount).toBe(2);
    expect(enriched.smoothnessScore).toBe(existingRoute.smoothnessScore);
  });

  it('catches traffic lights up to 30m away on wide multi-lane arterials and ignores distant side-street signals (> 30m)', () => {
    const route = makeMockRoute();
    const osmSignals: OsmSignalNode[] = [
      {
        id: 300,
        lng: 9.994,
        lat: offsetNorthLat(53.55, 27), // 27m away -> wide multi-lane intersection, caught within 30m
        tags: { traffic_signals: 'signal' },
      },
      {
        id: 301,
        lng: 9.995,
        lat: offsetNorthLat(53.55, 42), // 42m away -> outside default 30m radius
        tags: { highway: 'traffic_signals' },
      },
      {
        id: 302,
        lng: 9.997,
        lat: offsetNorthLat(53.55, -36), // 36m south -> outside default 30m radius
        tags: { 'crossing:signals': 'yes' },
      },
    ];

    const enriched = mergeProximitySignalsIntoRoute(route, osmSignals);
    expect(enriched.trafficLightJunctions).toHaveLength(1);
    expect(enriched.trafficLightJunctions[0].offsetMeters).toBe(27);
    expect(enriched.proximitySignalsAdded).toBe(1);
    expect(enriched.proximitySignalsStatus).toBe('enriched');
  });

  it('returns merged junctions sorted ascending by distanceFromStartMeters even with out-of-order proximity signals', () => {
    const route = makeMockRoute({
      coordinates: [
        [9.99, 53.55, 10],
        [9.995, 53.55, 10],
        [10.0, 53.55, 10],
      ],
      trafficLightJunctions: [
        {
          id: 'sig-0',
          lng: 9.996,
          lat: 53.55,
          nodeCount: 1,
          distanceFromStartMeters: 397,
          tags: 'highway=traffic_signals',
          source: 'route',
        },
      ],
    });

    const osmSignals: OsmSignalNode[] = [
      {
        id: 401,
        lng: 9.999,
        lat: offsetNorthLat(53.55, 12), // near end (~595m)
        tags: { highway: 'traffic_signals' },
      },
      {
        id: 402,
        lng: 9.992,
        lat: offsetNorthLat(53.55, 10), // near start (~132m)
        tags: { highway: 'traffic_signals' },
      },
    ];

    const enriched = mergeProximitySignalsIntoRoute(route, osmSignals);
    expect(enriched.trafficLightJunctions).toHaveLength(3);
    const distances = enriched.trafficLightJunctions.map((j) => j.distanceFromStartMeters);
    expect(distances[0]).toBeLessThan(distances[1]);
    expect(distances[1]).toBeLessThan(distances[2]);
    expect(enriched.trafficLightJunctions.map((j) => j.id)).toEqual([
      'sig-0',
      'sig-1',
      'sig-2',
    ]);
    expect(enriched.trafficLightJunctions.map((j) => j.source)).toEqual([
      'proximity',
      'route',
      'proximity',
    ]);
  });

  it('ignores mid-block perpendicular street-crossing signals on adjacent carriageways when riding alongside', () => {
    const route = makeMockRoute();
    const osmSignals: OsmSignalNode[] = [
      {
        id: 451,
        lng: 9.994,
        lat: offsetNorthLat(53.55, 10), // 10m away mid-block crosswalk
        tags: { highway: 'crossing', crossing: 'traffic_signals' },
      },
      {
        id: 452,
        lng: 9.996,
        lat: offsetNorthLat(53.55, 12), // 12m away crossing:signals
        tags: { 'crossing:signals': 'yes' },
      },
      {
        id: 453,
        lng: 9.997,
        lat: offsetNorthLat(53.55, 11), // 11m away pedestrian crossing signal
        tags: { traffic_signals: 'pedestrian_crossing' },
      },
    ];

    const enriched = mergeProximitySignalsIntoRoute(route, osmSignals);
    expect(enriched.trafficLightJunctions).toHaveLength(0);
    expect(enriched.proximitySignalsAdded).toBe(0);
  });
});

describe('Overpass fetching, caching, failover, and graceful degradation', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    clearProximitySignalCache();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('caches Overpass responses by rounded bbox grid across repeated calls', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        elements: [
          {
            type: 'node',
            id: 501,
            lon: 9.995,
            lat: offsetNorthLat(53.55, 12),
            tags: { highway: 'traffic_signals' },
          },
        ],
      }),
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const route = makeMockRoute();
    const first = await fetchNearbyOsmTrafficSignals([route]);
    const second = await fetchNearbyOsmTrafficSignals([route]);

    expect(first).toHaveLength(1);
    expect(second).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    clearProximitySignalCache();
    await fetchNearbyOsmTrafficSignals([route]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('fails over to the secondary Overpass mirror when the primary mirror fails', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 503,
        json: async () => ({}),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          elements: [
            {
              type: 'node',
              id: 601,
              lon: 9.995,
              lat: offsetNorthLat(53.55, 10),
              tags: { 'crossing:signals': 'dedicated' },
            },
          ],
        }),
      });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const route = makeMockRoute();
    const signals = await fetchNearbyOsmTrafficSignals([route]);

    expect(signals).toHaveLength(1);
    expect(signals[0].id).toBe(601);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[0][0])).toContain('overpass-api.de');
    expect(String(fetchMock.mock.calls[1][0])).toContain('overpass.kumi.systems');
  });

  it('fails over cleanly when Overpass returns HTTP 200 with non-JSON XML error text', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () =>
          '<?xml version="1.0" encoding="UTF-8"?><osm><remark>runtime error: Query timed out</remark></osm>',
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            elements: [
              {
                type: 'node',
                id: 602,
                lon: 9.995,
                lat: offsetNorthLat(53.55, 11),
                tags: { highway: 'traffic_signals' },
              },
            ],
          }),
      });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const route = makeMockRoute();
    const signals = await fetchNearbyOsmTrafficSignals([route]);

    expect(signals).toHaveLength(1);
    expect(signals[0].id).toBe(602);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('skips Overpass gracefully for huge bounding boxes (> 0.6 deg span)', async () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const longRoute = makeMockRoute({
      coordinates: [
        [9.9, 53.5, 10],
        [10.8, 53.5, 10], // 0.9 deg span
      ],
    });

    const signals = await fetchNearbyOsmTrafficSignals([longRoute]);
    expect(signals).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();

    const comparison: RouteComparison = {
      smooth: longRoute,
      standard: { ...longRoute, id: 'standard', name: 'Standard Bike' },
    };
    const enriched = await enrichRouteComparisonWithProximitySignals(comparison);
    expect(enriched.smooth.proximitySignalsStatus).toBe('unavailable');
    expect(enriched.standard.proximitySignalsStatus).toBe('unavailable');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('enriches both smooth and standard routes in a single Overpass fetch and degrades gracefully on network failure', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        elements: [
          {
            type: 'node',
            id: 701,
            lon: 9.995,
            lat: offsetNorthLat(53.55, 15),
            tags: { highway: 'traffic_signals' },
          },
        ],
      }),
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const comparison: RouteComparison = {
      smooth: makeMockRoute({ id: 'smooth' }),
      standard: makeMockRoute({ id: 'standard', name: 'Standard Bike' }),
    };

    const enriched = await enrichRouteComparisonWithProximitySignals(comparison);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(enriched.smooth.proximitySignalsStatus).toBe('enriched');
    expect(enriched.smooth.proximitySignalsAdded).toBe(1);
    expect(enriched.standard.proximitySignalsStatus).toBe('enriched');
    expect(enriched.standard.proximitySignalsAdded).toBe(1);

    // Now simulate total network outage
    clearProximitySignalCache();
    globalThis.fetch = vi
      .fn()
      .mockRejectedValue(new Error('Network offline')) as unknown as typeof fetch;

    const degraded = await enrichRouteComparisonWithProximitySignals(comparison);
    expect(degraded.smooth.proximitySignalsStatus).toBe('unavailable');
    expect(degraded.smooth.proximitySignalsAdded).toBe(0);
    expect(degraded.standard.proximitySignalsStatus).toBe('unavailable');
    expect(degraded.standard.proximitySignalsAdded).toBe(0);
  });

  it('respects AbortSignal and rethrows abort errors', async () => {
    const controller = new AbortController();
    controller.abort();

    const comparison: RouteComparison = {
      smooth: makeMockRoute({ id: 'smooth' }),
      standard: makeMockRoute({ id: 'standard', name: 'Standard Bike' }),
    };

    await expect(
      enrichRouteComparisonWithProximitySignals(comparison, controller.signal),
    ).rejects.toThrow(/aborted/i);
  });
});
