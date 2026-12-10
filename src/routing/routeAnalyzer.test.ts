import { describe, expect, it } from 'vitest';
import {
  analyzeBRouterGeoJson,
  classifySegmentSurface,
  clusterTrafficSignals,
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
    expect(clusters[1].nodeCount).toBe(1);
    expect(Number.isFinite(clusters[0].distanceFromStartMeters)).toBe(true);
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

  it('populates elevation, turn instructions, segment distances, signals, and knownSurfaceFraction', () => {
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
              [2, 4, 0, 260, -90],
              [3, 6, 0, 220, 90],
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

    expect(route.elevationProfile.length).toBeGreaterThanOrEqual(2);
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

    expect(route.segments).toHaveLength(3);
    expect(route.segments[0].startDistanceMeters).toBe(0);
    expect(route.segments[0].endDistanceMeters).toBe(260);
    expect(route.segments[1].startDistanceMeters).toBe(260);
    expect(route.segments[1].endDistanceMeters).toBe(480);
    expect(route.segments[2].startDistanceMeters).toBe(480);
    expect(route.segments[2].endDistanceMeters).toBe(650);

    expect(route.trafficLightJunctions).toHaveLength(1);
    expect(Number.isFinite(route.trafficLightJunctions[0].distanceFromStartMeters)).toBe(
      true,
    );
    expect(route.trafficLightJunctions[0].distanceFromStartMeters).toBeGreaterThan(0);
    expect(route.trafficLightJunctions[0].distanceFromStartMeters).toBeLessThanOrEqual(
      650,
    );

    expect(route.turnInstructions.length).toBeGreaterThanOrEqual(2);
    for (const turn of route.turnInstructions) {
      expect(turn.text.length).toBeGreaterThan(0);
      expect(Number.isFinite(turn.distanceFromStartMeters)).toBe(true);
      expect(Number.isFinite(turn.lng)).toBe(true);
      expect(Number.isFinite(turn.lat)).toBe(true);
    }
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
});
