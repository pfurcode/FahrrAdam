import { describe, expect, it } from 'vitest';
import type { TurnManeuver } from '../types';
import {
  analyzeBRouterGeoJson,
  classifySegmentSurface,
  clusterTrafficSignals,
  computeSmoothnessScore,
  haversineMeters,
  isTrafficSignalNode,
  parseTags,
  type BRouterGeoJson,
} from './routeAnalyzer';

const MSG_HEADER = [
  'Longitude',
  'Latitude',
  'Elevation',
  'Distance',
  'CostPerKm',
  'ElevCost',
  'TurnCost',
  'NodeCost',
  'InitialCost',
  'WayTags',
  'NodeTags',
  'Time',
  'Energy',
];

function makeMsgRow(opts: {
  lng: number;
  lat: number;
  ele?: number;
  dist: number;
  wayTags: string;
  nodeTags?: string;
  time: number;
}): string[] {
  return [
    String(Math.round(opts.lng * 1_000_000)),
    String(Math.round(opts.lat * 1_000_000)),
    String(opts.ele ?? 10),
    String(opts.dist),
    '1000',
    '0',
    '0',
    '0',
    '0',
    opts.wayTags,
    opts.nodeTags ?? '',
    String(opts.time),
    '0',
  ];
}

describe('routeAnalyzer helpers', () => {
  it('parses OSM tag strings including edge cases', () => {
    expect(parseTags('')).toEqual({});
    expect(parseTags('   ')).toEqual({});
    expect(parseTags('highway=residential  surface=sett  invalidtoken =bad')).toEqual({
      highway: 'residential',
      surface: 'sett',
    });
    expect(parseTags('note=a=b surface=asphalt')).toEqual({
      note: 'a=b',
      surface: 'asphalt',
    });
  });

  it('classifies cobblestone, sett, paving_stones, smooth, unpaved, and cycleway overrides', () => {
    expect(classifySegmentSurface(parseTags('highway=residential surface=sett'))).toBe(
      'cobblestone',
    );
    expect(
      classifySegmentSurface(
        parseTags('highway=secondary surface=sett cycleway:surface=asphalt'),
      ),
    ).toBe('smooth');
    expect(
      classifySegmentSurface(parseTags('highway=cycleway surface=paving_stones')),
    ).toBe('paving_stones');
    expect(
      classifySegmentSurface(parseTags('highway=residential surface=asphalt smoothness=bad')),
    ).toBe('cobblestone');
    expect(
      classifySegmentSurface(parseTags('highway=path surface=gravel')),
    ).toBe('unpaved');
    expect(
      classifySegmentSurface(parseTags('highway=residential smoothness=excellent')),
    ).toBe('smooth');
    expect(classifySegmentSurface(parseTags('highway=residential'))).toBe('unknown');
  });

  it('detects and clusters multi-node traffic signal intersections', () => {
    expect(isTrafficSignalNode(parseTags('highway=traffic_signals'))).toBe(true);
    expect(
      isTrafficSignalNode(parseTags('highway=crossing crossing=traffic_signals')),
    ).toBe(true);
    expect(
      isTrafficSignalNode(parseTags('highway=crossing crossing=pedestrian_signals')),
    ).toBe(true);
    expect(isTrafficSignalNode(parseTags('highway=crossing crossing=zebra'))).toBe(false);

    expect(clusterTrafficSignals([])).toEqual([]);

    const clusters = clusterTrafficSignals([
      { lng: 9.994375, lat: 53.551521, tags: 'highway=traffic_signals' },
      {
        lng: 9.994454,
        lat: 53.551554,
        tags: 'highway=crossing crossing=traffic_signals',
      },
      { lng: 9.985, lat: 53.555, tags: 'highway=traffic_signals' },
    ]);

    expect(clusters).toHaveLength(2);
    expect(clusters[0].nodeCount).toBe(2);
    expect(clusters[0].source).toBe('route');
    expect(clusters[1].nodeCount).toBe(1);
    expect(clusters[1].source).toBe('route');
    expect(Number.isFinite(clusters[0].distanceFromStartMeters)).toBe(true);
  });

  it('recognizes modern OSM traffic signal tag variants in isTrafficSignalNode', () => {
    expect(
      isTrafficSignalNode(parseTags('highway=crossing crossing:signals=yes')),
    ).toBe(true);
    expect(
      isTrafficSignalNode(parseTags('highway=crossing crossing:signals=separate')),
    ).toBe(true);
    expect(
      isTrafficSignalNode(parseTags('highway=crossing crossing:signals=dedicated')),
    ).toBe(true);
    expect(isTrafficSignalNode(parseTags('crossing:signals=yes'))).toBe(true);
    expect(isTrafficSignalNode(parseTags('crossing:signals=separate'))).toBe(true);
    expect(isTrafficSignalNode(parseTags('crossing:signals=dedicated'))).toBe(true);
    expect(isTrafficSignalNode(parseTags('crossing:signals=no'))).toBe(false);

    expect(isTrafficSignalNode(parseTags('traffic_signals=signal'))).toBe(true);
    expect(isTrafficSignalNode(parseTags('traffic_signals=crossing'))).toBe(true);
    expect(isTrafficSignalNode(parseTags('traffic_signals=no'))).toBe(false);
    expect(isTrafficSignalNode({ traffic_signals: '' })).toBe(false);

    expect(isTrafficSignalNode(parseTags('bicycle_signals=yes'))).toBe(true);
    expect(isTrafficSignalNode(parseTags('bicycle_signals=no'))).toBe(false);
  });

  it('preserves source precedence and minimum offsetMeters in clusterTrafficSignals', () => {
    const mixed = clusterTrafficSignals([
      {
        lng: 9.994375,
        lat: 53.551521,
        tags: 'highway=traffic_signals',
        source: 'proximity',
        offsetMeters: 16,
      },
      {
        lng: 9.99442,
        lat: 53.55154,
        tags: 'highway=crossing crossing:signals=yes',
        source: 'route',
      },
      {
        lng: 9.985,
        lat: 53.555,
        tags: 'highway=traffic_signals',
        source: 'proximity',
        offsetMeters: 19,
      },
      {
        lng: 9.98505,
        lat: 53.55502,
        tags: 'highway=traffic_signals',
        source: 'proximity',
        offsetMeters: 11,
      },
    ]);

    expect(mixed).toHaveLength(2);
    expect(mixed[0].source).toBe('route');
    expect(mixed[0].offsetMeters).toBeUndefined();
    expect(mixed[0].nodeCount).toBe(2);

    expect(mixed[1].source).toBe('proximity');
    expect(mixed[1].offsetMeters).toBe(11);
    expect(mixed[1].nodeCount).toBe(2);
  });

  it('returns traffic signal clusters sorted ascending by distanceFromStartMeters', () => {
    const clusters = clusterTrafficSignals([
      { lng: 9.998, lat: 53.55, tags: 'highway=traffic_signals', distanceFromStartMeters: 920 },
      { lng: 9.991, lat: 53.55, tags: 'highway=traffic_signals', distanceFromStartMeters: 150 },
      { lng: 9.995, lat: 53.55, tags: 'highway=traffic_signals', distanceFromStartMeters: 510 },
    ]);

    expect(clusters.map((c) => c.distanceFromStartMeters)).toEqual([150, 510, 920]);
    expect(clusters.map((c) => c.id)).toEqual(['sig-0', 'sig-1', 'sig-2']);
  });

  it('computes consistent smoothnessScore via computeSmoothnessScore helper', () => {
    const stats = {
      smooth: 1500,
      paving_stones: 200,
      cobblestone: 100,
      unpaved: 0,
      unknown: 200,
    };
    const scoreNoSignals = computeSmoothnessScore(stats, 2000, 0);
    const scoreWithSignals = computeSmoothnessScore(stats, 2000, 4);
    expect(scoreNoSignals).toBeGreaterThan(scoreWithSignals);
    expect(scoreWithSignals).toBeGreaterThanOrEqual(0);
    expect(scoreNoSignals).toBeLessThanOrEqual(100);
  });

  it('computes haversineMeters safely for identical and antipodal coordinates', () => {
    expect(haversineMeters(9.9937, 53.5511, 9.9937, 53.5511)).toBe(0);

    const antipodal = haversineMeters(0, 0, 180, 0);
    expect(Number.isFinite(antipodal)).toBe(true);
    expect(antipodal).toBeGreaterThan(20_000_000);
    expect(antipodal).toBeLessThan(20_030_000);

    const poles = haversineMeters(0, 90, 0, -90);
    expect(Number.isFinite(poles)).toBe(true);
    expect(poles).toBeGreaterThan(20_000_000);
  });
});

describe('analyzeBRouterGeoJson', () => {
  it('throws on empty FeatureCollection', () => {
    const empty: BRouterGeoJson = { type: 'FeatureCollection', features: [] };
    expect(() =>
      analyzeBRouterGeoJson(empty, 'smooth', 'FahrrAdam Smooth', 'custom_1'),
    ).toThrow();
  });

  it('populates elevation, turn instructions, cumDist-aligned segment distances, signals, and knownSurfaceFraction', () => {
    const coords: [number, number, number][] = [
      [9.99, 53.55, 10],
      [9.992, 53.55, 14],
      [9.994, 53.55, 18],
      [9.994, 53.552, 12],
      [9.996, 53.552, 9],
    ];

    const geojson: BRouterGeoJson = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {
            'track-length': '650',
            'total-time': '130',
            'filtered ascend': '8',
            voicehints: [
              [2, 2, 0, 260, -90],
              [3, 5, 0, 220, 90],
            ],
            messages: [
              MSG_HEADER,
              makeMsgRow({
                lng: 9.994,
                lat: 53.55,
                ele: 18,
                dist: 260,
                wayTags: 'highway=cycleway surface=asphalt',
                nodeTags: 'highway=traffic_signals',
                time: 52,
              }),
              makeMsgRow({
                lng: 9.994,
                lat: 53.552,
                ele: 12,
                dist: 220,
                wayTags: 'highway=residential surface=sett',
                time: 96,
              }),
              makeMsgRow({
                lng: 9.996,
                lat: 53.552,
                ele: 9,
                dist: 170,
                wayTags: 'highway=residential surface=paving_stones',
                time: 130,
              }),
            ],
          },
          geometry: { type: 'LineString', coordinates: coords },
        },
      ],
    };

    const route = analyzeBRouterGeoJson(
      geojson,
      'smooth',
      'FahrrAdam Smooth',
      'custom_abc',
    );

    expect(route.distanceMeters).toBe(650);
    expect(route.durationSeconds).toBe(130);
    expect(route.ascendMeters).toBeGreaterThanOrEqual(0);
    expect(route.descendMeters).toBeGreaterThan(0);
    expect(Number.isFinite(route.descendMeters)).toBe(true);

    expect(route.elevationProfile.length).toBe(coords.length);
    for (const pt of route.elevationProfile) {
      expect(Number.isFinite(pt.distanceMeters)).toBe(true);
      expect(Number.isFinite(pt.elevationMeters)).toBe(true);
      expect(Number.isFinite(pt.gradePercent)).toBe(true);
      expect(Number.isFinite(pt.lng)).toBe(true);
      expect(Number.isFinite(pt.lat)).toBe(true);
    }

    expect(route.elevationStats.minElevationMeters).toBe(9);
    expect(route.elevationStats.maxElevationMeters).toBe(18);
    expect(Number.isFinite(route.elevationStats.maxGradePercent)).toBe(true);
    expect(Number.isFinite(route.elevationStats.minGradePercent)).toBe(true);

    expect(route.knownSurfaceFraction).toBeCloseTo(1, 2);

    // Unified cumDist alignment between segments and elevationProfile
    expect(route.segments).toHaveLength(3);
    expect(route.segments[0].startDistanceMeters).toBeCloseTo(
      route.elevationProfile[0].distanceMeters,
      1,
    );
    expect(route.segments[0].endDistanceMeters).toBeCloseTo(
      route.elevationProfile[2].distanceMeters,
      1,
    );
    expect(route.segments[1].startDistanceMeters).toBeCloseTo(
      route.segments[0].endDistanceMeters,
      1,
    );
    expect(route.segments[1].endDistanceMeters).toBeCloseTo(
      route.elevationProfile[3].distanceMeters,
      1,
    );
    expect(route.segments[2].startDistanceMeters).toBeCloseTo(
      route.segments[1].endDistanceMeters,
      1,
    );
    expect(route.segments[2].endDistanceMeters).toBeCloseTo(
      route.elevationProfile[4].distanceMeters,
      1,
    );

    expect(route.trafficLightJunctions).toHaveLength(1);
    expect(route.trafficLightJunctions[0].source).toBe('route');
    expect(Number.isFinite(route.trafficLightJunctions[0].distanceFromStartMeters)).toBe(
      true,
    );
    expect(route.trafficLightJunctions[0].distanceFromStartMeters).toBeGreaterThan(0);
    expect(route.smoothnessScore).toBe(
      computeSmoothnessScore(
        route.surfaceStats,
        route.distanceMeters,
        route.trafficLightJunctions.length,
      ),
    );

    expect(route.turnInstructions.length).toBeGreaterThanOrEqual(2);
    expect(route.turnInstructions[0].maneuver).toBe('turn-left');
    expect(route.turnInstructions[1].maneuver).toBe('turn-right');
  });

  it('decodes all upstream BRouter VoiceHint.java command codes accurately (no left/right inversion)', () => {
    const cases: Array<{ cmd: number; exit: number; angle: number; expected: TurnManeuver }> = [
      { cmd: 1, exit: 0, angle: 30, expected: 'continue' },
      { cmd: 2, exit: 0, angle: -90, expected: 'turn-left' },
      { cmd: 3, exit: 0, angle: -35, expected: 'slight-left' },
      { cmd: 4, exit: 0, angle: -135, expected: 'sharp-left' },
      { cmd: 5, exit: 0, angle: 87, expected: 'turn-right' },
      { cmd: 6, exit: 0, angle: 40, expected: 'slight-right' },
      { cmd: 7, exit: 0, angle: 135, expected: 'sharp-right' },
      { cmd: 8, exit: 0, angle: -15, expected: 'keep-left' },
      { cmd: 9, exit: 0, angle: 15, expected: 'keep-right' },
      { cmd: 10, exit: 0, angle: -175, expected: 'u-turn' },
      { cmd: 11, exit: 0, angle: 175, expected: 'u-turn' },
      { cmd: 13, exit: 2, angle: 90, expected: 'roundabout' },
      { cmd: 14, exit: 3, angle: -90, expected: 'roundabout' },
      { cmd: 15, exit: 0, angle: 180, expected: 'u-turn' },
      { cmd: 17, exit: 0, angle: -25, expected: 'keep-left' },
      { cmd: 18, exit: 0, angle: 25, expected: 'keep-right' },
      { cmd: 100, exit: 0, angle: 0, expected: 'arrive' },
    ];

    const coords: [number, number, number][] = Array.from(
      { length: cases.length + 2 },
      (_, i) => [9.95 + i * 0.001, 53.55, 10],
    );

    const voicehints = cases.map((c, idx) => [idx + 1, c.cmd, c.exit, 100, c.angle]);

    const geojson: BRouterGeoJson = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {
            'track-length': String((coords.length - 1) * 66),
            'total-time': '300',
            'filtered ascend': '0',
            voicehints,
            messages: [
              MSG_HEADER,
              makeMsgRow({
                lng: coords[coords.length - 1][0],
                lat: coords[coords.length - 1][1],
                dist: (coords.length - 1) * 66,
                wayTags: 'highway=cycleway surface=asphalt',
                time: 300,
              }),
            ],
          },
          geometry: { type: 'LineString', coordinates: coords },
        },
      ],
    };

    const route = analyzeBRouterGeoJson(geojson, 'smooth', 'VoiceHints Test', 'custom_vh');
    expect(route.turnInstructions).toHaveLength(cases.length);

    cases.forEach((c, idx) => {
      const cue = route.turnInstructions[idx];
      expect(cue.maneuver).toBe(c.expected);
      if (c.cmd === 5) {
        expect(cue.text.toLowerCase()).toContain('right');
        expect(cue.text.toLowerCase()).not.toContain('left');
      }
      if (c.cmd === 13 || c.cmd === 14) {
        expect(cue.exitNumber).toBe(c.exit);
        expect(cue.text).toContain(String(c.exit));
      }
    });
  });

  it('prunes noisy straight continues (cmd=1, angle<20°, same surface) and recomputes segmentDistanceMeters', () => {
    const coords: [number, number, number][] = [
      [9.99, 53.55, 10],
      [9.992, 53.55, 10],
      [9.994, 53.55, 10],
      [9.996, 53.55, 10],
      [9.996, 53.552, 10],
    ];

    const geojson: BRouterGeoJson = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {
            'track-length': '620',
            'total-time': '120',
            'filtered ascend': '0',
            voicehints: [
              [1, 1, 0, 130, 5], // noisy straight continue on same asphalt surface -> pruned
              [2, 1, 0, 130, -8], // noisy straight continue -> pruned
              [3, 5, 0, 220, 88], // genuine right turn -> kept
            ],
            messages: [
              MSG_HEADER,
              makeMsgRow({
                lng: 9.996,
                lat: 53.552,
                dist: 620,
                wayTags: 'highway=cycleway surface=asphalt',
                time: 120,
              }),
            ],
          },
          geometry: { type: 'LineString', coordinates: coords },
        },
      ],
    };

    const route = analyzeBRouterGeoJson(geojson, 'smooth', 'Pruned Cues', 'custom_p');
    const nonArriveCues = route.turnInstructions.filter((t) => t.maneuver !== 'arrive');
    expect(nonArriveCues).toHaveLength(1);
    expect(nonArriveCues[0].maneuver).toBe('turn-right');
    expect(nonArriveCues[0].coordIndex).toBe(3);
    // Recomputed segmentDistanceMeters reflects distance from previous kept cue / start or to end
    expect(nonArriveCues[0].segmentDistanceMeters).toBeGreaterThan(150);
  });

  it('aligns segments spanning >250 geometry points without dropping the tail or drawing spider-web lines', () => {
    const totalPoints = 400;
    const coords: [number, number, number][] = [];
    for (let i = 0; i < totalPoints; i++) {
      coords.push([9.9 + i * 0.0002, 53.55 + Math.sin(i / 20) * 0.001, 10]);
    }

    const midPt = coords[340];
    const endPt = coords[totalPoints - 1];

    const geojson: BRouterGeoJson = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {
            'track-length': '6000',
            'total-time': '1200',
            'filtered ascend': '0',
            messages: [
              MSG_HEADER,
              makeMsgRow({
                lng: midPt[0],
                lat: midPt[1],
                dist: 5100,
                wayTags: 'highway=cycleway surface=asphalt',
                time: 1020,
              }),
              makeMsgRow({
                lng: endPt[0],
                lat: endPt[1],
                dist: 900,
                wayTags: 'highway=residential surface=sett',
                time: 1200,
              }),
            ],
          },
          geometry: { type: 'LineString', coordinates: coords },
        },
      ],
    };

    const route = analyzeBRouterGeoJson(geojson, 'smooth', 'Long Smooth', 'custom_long');
    expect(route.segments).toHaveLength(2);

    const seg0End = route.segments[0].coordinates[route.segments[0].coordinates.length - 1];
    expect(seg0End[0]).toBeCloseTo(midPt[0], 5);
    expect(seg0End[1]).toBeCloseTo(midPt[1], 5);
    expect(route.segments[0].coordinates.length).toBe(341);

    const seg1Start = route.segments[1].coordinates[0];
    const seg1End = route.segments[1].coordinates[route.segments[1].coordinates.length - 1];
    expect(seg1Start[0]).toBeCloseTo(midPt[0], 5);
    expect(seg1End[0]).toBeCloseTo(endPt[0], 5);
    expect(seg1End[1]).toBeCloseTo(endPt[1], 5);
    expect(route.segments[1].coordinates.length).toBe(60);
  });

  it('clamps avgGradePercent to [-35, 35], flags isRoughSmoothness, skips zero-length segments, and propagates trailing vertex category', () => {
    const coords: [number, number, number][] = [
      [9.99, 53.55, 10],
      [9.99015, 53.55, 60], // +50 m over ~10 m -> extreme uphill clamped to +35%
      [9.9903, 53.55, 0], // -60 m over ~10 m -> extreme downhill clamped to -35%
      [9.9905, 53.55, 0], // trailing vertex after last message
    ];

    const geojson: BRouterGeoJson = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {
            'track-length': '33',
            'total-time': '15',
            'filtered ascend': '50',
            messages: [
              MSG_HEADER,
              makeMsgRow({
                lng: 9.99,
                lat: 53.55,
                ele: 10,
                dist: 0,
                wayTags: 'highway=residential surface=asphalt',
                time: 0,
              }),
              makeMsgRow({
                lng: 9.99015,
                lat: 53.55,
                ele: 60,
                dist: 10,
                wayTags: 'highway=residential surface=asphalt smoothness=bad',
                time: 5,
              }),
              makeMsgRow({
                lng: 9.9903,
                lat: 53.55,
                ele: 0,
                dist: 10,
                wayTags: 'highway=cycleway surface=asphalt smoothness=good',
                time: 10,
              }),
            ],
          },
          geometry: { type: 'LineString', coordinates: coords },
        },
      ],
    };

    const route = analyzeBRouterGeoJson(geojson, 'smooth', 'Grades & Tail', 'custom_g');

    // Zero-length synthetic segment skipped
    expect(route.segments.every((s) => s.coordinates.length >= 2)).toBe(true);
    const roughSeg = route.segments.find((s) => s.smoothnessTag === 'bad');
    const smoothSeg = route.segments.find((s) => s.smoothnessTag === 'good');

    expect(roughSeg).toBeDefined();
    expect(roughSeg?.isRoughSmoothness).toBe(true);
    expect(roughSeg?.avgGradePercent).toBeLessThanOrEqual(35);
    expect(roughSeg?.avgGradePercent).toBeGreaterThanOrEqual(-35);

    expect(smoothSeg).toBeDefined();
    expect(smoothSeg?.isRoughSmoothness).toBe(false);
    expect(smoothSeg?.avgGradePercent).toBeGreaterThanOrEqual(-35);
    expect(smoothSeg?.avgGradePercent).toBeLessThanOrEqual(35);

    // Trailing vertex inherits last known category ('smooth') rather than staying 'unknown'
    expect(route.elevationProfile[route.elevationProfile.length - 1].category).toBe(
      'smooth',
    );
  });

  it('handles missing message header columns and non-numeric properties without NaN', () => {
    const geojson: BRouterGeoJson = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {
            'track-length': 'not-a-number',
            'total-time': 'oops',
            'filtered ascend': 'bad',
            messages: [
              ['Distance', 'WayTags'],
              ['500', 'highway=cycleway surface=asphalt'],
            ],
          },
          geometry: {
            type: 'LineString',
            coordinates: [
              [9.99, 53.55, 5],
              [9.995, 53.55, 7],
            ],
          },
        },
      ],
    };

    const route = analyzeBRouterGeoJson(geojson, 'standard', 'Standard Bike', 'fastbike');
    expect(Number.isFinite(route.distanceMeters)).toBe(true);
    expect(Number.isFinite(route.durationSeconds)).toBe(true);
    expect(Number.isFinite(route.ascendMeters)).toBe(true);
    expect(Number.isFinite(route.descendMeters)).toBe(true);
    expect(Number.isFinite(route.smoothnessScore)).toBe(true);
    expect(route.smoothnessScore).toBeGreaterThanOrEqual(0);
    expect(route.smoothnessScore).toBeLessThanOrEqual(100);

    for (const seg of route.segments) {
      for (const [lng, lat] of seg.coordinates) {
        expect(Number.isFinite(lng)).toBe(true);
        expect(Number.isFinite(lat)).toBe(true);
      }
    }
  });

  it('does not award 100/100 smoothness score to a 100% untagged route', () => {
    const geojson: BRouterGeoJson = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {
            'track-length': '2000',
            'total-time': '400',
            'filtered ascend': '0',
            messages: [
              MSG_HEADER,
              makeMsgRow({
                lng: 10.01,
                lat: 53.55,
                dist: 2000,
                wayTags: 'highway=residential',
                time: 400,
              }),
            ],
          },
          geometry: {
            type: 'LineString',
            coordinates: [
              [9.99, 53.55, 10],
              [10.01, 53.55, 10],
            ],
          },
        },
      ],
    };

    const route = analyzeBRouterGeoJson(geojson, 'smooth', 'Untagged', 'custom_u');
    expect(route.knownSurfaceFraction).toBe(0);
    expect(route.smoothnessScore).toBeLessThan(100);
    expect(route.smoothnessScore).toBeGreaterThanOrEqual(0);
  });

  it('skips pure highway=crossing signal nodes when continuing straight along a parallel sidepath, but keeps them when entering a crossing', () => {
    const parallelGeoJson: BRouterGeoJson = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {
            'track-length': '400',
            'total-time': '80',
            'filtered ascend': '0',
            messages: [
              MSG_HEADER,
              makeMsgRow({
                lng: 9.992,
                lat: 53.55,
                dist: 200,
                wayTags: 'highway=cycleway surface=asphalt',
                nodeTags: 'highway=crossing crossing=traffic_signals',
                time: 40,
              }),
              makeMsgRow({
                lng: 9.994,
                lat: 53.55,
                dist: 200,
                wayTags: 'highway=cycleway surface=asphalt',
                time: 80,
              }),
            ],
          },
          geometry: {
            type: 'LineString',
            coordinates: [
              [9.99, 53.55, 10],
              [9.992, 53.55, 10],
              [9.994, 53.55, 10],
            ],
          },
        },
      ],
    };

    const parallelRoute = analyzeBRouterGeoJson(
      parallelGeoJson,
      'smooth',
      'Parallel Sidepath',
      'custom_p',
    );
    expect(parallelRoute.trafficLightJunctions).toHaveLength(0);

    const crossingGeoJson: BRouterGeoJson = {
      ...parallelGeoJson,
      features: [
        {
          ...parallelGeoJson.features[0],
          properties: {
            ...parallelGeoJson.features[0].properties,
            messages: [
              MSG_HEADER,
              makeMsgRow({
                lng: 9.992,
                lat: 53.55,
                dist: 200,
                wayTags: 'highway=cycleway surface=asphalt',
                nodeTags: 'highway=crossing crossing=traffic_signals',
                time: 40,
              }),
              makeMsgRow({
                lng: 9.994,
                lat: 53.55,
                dist: 200,
                wayTags: 'highway=footway footway=crossing surface=asphalt',
                time: 80,
              }),
            ],
          },
        },
      ],
    };

    const crossingRoute = analyzeBRouterGeoJson(
      crossingGeoJson,
      'smooth',
      'Actual Crossing',
      'custom_c',
    );
    expect(crossingRoute.trafficLightJunctions).toHaveLength(1);
  });
});
