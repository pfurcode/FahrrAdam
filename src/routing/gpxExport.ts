import type { AnalyzedRoute, ExportOptions, Waypoint } from '../types';

// Strip illegal XML 1.0 control characters before escaping entities
function stripXmlControlChars(str: string): string {
  // eslint-disable-next-line no-control-regex
  return str.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '');
}

function escapeXml(str: string): string {
  return stripXmlControlChars(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

export function buildGpxString(
  route: AnalyzedRoute,
  waypoints: Waypoint[],
  options: ExportOptions = {},
): string {
  const fromLabel = waypoints[0]?.label ?? 'Start';
  const toLabel = waypoints[waypoints.length - 1]?.label ?? 'Destination';
  const trackName = `FahrrAdam: ${fromLabel} to ${toLabel}`;
  const desc = `${route.name} (${(route.distanceMeters / 1000).toFixed(2)} km, ${Math.round(
    route.surfaceStats.cobblestone,
  )} m cobblestone, ${route.trafficLightJunctions.length} traffic lights)`;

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

  const turnWpts = options.includeTurnWaypoints
    ? route.turnInstructions
        .filter((t) => Number.isFinite(t.lng) && Number.isFinite(t.lat))
        .map(
          (t) =>
            `  <wpt lat="${t.lat.toFixed(6)}" lon="${t.lng.toFixed(6)}"><name>${escapeXml(
              t.text,
            )}</name><type>turn</type></wpt>`,
        )
    : [];

  const allWpts = [...routeWpts, ...turnWpts].join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="FahrrAdam (OpenStreetMap + BRouter)" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata>
    <name>${escapeXml(trackName)}</name>
    <desc>${escapeXml(desc)}</desc>
    <time>${new Date().toISOString()}</time>
  </metadata>
${allWpts}
  <trk>
    <name>${escapeXml(trackName)}</name>
    <desc>${escapeXml(desc)}</desc>
    <trkseg>
${trkpts}
    </trkseg>
  </trk>
</gpx>
`;
}

export function buildGeoJsonString(
  route: AnalyzedRoute,
  waypoints: Waypoint[],
): string {
  const safeCoords = route.coordinates
    .filter(([lng, lat]) => Number.isFinite(lng) && Number.isFinite(lat))
    .map(([lng, lat, ele]) =>
      Number.isFinite(ele)
        ? [Number(lng.toFixed(6)), Number(lat.toFixed(6)), Number(ele.toFixed(1))]
        : [Number(lng.toFixed(6)), Number(lat.toFixed(6))],
    );

  const features: GeoJSON.Feature[] = [
    {
      type: 'Feature',
      properties: {
        kind: 'route',
        id: route.id,
        name: route.name,
        profileUsed: route.profileUsed,
        distanceMeters: Math.round(route.distanceMeters),
        durationSeconds: Math.round(route.durationSeconds),
        ascendMeters: Math.round(route.ascendMeters),
        descendMeters: Math.round(route.descendMeters),
        smoothnessScore: route.smoothnessScore,
        trafficLightJunctions: route.trafficLightJunctions.length,
        surfaceStats: route.surfaceStats,
      },
      geometry: {
        type: 'LineString',
        coordinates: safeCoords,
      },
    },
    ...route.segments.map<GeoJSON.Feature>((seg, index) => ({
      type: 'Feature',
      properties: {
        kind: 'segment',
        index,
        category: seg.category,
        distanceMeters: Math.round(seg.distanceMeters),
        surfaceTag: seg.surfaceTag,
        cyclewaySurfaceTag: seg.cyclewaySurfaceTag,
        smoothnessTag: seg.smoothnessTag,
        highwayTag: seg.highwayTag,
      },
      geometry: {
        type: 'LineString',
        coordinates: seg.coordinates.filter(
          ([lng, lat]) => Number.isFinite(lng) && Number.isFinite(lat),
        ),
      },
    })),
    ...waypoints
      .filter((w) => Number.isFinite(w.lng) && Number.isFinite(w.lat))
      .map<GeoJSON.Feature>((w, index) => ({
        type: 'Feature',
        properties: {
          kind: 'waypoint',
          index,
          label: w.label || `Point ${index + 1}`,
        },
        geometry: {
          type: 'Point',
          coordinates: [Number(w.lng.toFixed(6)), Number(w.lat.toFixed(6))],
        },
      })),
  ];

  const fc: GeoJSON.FeatureCollection = {
    type: 'FeatureCollection',
    features,
  };

  return JSON.stringify(fc, null, 2);
}

export function downloadGpx(
  route: AnalyzedRoute,
  waypoints: Waypoint[],
  options: ExportOptions = {},
): void {
  const xml = buildGpxString(route, waypoints, options);
  const blob = new Blob([xml], { type: 'application/gpx+xml' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const slug = `fahrradam-${route.id}-${Date.now().toString(36)}.gpx`;
  a.href = url;
  a.download = slug;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadGeoJson(
  route: AnalyzedRoute,
  waypoints: Waypoint[],
): void {
  const json = buildGeoJsonString(route, waypoints);
  const blob = new Blob([json], { type: 'application/geo+json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const slug = `fahrradam-${route.id}-${Date.now().toString(36)}.geojson`;
  a.href = url;
  a.download = slug;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
