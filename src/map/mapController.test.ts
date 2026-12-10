import { describe, expect, it } from 'vitest';
import type { AnalyzedSegment, TrafficSignalCluster } from '../types';
import {
  buildSignalDisplayInfo,
  buildSignalsGeoJson,
  projectDistanceAlongSegment,
  resolveColorSchemeIsDark,
} from './mapController';

function makeSegment(overrides: Partial<AnalyzedSegment> = {}): AnalyzedSegment {
  return {
    coordinates: [
      [9.99, 53.55],
      [9.995, 53.55],
      [10.0, 53.55],
    ],
    distanceMeters: 660,
    startDistanceMeters: 200,
    endDistanceMeters: 860,
    timeSeconds: 120,
    avgGradePercent: 0,
    category: 'smooth',
    isRoughSmoothness: false,
    surfaceTag: 'asphalt',
    cyclewaySurfaceTag: null,
    smoothnessTag: 'good',
    highwayTag: 'cycleway',
    rawWayTags: 'highway=cycleway surface=asphalt',
    ...overrides,
  };
}

describe('mapController projectDistanceAlongSegment', () => {
  it('projects start, midpoint, and end accurately along a straight segment', () => {
    const seg = makeSegment();

    expect(projectDistanceAlongSegment(seg, { lng: 9.99, lat: 53.55 })).toBeCloseTo(
      200,
      1,
    );
    expect(projectDistanceAlongSegment(seg, { lng: 9.995, lat: 53.55 })).toBeCloseTo(
      530,
      1,
    );
    expect(projectDistanceAlongSegment(seg, { lng: 10.0, lat: 53.55 })).toBeCloseTo(
      860,
      1,
    );

    // Perpendicular offset still projects to the midpoint
    expect(projectDistanceAlongSegment(seg, { lng: 9.995, lat: 53.551 })).toBeCloseTo(
      530,
      1,
    );
  });

  it('projects along a curved L-shaped polyline proportionally', () => {
    // Two legs of equal planar length (accounting for cos(53.55°) ≈ 0.5941)
    const cosLat = Math.cos((53.55 * Math.PI) / 180);
    const dLat = 0.002;
    const dLng = dLat / cosLat;

    const lSeg = makeSegment({
      coordinates: [
        [9.99, 53.55],
        [9.99 + dLng, 53.55],
        [9.99 + dLng, 53.55 + dLat],
      ],
      startDistanceMeters: 100,
      endDistanceMeters: 500,
      distanceMeters: 400,
    });

    // Corner should be at 50% -> 300 m
    expect(
      projectDistanceAlongSegment(lSeg, { lng: 9.99 + dLng, lat: 53.55 }),
    ).toBeCloseTo(300, 1);

    // Midpoint of second leg -> 75% -> 400 m
    expect(
      projectDistanceAlongSegment(lSeg, { lng: 9.99 + dLng, lat: 53.55 + dLat / 2 }),
    ).toBeCloseTo(400, 1);
  });

  it('handles zero-length and degenerate segments without NaN', () => {
    const zeroSpan = makeSegment({
      startDistanceMeters: 150,
      endDistanceMeters: 150,
      distanceMeters: 0,
    });
    expect(projectDistanceAlongSegment(zeroSpan, { lng: 9.995, lat: 53.55 })).toBe(150);

    const identicalCoords = makeSegment({
      coordinates: [
        [9.99, 53.55],
        [9.99, 53.55],
      ],
    });
    expect(
      projectDistanceAlongSegment(identicalCoords, { lng: 9.995, lat: 53.55 }),
    ).toBe(200);

    const singleCoord = makeSegment({
      coordinates: [[9.99, 53.55]],
    });
    expect(projectDistanceAlongSegment(singleCoord, { lng: 9.99, lat: 53.55 })).toBe(
      200,
    );
  });
});

describe('mapController signal display & GeoJSON helpers', () => {
  it('distinguishes direct on-route signals from proximity-detected signals', () => {
    const direct: TrafficSignalCluster = {
      id: 'sig-1',
      lng: 9.993,
      lat: 53.551,
      nodeCount: 2,
      distanceFromStartMeters: 420,
      tags: 'highway=traffic_signals',
      source: 'route',
    };
    const nearby: TrafficSignalCluster = {
      id: 'sig-2',
      lng: 9.998,
      lat: 53.554,
      nodeCount: 1,
      distanceFromStartMeters: 1450,
      tags: 'crossing=traffic_signals',
      source: 'proximity',
      offsetMeters: 13.7,
    };

    const directInfo = buildSignalDisplayInfo(direct);
    expect(directInfo.isProximity).toBe(false);
    expect(directInfo.source).toBe('route');
    expect(directInfo.title).toBe('Traffic Light (On Route)');
    expect(directInfo.badgeLabel).toBe('On Route');
    expect(directInfo.distanceLabel).toContain('420');
    expect(directInfo.nodeSummary).toBe('2 OSM signal nodes');

    const nearbyInfo = buildSignalDisplayInfo(nearby);
    expect(nearbyInfo.isProximity).toBe(true);
    expect(nearbyInfo.source).toBe('proximity');
    expect(nearbyInfo.title).toBe('Traffic Light (Nearby ~14m)');
    expect(nearbyInfo.badgeLabel).toBe('Nearby ~14m');
    expect(nearbyInfo.offsetMeters).toBe(14);
    expect(nearbyInfo.nodeSummary).toBe('1 OSM signal node');

    const geojson = buildSignalsGeoJson([direct, nearby]);
    expect(geojson.features).toHaveLength(2);
    expect(geojson.features[0].properties?.['isProximity']).toBe(false);
    expect(geojson.features[0].properties?.['source']).toBe('route');
    expect(geojson.features[1].properties?.['isProximity']).toBe(true);
    expect(geojson.features[1].properties?.['source']).toBe('proximity');
    expect(geojson.features[1].properties?.['offsetMeters']).toBe(14);
  });
});

describe('mapController resolveColorSchemeIsDark', () => {
  it('respects explicit light/dark overrides and falls back to OS media for system', () => {
    expect(resolveColorSchemeIsDark('dark', false)).toBe(true);
    expect(resolveColorSchemeIsDark('light', true)).toBe(false);
    expect(resolveColorSchemeIsDark('system', true)).toBe(true);
    expect(resolveColorSchemeIsDark('system', false)).toBe(false);
    expect(resolveColorSchemeIsDark(null, true)).toBe(true);
    expect(resolveColorSchemeIsDark(null, false)).toBe(false);
  });
});
