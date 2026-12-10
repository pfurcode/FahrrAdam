import { describe, expect, it } from 'vitest';
import type { AnalyzedRoute, Waypoint } from '../types';
import { buildGeoJsonString, buildGpxString } from './gpxExport';

function makeSampleRoute(overrides: Partial<AnalyzedRoute> = {}): AnalyzedRoute {
  return {
    id: 'smooth',
    name: 'FahrrAdam Smooth',
    distanceMeters: 2450,
    durationSeconds: 510,
    ascendMeters: 15,
    descendMeters: 12,
    elevationStats: {
      ascendMeters: 15,
      descendMeters: 12,
      minElevationMeters: 4,
      maxElevationMeters: 19,
      maxGradePercent: 3.5,
      minGradePercent: -2.8,
    },
    elevationProfile: [
      {
        distanceMeters: 0,
        elevationMeters: 4.24,
        gradePercent: 0,
        lng: 9.99,
        lat: 53.55,
        coordIndex: 0,
        category: 'smooth',
      },
      {
        distanceMeters: 2450,
        elevationMeters: 18.76,
        gradePercent: 0.6,
        lng: 9.96,
        lat: 53.56,
        coordIndex: 1,
        category: 'smooth',
      },
    ],
    turnInstructions: [
      {
        index: 0,
        coordIndex: 1,
        lng: 9.975,
        lat: 53.555,
        maneuver: 'turn-left',
        text: 'Turn left onto Elbchaussee',
        distanceFromStartMeters: 1200,
        segmentDistanceMeters: 1200,
        turnAngleDeg: -85,
        surfaceCategory: 'smooth',
      },
    ],
    knownSurfaceFraction: 0.95,
    coordinates: [
      [9.99, 53.55, 4.24],
      [9.975, 53.555, Number.NaN],
      [9.96, 53.56, 18.76],
    ],
    segments: [
      {
        coordinates: [
          [9.99, 53.55],
          [9.975, 53.555],
          [9.96, 53.56],
        ],
        distanceMeters: 2450,
        startDistanceMeters: 0,
        endDistanceMeters: 2450,
        timeSeconds: 510,
        avgGradePercent: 0.6,
        category: 'smooth',
        isRoughSmoothness: false,
        surfaceTag: 'asphalt',
        cyclewaySurfaceTag: null,
        smoothnessTag: 'good',
        highwayTag: 'cycleway',
        rawWayTags: 'highway=cycleway surface=asphalt smoothness=good',
      },
    ],
    surfaceStats: {
      smooth: 2300,
      paving_stones: 100,
      cobblestone: 50,
      unpaved: 0,
      unknown: 0,
    },
    roughMeters: 50,
    stoneAndPaverMeters: 150,
    trafficLightJunctions: [
      {
        id: 'sig-0',
        lng: 9.975,
        lat: 53.555,
        nodeCount: 2,
        distanceFromStartMeters: 1200,
        tags: 'highway=traffic_signals',
      },
    ],
    rawTrafficLightNodes: 2,
    smoothnessScore: 88,
    profileUsed: 'custom_123',
    ...overrides,
  };
}

const WAYPOINTS: Waypoint[] = [
  {
    id: 'wp-start',
    lng: 9.99,
    lat: 53.55,
    label: 'Café & Bar "A" <1> \'Start\'\u0000\u0007\u001F',
  },
  {
    id: 'wp-end',
    lng: 9.96,
    lat: 53.56,
    label: 'Elbphilharmonie',
  },
];

describe('gpxExport', () => {
  it('builds valid GPX 1.1 XML with proper escaping, stripped control chars, and finite 1-decimal elevations', () => {
    const route = makeSampleRoute();
    const xml = buildGpxString(route, WAYPOINTS);

    expect(xml).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(xml).toContain('<gpx version="1.1"');
    expect(xml).toContain('xmlns="http://www.topografix.com/GPX/1/1"');

    // Escapes XML special characters
    expect(xml).toContain('&amp;');
    expect(xml).toContain('&lt;1&gt;');
    expect(xml).toContain('&quot;A&quot;');
    expect(xml).toContain('&apos;Start&apos;');

    // Strips illegal XML 1.0 control characters
    expect(xml).not.toMatch(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/);

    // Elevations formatted to 1 decimal and never NaN
    expect(xml).toContain('<ele>4.2</ele>');
    expect(xml).toContain('<ele>18.8</ele>');
    expect(xml).not.toContain('NaN');
  });

  it('includes the actual route name in <desc> for standard routes', () => {
    const standardRoute = makeSampleRoute({
      id: 'standard',
      name: 'Standard Bike',
      profileUsed: 'fastbike',
    });
    const xml = buildGpxString(standardRoute, WAYPOINTS);
    expect(xml).toContain('<desc>Standard Bike');
  });

  it('optionally includes turn instruction waypoints when includeTurnWaypoints is enabled', () => {
    const route = makeSampleRoute();
    const withoutTurns = buildGpxString(route, WAYPOINTS);
    const withTurns = buildGpxString(route, WAYPOINTS, { includeTurnWaypoints: true });

    expect(withoutTurns).not.toContain('Turn left onto Elbchaussee');
    expect(withTurns).toContain('Turn left onto Elbchaussee');
  });

  it('builds a GeoJSON FeatureCollection with 3D route LineString, segments, turn_instruction, signals, and waypoints', () => {
    const route = makeSampleRoute();
    const raw = buildGeoJsonString(route, WAYPOINTS);
    const parsed = JSON.parse(raw) as GeoJSON.FeatureCollection;

    expect(parsed.type).toBe('FeatureCollection');
    expect(raw).not.toContain('NaN');

    const routeFeature = parsed.features.find(
      (f) => f.properties?.['featureType'] === 'route',
    );
    expect(routeFeature).toBeDefined();
    expect(routeFeature?.geometry.type).toBe('LineString');
    if (routeFeature?.geometry.type === 'LineString') {
      expect(routeFeature.geometry.coordinates[0]).toHaveLength(3);
      expect(routeFeature.geometry.coordinates[0][2]).toBeCloseTo(4.2, 1);
      expect(routeFeature.geometry.coordinates[2][2]).toBeCloseTo(18.8, 1);
    }

    const segmentFeatures = parsed.features.filter(
      (f) =>
        f.geometry.type === 'LineString' &&
        f.properties?.['featureType'] !== 'route',
    );
    expect(segmentFeatures.length).toBeGreaterThanOrEqual(1);

    const turnFeatures = parsed.features.filter(
      (f) => f.properties?.['featureType'] === 'turn_instruction',
    );
    expect(turnFeatures).toHaveLength(1);
    expect(turnFeatures[0].geometry.type).toBe('Point');

    const signalFeatures = parsed.features.filter(
      (f) =>
        f.geometry.type === 'Point' &&
        String(f.properties?.['featureType'] ?? '').includes('signal'),
    );
    expect(signalFeatures).toHaveLength(1);

    const waypointFeatures = parsed.features.filter(
      (f) => f.properties?.['featureType'] === 'waypoint',
    );
    expect(waypointFeatures).toHaveLength(2);
  });
});
