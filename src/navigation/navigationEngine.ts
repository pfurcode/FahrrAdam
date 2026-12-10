import { haversineMeters } from '../routing/routeAnalyzer';
import type {
  AnalyzedRoute,
  AnalyzedSegment,
  LngLat,
  SurfaceCategory,
  TravelMode,
  TurnInstruction,
} from '../types';
import type {
  NavigationPositionInput,
  NavigationSnapshot,
  UpcomingSurfaceAlert,
} from './types';

const METERS_PER_DEG_LAT = 111_320;
const CONTINUITY_BACKWARD_METERS = 40;
const CONTINUITY_FORWARD_METERS = 250;
const CONTINUITY_CTE_TOLERANCE_METERS = 20;
const ARRIVE_PROGRESS_MIN = 0.85;
const CUE_PASS_LOOKAHEAD_METERS = 8;

interface ModeThresholds {
  fallbackSpeedMps: number;
  offRouteOnMeters: number;
  offRouteOffMeters: number;
  arriveDistanceMeters: number;
  arriveRetainDistanceMeters: number;
  surfaceAlertLookaheadMeters: number;
  trafficLightLookaheadMeters: number;
  liveSpeedBlendMinMps: number;
  liveHeadingMinSpeedMps: number;
}

const MODE_THRESHOLDS: Record<TravelMode, ModeThresholds> = {
  bike: {
    fallbackSpeedMps: 5.0, // ~18 km/h
    offRouteOnMeters: 40,
    offRouteOffMeters: 26,
    arriveDistanceMeters: 25,
    arriveRetainDistanceMeters: 40,
    surfaceAlertLookaheadMeters: 250,
    trafficLightLookaheadMeters: 180,
    liveSpeedBlendMinMps: 1.5,
    liveHeadingMinSpeedMps: 1.0,
  },
  walk: {
    fallbackSpeedMps: 1.33, // ~4.8 km/h
    offRouteOnMeters: 28,
    offRouteOffMeters: 18,
    arriveDistanceMeters: 16,
    arriveRetainDistanceMeters: 28,
    surfaceAlertLookaheadMeters: 140,
    trafficLightLookaheadMeters: 100,
    liveSpeedBlendMinMps: 0.5,
    liveHeadingMinSpeedMps: 0.5,
  },
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function normalizeDegrees(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  return ((deg % 360) + 360) % 360;
}

/**
 * Computes initial spherical bearing in degrees (0..360° clockwise from North).
 */
export function computeBearingDeg(from: LngLat, to: LngLat): number {
  if (
    !Number.isFinite(from.lng) ||
    !Number.isFinite(from.lat) ||
    !Number.isFinite(to.lng) ||
    !Number.isFinite(to.lat)
  ) {
    return 0;
  }

  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const toDeg = (rad: number) => (rad * 180) / Math.PI;

  const lat1 = toRad(from.lat);
  const lat2 = toRad(to.lat);
  const dLng = toRad(to.lng - from.lng);

  const y = Math.sin(dLng) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);

  if (Math.abs(x) < 1e-15 && Math.abs(y) < 1e-15) {
    return 0;
  }

  return normalizeDegrees(toDeg(Math.atan2(y, x)));
}

/**
 * Builds cumulative Haversine distances along a 3D coordinate array.
 */
export function buildCumulativeDistances(
  coords: [number, number, number][],
): number[] {
  const cumDist = new Array<number>(coords.length).fill(0);
  for (let i = 1; i < coords.length; i++) {
    cumDist[i] =
      cumDist[i - 1] +
      haversineMeters(
        coords[i - 1][0],
        coords[i - 1][1],
        coords[i][0],
        coords[i][1],
      );
  }
  return cumDist;
}

function computeTotalDistanceMeters(
  route: AnalyzedRoute,
  cumDist: number[],
): number {
  const geomTotal = cumDist.length > 0 ? cumDist[cumDist.length - 1] : 0;
  if (geomTotal > 0) return geomTotal;
  return Number.isFinite(route.distanceMeters) && route.distanceMeters > 0
    ? route.distanceMeters
    : 0;
}

function findSegmentBearing(
  coords: [number, number, number][],
  segIndex: number,
): number {
  const n = coords.length;
  if (n < 2) return 0;

  const idx = clamp(segIndex, 0, n - 2);
  const a = coords[idx];
  const b = coords[idx + 1];
  if (haversineMeters(a[0], a[1], b[0], b[1]) > 1e-4) {
    return computeBearingDeg({ lng: a[0], lat: a[1] }, { lng: b[0], lat: b[1] });
  }

  // Search forward then backward for the nearest non-degenerate segment
  for (let i = idx + 1; i < n - 1; i++) {
    if (haversineMeters(coords[i][0], coords[i][1], coords[i + 1][0], coords[i + 1][1]) > 1e-4) {
      return computeBearingDeg(
        { lng: coords[i][0], lat: coords[i][1] },
        { lng: coords[i + 1][0], lat: coords[i + 1][1] },
      );
    }
  }
  for (let i = idx - 1; i >= 0; i--) {
    if (haversineMeters(coords[i][0], coords[i][1], coords[i + 1][0], coords[i + 1][1]) > 1e-4) {
      return computeBearingDeg(
        { lng: coords[i][0], lat: coords[i][1] },
        { lng: coords[i + 1][0], lat: coords[i + 1][1] },
      );
    }
  }
  return 0;
}

/**
 * Interpolates a point, tangent bearing, and coordinate index along a polyline
 * at a given cumulative distance in meters.
 */
export function interpolatePointAtDistance(
  coords: [number, number, number][],
  cumDist: number[],
  distanceMeters: number,
): { lngLat: LngLat; bearingDeg: number; coordIndex: number } {
  const n = coords.length;
  if (n === 0) {
    return { lngLat: { lng: 0, lat: 0 }, bearingDeg: 0, coordIndex: 0 };
  }
  if (n === 1) {
    return {
      lngLat: { lng: coords[0][0], lat: coords[0][1] },
      bearingDeg: 0,
      coordIndex: 0,
    };
  }

  const totalDist = cumDist[n - 1] ?? 0;
  const targetDist = Number.isFinite(distanceMeters)
    ? clamp(distanceMeters, 0, totalDist)
    : 0;

  if (targetDist <= 0 || totalDist <= 0) {
    return {
      lngLat: { lng: coords[0][0], lat: coords[0][1] },
      bearingDeg: findSegmentBearing(coords, 0),
      coordIndex: 0,
    };
  }

  if (targetDist >= totalDist) {
    return {
      lngLat: { lng: coords[n - 1][0], lat: coords[n - 1][1] },
      bearingDeg: findSegmentBearing(coords, n - 2),
      coordIndex: n - 1,
    };
  }

  // Binary search for segment [lo, lo + 1] containing targetDist
  let lo = 0;
  let hi = n - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((cumDist[mid] ?? 0) <= targetDist) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }

  const d0 = cumDist[lo] ?? 0;
  const d1 = cumDist[lo + 1] ?? d0;
  const segLen = d1 - d0;
  const t = segLen > 1e-9 ? clamp((targetDist - d0) / segLen, 0, 1) : 0;

  const lng = coords[lo][0] + (coords[lo + 1][0] - coords[lo][0]) * t;
  const lat = coords[lo][1] + (coords[lo + 1][1] - coords[lo][1]) * t;

  return {
    lngLat: { lng, lat },
    bearingDeg: findSegmentBearing(coords, lo),
    coordIndex: t >= 1 ? lo + 1 : lo,
  };
}

/**
 * Clones, sorts, and normalizes turn cues so every route always has valid cues
 * ending with an `'arrive'` instruction.
 */
export function normalizeTurnCues(route: AnalyzedRoute): TurnInstruction[] {
  const coords = route.coordinates ?? [];
  const cumDist = buildCumulativeDistances(coords);
  const totalDistanceMeters = computeTotalDistanceMeters(route, cumDist);

  const lastCoordIndex = Math.max(0, coords.length - 1);
  const startCoord = coords[0] ?? [0, 0, 0];
  const endCoord = coords[lastCoordIndex] ?? startCoord;
  const startSurface: SurfaceCategory =
    route.segments[0]?.category ?? 'unknown';
  const endSurface: SurfaceCategory =
    route.segments[route.segments.length - 1]?.category ?? 'unknown';

  const cloned: TurnInstruction[] = Array.isArray(route.turnInstructions)
    ? route.turnInstructions.map((cue) => ({ ...cue }))
    : [];

  cloned.sort((a, b) => {
    const diff = a.distanceFromStartMeters - b.distanceFromStartMeters;
    if (diff !== 0) return diff;
    if (a.maneuver === 'arrive' && b.maneuver !== 'arrive') return 1;
    if (b.maneuver === 'arrive' && a.maneuver !== 'arrive') return -1;
    return a.index - b.index;
  });

  if (cloned.length === 0) {
    if (coords.length > 0) {
      cloned.push({
        index: 0,
        coordIndex: 0,
        lng: startCoord[0],
        lat: startCoord[1],
        maneuver: 'continue',
        text: 'Follow route',
        distanceFromStartMeters: 0,
        segmentDistanceMeters: totalDistanceMeters,
        turnAngleDeg: 0,
        surfaceCategory: startSurface,
      });
    }
    cloned.push({
      index: cloned.length,
      coordIndex: lastCoordIndex,
      lng: endCoord[0],
      lat: endCoord[1],
      maneuver: 'arrive',
      text: 'Arrive at destination',
      distanceFromStartMeters: totalDistanceMeters,
      segmentDistanceMeters: 0,
      turnAngleDeg: 0,
      surfaceCategory: endSurface,
    });
  } else if (cloned[cloned.length - 1].maneuver !== 'arrive') {
    cloned.push({
      index: cloned.length,
      coordIndex: lastCoordIndex,
      lng: endCoord[0],
      lat: endCoord[1],
      maneuver: 'arrive',
      text: 'Arrive at destination',
      distanceFromStartMeters: totalDistanceMeters,
      segmentDistanceMeters: 0,
      turnAngleDeg: 0,
      surfaceCategory: endSurface,
    });
  }

  for (let i = 0; i < cloned.length; i++) {
    cloned[i].index = i;
    if (cloned[i].maneuver === 'arrive') {
      cloned[i].segmentDistanceMeters = 0;
    } else {
      const nextDist =
        i + 1 < cloned.length
          ? cloned[i + 1].distanceFromStartMeters
          : totalDistanceMeters;
      cloned[i].segmentDistanceMeters = Math.max(
        0,
        nextDist - cloned[i].distanceFromStartMeters,
      );
    }
  }

  return cloned;
}

interface SnapCandidate {
  snappedPosition: LngLat;
  distanceAlongRouteMeters: number;
  crossTrackErrorMeters: number;
  bearingDeg: number;
}

function isHighPriorityRough(category: SurfaceCategory): boolean {
  return category === 'cobblestone' || category === 'unpaved';
}

function isAlertableSurface(category: SurfaceCategory): boolean {
  return (
    category === 'cobblestone' ||
    category === 'unpaved' ||
    category === 'paving_stones'
  );
}

function segmentLengthMeters(seg: AnalyzedSegment): number {
  if (Number.isFinite(seg.distanceMeters) && seg.distanceMeters > 0) {
    return seg.distanceMeters;
  }
  return Math.max(0, seg.endDistanceMeters - seg.startDistanceMeters);
}

/**
 * Stateful turn-by-turn navigation engine for an AnalyzedRoute.
 */
export class NavigationEngine {
  private readonly route: AnalyzedRoute;
  private readonly travelMode: TravelMode;
  private readonly thresholds: ModeThresholds;
  private readonly cumDist: number[];
  private readonly totalDistanceMeters: number;
  private readonly cues: TurnInstruction[];

  private lastOnRouteDistanceMeters: number | null = null;
  private isOffRoute = false;
  private hasArrived = false;

  constructor(route: AnalyzedRoute) {
    this.route = route;
    this.travelMode = route.travelMode ?? 'bike';
    this.thresholds = MODE_THRESHOLDS[this.travelMode];
    this.cumDist = buildCumulativeDistances(route.coordinates ?? []);
    this.totalDistanceMeters = computeTotalDistanceMeters(route, this.cumDist);
    this.cues = normalizeTurnCues(route);
  }

  getRoute(): AnalyzedRoute {
    return this.route;
  }

  getTravelMode(): TravelMode {
    return this.travelMode;
  }

  getTotalDistanceMeters(): number {
    return this.totalDistanceMeters;
  }

  getCues(): TurnInstruction[] {
    return this.cues;
  }

  reset(): void {
    this.lastOnRouteDistanceMeters = null;
    this.isOffRoute = false;
    this.hasArrived = false;
  }

  getInitialSnapshot(): NavigationSnapshot {
    return this.getSnapshotAtDistance(0, null);
  }

  updatePosition(input: NavigationPositionInput): NavigationSnapshot {
    const rawPosition: LngLat = { lng: input.lng, lat: input.lat };
    const snap = this.snapToRoute(rawPosition);

    const crossTrackErrorMeters = snap.crossTrackErrorMeters;
    if (this.isOffRoute) {
      if (crossTrackErrorMeters <= this.thresholds.offRouteOffMeters) {
        this.isOffRoute = false;
      }
    } else if (crossTrackErrorMeters > this.thresholds.offRouteOnMeters) {
      this.isOffRoute = true;
    }

    const distanceAlongRouteMeters = clamp(
      snap.distanceAlongRouteMeters,
      0,
      this.totalDistanceMeters,
    );

    if (!this.isOffRoute) {
      this.lastOnRouteDistanceMeters = distanceAlongRouteMeters;
    }

    const remainingDistanceMeters = Math.max(
      0,
      this.totalDistanceMeters - distanceAlongRouteMeters,
    );
    const progressFraction =
      this.totalDistanceMeters > 0
        ? clamp(distanceAlongRouteMeters / this.totalDistanceMeters, 0, 1)
        : 1;

    if (this.hasArrived) {
      this.hasArrived =
        !this.isOffRoute &&
        remainingDistanceMeters <= this.thresholds.arriveRetainDistanceMeters;
    } else {
      this.hasArrived =
        !this.isOffRoute &&
        remainingDistanceMeters <= this.thresholds.arriveDistanceMeters &&
        progressFraction >= ARRIVE_PROGRESS_MIN;
    }

    const speedMps =
      typeof input.speedMps === 'number' &&
      Number.isFinite(input.speedMps) &&
      input.speedMps >= 0
        ? input.speedMps
        : null;

    const headingDeg =
      typeof input.headingDeg === 'number' &&
      Number.isFinite(input.headingDeg) &&
      (speedMps ?? 0) >= this.thresholds.liveHeadingMinSpeedMps
        ? normalizeDegrees(input.headingDeg)
        : snap.bearingDeg;

    const accuracyMeters =
      typeof input.accuracyMeters === 'number' &&
      Number.isFinite(input.accuracyMeters) &&
      input.accuracyMeters >= 0
        ? input.accuracyMeters
        : null;

    const nowMs =
      typeof input.timestampMs === 'number' && Number.isFinite(input.timestampMs)
        ? input.timestampMs
        : Date.now();

    return this.buildSnapshot({
      rawPosition,
      snappedPosition: snap.snappedPosition,
      headingDeg,
      routeBearingDeg: snap.bearingDeg,
      speedMps,
      accuracyMeters,
      distanceAlongRouteMeters,
      remainingDistanceMeters,
      progressFraction,
      crossTrackErrorMeters,
      offRoute: this.isOffRoute,
      arrived: this.hasArrived,
      nowMs,
    });
  }

  getSnapshotAtDistance(
    distanceMeters: number,
    speedMps: number | null = null,
  ): NavigationSnapshot {
    const clampedDist = clamp(
      Number.isFinite(distanceMeters) ? distanceMeters : 0,
      0,
      this.totalDistanceMeters,
    );
    const { lngLat, bearingDeg } = interpolatePointAtDistance(
      this.route.coordinates,
      this.cumDist,
      clampedDist,
    );

    const remainingDistanceMeters = Math.max(
      0,
      this.totalDistanceMeters - clampedDist,
    );
    const progressFraction =
      this.totalDistanceMeters > 0
        ? clamp(clampedDist / this.totalDistanceMeters, 0, 1)
        : 1;
    const arrived =
      remainingDistanceMeters <= this.thresholds.arriveDistanceMeters &&
      progressFraction >= ARRIVE_PROGRESS_MIN;

    const validSpeedMps =
      typeof speedMps === 'number' && Number.isFinite(speedMps) && speedMps >= 0
        ? speedMps
        : null;

    return this.buildSnapshot({
      rawPosition: lngLat,
      snappedPosition: lngLat,
      headingDeg: bearingDeg,
      routeBearingDeg: bearingDeg,
      speedMps: validSpeedMps,
      accuracyMeters: null,
      distanceAlongRouteMeters: clampedDist,
      remainingDistanceMeters,
      progressFraction,
      crossTrackErrorMeters: 0,
      offRoute: false,
      arrived,
      nowMs: Date.now(),
    });
  }

  getSnapshotAtCueIndex(cueIndex: number): NavigationSnapshot {
    const clampedIndex = clamp(
      Math.trunc(Number.isFinite(cueIndex) ? cueIndex : 0),
      0,
      this.cues.length - 1,
    );
    const targetCue = this.cues[clampedIndex];
    const previewDist =
      clampedIndex === 0
        ? 0
        : Math.max(0, targetCue.distanceFromStartMeters - 25);

    const base = this.getSnapshotAtDistance(previewDist, null);
    if (base.currentCueIndex === clampedIndex) {
      return base;
    }

    const followingCue =
      clampedIndex + 1 < this.cues.length ? this.cues[clampedIndex + 1] : null;
    return {
      ...base,
      currentCueIndex: clampedIndex,
      currentCue: targetCue,
      distanceToNextTurnMeters: Math.max(
        0,
        targetCue.distanceFromStartMeters - base.distanceAlongRouteMeters,
      ),
      followingCue,
      distanceToFollowingTurnMeters: followingCue
        ? Math.max(
            0,
            followingCue.distanceFromStartMeters -
              base.distanceAlongRouteMeters,
          )
        : null,
    };
  }

  private snapToRoute(point: LngLat): SnapCandidate {
    const coords = this.route.coordinates ?? [];
    if (coords.length === 0) {
      return {
        snappedPosition: { ...point },
        distanceAlongRouteMeters: 0,
        crossTrackErrorMeters: 0,
        bearingDeg: 0,
      };
    }

    if (coords.length === 1) {
      const snappedPosition = { lng: coords[0][0], lat: coords[0][1] };
      return {
        snappedPosition,
        distanceAlongRouteMeters: 0,
        crossTrackErrorMeters: haversineMeters(
          point.lng,
          point.lat,
          snappedPosition.lng,
          snappedPosition.lat,
        ),
        bearingDeg: 0,
      };
    }

    const cosLat = Math.max(0.01, Math.cos((point.lat * Math.PI) / 180));
    const scaleX = cosLat * METERS_PER_DEG_LAT;
    const scaleY = METERS_PER_DEG_LAT;

    const prevDist = this.lastOnRouteDistanceMeters;
    const winMin =
      prevDist !== null ? prevDist - CONTINUITY_BACKWARD_METERS : -Infinity;
    const winMax =
      prevDist !== null ? prevDist + CONTINUITY_FORWARD_METERS : Infinity;

    let globalBestSeg = 0;
    let globalBestT = 0;
    let globalBestApproxSq = Infinity;
    let globalBestDistAlong = 0;

    let windowBestSeg = -1;
    let windowBestT = 0;
    let windowBestApproxSq = Infinity;
    let windowBestDistAlong = 0;

    for (let i = 0; i < coords.length - 1; i++) {
      const a = coords[i];
      const b = coords[i + 1];

      const ax = (a[0] - point.lng) * scaleX;
      const ay = (a[1] - point.lat) * scaleY;
      const bx = (b[0] - point.lng) * scaleX;
      const by = (b[1] - point.lat) * scaleY;

      const vx = bx - ax;
      const vy = by - ay;
      const lenSq = vx * vx + vy * vy;

      const t = lenSq > 1e-9 ? clamp(-(ax * vx + ay * vy) / lenSq, 0, 1) : 0;
      const px = ax + vx * t;
      const py = ay + vy * t;
      const distSq = px * px + py * py;

      const d0 = this.cumDist[i];
      const d1 = this.cumDist[i + 1];
      const distAlong = d0 + (d1 - d0) * t;

      if (distSq < globalBestApproxSq) {
        globalBestApproxSq = distSq;
        globalBestSeg = i;
        globalBestT = t;
        globalBestDistAlong = distAlong;
      }

      if (
        prevDist !== null &&
        distAlong >= winMin &&
        distAlong <= winMax &&
        distSq < windowBestApproxSq
      ) {
        windowBestApproxSq = distSq;
        windowBestSeg = i;
        windowBestT = t;
        windowBestDistAlong = distAlong;
      }
    }

    const toCandidate = (
      segIdx: number,
      t: number,
      distAlong: number,
    ): SnapCandidate => {
      const a = coords[segIdx];
      const b = coords[segIdx + 1];
      const snappedPosition: LngLat = {
        lng: a[0] + (b[0] - a[0]) * t,
        lat: a[1] + (b[1] - a[1]) * t,
      };
      return {
        snappedPosition,
        distanceAlongRouteMeters: distAlong,
        crossTrackErrorMeters: haversineMeters(
          point.lng,
          point.lat,
          snappedPosition.lng,
          snappedPosition.lat,
        ),
        bearingDeg: findSegmentBearing(coords, segIdx),
      };
    };

    const globalBest = toCandidate(
      globalBestSeg,
      globalBestT,
      globalBestDistAlong,
    );

    if (windowBestSeg >= 0) {
      const windowBest = toCandidate(
        windowBestSeg,
        windowBestT,
        windowBestDistAlong,
      );
      if (
        windowBest.crossTrackErrorMeters <=
        globalBest.crossTrackErrorMeters + CONTINUITY_CTE_TOLERANCE_METERS
      ) {
        return windowBest;
      }
    }

    return globalBest;
  }

  private computeRemainingDurationSeconds(
    remainingDistanceMeters: number,
    speedMps: number | null,
  ): number {
    if (remainingDistanceMeters <= 0) return 0;

    const baselineRemaining =
      this.totalDistanceMeters > 0 && this.route.durationSeconds > 0
        ? this.route.durationSeconds *
          (remainingDistanceMeters / this.totalDistanceMeters)
        : remainingDistanceMeters / this.thresholds.fallbackSpeedMps;

    if (speedMps !== null && speedMps >= this.thresholds.liveSpeedBlendMinMps) {
      const liveRemaining = remainingDistanceMeters / speedMps;
      return Math.max(0, 0.5 * baselineRemaining + 0.5 * liveRemaining);
    }

    return Math.max(0, baselineRemaining);
  }

  private resolveCueIndex(distanceAlongRouteMeters: number): number {
    for (let i = 0; i < this.cues.length; i++) {
      if (
        this.cues[i].distanceFromStartMeters >
        distanceAlongRouteMeters + CUE_PASS_LOOKAHEAD_METERS
      ) {
        return i;
      }
    }
    return this.cues.length - 1;
  }

  private findCurrentSegmentIndex(distanceAlongRouteMeters: number): number {
    const segments = this.route.segments;
    if (segments.length === 0) return -1;

    for (let i = 0; i < segments.length; i++) {
      if (
        distanceAlongRouteMeters >= segments[i].startDistanceMeters &&
        distanceAlongRouteMeters <= segments[i].endDistanceMeters
      ) {
        return i;
      }
    }

    if (distanceAlongRouteMeters < segments[0].startDistanceMeters) {
      return 0;
    }
    return segments.length - 1;
  }

  private findUpcomingSurfaceAlert(
    distanceAlongRouteMeters: number,
    currentSegIndex: number,
  ): UpcomingSurfaceAlert | null {
    const segments = this.route.segments;
    if (segments.length === 0) return null;

    const currentCategory: SurfaceCategory | null =
      currentSegIndex >= 0 ? segments[currentSegIndex].category : null;

    // Skip any immediately contiguous segments sharing the current rough category
    // so splitting an OSM way while already riding on cobblestones does not re-alert.
    let contiguousEndIndex = currentSegIndex;
    if (currentSegIndex >= 0 && currentCategory && isAlertableSurface(currentCategory)) {
      while (
        contiguousEndIndex + 1 < segments.length &&
        segments[contiguousEndIndex + 1].category === currentCategory
      ) {
        contiguousEndIndex++;
      }
    }

    let bestHighIdx = -1;
    let bestLowIdx = -1;

    for (let i = Math.max(0, contiguousEndIndex + 1); i < segments.length; i++) {
      const seg = segments[i];
      if (segmentLengthMeters(seg) <= 0) continue;

      const ahead = seg.startDistanceMeters - distanceAlongRouteMeters;
      if (ahead <= 0) continue;
      if (ahead > this.thresholds.surfaceAlertLookaheadMeters) break;

      if (isHighPriorityRough(seg.category)) {
        bestHighIdx = i;
        break;
      }
      if (seg.category === 'paving_stones' && bestLowIdx === -1) {
        bestLowIdx = i;
      }
    }

    const chosenIdx = bestHighIdx >= 0 ? bestHighIdx : bestLowIdx;
    if (chosenIdx < 0) return null;

    const first = segments[chosenIdx];
    const category = first.category;
    let lengthMeters = segmentLengthMeters(first);

    for (let j = chosenIdx + 1; j < segments.length; j++) {
      if (segments[j].category !== category) break;
      lengthMeters += segmentLengthMeters(segments[j]);
    }

    return {
      category,
      distanceMeters: Math.max(
        0,
        first.startDistanceMeters - distanceAlongRouteMeters,
      ),
      lengthMeters,
    };
  }

  private findUpcomingTrafficLightMeters(
    distanceAlongRouteMeters: number,
  ): number | null {
    const junctions = this.route.trafficLightJunctions;
    if (!Array.isArray(junctions) || junctions.length === 0) return null;

    let nearest: number | null = null;
    for (const j of junctions) {
      if (!Number.isFinite(j.distanceFromStartMeters)) continue;
      const delta = j.distanceFromStartMeters - distanceAlongRouteMeters;
      if (delta > 0 && delta <= this.thresholds.trafficLightLookaheadMeters) {
        if (nearest === null || delta < nearest) {
          nearest = delta;
        }
      }
    }
    return nearest;
  }

  private countRemainingTrafficLights(distanceAlongRouteMeters: number): number {
    const junctions = this.route.trafficLightJunctions;
    if (!Array.isArray(junctions) || junctions.length === 0) return 0;

    let remaining = 0;
    for (const j of junctions) {
      if (
        Number.isFinite(j.distanceFromStartMeters) &&
        j.distanceFromStartMeters >= distanceAlongRouteMeters
      ) {
        remaining++;
      }
    }
    return remaining;
  }

  private buildSnapshot(params: {
    rawPosition: LngLat;
    snappedPosition: LngLat;
    headingDeg: number;
    routeBearingDeg: number;
    speedMps: number | null;
    accuracyMeters: number | null;
    distanceAlongRouteMeters: number;
    remainingDistanceMeters: number;
    progressFraction: number;
    crossTrackErrorMeters: number;
    offRoute: boolean;
    arrived: boolean;
    nowMs: number;
  }): NavigationSnapshot {
    const speedKmh =
      params.speedMps !== null
        ? Math.round(params.speedMps * 3.6 * 10) / 10
        : null;

    const remainingDurationSeconds = this.computeRemainingDurationSeconds(
      params.remainingDistanceMeters,
      params.speedMps,
    );
    const etaTimestampMs =
      params.nowMs + Math.round(remainingDurationSeconds * 1000);

    const currentCueIndex = this.resolveCueIndex(
      params.distanceAlongRouteMeters,
    );
    const currentCue = this.cues[currentCueIndex];
    const distanceToNextTurnMeters = Math.max(
      0,
      currentCue.distanceFromStartMeters - params.distanceAlongRouteMeters,
    );
    const followingCue =
      currentCueIndex + 1 < this.cues.length
        ? this.cues[currentCueIndex + 1]
        : null;
    const distanceToFollowingTurnMeters = followingCue
      ? Math.max(
          0,
          followingCue.distanceFromStartMeters -
            params.distanceAlongRouteMeters,
        )
      : null;

    const currentSegIdx = this.findCurrentSegmentIndex(
      params.distanceAlongRouteMeters,
    );
    const currentSurface: SurfaceCategory =
      currentSegIdx >= 0 ? this.route.segments[currentSegIdx].category : 'unknown';

    const upcomingSurfaceAlert = this.findUpcomingSurfaceAlert(
      params.distanceAlongRouteMeters,
      currentSegIdx,
    );
    const upcomingTrafficLightMeters = this.findUpcomingTrafficLightMeters(
      params.distanceAlongRouteMeters,
    );
    const remainingTrafficLightsCount = this.countRemainingTrafficLights(
      params.distanceAlongRouteMeters,
    );

    return {
      routeId: this.route.id,
      routeName: this.route.name,
      rawPosition: params.rawPosition,
      snappedPosition: params.snappedPosition,
      headingDeg: params.headingDeg,
      routeBearingDeg: params.routeBearingDeg,
      speedKmh,
      accuracyMeters: params.accuracyMeters,
      distanceAlongRouteMeters: params.distanceAlongRouteMeters,
      totalDistanceMeters: this.totalDistanceMeters,
      remainingDistanceMeters: params.remainingDistanceMeters,
      remainingDurationSeconds,
      etaTimestampMs,
      progressFraction: params.progressFraction,
      crossTrackErrorMeters: params.crossTrackErrorMeters,
      offRoute: params.offRoute,
      arrived: params.arrived,
      cues: this.cues,
      currentCueIndex,
      currentCue,
      distanceToNextTurnMeters,
      followingCue,
      distanceToFollowingTurnMeters,
      currentSurface,
      upcomingSurfaceAlert,
      upcomingTrafficLightMeters,
      remainingTrafficLightsCount,
      travelMode: this.travelMode,
    };
  }
}
