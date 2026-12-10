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
      [key: string]: unknown;
    };
    geometry: {
      type: 'LineString';
      coordinates: [number, number, number?][];
    };
  }>;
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
  'concrete:lanes',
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

function safeFinite(val: unknown, fallback = 0): number {
  const n = typeof val === 'number' ? val : Number(val);
  return Number.isFinite(n) ? n : fallback;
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

export function isTrafficSignalNode(nodeTags: Record<string, string>): boolean {
  if (nodeTags['highway'] === 'traffic_signals') return true;
  if (
    nodeTags['highway'] === 'crossing' &&
    (nodeTags['crossing'] === 'traffic_signals' ||
      nodeTags['crossing'] === 'pedestrian_signals')
  ) {
    return true;
  }
  return false;
}

/** Haversine distance in meters between two [lng, lat] points */
export function haversineMeters(
  lng1: number,
  lat1: number,
  lng2: number,
  lat2: number,
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const a = Math.min(
    1,
    Math.max(0, sinLat * sinLat + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * sinLng * sinLng),
  );
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Clusters traffic signal nodes within 35m so multi-node intersections count as one crossing.
 */
export function clusterTrafficSignals(
  nodes: Array<{
    lng: number;
    lat: number;
    tags: string;
    distanceFromStartMeters?: number;
  }>,
  clusterRadiusMeters = 35,
): TrafficSignalCluster[] {
  const clusters: Array<{
    sumLng: number;
    sumLat: number;
    count: number;
    minDistFromStart: number;
    tags: string;
  }> = [];

  for (const node of nodes) {
    const distFromStart = safeFinite(node.distanceFromStartMeters, 0);
    const existing = clusters.find(
      (c) =>
        haversineMeters(c.sumLng / c.count, c.sumLat / c.count, node.lng, node.lat) <=
        clusterRadiusMeters,
    );
    if (existing) {
      existing.sumLng += node.lng;
      existing.sumLat += node.lat;
      existing.count += 1;
      existing.minDistFromStart = Math.min(existing.minDistFromStart, distFromStart);
    } else {
      clusters.push({
        sumLng: node.lng,
        sumLat: node.lat,
        count: 1,
        minDistFromStart: distFromStart,
        tags: node.tags,
      });
    }
  }

  return clusters.map((c, idx) => ({
    id: `sig-${idx}`,
    lng: c.sumLng / c.count,
    lat: c.sumLat / c.count,
    nodeCount: c.count,
    distanceFromStartMeters: c.minDistFromStart,
    tags: c.tags,
  }));
}

/**
 * Finds the nearest point index along the geometry starting from `startIdx`
 * matching a BRouter message end coordinate. Searches a fast near window first
 * and expands to the remainder of the track if a single OSM way spans >250 points.
 */
function findMatchingCoordIndex(
  coords: [number, number, number][],
  targetLng: number,
  targetLat: number,
  startIdx: number,
): number {
  const maxIdx = coords.length - 1;
  if (startIdx >= maxIdx) return maxIdx;

  let bestIdx = Math.min(startIdx + 1, maxIdx);
  let bestDist = Infinity;

  const nearLimit = Math.min(coords.length, startIdx + 250);
  for (let i = startIdx; i < nearLimit; i++) {
    const d = Math.hypot(coords[i][0] - targetLng, coords[i][1] - targetLat);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
      if (d < 0.000015) return bestIdx; // ~1.5 meters exact match
    }
  }

  // If no close match in the first 250 vertices, scan the rest of the track
  if (bestDist > 0.00015 && nearLimit < coords.length) {
    for (let i = nearLimit; i < coords.length; i++) {
      const d = Math.hypot(coords[i][0] - targetLng, coords[i][1] - targetLat);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
        if (d < 0.000015) return bestIdx;
      }
    }
  }

  return bestIdx;
}

function mapVoiceHintCommand(
  cmd: number,
  exitNumber: number,
): { maneuver: TurnManeuver; text: string } {
  switch (cmd) {
    case 1:
      return { maneuver: 'continue', text: 'Continue straight' };
    case 2:
      return { maneuver: 'slight-left', text: 'Turn slight left' };
    case 3:
      return { maneuver: 'turn-left', text: 'Turn left' };
    case 4:
      return { maneuver: 'turn-left', text: 'Turn left' };
    case 5:
      return { maneuver: 'sharp-left', text: 'Turn sharp left' };
    case 6:
      return { maneuver: 'turn-right', text: 'Turn right' };
    case 7:
      return { maneuver: 'slight-right', text: 'Turn slight right' };
    case 8:
      return { maneuver: 'sharp-right', text: 'Turn sharp right' };
    case 9:
      return { maneuver: 'keep-left', text: 'Keep left' };
    case 10:
      return { maneuver: 'keep-right', text: 'Keep right' };
    case 11:
      return { maneuver: 'u-turn', text: 'Make a U-turn' };
    case 12:
    case 13:
    case 14: {
      const exitStr = exitNumber > 0 ? ` (exit ${exitNumber})` : '';
      return { maneuver: 'roundabout', text: `Take roundabout${exitStr}` };
    }
    default:
      return { maneuver: 'continue', text: 'Continue along route' };
  }
}

function computeCumulativeDistances(coords: [number, number, number][]): number[] {
  const cum: number[] = [0];
  let running = 0;
  for (let i = 1; i < coords.length; i++) {
    running += haversineMeters(coords[i - 1][0], coords[i - 1][1], coords[i][0], coords[i][1]);
    cum.push(running);
  }
  return cum;
}

function buildElevationProfileAndStats(
  coords: [number, number, number][],
  cumDist: number[],
  coordCategories: SurfaceCategory[],
  reportedAscend: number | null,
): { profile: ElevationPoint[]; stats: ElevationStats } {
  if (coords.length === 0) {
    return {
      profile: [],
      stats: {
        ascendMeters: 0,
        descendMeters: 0,
        minElevationMeters: 0,
        maxElevationMeters: 0,
        maxGradePercent: 0,
        minGradePercent: 0,
      },
    };
  }

  let calcAscend = 0;
  let calcDescend = 0;
  let minEle = Infinity;
  let maxEle = -Infinity;
  let maxGrade = 0;
  let minGrade = 0;

  const profile: ElevationPoint[] = [];

  for (let i = 0; i < coords.length; i++) {
    const [lng, lat, rawEle] = coords[i];
    const ele = safeFinite(rawEle, 0);
    if (ele < minEle) minEle = ele;
    if (ele > maxEle) maxEle = ele;

    let grade = 0;
    if (i > 0) {
      const prevEle = safeFinite(coords[i - 1][2], ele);
      const dEle = ele - prevEle;
      const dDist = cumDist[i] - cumDist[i - 1];
      if (dEle > 0) calcAscend += dEle;
      else if (dEle < 0) calcDescend += Math.abs(dEle);

      if (dDist >= 2) {
        grade = Math.max(-35, Math.min(35, (dEle / dDist) * 100));
        if (grade > maxGrade) maxGrade = grade;
        if (grade < minGrade) minGrade = grade;
      }
    }

    profile.push({
      distanceMeters: cumDist[i],
      elevationMeters: ele,
      gradePercent: Number(grade.toFixed(1)),
      lng,
      lat,
      coordIndex: i,
      category: coordCategories[i] ?? 'unknown',
    });
  }

  const ascendMeters =
    reportedAscend !== null && reportedAscend >= 0 ? reportedAscend : Math.round(calcAscend);
  const descendMeters = Math.round(calcDescend);

  return {
    profile,
    stats: {
      ascendMeters,
      descendMeters,
      minElevationMeters: Number.isFinite(minEle) ? minEle : 0,
      maxElevationMeters: Number.isFinite(maxEle) ? maxEle : 0,
      maxGradePercent: Number(maxGrade.toFixed(1)),
      minGradePercent: Number(minGrade.toFixed(1)),
    },
  };
}

function parseTurnInstructions(
  voicehints: Array<Array<number | string>> | undefined,
  coords: [number, number, number][],
  cumDist: number[],
  coordCategories: SurfaceCategory[],
): TurnInstruction[] {
  if (!Array.isArray(voicehints) || voicehints.length === 0 || coords.length === 0) {
    return [];
  }

  const instructions: TurnInstruction[] = [];
  for (let i = 0; i < voicehints.length; i++) {
    const row = voicehints[i];
    if (!Array.isArray(row) || row.length < 2) continue;

    const rawCoordIdx = Math.round(safeFinite(row[0], 0));
    const coordIndex = Math.max(0, Math.min(coords.length - 1, rawCoordIdx));
    const cmd = Math.round(safeFinite(row[1], 1));
    const exitNumber = Math.round(safeFinite(row[2], 0));
    const segDist = Math.max(0, safeFinite(row[3], 0));
    const turnAngleDeg = safeFinite(row[4], 0);
    const { maneuver, text } = mapVoiceHintCommand(cmd, exitNumber);
    const [lng, lat] = coords[coordIndex];

    instructions.push({
      index: instructions.length,
      coordIndex,
      lng,
      lat,
      maneuver,
      text,
      distanceFromStartMeters: cumDist[coordIndex] ?? 0,
      segmentDistanceMeters: segDist,
      turnAngleDeg,
      ...(exitNumber > 0 ? { exitNumber } : {}),
      surfaceCategory: coordCategories[coordIndex] ?? 'unknown',
    });
  }

  return instructions;
}

export function analyzeBRouterGeoJson(
  geojson: BRouterGeoJson,
  id: RouteId,
  name: string,
  profileUsed: string,
): AnalyzedRoute {
  const feature = geojson.features[0];
  if (!feature) {
    throw new Error('BRouter returned an empty route.');
  }

  const props = feature.properties ?? {};
  const rawCoords = feature.geometry?.coordinates ?? [];
  const coordinates: [number, number, number][] = rawCoords
    .filter((c) => Number.isFinite(c[0]) && Number.isFinite(c[1]))
    .map((c) => [c[0], c[1], safeFinite(c[2], 0)]);

  const cumDist = computeCumulativeDistances(coordinates);
  const geomLengthMeters = cumDist[cumDist.length - 1] ?? 0;

  const parsedTrackLen = Number(props['track-length']);
  const distanceMeters =
    Number.isFinite(parsedTrackLen) && parsedTrackLen > 0
      ? parsedTrackLen
      : Math.round(geomLengthMeters);

  const parsedDuration = Number(props['total-time']);
  const durationSeconds =
    Number.isFinite(parsedDuration) && parsedDuration >= 0
      ? parsedDuration
      : Math.round(distanceMeters / 4.5);

  const parsedAscend = Number(props['filtered ascend']);
  const reportedAscend =
    Number.isFinite(parsedAscend) && parsedAscend >= 0 ? parsedAscend : null;

  const surfaceStats: SurfaceStats = {
    smooth: 0,
    paving_stones: 0,
    cobblestone: 0,
    unpaved: 0,
    unknown: 0,
  };

  const segments: AnalyzedSegment[] = [];
  const coordCategories: SurfaceCategory[] = new Array(coordinates.length).fill('unknown');
  const rawSignalNodes: Array<{
    lng: number;
    lat: number;
    tags: string;
    distanceFromStartMeters: number;
  }> = [];

  const messages = props.messages ?? [];
  if (messages.length > 1) {
    const header = messages[0];
    const col = (key: string) => header.indexOf(key);
    const lngIdx = col('Longitude');
    const latIdx = col('Latitude');
    const distIdx = col('Distance');
    const wayTagsIdx = col('WayTags');
    const nodeTagsIdx = col('NodeTags');
    const timeIdx = col('Time');

    const hasCoordsInMessages = lngIdx >= 0 && latIdx >= 0;

    let cursorIdx = 0;
    let runningDistMeters = 0;
    let prevCumulativeTime = 0;

    for (let i = 1; i < messages.length; i++) {
      const row = messages[i];
      const segDist = distIdx >= 0 ? Math.max(0, safeFinite(row[distIdx], 0)) : 0;
      const rawWayTags = wayTagsIdx >= 0 ? (row[wayTagsIdx] ?? '') : '';
      const rawNodeTags = nodeTagsIdx >= 0 ? (row[nodeTagsIdx] ?? '') : '';
      const cumulativeTime =
        timeIdx >= 0 ? safeFinite(row[timeIdx], prevCumulativeTime) : prevCumulativeTime;
      const segTime = Math.max(0, cumulativeTime - prevCumulativeTime);
      prevCumulativeTime = cumulativeTime;

      const wayTags = parseTags(rawWayTags);
      const nodeTags = parseTags(rawNodeTags);
      const category = classifySegmentSurface(wayTags);
      const isRoughSmoothness = Boolean(
        wayTags['smoothness'] && BAD_SMOOTHNESS.has(wayTags['smoothness']),
      );

      surfaceStats[category] += segDist;

      const startDistanceMeters = runningDistMeters;
      const endDistanceMeters = runningDistMeters + segDist;
      runningDistMeters = endDistanceMeters;

      let endIdx: number;
      if (hasCoordsInMessages) {
        const msgLng = safeFinite(row[lngIdx], Number.NaN) / 1_000_000;
        const msgLat = safeFinite(row[latIdx], Number.NaN) / 1_000_000;
        if (Number.isFinite(msgLng) && Number.isFinite(msgLat) && coordinates.length > 0) {
          endIdx = findMatchingCoordIndex(coordinates, msgLng, msgLat, cursorIdx);
          if (isTrafficSignalNode(nodeTags)) {
            rawSignalNodes.push({
              lng: msgLng,
              lat: msgLat,
              tags: rawNodeTags,
              distanceFromStartMeters: endDistanceMeters,
            });
          }
        } else {
          endIdx = Math.max(cursorIdx, coordinates.length - 1);
        }
      } else {
        endIdx = Math.max(cursorIdx, coordinates.length - 1);
      }

      const slice: [number, number][] = [];
      for (let k = cursorIdx; k <= endIdx && k < coordinates.length; k++) {
        slice.push([coordinates[k][0], coordinates[k][1]]);
        coordCategories[k] = category;
      }
      if (slice.length === 1 && coordinates.length > 0) {
        const lastPt = coordinates[Math.min(endIdx, coordinates.length - 1)];
        slice.push([lastPt[0], lastPt[1]]);
      }

      const startEle = coordinates[cursorIdx]?.[2] ?? 0;
      const endEle = coordinates[Math.min(endIdx, coordinates.length - 1)]?.[2] ?? startEle;
      const avgGradePercent =
        segDist >= 2 ? Number((((endEle - startEle) / segDist) * 100).toFixed(1)) : 0;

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
  } else {
    surfaceStats.unknown = distanceMeters;
    const startEle = coordinates[0]?.[2] ?? 0;
    const endEle = coordinates[coordinates.length - 1]?.[2] ?? startEle;
    const avgGradePercent =
      distanceMeters >= 2
        ? Number((((endEle - startEle) / distanceMeters) * 100).toFixed(1))
        : 0;

    segments.push({
      coordinates: coordinates.map(([lng, lat]) => [lng, lat]),
      distanceMeters,
      startDistanceMeters: 0,
      endDistanceMeters: distanceMeters,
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

  const { profile: elevationProfile, stats: elevationStats } = buildElevationProfileAndStats(
    coordinates,
    cumDist,
    coordCategories,
    reportedAscend,
  );

  const turnInstructions = parseTurnInstructions(
    props.voicehints,
    coordinates,
    cumDist,
    coordCategories,
  );

  const trafficLightJunctions = clusterTrafficSignals(rawSignalNodes);
  const roughMeters = surfaceStats.cobblestone + surfaceStats.unpaved;
  const stoneAndPaverMeters = roughMeters + surfaceStats.paving_stones;

  const totalSurfaceMeters =
    surfaceStats.smooth +
    surfaceStats.paving_stones +
    surfaceStats.cobblestone +
    surfaceStats.unpaved +
    surfaceStats.unknown;
  const denom = Math.max(1, totalSurfaceMeters || distanceMeters);
  const unknownFraction = Math.min(1, Math.max(0, surfaceStats.unknown / denom));
  const knownSurfaceFraction = Number(Math.max(0, Math.min(1, 1 - unknownFraction)).toFixed(4));

  // Compute an intuitive 0..100 "Ride Smoothness" score (including mild uncertainty penalty for untagged roads)
  const totalDist = Math.max(1, distanceMeters);
  const cobbleFraction = surfaceStats.cobblestone / totalDist;
  const unpavedFraction = surfaceStats.unpaved / totalDist;
  const paverFraction = surfaceStats.paving_stones / totalDist;
  const signalsPerKm = trafficLightJunctions.length / Math.max(0.5, totalDist / 1000);

  const rawScore =
    100 -
    cobbleFraction * 180 -
    unpavedFraction * 120 -
    paverFraction * 45 -
    unknownFraction * 15 -
    Math.min(25, signalsPerKm * 7);
  const smoothnessScore = Math.max(0, Math.min(100, Math.round(rawScore)));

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
