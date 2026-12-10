import { afterEach, describe, expect, it, vi } from 'vitest';
import { haversineMeters } from '../routing/routeAnalyzer';
import type {
  AnalyzedRoute,
  AnalyzedSegment,
  SurfaceCategory,
  TrafficSignalCluster,
  TravelMode,
  TurnInstruction,
} from '../types';
import {
  buildCumulativeDistances,
  computeBearingDeg,
  interpolatePointAtDistance,
  NavigationEngine,
  normalizeTurnCues,
} from './navigationEngine';
import {
  BASE_CYCLING_SPEED_MPS,
  BASE_WALKING_SPEED_MPS,
  RouteSimulator,
} from './routeSimulator';
import type { NavigationSnapshot } from './types';
import {
  formatSpokenDistance,
  triggerHaptic,
  VoiceAnnouncementScheduler,
  VoiceGuide,
  WakeLockManager,
} from './voiceGuide';

// Helper: offset a point in Berlin (52.52, 13.405) by east/north meters
const ORIGIN = { lng: 13.405, lat: 52.52 };
const METERS_PER_DEG_LAT = 111_320;
const METERS_PER_DEG_LNG =
  METERS_PER_DEG_LAT * Math.cos((ORIGIN.lat * Math.PI) / 180);

function pointMeters(eastM: number, northM: number): [number, number, number] {
  return [
    ORIGIN.lng + eastM / METERS_PER_DEG_LNG,
    ORIGIN.lat + northM / METERS_PER_DEG_LAT,
    35,
  ];
}

function makeSegment(
  startDist: number,
  endDist: number,
  category: SurfaceCategory,
  coords: [number, number][] = [
    [ORIGIN.lng, ORIGIN.lat],
    [ORIGIN.lng + 0.001, ORIGIN.lat],
  ],
): AnalyzedSegment {
  return {
    coordinates: coords,
    distanceMeters: Math.max(0, endDist - startDist),
    startDistanceMeters: startDist,
    endDistanceMeters: endDist,
    timeSeconds: Math.max(1, (endDist - startDist) / 5),
    avgGradePercent: 0,
    category,
    isRoughSmoothness: category === 'cobblestone',
    surfaceTag: category === 'smooth' ? 'asphalt' : category,
    cyclewaySurfaceTag: null,
    smoothnessTag: null,
    highwayTag: 'residential',
    rawWayTags: '',
  };
}

function makeRoute(overrides: {
  coordinates: [number, number, number][];
  segments?: AnalyzedSegment[];
  turnInstructions?: TurnInstruction[];
  trafficLightJunctions?: TrafficSignalCluster[];
  durationSeconds?: number;
  distanceMeters?: number;
  travelMode?: TravelMode;
}): AnalyzedRoute {
  const cum = buildCumulativeDistances(overrides.coordinates);
  const totalDist =
    overrides.distanceMeters ?? (cum[cum.length - 1] || 0);
  const segments =
    overrides.segments ?? [makeSegment(0, totalDist, 'smooth')];

  return {
    id: 'smooth',
    name: 'Smooth Route',
    distanceMeters: totalDist,
    durationSeconds: overrides.durationSeconds ?? totalDist / 5,
    ascendMeters: 0,
    descendMeters: 0,
    elevationStats: {
      ascendMeters: 0,
      descendMeters: 0,
      minElevationMeters: 35,
      maxElevationMeters: 35,
      maxGradePercent: 0,
      minGradePercent: 0,
    },
    elevationProfile: [],
    turnInstructions: overrides.turnInstructions ?? [],
    knownSurfaceFraction: 1,
    coordinates: overrides.coordinates,
    segments,
    surfaceStats: {
      smooth: totalDist,
      paving_stones: 0,
      cobblestone: 0,
      unpaved: 0,
      unknown: 0,
    },
    roughMeters: 0,
    stoneAndPaverMeters: 0,
    trafficLightJunctions: overrides.trafficLightJunctions ?? [],
    rawTrafficLightNodes: (overrides.trafficLightJunctions ?? []).length,
    smoothnessScore: 95,
    profileUsed: 'trekking',
    travelMode: overrides.travelMode,
  };
}

describe('computeBearingDeg', () => {
  it('computes cardinal bearings accurately (N, E, S, W)', () => {
    const north = pointMeters(0, 500);
    const east = pointMeters(500, 0);
    const south = pointMeters(0, -500);
    const west = pointMeters(-500, 0);

    expect(
      computeBearingDeg(ORIGIN, { lng: north[0], lat: north[1] }),
    ).toBeCloseTo(0, 1);
    expect(
      computeBearingDeg(ORIGIN, { lng: east[0], lat: east[1] }),
    ).toBeCloseTo(90, 1);
    expect(
      computeBearingDeg(ORIGIN, { lng: south[0], lat: south[1] }),
    ).toBeCloseTo(180, 1);
    expect(
      computeBearingDeg(ORIGIN, { lng: west[0], lat: west[1] }),
    ).toBeCloseTo(270, 1);
  });

  it('returns 0 for identical points', () => {
    expect(computeBearingDeg(ORIGIN, ORIGIN)).toBe(0);
  });
});

describe('interpolatePointAtDistance', () => {
  it('interpolates coordinates and bearings along a multi-segment route', () => {
    const coords = [
      pointMeters(0, 0),
      pointMeters(0, 400), // North leg
      pointMeters(400, 400), // East leg
    ];
    const cum = buildCumulativeDistances(coords);

    const start = interpolatePointAtDistance(coords, cum, 0);
    expect(start.coordIndex).toBe(0);
    expect(start.bearingDeg).toBeCloseTo(0, 1);

    const midNorth = interpolatePointAtDistance(coords, cum, 200);
    expect(midNorth.bearingDeg).toBeCloseTo(0, 1);
    expect(
      haversineMeters(
        midNorth.lngLat.lng,
        midNorth.lngLat.lat,
        pointMeters(0, 200)[0],
        pointMeters(0, 200)[1],
      ),
    ).toBeLessThan(1.5);

    const midEast = interpolatePointAtDistance(coords, cum, cum[1] + 200);
    expect(midEast.bearingDeg).toBeCloseTo(90, 1);
    expect(
      haversineMeters(
        midEast.lngLat.lng,
        midEast.lngLat.lat,
        pointMeters(200, 400)[0],
        pointMeters(200, 400)[1],
      ),
    ).toBeLessThan(1.5);

    const end = interpolatePointAtDistance(coords, cum, 99999);
    expect(end.coordIndex).toBe(2);
    expect(end.bearingDeg).toBeCloseTo(90, 1);
  });
});

describe('normalizeTurnCues', () => {
  it('sorts cues, preserves immutability, and appends a final arrive cue', () => {
    const coords = [
      pointMeters(0, 0),
      pointMeters(0, 300),
      pointMeters(300, 300),
      pointMeters(300, 600),
    ];
    const cum = buildCumulativeDistances(coords);
    const total = cum[cum.length - 1];

    const unsortedCues: TurnInstruction[] = [
      {
        index: 1,
        coordIndex: 2,
        lng: coords[2][0],
        lat: coords[2][1],
        maneuver: 'turn-left',
        text: 'Turn left',
        distanceFromStartMeters: cum[2],
        segmentDistanceMeters: 0,
        turnAngleDeg: -90,
        surfaceCategory: 'smooth',
      },
      {
        index: 0,
        coordIndex: 1,
        lng: coords[1][0],
        lat: coords[1][1],
        maneuver: 'turn-right',
        text: 'Turn right',
        distanceFromStartMeters: cum[1],
        segmentDistanceMeters: 0,
        turnAngleDeg: 90,
        surfaceCategory: 'smooth',
      },
    ];

    const route = makeRoute({
      coordinates: coords,
      turnInstructions: unsortedCues,
    });

    const normalized = normalizeTurnCues(route);
    // Original array is untouched
    expect(unsortedCues[0].maneuver).toBe('turn-left');

    expect(normalized).toHaveLength(3);
    expect(normalized[0].maneuver).toBe('turn-right');
    expect(normalized[1].maneuver).toBe('turn-left');
    expect(normalized[2].maneuver).toBe('arrive');
    expect(normalized[2].text).toBe('Arrive at destination');
    expect(normalized[2].distanceFromStartMeters).toBeCloseTo(total, 1);
    expect(normalized[2].lng).toBeCloseTo(coords[3][0], 6);
    expect(normalized[2].lat).toBeCloseTo(coords[3][1], 6);
    expect(normalized.map((c) => c.index)).toEqual([0, 1, 2]);
  });

  it('generates start continue and final arrive cues when turnInstructions is empty', () => {
    const coords = [pointMeters(0, 0), pointMeters(500, 0)];
    const route = makeRoute({ coordinates: coords, turnInstructions: [] });

    const normalized = normalizeTurnCues(route);
    expect(normalized).toHaveLength(2);
    expect(normalized[0].maneuver).toBe('continue');
    expect(normalized[0].text).toBe('Follow route');
    expect(normalized[0].distanceFromStartMeters).toBe(0);
    expect(normalized[1].maneuver).toBe('arrive');
    expect(normalized[1].text).toBe('Arrive at destination');
    expect(normalized[1].distanceFromStartMeters).toBeGreaterThan(490);
  });
});

describe('NavigationEngine', () => {
  it('snaps to route, computes cross-track error, heading, speed, and cue progression', () => {
    const coords = [
      pointMeters(0, 0),
      pointMeters(0, 500),
      pointMeters(500, 500),
    ];
    const cum = buildCumulativeDistances(coords);

    const route = makeRoute({
      coordinates: coords,
      durationSeconds: 200,
      turnInstructions: [
        {
          index: 0,
          coordIndex: 1,
          lng: coords[1][0],
          lat: coords[1][1],
          maneuver: 'turn-right',
          text: 'Turn right',
          distanceFromStartMeters: cum[1],
          segmentDistanceMeters: 500,
          turnAngleDeg: 90,
          surfaceCategory: 'smooth',
        },
      ],
    });

    const engine = new NavigationEngine(route);
    const initial = engine.getInitialSnapshot();
    expect(initial.distanceAlongRouteMeters).toBe(0);
    expect(initial.currentCue.maneuver).toBe('turn-right');
    expect(initial.followingCue?.maneuver).toBe('arrive');

    // Rider at 200m North, 15m East of the North-going segment, moving at 5 m/s
    const p1 = pointMeters(15, 200);
    const s1 = engine.updatePosition({
      lng: p1[0],
      lat: p1[1],
      headingDeg: 12,
      speedMps: 5.0,
      accuracyMeters: 6,
      timestampMs: 1_000_000,
    });

    expect(s1.distanceAlongRouteMeters).toBeCloseTo(200, 0);
    expect(s1.crossTrackErrorMeters).toBeGreaterThan(14);
    expect(s1.crossTrackErrorMeters).toBeLessThan(16);
    expect(s1.offRoute).toBe(false);
    expect(s1.routeBearingDeg).toBeCloseTo(0, 1);
    expect(s1.headingDeg).toBeCloseTo(12, 1); // live heading used since speed >= 1.0 m/s
    expect(s1.speedKmh).toBe(18);
    expect(s1.currentCueIndex).toBe(0);
    expect(s1.currentCue.maneuver).toBe('turn-right');
    expect(s1.distanceToNextTurnMeters).toBeCloseTo(cum[1] - 200, 0);
    expect(s1.followingCue?.maneuver).toBe('arrive');

    // Stationary rider: falls back to route bearing instead of noisy GPS heading
    const sSlow = engine.updatePosition({
      lng: p1[0],
      lat: p1[1],
      headingDeg: 245,
      speedMps: 0.4,
      timestampMs: 1_001_000,
    });
    expect(sSlow.headingDeg).toBeCloseTo(sSlow.routeBearingDeg, 1);

    // Advance past the turn (into the East leg at 600m total)
    const p2 = pointMeters(100, 500);
    const s2 = engine.updatePosition({
      lng: p2[0],
      lat: p2[1],
      speedMps: 5.0,
      timestampMs: 1_080_000,
    });
    expect(s2.distanceAlongRouteMeters).toBeCloseTo(cum[1] + 100, 0);
    expect(s2.routeBearingDeg).toBeCloseTo(90, 1);
    expect(s2.currentCue.maneuver).toBe('arrive');
    expect(s2.followingCue).toBeNull();
    expect(s2.distanceToFollowingTurnMeters).toBeNull();
  });

  it('maintains monotonic forward progress across a self-crossing loop route', () => {
    // Figure-8 / self-crossing route intersecting at (200, 200):
    // Leg 1: (0, 200) -> (400, 200) [dist 0..400, passes (200,200) at 200m]
    // Leg 2: (400, 200) -> (400, 400) -> (200, 400) [dist 400..800]
    // Leg 3: (200, 400) -> (200, 0) [dist 800..1200, passes (200,200) at 1000m]
    const coords = [
      pointMeters(0, 200),
      pointMeters(400, 200),
      pointMeters(400, 400),
      pointMeters(200, 400),
      pointMeters(200, 0),
    ];
    const engine = new NavigationEngine(makeRoute({ coordinates: coords }));

    // Riding along Leg 1 approaching the crossing at (200, 200)
    const s1 = engine.updatePosition({
      lng: pointMeters(120, 200)[0],
      lat: pointMeters(120, 200)[1],
    });
    expect(s1.distanceAlongRouteMeters).toBeCloseTo(120, 0);

    // At the intersection (200, 205), slightly closer to Leg 3 (distance 0m vs 5m to Leg 1),
    // continuity bias MUST keep progress on Leg 1 (~200m), NOT jump to ~995m!
    const crossing = pointMeters(200, 205);
    const sCross1 = engine.updatePosition({
      lng: crossing[0],
      lat: crossing[1],
    });
    expect(sCross1.distanceAlongRouteMeters).toBeGreaterThan(180);
    expect(sCross1.distanceAlongRouteMeters).toBeLessThan(230);

    // Continue along Leg 1 -> Leg 2 -> Leg 3
    for (const [e, n] of [
      [350, 200],
      [400, 320],
      [280, 400],
      [200, 320],
    ]) {
      const pt = pointMeters(e, n);
      engine.updatePosition({ lng: pt[0], lat: pt[1] });
    }

    // Now crossing (205, 200) on Leg 3 (slightly closer to Leg 1), must stay on Leg 3 (~1000m)!
    const crossing2 = pointMeters(205, 200);
    const sCross2 = engine.updatePosition({
      lng: crossing2[0],
      lat: crossing2[1],
    });
    expect(sCross2.distanceAlongRouteMeters).toBeGreaterThan(970);
    expect(sCross2.distanceAlongRouteMeters).toBeLessThan(1030);
  });

  it('merges consecutive rough surface segments and prioritizes cobblestone/unpaved over paving_stones', () => {
    const coords = [pointMeters(0, 0), pointMeters(1000, 0)];
    const segments = [
      makeSegment(0, 150, 'smooth'),
      makeSegment(150, 200, 'paving_stones'),
      makeSegment(200, 280, 'cobblestone'),
      makeSegment(280, 360, 'cobblestone'),
      makeSegment(360, 600, 'smooth'),
      makeSegment(600, 680, 'unpaved'),
      makeSegment(680, 740, 'unpaved'),
      makeSegment(740, 1000, 'smooth'),
    ];
    const engine = new NavigationEngine(
      makeRoute({ coordinates: coords, segments }),
    );

    // At 100m: paving_stones at +50m AND cobblestone at +100m (both within 250m)
    // Must prioritize cobblestone and merge [200..280] + [280..360] = 160m length!
    const snap1 = engine.getSnapshotAtDistance(100);
    expect(snap1.currentSurface).toBe('smooth');
    expect(snap1.upcomingSurfaceAlert).not.toBeNull();
    expect(snap1.upcomingSurfaceAlert?.category).toBe('cobblestone');
    expect(snap1.upcomingSurfaceAlert?.distanceMeters).toBeCloseTo(100, 1);
    expect(snap1.upcomingSurfaceAlert?.lengthMeters).toBeCloseTo(160, 1);

    // At 220m (already on cobblestone [200..360]), should not re-alert on the contiguous [280..360] cobble segment
    const snapOnCobble = engine.getSnapshotAtDistance(220);
    expect(snapOnCobble.currentSurface).toBe('cobblestone');
    expect(snapOnCobble.upcomingSurfaceAlert).toBeNull();

    // At 450m: unpaved starts at 600m (+150m), merged length [600..740] = 140m
    const snapUnpaved = engine.getSnapshotAtDistance(450);
    expect(snapUnpaved.upcomingSurfaceAlert?.category).toBe('unpaved');
    expect(snapUnpaved.upcomingSurfaceAlert?.distanceMeters).toBeCloseTo(
      150,
      1,
    );
    expect(snapUnpaved.upcomingSurfaceAlert?.lengthMeters).toBeCloseTo(140, 1);

    // At 300m: unpaved is 300m away (>250m lookahead) -> null
    const snapTooFar = engine.getSnapshotAtDistance(300);
    expect(snapTooFar.upcomingSurfaceAlert).toBeNull();

    // When only paving_stones is within 250m, it IS reported
    const pavingOnlyRoute = makeRoute({
      coordinates: coords,
      segments: [
        makeSegment(0, 200, 'smooth'),
        makeSegment(200, 250, 'paving_stones'),
        makeSegment(250, 310, 'paving_stones'),
        makeSegment(310, 1000, 'smooth'),
      ],
    });
    const pavingEngine = new NavigationEngine(pavingOnlyRoute);
    const snapPaving = pavingEngine.getSnapshotAtDistance(120);
    expect(snapPaving.upcomingSurfaceAlert?.category).toBe('paving_stones');
    expect(snapPaving.upcomingSurfaceAlert?.distanceMeters).toBeCloseTo(80, 1);
    expect(snapPaving.upcomingSurfaceAlert?.lengthMeters).toBeCloseTo(110, 1);
  });

  it('reports upcoming traffic light distance within bike lookahead (0, 180]m and tracks remainingTrafficLightsCount', () => {
    const coords = [pointMeters(0, 0), pointMeters(1000, 0)];
    const junctions: TrafficSignalCluster[] = [
      {
        id: 'sig-0',
        lng: pointMeters(250, 0)[0],
        lat: pointMeters(250, 0)[1],
        nodeCount: 2,
        distanceFromStartMeters: 250,
        tags: 'highway=traffic_signals',
      },
      {
        id: 'sig-1',
        lng: pointMeters(700, 0)[0],
        lat: pointMeters(700, 0)[1],
        nodeCount: 1,
        distanceFromStartMeters: 700,
        tags: 'highway=traffic_signals',
      },
    ];

    const engine = new NavigationEngine(
      makeRoute({ coordinates: coords, trafficLightJunctions: junctions }),
    );

    const at50 = engine.getSnapshotAtDistance(50);
    expect(at50.travelMode).toBe('bike');
    expect(at50.upcomingTrafficLightMeters).toBeNull(); // sig-0 is 200m (>180m)
    expect(at50.remainingTrafficLightsCount).toBe(2);

    const at100 = engine.getSnapshotAtDistance(100);
    expect(at100.upcomingTrafficLightMeters).toBeCloseTo(150, 1);
    expect(at100.remainingTrafficLightsCount).toBe(2);

    const at250 = engine.getSnapshotAtDistance(250);
    expect(at250.upcomingTrafficLightMeters).toBeNull(); // sig-0 is 0m, sig-1 is 450m (>180m)
    expect(at250.remainingTrafficLightsCount).toBe(2); // >= distanceAlongRouteMeters

    const at260 = engine.getSnapshotAtDistance(260);
    expect(at260.remainingTrafficLightsCount).toBe(1);

    const at550 = engine.getSnapshotAtDistance(550);
    expect(at550.upcomingTrafficLightMeters).toBeCloseTo(150, 1);
    expect(at550.remainingTrafficLightsCount).toBe(1);

    const at710 = engine.getSnapshotAtDistance(710);
    expect(at710.upcomingTrafficLightMeters).toBeNull();
    expect(at710.remainingTrafficLightsCount).toBe(0);
  });

  it('picks the minimum positive upcoming signal distance even when trafficLightJunctions are unsorted', () => {
    const coords = [pointMeters(0, 0), pointMeters(1000, 0)];
    // Deliberately unsorted: far ahead, behind, further within lookahead, nearest within lookahead
    const unsortedJunctions: TrafficSignalCluster[] = [
      {
        id: 'sig-far',
        lng: pointMeters(600, 0)[0],
        lat: pointMeters(600, 0)[1],
        nodeCount: 1,
        distanceFromStartMeters: 600,
        tags: 'highway=traffic_signals',
      },
      {
        id: 'sig-passed',
        lng: pointMeters(80, 0)[0],
        lat: pointMeters(80, 0)[1],
        nodeCount: 1,
        distanceFromStartMeters: 80,
        tags: 'highway=traffic_signals',
      },
      {
        id: 'sig-second',
        lng: pointMeters(260, 0)[0],
        lat: pointMeters(260, 0)[1],
        nodeCount: 1,
        distanceFromStartMeters: 260,
        tags: 'highway=traffic_signals',
      },
      {
        id: 'sig-nearest',
        lng: pointMeters(175, 0)[0],
        lat: pointMeters(175, 0)[1],
        nodeCount: 2,
        distanceFromStartMeters: 175,
        tags: 'highway=traffic_signals',
      },
    ];

    const bikeEngine = new NavigationEngine(
      makeRoute({
        coordinates: coords,
        trafficLightJunctions: unsortedJunctions,
        travelMode: 'bike',
      }),
    );
    const bikeSnap = bikeEngine.getSnapshotAtDistance(100);
    expect(bikeSnap.upcomingTrafficLightMeters).toBeCloseTo(75, 1);
    expect(bikeSnap.remainingTrafficLightsCount).toBe(3);

    // Same unsorted list in walk mode (lookahead 100m): at 100m, sig-nearest (75m) wins over sig-second (160m)
    const walkEngine = new NavigationEngine(
      makeRoute({
        coordinates: coords,
        trafficLightJunctions: unsortedJunctions,
        travelMode: 'walk',
      }),
    );
    expect(
      walkEngine.getSnapshotAtDistance(100).upcomingTrafficLightMeters,
    ).toBeCloseTo(75, 1);
    // At 180m in walk mode: sig-nearest is behind (-5m), sig-second is 80m ahead (within 100m lookahead)
    const walkAfterFirst = walkEngine.getSnapshotAtDistance(180);
    expect(walkAfterFirst.upcomingTrafficLightMeters).toBeCloseTo(80, 1);
    expect(walkAfterFirst.remainingTrafficLightsCount).toBe(2);
  });

  it('applies bike off-route hysteresis (>40m turns on, <=26m clears)', () => {
    const coords = [pointMeters(0, 0), pointMeters(1000, 0)];
    const engine = new NavigationEngine(makeRoute({ coordinates: coords }));

    // 36m off-route -> still on route
    let pt = pointMeters(300, 36);
    expect(engine.updatePosition({ lng: pt[0], lat: pt[1] }).offRoute).toBe(
      false,
    );

    // 45m off-route -> turns offRoute ON
    pt = pointMeters(300, 45);
    expect(engine.updatePosition({ lng: pt[0], lat: pt[1] }).offRoute).toBe(
      true,
    );

    // 32m off-route -> stays offRoute ON due to hysteresis (>26m)
    pt = pointMeters(300, 32);
    expect(engine.updatePosition({ lng: pt[0], lat: pt[1] }).offRoute).toBe(
      true,
    );

    // 22m off-route -> clears offRoute
    pt = pointMeters(300, 22);
    expect(engine.updatePosition({ lng: pt[0], lat: pt[1] }).offRoute).toBe(
      false,
    );

    // reset() clears state cleanly
    pt = pointMeters(300, 60);
    expect(engine.updatePosition({ lng: pt[0], lat: pt[1] }).offRoute).toBe(
      true,
    );
    engine.reset();
    pt = pointMeters(300, 32);
    expect(engine.updatePosition({ lng: pt[0], lat: pt[1] }).offRoute).toBe(
      false,
    );
  });

  it('applies pedestrian (walk) mode thresholds, fallback speed, and 100m signal lookahead', () => {
    const coords = [pointMeters(0, 0), pointMeters(500, 0)];
    const junctions: TrafficSignalCluster[] = [
      {
        id: 'walk-sig-0',
        lng: pointMeters(250, 0)[0],
        lat: pointMeters(250, 0)[1],
        nodeCount: 1,
        distanceFromStartMeters: 250,
        tags: 'highway=traffic_signals',
      },
    ];

    const route = makeRoute({
      coordinates: coords,
      trafficLightJunctions: junctions,
      durationSeconds: 0, // force fallback speed calculation
      travelMode: 'walk',
    });
    const engine = new NavigationEngine(route);
    expect(engine.getTravelMode()).toBe('walk');

    // Fallback speed ~1.33 m/s -> 500m takes ~376s
    const startSnap = engine.getInitialSnapshot();
    expect(startSnap.travelMode).toBe('walk');
    expect(startSnap.remainingTrafficLightsCount).toBe(1);
    expect(startSnap.remainingDurationSeconds).toBeGreaterThan(360);
    expect(startSnap.remainingDurationSeconds).toBeLessThan(390);

    // Walk traffic light lookahead is 100m: 120m away -> null, 85m away -> 85m
    expect(
      engine.getSnapshotAtDistance(130).upcomingTrafficLightMeters,
    ).toBeNull();
    expect(
      engine.getSnapshotAtDistance(165).upcomingTrafficLightMeters,
    ).toBeCloseTo(85, 1);

    // Walk off-route threshold is 28m (clears at <=18m)
    let pt = pointMeters(200, 24);
    expect(engine.updatePosition({ lng: pt[0], lat: pt[1] }).offRoute).toBe(
      false,
    );
    pt = pointMeters(200, 32);
    expect(engine.updatePosition({ lng: pt[0], lat: pt[1] }).offRoute).toBe(
      true,
    );
    pt = pointMeters(200, 22);
    expect(engine.updatePosition({ lng: pt[0], lat: pt[1] }).offRoute).toBe(
      true,
    );
    pt = pointMeters(200, 15);
    expect(engine.updatePosition({ lng: pt[0], lat: pt[1] }).offRoute).toBe(
      false,
    );

    // Walk arrival threshold is 16m
    const total = engine.getTotalDistanceMeters();
    pt = pointMeters(total - 20, 0);
    expect(engine.updatePosition({ lng: pt[0], lat: pt[1] }).arrived).toBe(
      false,
    );
    pt = pointMeters(total - 12, 0);
    expect(engine.updatePosition({ lng: pt[0], lat: pt[1] }).arrived).toBe(
      true,
    );
  });

  it('detects arrival and retains it within 40m of destination', () => {
    const coords = [pointMeters(0, 0), pointMeters(500, 0)];
    const engine = new NavigationEngine(makeRoute({ coordinates: coords }));
    const total = engine.getTotalDistanceMeters();

    // 40m before end -> not arrived yet
    let pt = pointMeters(total - 40, 0);
    expect(engine.updatePosition({ lng: pt[0], lat: pt[1] }).arrived).toBe(
      false,
    );

    // 15m before end -> arrived!
    pt = pointMeters(total - 15, 0);
    expect(engine.updatePosition({ lng: pt[0], lat: pt[1] }).arrived).toBe(
      true,
    );

    // GPS drifts back to 35m before end -> still arrived (within 40m)
    pt = pointMeters(total - 35, 0);
    expect(engine.updatePosition({ lng: pt[0], lat: pt[1] }).arrived).toBe(
      true,
    );

    // Moves 55m before end -> no longer arrived
    pt = pointMeters(total - 55, 0);
    expect(engine.updatePosition({ lng: pt[0], lat: pt[1] }).arrived).toBe(
      false,
    );
  });

  it('previews maneuvers naturally via getSnapshotAtCueIndex', () => {
    const coords = [
      pointMeters(0, 0),
      pointMeters(300, 0),
      pointMeters(300, 300),
      pointMeters(600, 300),
    ];
    const cum = buildCumulativeDistances(coords);

    const route = makeRoute({
      coordinates: coords,
      turnInstructions: [
        {
          index: 0,
          coordIndex: 0,
          lng: coords[0][0],
          lat: coords[0][1],
          maneuver: 'continue',
          text: 'Head east',
          distanceFromStartMeters: 0,
          segmentDistanceMeters: cum[1],
          turnAngleDeg: 0,
          surfaceCategory: 'smooth',
        },
        {
          index: 1,
          coordIndex: 1,
          lng: coords[1][0],
          lat: coords[1][1],
          maneuver: 'turn-left',
          text: 'Turn left',
          distanceFromStartMeters: cum[1],
          segmentDistanceMeters: cum[2] - cum[1],
          turnAngleDeg: -90,
          surfaceCategory: 'smooth',
        },
        {
          index: 2,
          coordIndex: 2,
          lng: coords[2][0],
          lat: coords[2][1],
          maneuver: 'turn-right',
          text: 'Turn right',
          distanceFromStartMeters: cum[2],
          segmentDistanceMeters: cum[3] - cum[2],
          turnAngleDeg: 90,
          surfaceCategory: 'smooth',
        },
      ],
    });

    const engine = new NavigationEngine(route);

    const s0 = engine.getSnapshotAtCueIndex(0);
    expect(s0.distanceAlongRouteMeters).toBe(0);
    expect(s0.currentCueIndex).toBe(0);
    expect(s0.currentCue.text).toBe('Head east');

    const s1 = engine.getSnapshotAtCueIndex(1);
    expect(s1.distanceAlongRouteMeters).toBeCloseTo(cum[1] - 25, 1);
    expect(s1.currentCueIndex).toBe(1);
    expect(s1.currentCue.maneuver).toBe('turn-left');
    expect(s1.distanceToNextTurnMeters).toBeCloseTo(25, 1);

    const sArrive = engine.getSnapshotAtCueIndex(3);
    expect(sArrive.currentCue.maneuver).toBe('arrive');
    expect(sArrive.distanceAlongRouteMeters).toBeCloseTo(cum[3] - 25, 1);
  });
});

describe('formatSpokenDistance', () => {
  it('rounds distances naturally for spoken English', () => {
    expect(formatSpokenDistance(0)).toBe('0 meters');
    expect(formatSpokenDistance(48)).toBe('50 meters');
    expect(formatSpokenDistance(196)).toBe('200 meters');
    expect(formatSpokenDistance(210)).toBe('200 meters');
    expect(formatSpokenDistance(340)).toBe('350 meters');
    expect(formatSpokenDistance(980)).toBe('1 kilometer');
    expect(formatSpokenDistance(1000)).toBe('1 kilometer');
    expect(formatSpokenDistance(1240)).toBe('1.2 kilometers');
    expect(formatSpokenDistance(2000)).toBe('2 kilometers');
  });
});

describe('VoiceAnnouncementScheduler', () => {
  function makeSnapshot(
    overrides: Partial<NavigationSnapshot>,
  ): NavigationSnapshot {
    const defaultCue: TurnInstruction = {
      index: 0,
      coordIndex: 1,
      lng: ORIGIN.lng,
      lat: ORIGIN.lat,
      maneuver: 'turn-right',
      text: 'Turn right',
      distanceFromStartMeters: 300,
      segmentDistanceMeters: 300,
      turnAngleDeg: 90,
      surfaceCategory: 'smooth',
    };
    const arriveCue: TurnInstruction = {
      index: 1,
      coordIndex: 2,
      lng: ORIGIN.lng,
      lat: ORIGIN.lat,
      maneuver: 'arrive',
      text: 'Arrive at destination',
      distanceFromStartMeters: 600,
      segmentDistanceMeters: 0,
      turnAngleDeg: 0,
      surfaceCategory: 'smooth',
    };
    return {
      routeId: 'smooth',
      routeName: 'Smooth Route',
      rawPosition: ORIGIN,
      snappedPosition: ORIGIN,
      headingDeg: 90,
      routeBearingDeg: 90,
      speedKmh: 18,
      accuracyMeters: 4,
      distanceAlongRouteMeters: 50,
      totalDistanceMeters: 600,
      remainingDistanceMeters: 550,
      remainingDurationSeconds: 110,
      etaTimestampMs: 1_110_000,
      progressFraction: 0.08,
      crossTrackErrorMeters: 0,
      offRoute: false,
      arrived: false,
      cues: [defaultCue, arriveCue],
      currentCueIndex: 0,
      currentCue: defaultCue,
      distanceToNextTurnMeters: 250,
      followingCue: arriveCue,
      distanceToFollowingTurnMeters: 550,
      currentSurface: 'smooth',
      upcomingSurfaceAlert: null,
      upcomingTrafficLightMeters: null,
      remainingTrafficLightsCount: 0,
      travelMode: 'bike',
      ...overrides,
    };
  }

  it('announces 200m pre-turn and 50m / Now immediate turns once per cue index', () => {
    const scheduler = new VoiceAnnouncementScheduler();

    // Too far (>210m)
    expect(
      scheduler.evaluate(makeSnapshot({ distanceToNextTurnMeters: 250 })),
    ).toBeNull();

    // Pre-turn (~200m)
    expect(
      scheduler.evaluate(makeSnapshot({ distanceToNextTurnMeters: 198 })),
    ).toBe('In 200 meters, Turn right.');

    // Deduplicated at 160m and 100m
    expect(
      scheduler.evaluate(makeSnapshot({ distanceToNextTurnMeters: 160 })),
    ).toBeNull();
    expect(
      scheduler.evaluate(makeSnapshot({ distanceToNextTurnMeters: 100 })),
    ).toBeNull();

    // Immediate turn (~50m)
    expect(
      scheduler.evaluate(makeSnapshot({ distanceToNextTurnMeters: 48 })),
    ).toBe('In 50 meters, Turn right.');

    // Deduplicated at 20m
    expect(
      scheduler.evaluate(makeSnapshot({ distanceToNextTurnMeters: 15 })),
    ).toBeNull();

    // Next cue jumped straight into <=20m -> "Now, ..."
    const nextCue: TurnInstruction = {
      index: 1,
      coordIndex: 2,
      lng: ORIGIN.lng,
      lat: ORIGIN.lat,
      maneuver: 'turn-left',
      text: 'Turn left',
      distanceFromStartMeters: 500,
      segmentDistanceMeters: 100,
      turnAngleDeg: -90,
      surfaceCategory: 'smooth',
    };
    expect(
      scheduler.evaluate(
        makeSnapshot({
          currentCueIndex: 1,
          currentCue: nextCue,
          distanceToNextTurnMeters: 16,
        }),
      ),
    ).toBe('Now, Turn left.');
  });

  it('announces off-route (throttled) and rejoin transitions', () => {
    const scheduler = new VoiceAnnouncementScheduler();

    // Transition into off-route
    expect(
      scheduler.evaluate(makeSnapshot({ offRoute: true }), 10_000),
    ).toBe('Off route. Follow the line to rejoin, or recalculate.');

    // Still off-route on next tick -> silent
    expect(
      scheduler.evaluate(makeSnapshot({ offRoute: true }), 11_000),
    ).toBeNull();

    // Back on route
    expect(
      scheduler.evaluate(makeSnapshot({ offRoute: false }), 12_000),
    ).toBe('Back on route.');

    // Rapid jitter back off-route within throttle window -> throttled
    expect(
      scheduler.evaluate(makeSnapshot({ offRoute: true }), 14_000),
    ).toBeNull();
    expect(
      scheduler.evaluate(makeSnapshot({ offRoute: false }), 15_000),
    ).toBe('Back on route.');

    // After throttle window (>15s since first off-route) -> announces again
    expect(
      scheduler.evaluate(makeSnapshot({ offRoute: true }), 30_000),
    ).toBe('Off route. Follow the line to rejoin, or recalculate.');
  });

  it('announces cobblestone and unpaved warnings once per segment, and arrival once', () => {
    const scheduler = new VoiceAnnouncementScheduler();

    // Cobblestone 100m ahead (segment starts at 200m)
    expect(
      scheduler.evaluate(
        makeSnapshot({
          distanceAlongRouteMeters: 100,
          distanceToNextTurnMeters: 300,
          upcomingSurfaceAlert: {
            category: 'cobblestone',
            distanceMeters: 100,
            lengthMeters: 150,
          },
        }),
      ),
    ).toBe('Heads up: cobblestones ahead in 100 meters.');

    // Same segment 60m ahead (140 + 60 = 200m) -> deduplicated
    expect(
      scheduler.evaluate(
        makeSnapshot({
          distanceAlongRouteMeters: 140,
          distanceToNextTurnMeters: 260,
          upcomingSurfaceAlert: {
            category: 'cobblestone',
            distanceMeters: 60,
            lengthMeters: 150,
          },
        }),
      ),
    ).toBeNull();

    // Different segment: unpaved starting at 450m
    expect(
      scheduler.evaluate(
        makeSnapshot({
          distanceAlongRouteMeters: 370,
          distanceToNextTurnMeters: 300,
          upcomingSurfaceAlert: {
            category: 'unpaved',
            distanceMeters: 80,
            lengthMeters: 120,
          },
        }),
      ),
    ).toBe('Unpaved path ahead in 80 meters.');

    // Arrival fires once
    expect(
      scheduler.evaluate(makeSnapshot({ arrived: true })),
    ).toBe('You have arrived at your destination.');
    expect(
      scheduler.evaluate(makeSnapshot({ arrived: true })),
    ).toBeNull();

    // Reset allows announcing again
    scheduler.reset();
    expect(
      scheduler.evaluate(makeSnapshot({ arrived: true })),
    ).toBe('You have arrived at your destination.');
  });

  it('announces upcoming traffic lights once per junction with throttling and mode-aware walk thresholds', () => {
    const scheduler = new VoiceAnnouncementScheduler();

    // Bike mode: signal at 80m ahead (route dist 120 + 80 = 200m)
    expect(
      scheduler.evaluate(
        makeSnapshot({
          distanceAlongRouteMeters: 120,
          distanceToNextTurnMeters: 300,
          upcomingTrafficLightMeters: 80,
          remainingTrafficLightsCount: 2,
          travelMode: 'bike',
        }),
        10_000,
      ),
    ).toBe('Traffic light ahead in 80 meters.');

    // Same signal closer (150 + 50 = 200m) -> deduplicated
    expect(
      scheduler.evaluate(
        makeSnapshot({
          distanceAlongRouteMeters: 150,
          distanceToNextTurnMeters: 270,
          upcomingTrafficLightMeters: 50,
          remainingTrafficLightsCount: 2,
          travelMode: 'bike',
        }),
        15_000,
      ),
    ).toBeNull();

    // Walk mode: uses tighter pre-turn (<=95m) and immediate (<=25m) thresholds
    const walkScheduler = new VoiceAnnouncementScheduler();
    expect(
      walkScheduler.evaluate(
        makeSnapshot({
          travelMode: 'walk',
          distanceToNextTurnMeters: 150, // >95m -> silent in walk mode
        }),
      ),
    ).toBeNull();
    expect(
      walkScheduler.evaluate(
        makeSnapshot({
          travelMode: 'walk',
          distanceToNextTurnMeters: 80,
        }),
      ),
    ).toBe('In 80 meters, Turn right.');
    expect(
      walkScheduler.evaluate(
        makeSnapshot({
          travelMode: 'walk',
          distanceToNextTurnMeters: 20,
        }),
      ),
    ).toBe('In 20 meters, Turn right.');
  });
});

describe('RouteSimulator and browser-safe VoiceGuide / WakeLockManager', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('advances smoothly via RAF, clamps dt <= 250ms, supports speed changes and onFinish', () => {
    const coords = [pointMeters(0, 0), pointMeters(10, 0)];
    const route = makeRoute({ coordinates: coords });

    let nextRafId = 1;
    const rafCallbacks = new Map<number, FrameRequestCallback>();
    const origRaf = globalThis.requestAnimationFrame;
    const origCancel = globalThis.cancelAnimationFrame;

    globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      const id = nextRafId++;
      rafCallbacks.set(id, cb);
      return id;
    }) as typeof requestAnimationFrame;
    globalThis.cancelAnimationFrame = ((id: number) => {
      rafCallbacks.delete(id);
    }) as typeof cancelAnimationFrame;

    let fakePerfNow = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => fakePerfNow);

    try {
      const ticks: number[] = [];
      const onFinish = vi.fn();

      const sim = new RouteSimulator({
        route,
        speed: 2,
        onTick: (_input, dist) => ticks.push(dist),
        onFinish,
      });

      const flushOneFrame = (advanceMs: number) => {
        fakePerfNow += advanceMs;
        const firstEntry = rafCallbacks.entries().next();
        if (!firstEntry.done) {
          const [id, cb] = firstEntry.value;
          rafCallbacks.delete(id);
          cb(fakePerfNow);
        }
      };

      sim.start();
      expect(sim.isPlaying()).toBe(true);

      // First frame initializes lastFrameMs (dt = 0)
      flushOneFrame(0);
      expect(ticks[0]).toBe(0);

      // Huge stall (2000ms) must be clamped to 250ms:
      // 5.2 m/s * 2x * 0.25s = 2.6m
      flushOneFrame(2000);
      expect(ticks[1]).toBeCloseTo(2.6, 2);

      // Switch to 5x and run 250ms -> +6.5m -> 9.1m
      sim.setSpeed(5);
      expect(sim.getSpeed()).toBe(5);
      flushOneFrame(250);
      expect(ticks[2]).toBeCloseTo(9.1, 2);

      // One more 250ms frame hits end (~10m) and triggers onFinish
      flushOneFrame(250);
      expect(onFinish).toHaveBeenCalledTimes(1);
      expect(sim.isPlaying()).toBe(false);
      sim.destroy();
    } finally {
      globalThis.requestAnimationFrame = origRaf;
      globalThis.cancelAnimationFrame = origCancel;
    }
  });

  it('selects mode-aware base simulation speeds for bike and walk routes', () => {
    const coords = [pointMeters(0, 0), pointMeters(100, 0)];
    const bikeSim = new RouteSimulator({
      route: makeRoute({ coordinates: coords, travelMode: 'bike' }),
      onTick: () => {},
    });
    const walkSim = new RouteSimulator({
      route: makeRoute({ coordinates: coords, travelMode: 'walk' }),
      onTick: () => {},
    });

    expect(bikeSim.getBaseSpeedMps()).toBe(BASE_CYCLING_SPEED_MPS);
    expect(walkSim.getBaseSpeedMps()).toBe(BASE_WALKING_SPEED_MPS);
    bikeSim.destroy();
    walkSim.destroy();
  });

  it('safely feature-detects SpeechSynthesis, haptics, and WakeLock in Node environment', async () => {
    expect(triggerHaptic([30, 20, 30])).toBe(false);

    const voice = new VoiceGuide({ enabled: true, hapticsEnabled: true });
    expect(voice.isSupported()).toBe(false);
    expect(voice.isEnabled()).toBe(true);
    expect(voice.isHapticsEnabled()).toBe(true);
    voice.setHapticsEnabled(false);
    expect(voice.isHapticsEnabled()).toBe(false);
    voice.setEnabled(false);
    expect(voice.isEnabled()).toBe(false);
    voice.speakNow('Turn right');
    voice.destroy();

    const wakeLock = new WakeLockManager();
    expect(wakeLock.isActive()).toBe(false);
    expect(await wakeLock.acquire()).toBe(false);
    await wakeLock.release();
    wakeLock.destroy();
  });
});
