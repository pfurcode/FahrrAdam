import type { GeocoderResult, LngLat } from '../types';

interface PhotonFeature {
  geometry?: {
    coordinates?: [number, number];
  };
  properties?: {
    name?: string;
    street?: string;
    housenumber?: string;
    district?: string;
    city?: string;
    county?: string;
    state?: string;
    country?: string;
  };
}

interface PhotonResponse {
  features?: PhotonFeature[];
}

const MAX_SEARCH_CACHE = 50;
const searchCache = new Map<string, GeocoderResult[]>();

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException || err instanceof Error) &&
    err.name === 'AbortError'
  );
}

function validateLatLng(lat: number, lng: number): LngLat | null {
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  ) {
    return null;
  }
  return { lng, lat };
}

/**
 * Parses pasted coordinate strings in common formats:
 * - "53.5511, 9.9937" or "53.5511 9.9937"
 * - "53.5511° N, 9.9937° E" or "53.5511N 9.9937E" (handles S/W negatives)
 * - "geo:53.5511,9.9937" (with optional ;u=... or ?... suffix)
 * - "@53.5511,9.9937" or Google Maps URLs containing "/@53.5511,9.9937,15z"
 * - OpenStreetMap "#map=15/53.5511/9.9937" URLs
 */
export function parseCoordinateQuery(query: string): LngLat | null {
  const trimmed = query.trim();
  if (!trimmed) return null;

  // OpenStreetMap #map=zoom/lat/lng URL
  const osmMatch = trimmed.match(
    /#map=\d+(?:\.\d+)?\/(-?\d+(?:\.\d+)?)\/(-?\d+(?:\.\d+)?)(?:[/?&#]|$)/i,
  );
  if (osmMatch) {
    return validateLatLng(Number(osmMatch[1]), Number(osmMatch[2]));
  }

  // Google Maps style @lat,lng (standalone or embedded inside a URL)
  const atMatch = trimmed.match(
    /@(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)(?:[,/?#]|$)/,
  );
  if (atMatch) {
    return validateLatLng(Number(atMatch[1]), Number(atMatch[2]));
  }

  // geo:lat,lng URI
  const geoMatch = trimmed.match(
    /^geo:\s*(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)(?:[;?#].*)?$/i,
  );
  if (geoMatch) {
    return validateLatLng(Number(geoMatch[1]), Number(geoMatch[2]));
  }

  // Cardinal-degree decimals: "53.5511° N, 9.9937° E" or "53.5511N 9.9937W"
  const cardinalMatch = trimmed.match(
    /^(\d+(?:\.\d+)?)\s*°?\s*([NS])(?:\s*,\s*|\s+)(\d+(?:\.\d+)?)\s*°?\s*([EW])$/i,
  );
  if (cardinalMatch) {
    const rawLat = Number(cardinalMatch[1]);
    const rawLng = Number(cardinalMatch[3]);
    const lat = cardinalMatch[2].toUpperCase() === 'S' ? -rawLat : rawLat;
    const lng = cardinalMatch[4].toUpperCase() === 'W' ? -rawLng : rawLng;
    return validateLatLng(lat, lng);
  }

  // Plain "lat, lng" or "lat lng"
  const plainMatch = trimmed.match(
    /^(-?\d+(?:\.\d+)?)(?:\s*,\s*|\s+)(-?\d+(?:\.\d+)?)$/,
  );
  if (plainMatch) {
    return validateLatLng(Number(plainMatch[1]), Number(plainMatch[2]));
  }

  return null;
}

function formatPhotonFeature(f: PhotonFeature | null | undefined): GeocoderResult | null {
  if (!f || typeof f !== 'object') return null;
  const coords = f.geometry?.coordinates;
  if (
    !Array.isArray(coords) ||
    coords.length < 2 ||
    !Number.isFinite(coords[0]) ||
    !Number.isFinite(coords[1])
  ) {
    return null;
  }

  const p = f.properties ?? {};
  const streetPart = [p.street, p.housenumber].filter(Boolean).join(' ');
  const primary = p.name || streetPart || p.district || p.city || 'Unnamed place';

  const secondaryParts: string[] = [];
  if (streetPart && streetPart !== primary) secondaryParts.push(streetPart);
  if (p.district && p.district !== primary) secondaryParts.push(p.district);
  if (p.city && p.city !== primary) secondaryParts.push(p.city);
  else if (p.county && p.county !== primary) secondaryParts.push(p.county);
  if (p.country && secondaryParts.length < 2) secondaryParts.push(p.country);

  return {
    label: primary,
    sublabel: secondaryParts.join(', '),
    lng: coords[0],
    lat: coords[1],
  };
}

function deduplicateResults(results: GeocoderResult[]): GeocoderResult[] {
  const deduped: GeocoderResult[] = [];
  for (const item of results) {
    const normLabel = item.label.trim().toLowerCase();
    const normSub = item.sublabel.trim().toLowerCase();
    const isDup = deduped.some((existing) => {
      if (
        existing.label.trim().toLowerCase() !== normLabel ||
        existing.sublabel.trim().toLowerCase() !== normSub
      ) {
        return false;
      }
      // Within ~250m with identical label + sublabel (e.g. OSM node + polygon duplicate)
      const cosLat = Math.cos((item.lat * Math.PI) / 180);
      const degDist = Math.hypot((existing.lng - item.lng) * cosLat, existing.lat - item.lat);
      return degDist < 0.0025;
    });
    if (!isDup) {
      deduped.push(item);
    }
  }
  return deduped;
}

function setBoundedCache(key: string, value: GeocoderResult[]): void {
  if (searchCache.has(key)) {
    searchCache.delete(key);
  } else if (searchCache.size >= MAX_SEARCH_CACHE) {
    const oldest = searchCache.keys().next().value;
    if (oldest !== undefined) searchCache.delete(oldest);
  }
  searchCache.set(key, value);
}

export function clearGeocoderCache(): void {
  searchCache.clear();
}

export async function searchPlaces(
  query: string,
  biasCenter: LngLat,
  signal?: AbortSignal,
): Promise<GeocoderResult[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];

  // Direct coordinate paste — resolve immediately without a network round-trip
  const parsedCoord = parseCoordinateQuery(trimmed);
  if (parsedCoord) {
    return [
      {
        label: `${parsedCoord.lat.toFixed(5)}, ${parsedCoord.lng.toFixed(5)}`,
        sublabel: 'Direct coordinates',
        lng: parsedCoord.lng,
        lat: parsedCoord.lat,
        isCoordinate: true,
      },
    ];
  }

  const cacheKey = `${trimmed.toLowerCase()}|${biasCenter.lat.toFixed(2)},${biasCenter.lng.toFixed(2)}`;
  const cached = searchCache.get(cacheKey);
  if (cached) {
    // Refresh LRU order
    searchCache.delete(cacheKey);
    searchCache.set(cacheKey, cached);
    return cached;
  }

  const params = new URLSearchParams({
    q: trimmed,
    lat: biasCenter.lat.toFixed(4),
    lon: biasCenter.lng.toFixed(4),
    limit: '8',
  });

  const res = await fetch(`https://photon.komoot.io/api/?${params.toString()}`, {
    signal,
  });
  if (!res.ok) return [];

  const data = (await res.json()) as PhotonResponse;
  const formatted = (Array.isArray(data.features) ? data.features : [])
    .map(formatPhotonFeature)
    .filter((item): item is GeocoderResult => item !== null);
  const deduped = deduplicateResults(formatted).slice(0, 6);

  setBoundedCache(cacheKey, deduped);
  return deduped;
}

export async function reverseGeocode(
  lng: number,
  lat: number,
  signal?: AbortSignal,
): Promise<string> {
  if (signal?.aborted) {
    throw signal.reason instanceof Error
      ? signal.reason
      : new DOMException('The operation was aborted.', 'AbortError');
  }

  const fallback = `${lat.toFixed(4)}, ${lng.toFixed(4)}`;

  try {
    const params = new URLSearchParams({
      lat: lat.toFixed(6),
      lon: lng.toFixed(6),
      limit: '1',
    });
    const res = await fetch(
      `https://photon.komoot.io/reverse?${params.toString()}`,
      { signal },
    );
    if (!res.ok) return fallback;
    const data = (await res.json()) as PhotonResponse;
    const first = Array.isArray(data.features) ? data.features[0] : undefined;
    if (!first) return fallback;
    const formatted = formatPhotonFeature(first);
    if (!formatted) return fallback;
    return formatted.sublabel
      ? `${formatted.label}, ${formatted.sublabel.split(',')[0]}`
      : formatted.label;
  } catch (err) {
    if (isAbortError(err) || signal?.aborted) {
      throw err;
    }
    return fallback;
  }
}
