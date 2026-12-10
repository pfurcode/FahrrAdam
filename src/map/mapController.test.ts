import { describe, expect, it } from 'vitest';
import type { AnalyzedSegment } from '../types';
import { projectDistanceAlongSegment } from './mapController';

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
