import type {
  AnalyzedRoute,
  AnalyzedSegment,
  ElevationPoint,
  ElevationStats,
  RouteId,
  SurfaceCategory,
  SurfaceStats,
  TrafficSignalCluster,
  TurnInstruction,
  TurnManeuver,
} from '../types';

export interface BRouterGeoJson {
  type: 'FeatureCollection';
  features: Array<{
    type: 'Feature';
    properties: {
      'track-length'?: string;
      'filtered ascend'?: string;
      'plain-ascend'?: string;
      'total-time'?: string;
      messages?: string[][];
      voicehints?: Array<Array<number | string>>;
      times?: number[];
      [key: string]: unknown;
    };
    geometry: {
      type: 'LineString';
      coordinates: [number, number, number?][];
    };
  }>;
}

interface WayContextMeta {
  highway: string | null;
  bicycleRoad: boolean;
}

const COBBLESTONE_SURFACES = new Set([
  'cobblestone',
  'cobblestone:flattened',
  'unhewn_cobblestone',
  'sett',
  'stone',
  'pebblestone',
  'grass_paver',
]);

const PAVING_STONE_SURFACES = new Set([
  'paving_stones',
  'paving_stones:30',
  'paving_stones:20',
]);

const SMOOTH_SURFACES = new Set([
  'asphalt',
  'concrete',
  'concrete:plates',
  'paved',
]);

const UNPAVED_SURFACES = new Set([
  'unpaved',
  'gravel',
  'fine_gravel',
  'compacted',
  'ground',
  'dirt',
  'earth',
  'grass',
  'sand',
  'mud',
  'clay',
  'rock',
  'wood',
]);

const BAD_SMOOTHNESS = new Set([
  'bad',
  'very_bad',
  'horrible',
  'very_horrible',
  'impassable',
  'rough',
  'poor',
]);

const MAX_ELEVATION_PROFILE_POINTS = 160;

function toFiniteNumber(value: unknown, fallback: number): number {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

function round1(value: number): number {
  return Number.isFinite(value) ? Number(value.toFixed(1)) : 0;
}

export function parseTags(tagString: string): Record<string, string> {
  const tags: Record<string, string> = {};
  if (!tagString) return tags;
  for (const token of tagString.trim().split(/\s+/)) {
    const eq = token.indexOf('=');
    if (eq > 0) {
      tags[token.slice(0, eq)] = token.slice(eq + 1);
    }
  }
  return tags;
}

export function classifySegmentSurface(tags: Record<string, string>): SurfaceCategory {
  const cyclewaySurface = tags['cycleway:surface'];
  const surface = tags['surface'];
  const smoothness = tags['smoothness'];

  // Dedicated smooth cycleway overrides rough roadbed surface
  if (cyclewaySurface && SMOOTH_SURFACES.has(cyclewaySurface)) {
    return 'smooth';
  }
  if (cyclewaySurface && COBBLESTONE_SURFACES.has(cyclewaySurface)) {
    return 'cobblestone';
  }
  if (cyclewaySurface && PAVING_STONE_SURFACES.has(cyclewaySurface)) {
    return 'paving_stones';
  }
  if (cyclewaySurface && UNPAVED_SURFACES.has(cyclewaySurface)) {
    return 'unpaved';
  }

  if (surface && COBBLESTONE_SURFACES.has(surface)) {
    return 'cobblestone';
  }
  if (surface && UNPAVED_SURFACES.has(surface)) {
    return 'unpaved';
  }
  if (surface && PAVING_STONE_SURFACES.has(surface)) {
    return 'paving_stones';
  }
  if (smoothness && BAD_SMOOTHNESS.has(smoothness)) {
    return 'cobblestone';
  }
  if (surface && SMOOTH_SURFACES.has(surface)) {
    return 'smooth';
  }
  if (smoothness === 'excellent' || smoothness === 'good' || smoothness === 'very_good') {
    return 'smooth';
  }
  return 'unknown';
}

function hasRoughSmoothness(tags: Record<string, string>): boolean {
  const cyclewaySurface = tags['cycleway:surface'];
  if (cyclewaySurface && SMOOTH_SURFACES.has(cyclewaySurface)) {
    return false;
  }
  const smoothness = tags['smoothness'];
  return Boolean(smoothness && BAD_SMOOTHNESS.has(smoothness));
}

const CROSSING_SIGNALS_VALUES = new Set(['yes', 'separate', 'dedicated']);

export function isTrafficSignalNode(nodeTags: Record<string, string>): boolean {
  if (nodeTags['highway'] === 'traffic_signals') return true;

  const crossingSignals = nodeTags['crossing:signals'];
  if (crossingSignals && CROSSING_SIGNALS_VALUES.has(crossingSignals)) {
    return true;
  }

  if (
    nodeTags['crossing'] === 'traffic_signals' ||
    nodeTags['crossing'] === 'pedestrian_signals'
  ) {
    return true;
  }

  const trafficSignals = nodeTags['traffic_signals']?.trim();
  if (trafficSignals && trafficSignals !== 'no') {
    return true;
  }

  if (nodeTags['bicycle_signals'] === 'yes') {
    return true;
  }

  return false;
}

const SIDEPATH_HIGHWAYS = new Set(['cycleway', 'footway', 'path']);
const CROSSING_ONLY_TRAFFIC_SIGNALS = new Set([
  'crossing',
  'pedestrian_crossing',
  'cyclist_crossing',
]);

/**
 * Returns true when a signal node is tagged purely as a pedestrian/bike crossing
 * (rather than a full `highway=traffic_signals` road intersection).
 */
export function isPureCrossingSignalNode(nodeTags: Record<string, string>): boolean {
  if (!isTrafficSignalNode(nodeTags)) return false;
  if (nodeTags['highway'] === 'traffic_signals') return false;
  if (nodeTags['highway'] === 'crossing') return true;
  if (nodeTags['crossing'] === 'traffic_signals' || nodeTags['crossing'] === 'pedestrian_signals') {
    return true;
  }
  const crossingSignals = nodeTags['crossing:signals'];
  if (crossingSignals && CROSSING_SIGNALS_VALUES.has(crossingSignals)) {
    return true;
  }
  const tsVal = nodeTags['traffic_signals']?.trim();
  if (tsVal && CROSSING_ONLY_TRAFFIC_SIGNALS.has(tsVal)) {
    return true;
  }
  return false;
}

/**
 * Returns true when a way is a non-crossing parallel sidepath (`cycleway`, `footway`, `path`).
 */
export function isSidepathOnlyWay(wayTags: Record<string, string>): boolean {
  const hw = wayTags['highway'];
  if (!hw || !SIDEPATH_HIGHWAYS.has(hw)) return false;
  if (
    wayTags['footway'] === 'crossing' ||
    wayTags['cycleway'] === 'crossing' ||
    wayTags['path'] === 'crossing' ||
    Boolean(wayTags['crossing'])
  ) {
    return false;
  }
  return true;
}

/** Haversine distance in meters between two [lng, lat] points */
export function haversineMeters(
  lng1: number,
  lat1: number,
  lng2: number,
  lat2: number,
): number {
  if (
    !Number.isFinite(lng1) ||
    !Number.isFinite(lat1) ||
    !Number.isFinite(lng2) ||
    !Number.isFinite(lat2)
  ) {
    return 0;
  }
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const clampedA = Math.min(1, Math.max(0, a));
  return 2 * R * Math.atan2(Math.sqrt(clampedA), Math.sqrt(1 - clampedA));
}

export interface RawTrafficSignalNode {
  lng: number;
  lat: number;
  tags: string;
  distanceFromStartMeters?: number;
  source?: 'route' | 'proximity';
  offsetMeters?: number;
  nodeCount?: number;
}

/**
 * Clusters traffic signal nodes within ~32m so multi-node intersections count as one crossing.
 * Preserves source ('route' takes precedence over 'proximity') and minimum offsetMeters for proximity clusters.
 */
export function clusterTrafficSignals(
  nodes: RawTrafficSignalNode[],
  clusterRadiusMeters = 32,
): TrafficSignalCluster[] {
  const clusters: Array<{
    sumLng: number;
    sumLat: number;
    sumDist: number;
    pointCount: number;
    nodeCount: number;
    tags: string;
    source: 'route' | 'proximity';
    minOffsetMeters: number | undefined;
  }> = [];

  for (const node of nodes) {
    if (!Number.isFinite(node.lng) || !Number.isFinite(node.lat)) continue;

    let nearestCluster: (typeof clusters)[number] | null = null;
    let nearestDist = Infinity;

    for (const c of clusters) {
      const d = haversineMeters(
        c.sumLng / c.pointCount,
        c.sumLat / c.pointCount,
        node.lng,
        node.lat,
      );
      if (d <= clusterRadiusMeters && d < nearestDist) {
        nearestDist = d;
        nearestCluster = c;
      }
    }

    const distFromStart = toFiniteNumber(node.distanceFromStartMeters, 0);
    const nodeSource: 'route' | 'proximity' = node.source ?? 'route';
    const nodeWeight = Math.max(1, Math.round(toFiniteNumber(node.nodeCount, 1)));
    const nodeOffset =
      node.offsetMeters !== undefined && Number.isFinite(node.offsetMeters)
        ? node.offsetMeters
        : undefined;

    if (nearestCluster) {
      nearestCluster.sumLng += node.lng;
      nearestCluster.sumLat += node.lat;
      nearestCluster.sumDist += distFromStart;
      nearestCluster.pointCount += 1;
      nearestCluster.nodeCount += nodeWeight;

      if (nodeSource === 'route') {
        if (nearestCluster.source !== 'route') {
          nearestCluster.source = 'route';
          nearestCluster.minOffsetMeters = undefined;
          if (node.tags) {
            nearestCluster.tags = node.tags;
          }
        }
      } else if (nearestCluster.source === 'proximity' && nodeOffset !== undefined) {
        nearestCluster.minOffsetMeters =
          nearestCluster.minOffsetMeters === undefined
            ? nodeOffset
            : Math.min(nearestCluster.minOffsetMeters, nodeOffset);
      }
    } else {
      clusters.push({
        sumLng: node.lng,
        sumLat: node.lat,
        sumDist: distFromStart,
        pointCount: 1,
        nodeCount: nodeWeight,
        tags: node.tags,
        source: nodeSource,
        minOffsetMeters: nodeSource === 'proximity' ? nodeOffset : undefined,
      });
    }
  }

  return clusters
    .map((c) => {
      const cluster: TrafficSignalCluster = {
        id: '',
        lng: c.sumLng / c.pointCount,
        lat: c.sumLat / c.pointCount,
        nodeCount: c.nodeCount,
        distanceFromStartMeters: Math.round(c.sumDist / c.pointCount),
        tags: c.tags,
        source: c.source,
      };
      if (c.source === 'proximity' && c.minOffsetMeters !== undefined) {
        cluster.offsetMeters = c.minOffsetMeters;
      }
      return cluster;
    })
    .sort((a, b) => a.distanceFromStartMeters - b.distanceFromStartMeters)
    .map((cluster, idx) => ({
      ...cluster,
      id: `sig-${idx}`,
    }));
}

/**
 * Computes an intuitive 0..100 "Ride Smoothness" score with gentle unknown-tag calibration.
 */
export function computeSmoothnessScore(
  surfaceStats: SurfaceStats,
  distanceMeters: number,
  signalCount: number,
): number {
  const totalDist = Math.max(1, toFiniteNumber(distanceMeters, 1));
  const cobbleFraction = Math.min(1, Math.max(0, surfaceStats.cobblestone) / totalDist);
  const unpavedFraction = Math.min(1, Math.max(0, surfaceStats.unpaved) / totalDist);
  const paverFraction = Math.min(1, Math.max(0, surfaceStats.paving_stones) / totalDist);
  const unknownFraction = Math.min(1, Math.max(0, surfaceStats.unknown) / totalDist);
  const safeSignals = Math.max(0, toFiniteNumber(signalCount, 0));
  const signalsPerKm = safeSignals / Math.max(0.5, totalDist / 1000);

  const rawScore =
    100 -
    cobbleFraction * 180 -
    unpavedFraction * 120 -
    paverFraction * 45 -
    unknownFraction * 28 -
    Math.min(25, signalsPerKm * 7);
  return Number.isFinite(rawScore)
    ? Math.max(0, Math.min(100, Math.round(rawScore)))
    : 0;
}

/**
 * Finds the nearest point index along the geometry starting from `startIdx`
 * matching a BRouter message end coordinate.
 * Uses cosine-scaled distance at `targetLat`, scans a forward window (+250) first,
 * and falls back to scanning the remainder of the track if no match within ~25m is found.
 */
function findMatchingCoordIndex(
  coords: [number, number, number][],
  targetLng: number,
  targetLat: number,
  startIdx: number,
): number {
  if (coords.length === 0) return 0;
  const safeStart = Math.max(0, Math.min(startIdx, coords.length - 1));
  if (!Number.isFinite(targetLng) || !Number.isFinite(targetLat)) {
    return Math.min(safeStart + 1, coords.length - 1);
  }

  const cosLat = Math.max(0.01, Math.cos((targetLat * Math.PI) / 180));
  const scaledDist = (lng: number, lat: number) =>
    Math.hypot((lng - targetLng) * cosLat, lat - targetLat);

  const exactThresholdDeg = 0.000015; // ~1.6 m
  const windowMatchThresholdDeg = 0.000225; // ~25 m

  let bestIdx = Math.min(safeStart + 1, coords.length - 1);
  let bestDist = Infinity;

  const searchLimit = Math.min(coords.length, safeStart + 250);
  for (let i = safeStart; i < searchLimit; i++) {
    const d = scaledDist(coords[i][0], coords[i][1]);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
      if (d < exactThresholdDeg) return bestIdx;
    }
  }

  // Fallback: scan the rest of the track when no close match existed in the local window
  if (bestDist > windowMatchThresholdDeg && searchLimit < coords.length) {
    for (let i = searchLimit; i < coords.length; i++) {
      const d = scaledDist(coords[i][0], coords[i][1]);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
        if (d < exactThresholdDeg) break;
      }
    }
  }

  return bestIdx;
}

/**
 * Exact command-code mapping matching upstream `abrensch/brouter` `VoiceHint.java`.
 */
function mapVoiceHintCommand(
  cmdCode: number,
  exitNumber: number,
): { maneuver: TurnManeuver; text: string } {
  switch (cmdCode) {
    case 1: // C
      return { maneuver: 'continue', text: 'Continue straight' };
    case 2: // TL
      return { maneuver: 'turn-left', text: 'Turn left' };
    case 3: // TSLL
      return { maneuver: 'slight-left', text: 'Turn slight left' };
    case 4: // TSHL
      return { maneuver: 'sharp-left', text: 'Turn sharp left' };
    case 5: // TR
      return { maneuver: 'turn-right', text: 'Turn right' };
    case 6: // TSLR
      return { maneuver: 'slight-right', text: 'Turn slight right' };
    case 7: // TSHR
      return { maneuver: 'sharp-right', text: 'Turn sharp right' };
    case 8: // KL
      return { maneuver: 'keep-left', text: 'Keep left' };
    case 9: // KR
      return { maneuver: 'keep-right', text: 'Keep right' };
    case 10: // TLU
    case 11: // TRU
    case 15: // TU
      return { maneuver: 'u-turn', text: 'Make a U-turn' };
    case 12: // OFFR
      return { maneuver: 'continue', text: 'Follow route' };
    case 13: // RNDB
    case 14: // RNLB
      return {
        maneuver: 'roundabout',
        text:
          exitNumber > 0
            ? `At roundabout, take exit ${exitNumber}`
            : 'Enter roundabout',
      };
    case 17: // EL
      return { maneuver: 'keep-left', text: 'Exit left' };
    case 18: // ER
      return { maneuver: 'keep-right', text: 'Exit right' };
    case 100: // END
      return { maneuver: 'arrive', text: 'Arrive at destination' };
    default:
      return { maneuver: 'continue', text: 'Continue straight' };
  }
}

function isBikewayMeta(meta: WayContextMeta | undefined): boolean {
  return Boolean(meta && (meta.highway === 'cycleway' || meta.bicycleRoad));
}

function enrichTurnText(
  baseText: string,
  maneuver: TurnManeuver,
  inCategory: SurfaceCategory,
  outCategory: SurfaceCategory,
  inMeta: WayContextMeta | undefined,
  outMeta: WayContextMeta | undefined,
): string {
  if (maneuver === 'arrive') return baseText;

  let text = baseText;

  if (
    maneuver !== 'roundabout' &&
    isBikewayMeta(outMeta) &&
    !isBikewayMeta(inMeta)
  ) {
    text += ' onto bikeway';
  }

  if (outCategory === 'cobblestone' && inCategory !== 'cobblestone') {
    text += ' (cobblestone ahead)';
  } else if (outCategory === 'unpaved' && inCategory !== 'unpaved') {
    text += ' (unpaved ahead)';
  }

  return text;
}

export interface DecodeVoiceHintsContext {
  rawToCleanIdx?: number[];
  incomingCategories?: SurfaceCategory[];
  outgoingCategories?: SurfaceCategory[];
  incomingMeta?: WayContextMeta[];
  outgoingMeta?: WayContextMeta[];
}

export function decodeVoiceHints(
  rawHints: Array<Array<number | string>> | undefined,
  coordinates: [number, number, number][],
  routeDist: number[],
  coordCategories: SurfaceCategory[],
  totalDistanceMeters: number,
  context?: DecodeVoiceHintsContext,
): TurnInstruction[] {
  if (!Array.isArray(rawHints) || rawHints.length === 0 || coordinates.length === 0) {
    return [];
  }

  const instructions: TurnInstruction[] = [];
  const lastIdx = coordinates.length - 1;
  const rawToCleanIdx = context?.rawToCleanIdx;

  for (const tuple of rawHints) {
    if (!Array.isArray(tuple) || tuple.length < 2) continue;

    const rawCoordIdx = toFiniteNumber(tuple[0], -1);
    const cmdCode = Math.round(toFiniteNumber(tuple[1], 1));
    if (rawCoordIdx < 0) continue;

    const roundedRawIdx = Math.round(rawCoordIdx);
    const mappedIdx =
      rawToCleanIdx && rawToCleanIdx.length > 0
        ? rawToCleanIdx[
            Math.max(0, Math.min(rawToCleanIdx.length - 1, roundedRawIdx))
          ]
        : roundedRawIdx;
    const coordIndex = Math.max(0, Math.min(lastIdx, mappedIdx));

    const exitNo = Math.max(0, Math.round(toFiniteNumber(tuple[2], 0)));
    const turnAngleDeg = Math.round(toFiniteNumber(tuple[4], 0));

    const outCategory =
      context?.outgoingCategories?.[coordIndex] ??
      coordCategories[coordIndex] ??
      'unknown';
    const inCategory =
      context?.incomingCategories?.[coordIndex] ??
      (coordIndex > 0 ? (coordCategories[coordIndex - 1] ?? outCategory) : outCategory);
    const outMeta = context?.outgoingMeta?.[coordIndex];
    const inMeta = context?.incomingMeta?.[coordIndex];

    // Prune noisy "Continue straight" (cmd=1) micro-cues with <20 deg angle & no surface change
    if (
      cmdCode === 1 &&
      Math.abs(turnAngleDeg) < 20 &&
      outCategory === inCategory
    ) {
      continue;
    }

    const { maneuver, text: baseText } = mapVoiceHintCommand(cmdCode, exitNo);
    const text = enrichTurnText(
      baseText,
      maneuver,
      inCategory,
      outCategory,
      inMeta,
      outMeta,
    );
    const coord = coordinates[coordIndex];
    const distFromStart = Math.round(routeDist[coordIndex] ?? 0);

    const item: TurnInstruction = {
      index: instructions.length,
      coordIndex,
      lng: coord[0],
      lat: coord[1],
      maneuver,
      text,
      distanceFromStartMeters: distFromStart,
      segmentDistanceMeters: 0,
      turnAngleDeg,
      surfaceCategory: outCategory,
    };

    if (maneuver === 'roundabout' && exitNo > 0) {
      item.exitNumber = exitNo;
    }

    instructions.push(item);
  }

  if (instructions.length === 0) {
    return [];
  }

  // Append final arrival instruction unless BRouter already emitted cmd=100 (END)
  const finalDist = Math.round(routeDist[lastIdx] ?? totalDistanceMeters);
  if (instructions[instructions.length - 1].maneuver !== 'arrive') {
    const dest = coordinates[lastIdx];
    const finalCat =
      context?.incomingCategories?.[lastIdx] ??
      coordCategories[lastIdx] ??
      'unknown';
    instructions.push({
      index: instructions.length,
      coordIndex: lastIdx,
      lng: dest[0],
      lat: dest[1],
      maneuver: 'arrive',
      text: 'Arrive at destination',
      distanceFromStartMeters: finalDist,
      segmentDistanceMeters: 0,
      turnAngleDeg: 0,
      surfaceCategory: finalCat,
    });
  }

  // Recompute sequential indices and accurate leg distances between kept instructions
  for (let i = 0; i < instructions.length; i++) {
    instructions[i].index = i;
    if (instructions[i].maneuver === 'arrive') {
      instructions[i].segmentDistanceMeters = 0;
    } else {
      const nextDist =
        i + 1 < instructions.length
          ? instructions[i + 1].distanceFromStartMeters
          : finalDist;
      instructions[i].segmentDistanceMeters = Math.max(
        0,
        nextDist - instructions[i].distanceFromStartMeters,
      );
    }
  }

  return instructions;
}

function computeHysteresisAscendDescend(
  coordinates: [number, number, number][],
  deadbandMeters = 1.5,
): { ascend: number; descend: number } {
  if (coordinates.length < 2) return { ascend: 0, descend: 0 };

  let refEle = coordinates[0][2];
  let ascend = 0;
  let descend = 0;

  for (let i = 1; i < coordinates.length; i++) {
    const ele = coordinates[i][2];
    const diff = ele - refEle;
    if (diff >= deadbandMeters) {
      ascend += diff;
      refEle = ele;
    } else if (diff <= -deadbandMeters) {
      descend += -diff;
      refEle = ele;
    }
  }

  return { ascend: Math.round(ascend), descend: Math.round(descend) };
}

function computeSmoothedGrades(
  coordinates: [number, number, number][],
  routeDist: number[],
  minWindowMeters = 30,
): number[] {
  const n = coordinates.length;
  const grades = new Array<number>(n).fill(0);
  if (n < 2) return grades;

  for (let i = 0; i < n; i++) {
    let lo = i;
    let hi = i;
    while (routeDist[hi] - routeDist[lo] < minWindowMeters && (lo > 0 || hi < n - 1)) {
      if (lo > 0) lo--;
      if (hi < n - 1) hi++;
    }
    const span = routeDist[hi] - routeDist[lo];
    if (span >= 5) {
      const rawGrade = ((coordinates[hi][2] - coordinates[lo][2]) / span) * 100;
      grades[i] = round1(Math.max(-35, Math.min(35, rawGrade)));
    }
  }

  return grades;
}

function buildElevationProfileAndStats(
  coordinates: [number, number, number][],
  routeDist: number[],
  coordCategories: SurfaceCategory[],
  rawFilteredAscend: unknown,
  rawPlainAscend: unknown,
): { elevationProfile: ElevationPoint[]; elevationStats: ElevationStats } {
  const n = coordinates.length;
  if (n === 0) {
    return {
      elevationProfile: [],
      elevationStats: {
        ascendMeters: 0,
        descendMeters: 0,
        minElevationMeters: 0,
        maxElevationMeters: 0,
        maxGradePercent: 0,
        minGradePercent: 0,
      },
    };
  }

  const grades = computeSmoothedGrades(coordinates, routeDist);

  let minEle = coordinates[0][2];
  let maxEle = coordinates[0][2];
  let minEleIdx = 0;
  let maxEleIdx = 0;
  let maxGrade = grades[0];
  let minGrade = grades[0];
  let maxGradeIdx = 0;
  let minGradeIdx = 0;

  for (let i = 1; i < n; i++) {
    const ele = coordinates[i][2];
    if (ele < minEle) {
      minEle = ele;
      minEleIdx = i;
    }
    if (ele > maxEle) {
      maxEle = ele;
      maxEleIdx = i;
    }
    if (grades[i] > maxGrade) {
      maxGrade = grades[i];
      maxGradeIdx = i;
    }
    if (grades[i] < minGrade) {
      minGrade = grades[i];
      minGradeIdx = i;
    }
  }

  const fallbackGain = computeHysteresisAscendDescend(coordinates);
  const parsedAscend = Number(rawFilteredAscend);
  const ascendMeters =
    rawFilteredAscend !== undefined && Number.isFinite(parsedAscend) && parsedAscend >= 0
      ? Math.round(parsedAscend)
      : fallbackGain.ascend;

  const parsedPlainAscend = Number(rawPlainAscend);
  const descendMeters =
    rawPlainAscend !== undefined && Number.isFinite(parsedPlainAscend)
      ? Math.max(0, Math.round(ascendMeters - parsedPlainAscend))
      : fallbackGain.descend;

  const elevationStats: ElevationStats = {
    ascendMeters,
    descendMeters,
    minElevationMeters: round1(minEle),
    maxElevationMeters: round1(maxEle),
    maxGradePercent: round1(maxGrade),
    minGradePercent: round1(minGrade),
  };

  let selectedIndices: number[];
  if (n <= MAX_ELEVATION_PROFILE_POINTS) {
    selectedIndices = Array.from({ length: n }, (_, i) => i);
  } else {
    const forced = new Set<number>([
      0,
      n - 1,
      minEleIdx,
      maxEleIdx,
      maxGradeIdx,
      minGradeIdx,
    ]);

    // Bucket interior indices [1..n-2] and preserve min + max elevation per bucket
    const remainingBudget = Math.max(2, MAX_ELEVATION_PROFILE_POINTS - forced.size);
    const bucketCount = Math.max(1, Math.floor(remainingBudget / 2));
    const interiorSpan = n - 2;

    for (let b = 0; b < bucketCount; b++) {
      const start = 1 + Math.floor((b * interiorSpan) / bucketCount);
      const end = Math.max(
        start + 1,
        1 + Math.floor(((b + 1) * interiorSpan) / bucketCount),
      );
      let bMinIdx = start;
      let bMaxIdx = start;
      for (let i = start; i < end && i < n - 1; i++) {
        if (coordinates[i][2] < coordinates[bMinIdx][2]) bMinIdx = i;
        if (coordinates[i][2] > coordinates[bMaxIdx][2]) bMaxIdx = i;
      }
      forced.add(bMinIdx);
      forced.add(bMaxIdx);
    }

    selectedIndices = Array.from(forced).sort((a, b) => a - b);
    if (selectedIndices.length > MAX_ELEVATION_PROFILE_POINTS) {
      const trimmed = selectedIndices.slice(0, MAX_ELEVATION_PROFILE_POINTS - 1);
      trimmed.push(n - 1);
      selectedIndices = trimmed;
    }
  }

  const elevationProfile: ElevationPoint[] = selectedIndices.map((idx) => ({
    distanceMeters: round1(routeDist[idx]),
    elevationMeters: round1(coordinates[idx][2]),
    gradePercent: grades[idx],
    lng: coordinates[idx][0],
    lat: coordinates[idx][1],
    coordIndex: idx,
    category: coordCategories[idx] ?? 'unknown',
  }));

  return { elevationProfile, elevationStats };
}

export function analyzeBRouterGeoJson(
  geojson: BRouterGeoJson,
  id: RouteId,
  name: string,
  profileUsed: string,
): AnalyzedRoute {
  const feature = geojson.features?.[0];
  if (!feature || !feature.geometry || !Array.isArray(feature.geometry.coordinates)) {
    throw new Error('BRouter returned an empty route.');
  }

  const props = feature.properties ?? {};
  const rawCoords = feature.geometry.coordinates;

  // Sanitize coordinates while preserving raw->clean index mapping so voicehints never drift
  const coordinates: [number, number, number][] = [];
  const rawToCleanIdx: number[] = new Array<number>(rawCoords.length).fill(0);
  let lastValidEle = 0;

  for (let rawIdx = 0; rawIdx < rawCoords.length; rawIdx++) {
    const c = rawCoords[rawIdx];
    if (!Array.isArray(c) || !Number.isFinite(c[0]) || !Number.isFinite(c[1])) {
      rawToCleanIdx[rawIdx] = Math.max(0, coordinates.length - 1);
      continue;
    }
    const ele = c[2] !== undefined && Number.isFinite(c[2]) ? c[2] : lastValidEle;
    lastValidEle = ele;
    coordinates.push([c[0], c[1], ele]);
    rawToCleanIdx[rawIdx] = coordinates.length - 1;
  }

  if (coordinates.length === 0) {
    throw new Error('BRouter returned a route with no valid coordinates.');
  }

  // Precompute cumulative Haversine distances along the full track
  const cumDist: number[] = new Array<number>(coordinates.length).fill(0);
  for (let i = 1; i < coordinates.length; i++) {
    cumDist[i] =
      cumDist[i - 1] +
      haversineMeters(
        coordinates[i - 1][0],
        coordinates[i - 1][1],
        coordinates[i][0],
        coordinates[i][1],
      );
  }

  // Unified distance axis shared by segments, elevationProfile, signals, and turnInstructions
  const routeDist: number[] = cumDist.slice();

  const trackGeomMeters = cumDist[coordinates.length - 1] ?? 0;
  const distanceMeters = Math.max(
    0,
    toFiniteNumber(props['track-length'], trackGeomMeters),
  );
  const durationSeconds = Math.max(0, toFiniteNumber(props['total-time'], 0));

  const surfaceStats: SurfaceStats = {
    smooth: 0,
    paving_stones: 0,
    cobblestone: 0,
    unpaved: 0,
    unknown: 0,
  };

  const coordCategories: SurfaceCategory[] = new Array<SurfaceCategory>(
    coordinates.length,
  ).fill('unknown');
  const incomingCategories: SurfaceCategory[] = new Array<SurfaceCategory>(
    coordinates.length,
  ).fill('unknown');
  const outgoingCategories: SurfaceCategory[] = new Array<SurfaceCategory>(
    coordinates.length,
  ).fill('unknown');
  const incomingMeta: WayContextMeta[] = new Array<WayContextMeta>(coordinates.length);
  const outgoingMeta: WayContextMeta[] = new Array<WayContextMeta>(coordinates.length);

  const segments: AnalyzedSegment[] = [];
  const rawSignalNodes: RawTrafficSignalNode[] = [];

  const messages = Array.isArray(props.messages) ? props.messages : [];
  const header = messages.length > 1 && Array.isArray(messages[0]) ? messages[0] : null;
  const col = (key: string) => (header ? header.indexOf(key) : -1);
  const lngIdx = col('Longitude');
  const latIdx = col('Latitude');
  const distIdx = col('Distance');
  const wayTagsIdx = col('WayTags');
  const nodeTagsIdx = col('NodeTags');
  const timeIdx = col('Time');

  if (header && lngIdx >= 0 && latIdx >= 0) {
    let cursorIdx = 0;
    let prevCumulativeTime = 0;
    let cumulativeSegDist = 0;
    let lastCategory: SurfaceCategory = 'unknown';
    let lastMeta: WayContextMeta = { highway: null, bicycleRoad: false };
    let hasParsedAnySegment = false;

    for (let i = 1; i < messages.length; i++) {
      const row = messages[i];
      if (!Array.isArray(row)) continue;

      const rawLng = toFiniteNumber(row[lngIdx], Number.NaN);
      const rawLat = toFiniteNumber(row[latIdx], Number.NaN);
      if (!Number.isFinite(rawLng) || !Number.isFinite(rawLat)) continue;

      const msgLng = rawLng / 1_000_000;
      const msgLat = rawLat / 1_000_000;
      const segDist = distIdx >= 0 ? Math.max(0, toFiniteNumber(row[distIdx], 0)) : 0;
      const rawWayTags = wayTagsIdx >= 0 ? (row[wayTagsIdx] ?? '') : '';
      const rawNodeTags = nodeTagsIdx >= 0 ? (row[nodeTagsIdx] ?? '') : '';
      const cumulativeTime =
        timeIdx >= 0
          ? toFiniteNumber(row[timeIdx], prevCumulativeTime)
          : prevCumulativeTime;
      const segTime = Math.max(0, cumulativeTime - prevCumulativeTime);
      prevCumulativeTime = cumulativeTime;

      const wayTags = parseTags(rawWayTags);
      const nodeTags = parseTags(rawNodeTags);
      const category = classifySegmentSurface(wayTags);
      const isRoughSmoothness = hasRoughSmoothness(wayTags);
      const wayMeta: WayContextMeta = {
        highway: wayTags['highway'] ?? null,
        bicycleRoad: wayTags['bicycle_road'] === 'yes',
      };

      const endIdx = findMatchingCoordIndex(coordinates, msgLng, msgLat, cursorIdx);

      const startDistanceMeters = cumulativeSegDist;
      const endDistanceMeters = startDistanceMeters + segDist;
      cumulativeSegDist = endDistanceMeters;

      // Collect traffic signals, skipping pure street-crossing nodes when riding straight
      // along a parallel non-crossing sidepath (T-junction where a crosswalk meets the sidepath).
      if (isTrafficSignalNode(nodeTags)) {
        let skipParallelSidepathCrossing = false;
        if (isPureCrossingSignalNode(nodeTags) && isSidepathOnlyWay(wayTags)) {
          // Look ahead to the next message row with WayTags to inspect the outgoing way
          let nextWayTags: Record<string, string> | null = null;
          for (let j = i + 1; j < messages.length; j++) {
            const nextRow = messages[j];
            if (!Array.isArray(nextRow)) continue;
            const nextRawWay = wayTagsIdx >= 0 ? (nextRow[wayTagsIdx] ?? '') : '';
            if (nextRawWay.trim().length > 0) {
              nextWayTags = parseTags(nextRawWay);
              break;
            }
          }
          if (nextWayTags && isSidepathOnlyWay(nextWayTags)) {
            skipParallelSidepathCrossing = true;
          }
        }

        if (!skipParallelSidepathCrossing) {
          rawSignalNodes.push({
            lng: msgLng,
            lat: msgLat,
            tags: rawNodeTags,
            distanceFromStartMeters: endDistanceMeters,
            source: 'route',
          });
        }
      }

      // Skip degenerate zero-length synthetic segments (e.g. node-only barrier/signal rows)
      if (endIdx === cursorIdx && segDist === 0) {
        continue;
      }

      surfaceStats[category] += segDist;
      lastCategory = category;
      lastMeta = wayMeta;
      hasParsedAnySegment = true;

      // Calibrate unified routeDist along [cursorIdx..endIdx] using Haversine proportions
      const geomStart = cumDist[cursorIdx];
      const geomSpan = cumDist[endIdx] - geomStart;
      routeDist[cursorIdx] = startDistanceMeters;
      for (let k = cursorIdx + 1; k <= endIdx; k++) {
        routeDist[k] =
          geomSpan > 1e-6
            ? startDistanceMeters + ((cumDist[k] - geomStart) / geomSpan) * segDist
            : endDistanceMeters;
      }

      // Track incoming/outgoing categories & way metadata cleanly across segment boundaries
      for (let k = cursorIdx; k < endIdx; k++) {
        outgoingCategories[k] = category;
        outgoingMeta[k] = wayMeta;
      }
      for (let k = cursorIdx + 1; k <= endIdx; k++) {
        incomingCategories[k] = category;
        incomingMeta[k] = wayMeta;
        coordCategories[k] = category;
      }
      if (cursorIdx === 0) {
        coordCategories[0] = category;
        incomingCategories[0] = category;
        incomingMeta[0] = wayMeta;
      }

      const slice: [number, number][] = [];
      for (let k = cursorIdx; k <= endIdx; k++) {
        slice.push([coordinates[k][0], coordinates[k][1]]);
      }
      if (slice.length === 1) {
        slice.push([msgLng, msgLat]);
      }

      const startEle = coordinates[cursorIdx][2];
      const endEle = coordinates[endIdx][2];
      const avgGradePercent =
        segDist >= 5
          ? round1(Math.max(-35, Math.min(35, ((endEle - startEle) / segDist) * 100)))
          : 0;

      cursorIdx = endIdx;

      if (slice.length >= 2) {
        segments.push({
          coordinates: slice,
          distanceMeters: segDist,
          startDistanceMeters,
          endDistanceMeters,
          timeSeconds: segTime,
          avgGradePercent,
          category,
          isRoughSmoothness,
          surfaceTag: wayTags['surface'] ?? null,
          cyclewaySurfaceTag: wayTags['cycleway:surface'] ?? null,
          smoothnessTag: wayTags['smoothness'] ?? null,
          highwayTag: wayTags['highway'] ?? null,
          rawWayTags,
        });
      }
    }

    // Propagate final segment category & calibrated distance to any trailing geometry vertices
    if (hasParsedAnySegment) {
      outgoingCategories[cursorIdx] = lastCategory;
      outgoingMeta[cursorIdx] = lastMeta;
      for (let k = cursorIdx + 1; k < coordinates.length; k++) {
        routeDist[k] = cumulativeSegDist + (cumDist[k] - cumDist[cursorIdx]);
        coordCategories[k] = lastCategory;
        incomingCategories[k] = lastCategory;
        outgoingCategories[k] = lastCategory;
        incomingMeta[k] = lastMeta;
        outgoingMeta[k] = lastMeta;
      }
    }
  } else {
    surfaceStats.unknown = distanceMeters;
    const totalEleDelta =
      coordinates[coordinates.length - 1][2] - coordinates[0][2];
    const avgGradePercent =
      distanceMeters >= 5
        ? round1(Math.max(-35, Math.min(35, (totalEleDelta / distanceMeters) * 100)))
        : 0;

    segments.push({
      coordinates: coordinates.map(([lng, lat]) => [lng, lat]),
      distanceMeters,
      startDistanceMeters: 0,
      endDistanceMeters: round1(routeDist[coordinates.length - 1] ?? distanceMeters),
      timeSeconds: durationSeconds,
      avgGradePercent,
      category: 'unknown',
      isRoughSmoothness: false,
      surfaceTag: null,
      cyclewaySurfaceTag: null,
      smoothnessTag: null,
      highwayTag: null,
      rawWayTags: '',
    });
  }

  const { elevationProfile, elevationStats } = buildElevationProfileAndStats(
    coordinates,
    routeDist,
    coordCategories,
    props['filtered ascend'],
    props['plain-ascend'],
  );

  const turnInstructions = decodeVoiceHints(
    props.voicehints,
    coordinates,
    routeDist,
    coordCategories,
    distanceMeters,
    {
      rawToCleanIdx,
      incomingCategories,
      outgoingCategories,
      incomingMeta,
      outgoingMeta,
    },
  );

  const trafficLightJunctions = clusterTrafficSignals(rawSignalNodes);
  const roughMeters = surfaceStats.cobblestone + surfaceStats.unpaved;
  const stoneAndPaverMeters = roughMeters + surfaceStats.paving_stones;

  const knownMeters =
    surfaceStats.smooth +
    surfaceStats.paving_stones +
    surfaceStats.cobblestone +
    surfaceStats.unpaved;
  const categorizedTotal = knownMeters + surfaceStats.unknown;
  const knownSurfaceFraction =
    categorizedTotal > 0
      ? Math.max(0, Math.min(1, Number((knownMeters / categorizedTotal).toFixed(3))))
      : 0;

  const smoothnessScore = computeSmoothnessScore(
    surfaceStats,
    distanceMeters,
    trafficLightJunctions.length,
  );

  return {
    id,
    name,
    distanceMeters,
    durationSeconds,
    ascendMeters: elevationStats.ascendMeters,
    descendMeters: elevationStats.descendMeters,
    elevationStats,
    elevationProfile,
    turnInstructions,
    knownSurfaceFraction,
    coordinates,
    segments,
    surfaceStats,
    roughMeters,
    stoneAndPaverMeters,
    trafficLightJunctions,
    rawTrafficLightNodes: rawSignalNodes.length,
    smoothnessScore,
    profileUsed,
  };
}
