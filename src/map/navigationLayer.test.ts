import { describe, expect, it, vi } from 'vitest';
import type maplibregl from 'maplibre-gl';
import type { NavigationMapPose } from '../navigation/types';
import { haversineMeters } from '../routing/routeAnalyzer';
import type { AnalyzedRoute, TurnInstruction } from '../types';
import {
  buildNavigationCameraOptions,
  NavigationMapOverlay,
  shortestBearingDelta,
  sliceCompletedRouteCoordinates,
} from './navigationLayer';

function makePose(overrides: Partial<NavigationMapPose> = {}): NavigationMapPose {
  return {
    position: { lng: 9.9937, lat: 53.5511 },
    rawPosition: { lng: 9.9937, lat: 53.5511 },
    bearingDeg: 42,
    accuracyMeters: 5,
    distanceAlongRouteMeters: 250,
    nextCue: null,
    offRoute: false,
    cameraMode: 'heading-up',
    followCamera: true,
    ...overrides,
  };
}

describe('shortestBearingDelta', () => {
  it('wraps across 0°/360° via the shortest direction', () => {
    expect(shortestBearingDelta(350, 10)).toBe(20);
    expect(shortestBearingDelta(10, 350)).toBe(-20);
    expect(shortestBearingDelta(359.5, 0.5)).toBeCloseTo(1, 6);
    expect(shortestBearingDelta(0.5, 359.5)).toBeCloseTo(-1, 6);
  });

  it('normalizes exact 180° flips into (-180, 180]', () => {
    expect(shortestBearingDelta(0, 180)).toBe(180);
    expect(shortestBearingDelta(180, 0)).toBe(180);
    expect(shortestBearingDelta(90, 270)).toBe(180);
    expect(shortestBearingDelta(0, -180)).toBe(180);
  });

  it('handles identical, negative, multi-turn, and non-finite inputs safely', () => {
    expect(shortestBearingDelta(45, 45)).toBe(0);
    expect(shortestBearingDelta(730, 10)).toBe(0);
    expect(shortestBearingDelta(-10, 10)).toBe(20);
    expect(shortestBearingDelta(0, -179.5)).toBeCloseTo(-179.5, 6);
    expect(shortestBearingDelta(Number.NaN, 90)).toBe(0);
    expect(shortestBearingDelta(90, Number.POSITIVE_INFINITY)).toBe(0);
  });
});

describe('sliceCompletedRouteCoordinates', () => {
  const coords: [number, number, number][] = [
    [9.99, 53.55, 10],
    [10.0, 53.55, 12],
    [10.0, 53.56, 15],
  ];

  const leg1 = haversineMeters(9.99, 53.55, 10.0, 53.55);
  const leg2 = haversineMeters(10.0, 53.55, 10.0, 53.56);
  const totalDist = leg1 + leg2;

  it('returns [] for <= 1m, negative, non-finite, or short/empty coordinate arrays', () => {
    expect(sliceCompletedRouteCoordinates(coords, 0)).toEqual([]);
    expect(sliceCompletedRouteCoordinates(coords, 1)).toEqual([]);
    expect(sliceCompletedRouteCoordinates(coords, -50)).toEqual([]);
    expect(sliceCompletedRouteCoordinates(coords, Number.NaN)).toEqual([]);
    expect(sliceCompletedRouteCoordinates([], 100)).toEqual([]);
    expect(sliceCompletedRouteCoordinates([[9.99, 53.55, 10]], 100)).toEqual([]);
  });

  it('interpolates an accurate midpoint along the first segment', () => {
    const sliced = sliceCompletedRouteCoordinates(coords, leg1 / 2);
    expect(sliced).toHaveLength(2);
    expect(sliced[0]).toEqual([9.99, 53.55]);
    expect(sliced[1][0]).toBeCloseTo(9.995, 6);
    expect(sliced[1][1]).toBeCloseTo(53.55, 6);
  });

  it('preserves intermediate vertices and interpolates accurately on a later segment', () => {
    const sliced = sliceCompletedRouteCoordinates(coords, leg1 + leg2 * 0.25);
    expect(sliced).toHaveLength(3);
    expect(sliced[0]).toEqual([9.99, 53.55]);
    expect(sliced[1]).toEqual([10.0, 53.55]);
    expect(sliced[2][0]).toBeCloseTo(10.0, 6);
    expect(sliced[2][1]).toBeCloseTo(53.5525, 6);
  });

  it('returns the full 2D polyline when distanceAlongRouteMeters >= total distance', () => {
    const atEnd = sliceCompletedRouteCoordinates(coords, totalDist);
    expect(atEnd).toEqual([
      [9.99, 53.55],
      [10.0, 53.55],
      [10.0, 53.56],
    ]);

    const pastEnd = sliceCompletedRouteCoordinates(coords, totalDist + 500);
    expect(pastEnd).toEqual([
      [9.99, 53.55],
      [10.0, 53.55],
      [10.0, 53.56],
    ]);
  });
});

describe('buildNavigationCameraOptions', () => {
  it('builds tilted forward-looking heading-up camera options', () => {
    const pose = makePose({
      position: { lng: 10.01, lat: 53.56 },
      bearingDeg: 135,
      cameraMode: 'heading-up',
    });

    const opts = buildNavigationCameraOptions(pose, 800, false);
    expect(opts).toEqual({
      center: [10.01, 53.56],
      zoom: 17.2,
      bearing: 135,
      pitch: 46,
      padding: { top: 180, bottom: 140, left: 24, right: 24 },
      duration: 450,
    });

    // Smaller viewport scales padding proportionally while keeping top > bottom
    const smallOpts = buildNavigationCameraOptions(pose, 500, false);
    expect(smallOpts.padding).toEqual({ top: 140, bottom: 100, left: 24, right: 24 });
    expect(smallOpts.padding.top).toBeGreaterThan(smallOpts.padding.bottom);
  });

  it('builds flat balanced north-up camera options', () => {
    const pose = makePose({
      position: { lng: 10.01, lat: 53.56 },
      bearingDeg: 225,
      cameraMode: 'north-up',
    });

    const opts = buildNavigationCameraOptions(pose, 800, false);
    expect(opts).toEqual({
      center: [10.01, 53.56],
      zoom: 16.4,
      bearing: 0,
      pitch: 0,
      padding: { top: 130, bottom: 130, left: 24, right: 24 },
      duration: 450,
    });
  });

  it('sets duration to 0 when reducedMotion is enabled', () => {
    const headingUp = buildNavigationCameraOptions(
      makePose({ cameraMode: 'heading-up' }),
      800,
      true,
    );
    const northUp = buildNavigationCameraOptions(
      makePose({ cameraMode: 'north-up' }),
      800,
      true,
    );

    expect(headingUp.duration).toBe(0);
    expect(northUp.duration).toBe(0);
  });
});

describe('NavigationMapOverlay', () => {
  function createMockMap() {
    const sources = new Map<string, { data: GeoJSON.FeatureCollection; setData: ReturnType<typeof vi.fn> }>();
    const layers = new Map<string, unknown>();
    const listeners = new Map<string, Set<() => void>>();
    let moving = false;
    let bearing = 350;

    const map = {
      isStyleLoaded: vi.fn(() => true),
      getSource: vi.fn((id: string) => sources.get(id)),
      addSource: vi.fn((id: string, spec: { data: GeoJSON.FeatureCollection }) => {
        const record = {
          data: spec.data,
          setData: vi.fn((next: GeoJSON.FeatureCollection) => {
            record.data = next;
          }),
        };
        sources.set(id, record);
      }),
      getLayer: vi.fn((id: string) => layers.get(id)),
      addLayer: vi.fn((layer: { id: string }) => {
        layers.set(layer.id, layer);
      }),
      setPaintProperty: vi.fn(),
      getBearing: vi.fn(() => bearing),
      getContainer: vi.fn(() => ({ clientHeight: 800 })),
      isMoving: vi.fn(() => moving),
      easeTo: vi.fn((opts: { duration?: number; bearing?: number }) => {
        if (typeof opts.bearing === 'number') {
          bearing = opts.bearing;
        }
        moving = (opts.duration ?? 0) > 0;
      }),
      on: vi.fn((event: string, fn: () => void) => {
        if (!listeners.has(event)) listeners.set(event, new Set());
        listeners.get(event)!.add(fn);
      }),
      once: vi.fn((event: string, fn: () => void) => {
        const wrapper = () => {
          listeners.get(event)?.delete(wrapper);
          fn();
        };
        if (!listeners.has(event)) listeners.set(event, new Set());
        listeners.get(event)!.add(wrapper);
      }),
      off: vi.fn((event: string, fn: () => void) => {
        listeners.get(event)?.delete(fn);
      }),
    };

    const emit = (event: string) => {
      if (event === 'moveend') moving = false;
      for (const fn of Array.from(listeners.get(event) ?? [])) {
        fn();
      }
    };

    return { map: map as unknown as maplibregl.Map, spy: map, sources, layers, emit };
  }

  it('adds navigation sources & layers idempotently and guards programmatic camera moves', () => {
    const { map, spy, sources, layers, emit } = createMockMap();
    const overlay = new NavigationMapOverlay(map);

    overlay.ensureLayers(false);
    overlay.ensureLayers(false);

    expect(spy.addSource).toHaveBeenCalledTimes(2);
    expect(sources.has('nav-completed-route')).toBe(true);
    expect(sources.has('nav-next-turn')).toBe(true);
    expect(layers.has('nav-completed-route-line')).toBe(true);
    expect(layers.has('nav-next-turn-halo')).toBe(true);
    expect(layers.has('nav-next-turn-ring')).toBe(true);
    expect(layers.has('nav-next-turn-dot')).toBe(true);

    const route = {
      coordinates: [
        [9.99, 53.55, 10],
        [10.0, 53.55, 10],
      ],
    } as AnalyzedRoute;

    const cue: TurnInstruction = {
      index: 1,
      coordIndex: 1,
      lng: 10.0,
      lat: 53.55,
      maneuver: 'turn-right',
      text: 'Turn right',
      distanceFromStartMeters: 660,
      segmentDistanceMeters: 660,
      turnAngleDeg: 90,
      surfaceCategory: 'smooth',
    };

    overlay.setActive(true, route, false, false);
    overlay.updatePose(
      makePose({
        bearingDeg: 10,
        distanceAlongRouteMeters: 300,
        nextCue: cue,
        followCamera: true,
      }),
      false,
    );

    expect(overlay.isProgrammaticCameraMove()).toBe(true);
    expect(spy.easeTo).toHaveBeenCalledWith(
      expect.objectContaining({
        zoom: 17.2,
        pitch: 46,
        bearing: 370, // 350 + shortestBearingDelta(350, 10) = 370 (no backward spin)
        duration: 450,
      }),
    );

    const completedFeatures = sources.get('nav-completed-route')!.data.features;
    expect(completedFeatures).toHaveLength(1);
    const nextTurnFeatures = sources.get('nav-next-turn')!.data.features;
    expect(nextTurnFeatures).toHaveLength(1);

    emit('moveend');
    expect(overlay.isProgrammaticCameraMove()).toBe(false);

    // Turning navigation off clears sources and eases camera flat
    overlay.setActive(false, null, false, true);
    expect(sources.get('nav-completed-route')!.data.features).toHaveLength(0);
    expect(sources.get('nav-next-turn')!.data.features).toHaveLength(0);
    expect(spy.easeTo).toHaveBeenLastCalledWith({
      pitch: 0,
      bearing: 0,
      padding: { top: 0, bottom: 0, left: 0, right: 0 },
      duration: 0,
    });
    expect(overlay.isProgrammaticCameraMove()).toBe(false);

    overlay.destroy();
  });
});
