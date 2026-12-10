import type { AnalyzedRoute, ExportOptions, Waypoint } from '../types';

// Strip XML 1.0 illegal control characters before escaping reserved entities
// eslint-disable-next-line no-control-regex
const ILLEGAL_XML_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

function escapeXml(str: string): string {
  return str
    .replace(ILLEGAL_XML_CHARS, '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function slugify(value: string): string {
  return value
    .replaceAll('ä', 'ae')
    .replaceAll('ö', 'oe')
    .replaceAll('ü', 'ue')
    .replaceAll('Ä', 'ae')
    .replaceAll('Ö', 'oe')
    .replaceAll('Ü', 'ue')
    .replaceAll('ß', 'ss')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
}

function buildFilename(waypoints: Waypoint[], ext: 'gpx' | 'geojson'): string {
  const fromSlug = slugify(waypoints[0]?.label ?? '');
  const toSlug = slugify(waypoints[waypoints.length - 1]?.label ?? '');
  if (fromSlug && toSlug) {
    return `fahrradam-${fromSlug}-to-${toSlug}.${ext}`;
  }
  if (fromSlug) {
    return `fahrradam-${fromSlug}.${ext}`;
  }
  return `fahrradam-route.${ext}`;
}

function triggerDownload(content: string, mimeType: string, filename: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function buildGpxString(
  route: AnalyzedRoute,
  waypoints: Waypoint[],
  options?: ExportOptions,
): string {
  const travelMode = route.travelMode === 'walk' ? 'walk' : 'bike';
  const gpxType = travelMode === 'walk' ? 'walking' : 'cycling';
  const fromLabel = waypoints[0]?.label ?? 'Start';
  const toLabel = waypoints[waypoints.length - 1]?.label ?? 'Destination';
  const trackName = `${route.name}: ${fromLabel} to ${toLabel}`;
  const desc = `${route.name} (${(route.distanceMeters / 1000).toFixed(2)} km, ${Math.round(
    route.surfaceStats.cobblestone,
  )} m cobblestone, ${route.trafficLightJunctions.length} traffic lights, +${Math.round(
    route.ascendMeters,
  )} m / -${Math.round(route.descendMeters)} m)`;

  const trkpts = route.coordinates
    .filter(([lng, lat]) => Number.isFinite(lng) && Number.isFinite(lat))
    .map(([lng, lat, ele]) => {
      const eleTag = Number.isFinite(ele) ? `<ele>${ele.toFixed(1)}</ele>` : '';
      return `      <trkpt lat="${lat.toFixed(6)}" lon="${lng.toFixed(6)}">${eleTag}</trkpt>`;
    })
    .join('\n');

  const routeWpts = waypoints
    .filter((w) => Number.isFinite(w.lng) && Number.isFinite(w.lat))
    .map(
      (w, idx) =>
        `  <wpt lat="${w.lat.toFixed(6)}" lon="${w.lng.toFixed(6)}"><name>${escapeXml(
          w.label || `Point ${idx + 1}`,
        )}</name></wpt>`,
    );

  const turnWpts =
    options?.includeTurnWaypoints && route.turnInstructions.length > 0
      ? route.turnInstructions
          .filter((t) => Number.isFinite(t.lng) && Number.isFinite(t.lat))
          .map(
            (t) =>
              `  <wpt lat="${t.lat.toFixed(6)}" lon="${t.lng.toFixed(6)}"><name>${escapeXml(
                t.text,
              )}</name><desc>${escapeXml(
                `${(t.distanceFromStartMeters / 1000).toFixed(2)} km — ${t.maneuver}`,
              )}</desc><type>turn</type></wpt>`,
          )
      : [];

  const signalWpts =
    options?.includeTrafficSignals && route.trafficLightJunctions.length > 0
      ? route.trafficLightJunctions
          .filter((s) => Number.isFinite(s.lng) && Number.isFinite(s.lat))
          .map((s, idx) => {
            const safeDist = Number.isFinite(s.distanceFromStartMeters)
              ? s.distanceFromStartMeters
              : 0;
            const km = (safeDist / 1000).toFixed(2);
            const sourceDesc =
              s.source === 'proximity'
                ? typeof s.offsetMeters === 'number' && Number.isFinite(s.offsetMeters)
                  ? `nearby proximity (${Math.round(s.offsetMeters)} m offset)`
                  : 'nearby proximity'
                : 'direct on route';
            const wptName = `Traffic Light ${idx + 1}`;
            const wptDesc = `${km} km — ${sourceDesc}${s.tags ? ` (${s.tags})` : ''}`;
            return `  <wpt lat="${s.lat.toFixed(6)}" lon="${s.lng.toFixed(6)}"><name>${escapeXml(
              wptName,
            )}</name><desc>${escapeXml(
              wptDesc,
            )}</desc><sym>Traffic Light</sym><type>traffic_signal</type></wpt>`;
          })
      : [];

  const allWpts = [...routeWpts, ...turnWpts, ...signalWpts].join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="FahrrAdam (OpenStreetMap + BRouter)" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata>
    <name>${escapeXml(trackName)}</name>
    <desc>${escapeXml(desc)}</desc>
    <type>${gpxType}</type>
    <time>${new Date().toISOString()}</time>
  </metadata>
${allWpts}
  <trk>
    <name>${escapeXml(trackName)}</name>
    <desc>${escapeXml(desc)}</desc>
    <type>${gpxType}</type>
    <trkseg>
${trkpts}
    </trkseg>
  </trk>
</gpx>
`;
}

export function downloadGpx(
  route: AnalyzedRoute,
  waypoints: Waypoint[],
  options?: ExportOptions,
): void {
  const xml = buildGpxString(route, waypoints, options);
  const filename = buildFilename(waypoints, 'gpx');
  triggerDownload(xml, 'application/gpx+xml', filename);
}

export function buildGeoJsonString(
  route: AnalyzedRoute,
  waypoints: Waypoint[],
  options?: ExportOptions,
): string {
  const travelMode = route.travelMode === 'walk' ? 'walk' : 'bike';
  const includeSignals = options?.includeTrafficSignals ?? true;

  const routeCoords3D: Array<[number, number] | [number, number, number]> =
    route.coordinates
      .filter(([lng, lat]) => Number.isFinite(lng) && Number.isFinite(lat))
      .map(([lng, lat, ele]) =>
        Number.isFinite(ele)
          ? ([lng, lat, Number(ele.toFixed(1))] as [number, number, number])
          : ([lng, lat] as [number, number]),
      );

  const routeFeatures =
    routeCoords3D.length >= 2
      ? [
          {
            type: 'Feature' as const,
            properties: {
              featureType: 'route',
              routeId: route.id,
              routeName: route.name,
              travelMode,
              distanceMeters: route.distanceMeters,
              durationSeconds: route.durationSeconds,
              ascendMeters: route.ascendMeters,
              descendMeters: route.descendMeters,
              smoothnessScore: route.smoothnessScore,
              knownSurfaceFraction: route.knownSurfaceFraction,
              profileUsed: route.profileUsed,
            },
            geometry: {
              type: 'LineString' as const,
              coordinates: routeCoords3D,
            },
          },
        ]
      : [];

  const segmentFeatures = route.segments
    .filter((seg) => seg.coordinates.length >= 2)
    .map((seg, idx) => ({
      type: 'Feature' as const,
      properties: {
        featureType: 'segment',
        segmentIndex: idx,
        routeId: route.id,
        routeName: route.name,
        category: seg.category,
        distanceMeters: seg.distanceMeters,
        startDistanceMeters: seg.startDistanceMeters,
        endDistanceMeters: seg.endDistanceMeters,
        timeSeconds: seg.timeSeconds,
        avgGradePercent: seg.avgGradePercent,
        isRoughSmoothness: seg.isRoughSmoothness,
        surface: seg.surfaceTag,
        cyclewaySurface: seg.cyclewaySurfaceTag,
        smoothness: seg.smoothnessTag,
        highway: seg.highwayTag,
      },
      geometry: {
        type: 'LineString' as const,
        coordinates: seg.coordinates,
      },
    }));

  const signalFeatures = includeSignals
    ? route.trafficLightJunctions
        .filter((s) => Number.isFinite(s.lng) && Number.isFinite(s.lat))
        .map((s) => ({
          type: 'Feature' as const,
          properties: {
            featureType: 'traffic_signal',
            id: s.id,
            nodeCount: s.nodeCount,
            distanceFromStartMeters: s.distanceFromStartMeters,
            tags: s.tags,
            source: s.source ?? 'route',
            ...(typeof s.offsetMeters === 'number' && Number.isFinite(s.offsetMeters)
              ? { offsetMeters: s.offsetMeters }
              : {}),
          },
          geometry: {
            type: 'Point' as const,
            coordinates: [s.lng, s.lat] as [number, number],
          },
        }))
    : [];

  const turnFeatures = route.turnInstructions
    .filter((t) => Number.isFinite(t.lng) && Number.isFinite(t.lat))
    .map((t) => ({
      type: 'Feature' as const,
      properties: {
        featureType: 'turn_instruction',
        index: t.index,
        coordIndex: t.coordIndex,
        maneuver: t.maneuver,
        text: t.text,
        distanceFromStartMeters: t.distanceFromStartMeters,
        segmentDistanceMeters: t.segmentDistanceMeters,
        turnAngleDeg: t.turnAngleDeg,
        ...(t.exitNumber !== undefined ? { exitNumber: t.exitNumber } : {}),
        surfaceCategory: t.surfaceCategory,
      },
      geometry: {
        type: 'Point' as const,
        coordinates: [t.lng, t.lat] as [number, number],
      },
    }));

  const waypointFeatures = waypoints
    .filter((w) => Number.isFinite(w.lng) && Number.isFinite(w.lat))
    .map((w, idx) => ({
      type: 'Feature' as const,
      properties: {
        featureType: 'waypoint',
        index: idx,
        role:
          idx === 0
            ? 'start'
            : idx === waypoints.length - 1
              ? 'end'
              : 'via',
        label: w.label || `Point ${idx + 1}`,
      },
      geometry: {
        type: 'Point' as const,
        coordinates: [w.lng, w.lat] as [number, number],
      },
    }));

  const collection = {
    type: 'FeatureCollection' as const,
    metadata: {
      creator: 'FahrrAdam (OpenStreetMap + BRouter)',
      generatedAt: new Date().toISOString(),
      routeId: route.id,
      routeName: route.name,
      travelMode,
      distanceMeters: route.distanceMeters,
      durationSeconds: route.durationSeconds,
      ascendMeters: route.ascendMeters,
      descendMeters: route.descendMeters,
      smoothnessScore: route.smoothnessScore,
      knownSurfaceFraction: route.knownSurfaceFraction,
      surfaceStats: route.surfaceStats,
      trafficLightCount: route.trafficLightJunctions.length,
    },
    features: [
      ...routeFeatures,
      ...segmentFeatures,
      ...signalFeatures,
      ...turnFeatures,
      ...waypointFeatures,
    ],
  };

  return JSON.stringify(collection, null, 2);
}

export function downloadGeoJson(
  route: AnalyzedRoute,
  waypoints: Waypoint[],
  options?: ExportOptions,
): void {
  const json = buildGeoJsonString(route, waypoints, options);
  const filename = buildFilename(waypoints, 'geojson');
  triggerDownload(json, 'application/geo+json', filename);
}
