import { afterEach, describe, expect, it, vi } from 'vitest';
import { reverseGeocode, searchPlaces } from './geocoder';

const HAMBURG = { lng: 9.9937, lat: 53.5511 };

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('geocoder', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('parses pasted coordinates locally without invoking fetch', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const plain = await searchPlaces('53.5511, 9.9937', HAMBURG);
    expect(plain).toHaveLength(1);
    expect(plain[0].isCoordinate).toBe(true);
    expect(plain[0].lat).toBeCloseTo(53.5511, 4);
    expect(plain[0].lng).toBeCloseTo(9.9937, 4);

    const geoUri = await searchPlaces('geo:53.55,9.99', HAMBURG);
    expect(geoUri).toHaveLength(1);
    expect(geoUri[0].isCoordinate).toBe(true);
    expect(geoUri[0].lat).toBeCloseTo(53.55, 4);
    expect(geoUri[0].lng).toBeCloseTo(9.99, 4);

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not treat out-of-range numbers as coordinates', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ features: [] }));
    vi.stubGlobal('fetch', fetchMock);

    const res = await searchPlaces('99, 200', HAMBURG);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(res.every((r) => !r.isCoordinate)).toBe(true);
  });

  it('skips fetch for queries shorter than 2 characters', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    expect(await searchPlaces('', HAMBURG)).toEqual([]);
    expect(await searchPlaces(' a ', HAMBURG)).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('formats and deduplicates Photon search results and handles HTTP failures', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        features: [
          {
            geometry: { coordinates: [9.9924, 53.5504] },
            properties: {
              name: 'Hamburg Rathaus',
              street: 'Rathausmarkt',
              housenumber: '1',
              district: 'Altstadt',
              city: 'Hamburg',
              country: 'Germany',
            },
          },
          {
            geometry: { coordinates: [9.9924, 53.5504] },
            properties: {
              name: 'Hamburg Rathaus',
              street: 'Rathausmarkt',
              housenumber: '1',
              district: 'Altstadt',
              city: 'Hamburg',
              country: 'Germany',
            },
          },
          {
            geometry: { coordinates: [9.9325, 53.5528] },
            properties: {
              street: 'Spritzenplatz',
              district: 'Ottensen',
              city: 'Hamburg',
            },
          },
        ],
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const results = await searchPlaces('Rathaus', HAMBURG);
    expect(results).toHaveLength(2);
    expect(results[0].label).toBe('Hamburg Rathaus');
    expect(results[0].sublabel).toContain('Altstadt');
    expect(results[1].label).toBe('Spritzenplatz');
    expect(results[1].sublabel).not.toContain('Spritzenplatz');

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('Server error', { status: 500 })),
    );
    expect(await searchPlaces('Altona Bahnhof', HAMBURG)).toEqual([]);
  });

  it('reverseGeocode formats result, falls back to coords on HTTP 500, and rethrows AbortError', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse({
          features: [
            {
              geometry: { coordinates: [9.9924, 53.5504] },
              properties: {
                name: 'Rathausmarkt',
                district: 'Altstadt',
                city: 'Hamburg',
              },
            },
          ],
        }),
      ),
    );
    expect(await reverseGeocode(9.9924, 53.5504)).toBe('Rathausmarkt, Altstadt');

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('Internal error', { status: 500 })),
    );
    expect(await reverseGeocode(9.9924, 53.5504)).toBe('53.5504, 9.9924');

    const abortErr = new Error('Aborted');
    abortErr.name = 'AbortError';
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw abortErr;
      }),
    );
    await expect(reverseGeocode(9.9924, 53.5504)).rejects.toMatchObject({
      name: 'AbortError',
    });
  });
});
