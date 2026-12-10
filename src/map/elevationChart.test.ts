import { describe, expect, it } from 'vitest';
import type { AnalyzedRoute, ElevationPoint } from '../types';
import {
  findNearestIndexByDistance,
  formatGrade,
  normalizeElevationPoints,
} from './elevationChart';

function makeBaseRoute(overrides: Partial<AnalyzedRoute> = {}): AnalyzedRoute {
  return {
    id: 'smooth',
    name: 'FahrrAdam Smooth',
    distanceMeters: 1000,
    durationSeconds: 200,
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
    coordinates: [],
    segments: [],
    surfaceStats: {
      smooth: 1000,
      paving_stones: 0,
      cobblestone: 0,
      unpaved: 0,
      unknown: 0,
    },
    roughMeters: 0,
    stoneAndPaverMeters: 0,
    trafficLightJunctions: [],
    rawTrafficLightNodes: 0,
    smoothnessScore: 95,
    profileUsed: 'custom_1',
    ...overrides,
  };
}

describe('elevationChart pure helpers', () => {
  it('formatGrade handles positive, negative, near-zero, and non-finite grades', () => {
    expect(formatGrade(0)).toBe('0.0%');
    expect(formatGrade(0.02)).toBe('0.0%');
    expect(formatGrade(-0.04)).toBe('0.0%');
    expect(formatGrade(Number.NaN)).toBe('0.0%');
    expect(formatGrade(Number.POSITIVE_INFINITY)).toBe('0.0%');
    expect(formatGrade(4.25)).toBe('+4.3%');
    expect(formatGrade(-3.74)).toBe('-3.7%');
  });

  it('normalizeElevationPoints returns [] for empty or single-point routes', () => {
    expect(normalizeElevationPoints(makeBaseRoute())).toEqual([]);
    expect(
      normalizeElevationPoints(
        makeBaseRoute({
          elevationProfile: [
            {
              distanceMeters: 0,
              elevationMeters: 10,
              gradePercent: 0,
              lng: 9.99,
              lat: 53.55,
              coordIndex: 0,
              category: 'smooth',
            },
          ],
          coordinates: [[9.99, 53.55, 10]],
        }),
      ),
    ).toEqual([]);
  });

  it('normalizeElevationPoints sanitizes NaN elevations/grades and preserves flat profiles', () => {
    const route = makeBaseRoute({
      elevationProfile: [
        {
          distanceMeters: 0,
          elevationMeters: Number.NaN,
          gradePercent: Number.NaN,
          lng: 9.99,
          lat: 53.55,
          coordIndex: 0,
          category: 'smooth',
        },
        {
          distanceMeters: Number.NaN,
          elevationMeters: 12,
          gradePercent: 1,
          lng: 9.995,
          lat: 53.55,
          coordIndex: 1,
          category: 'smooth',
        },
        {
          distanceMeters: 500,
          elevationMeters: 10,
          gradePercent: 0,
          lng: 10.0,
          lat: 53.55,
          coordIndex: 2,
          category: 'paving_stones',
        },
      ],
    });

    const pts = normalizeElevationPoints(route);
    expect(pts).toHaveLength(2);
    expect(pts[0].elevationMeters).toBe(0);
    expect(pts[0].gradePercent).toBe(0);
    expect(pts[1].elevationMeters).toBe(10);
    expect(pts[1].category).toBe('paving_stones');
  });

  it('normalizeElevationPoints synthesizes profile from 3D coordinates when elevationProfile is empty', () => {
    const route = makeBaseRoute({
      elevationProfile: [],
      coordinates: [
        [9.99, 53.55, 8],
        [9.995, 53.55, Number.NaN],
        [10.0, 53.55, 14],
      ],
    });

    const pts = normalizeElevationPoints(route);
    expect(pts).toHaveLength(3);
    expect(pts[0].distanceMeters).toBe(0);
    expect(pts[1].distanceMeters).toBeGreaterThan(0);
    expect(pts[1].elevationMeters).toBe(0);
    expect(pts[2].distanceMeters).toBeGreaterThan(pts[1].distanceMeters);
    expect(pts[2].elevationMeters).toBe(14);
  });

  it('findNearestIndexByDistance finds exact, intermediate, and out-of-bounds distances', () => {
    const points: ElevationPoint[] = [0, 100, 350, 800, 1200].map((d, i) => ({
      distanceMeters: d,
      elevationMeters: 10 + i,
      gradePercent: 0,
      lng: 9.99 + i * 0.001,
      lat: 53.55,
      coordIndex: i,
      category: 'smooth',
    }));

    expect(findNearestIndexByDistance(points, -50)).toBe(0);
    expect(findNearestIndexByDistance(points, 0)).toBe(0);
    expect(findNearestIndexByDistance(points, 49)).toBe(0);
    expect(findNearestIndexByDistance(points, 51)).toBe(1);
    expect(findNearestIndexByDistance(points, 224)).toBe(1);
    expect(findNearestIndexByDistance(points, 226)).toBe(2);
    expect(findNearestIndexByDistance(points, 800)).toBe(3);
    expect(findNearestIndexByDistance(points, 5000)).toBe(4);
  });
});
