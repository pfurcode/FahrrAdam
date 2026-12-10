import { describe, expect, it } from 'vitest';
import type { TurnManeuver } from '../types';
import {
  formatEtaClock,
  formatHudDistance,
  formatSurfaceAlertText,
  getManeuverSvg,
} from './navigationHud';

const ALL_MANEUVERS: TurnManeuver[] = [
  'continue',
  'turn-left',
  'slight-left',
  'sharp-left',
  'turn-right',
  'slight-right',
  'sharp-right',
  'keep-left',
  'keep-right',
  'u-turn',
  'roundabout',
  'arrive',
];

describe('getManeuverSvg', () => {
  it('returns an accessible inline SVG for every TurnManeuver variant', () => {
    const rendered = new Set<string>();

    for (const maneuver of ALL_MANEUVERS) {
      const svg = getManeuverSvg(maneuver);
      expect(svg).toMatch(/^<svg\b/);
      expect(svg).toMatch(/<\/svg>$/);
      expect(svg).toContain('aria-hidden="true"');
      expect(svg).toContain('viewBox="0 0 48 48"');
      rendered.add(svg);
    }

    // Every maneuver variant should produce a distinct icon
    expect(rendered.size).toBe(ALL_MANEUVERS.length);
  });

  it('renders the roundabout ring with optional exit number', () => {
    const withoutExit = getManeuverSvg('roundabout');
    expect(withoutExit).toContain('<circle');
    expect(withoutExit).not.toContain('<text');

    const withExit = getManeuverSvg('roundabout', 2);
    expect(withExit).toContain('<circle');
    expect(withExit).toContain('<text');
    expect(withExit).toContain('>2</text>');

    // Rounds fractional exit numbers and ignores invalid/non-positive ones
    expect(getManeuverSvg('roundabout', 3.4)).toContain('>3</text>');
    expect(getManeuverSvg('roundabout', 0)).not.toContain('<text');
    expect(getManeuverSvg('roundabout', -1)).not.toContain('<text');
    expect(getManeuverSvg('roundabout', Number.NaN)).not.toContain('<text');
  });
});

describe('formatHudDistance', () => {
  it('handles zero, negative, and non-finite inputs safely', () => {
    expect(formatHudDistance(0)).toEqual({ value: '0', unit: 'm' });
    expect(formatHudDistance(-25)).toEqual({ value: '0', unit: 'm' });
    expect(formatHudDistance(Number.NaN)).toEqual({ value: '0', unit: 'm' });
    expect(formatHudDistance(Number.POSITIVE_INFINITY)).toEqual({
      value: '0',
      unit: 'm',
    });
  });

  it('rounds distances <= 50m to the nearest 1m', () => {
    expect(formatHudDistance(12.4)).toEqual({ value: '12', unit: 'm' });
    expect(formatHudDistance(49.6)).toEqual({ value: '50', unit: 'm' });
    expect(formatHudDistance(50)).toEqual({ value: '50', unit: 'm' });
  });

  it('rounds distances between 50m and 1000m to the nearest 5m', () => {
    expect(formatHudDistance(51)).toEqual({ value: '50', unit: 'm' });
    expect(formatHudDistance(53)).toEqual({ value: '55', unit: 'm' });
    expect(formatHudDistance(140)).toEqual({ value: '140', unit: 'm' });
    expect(formatHudDistance(142)).toEqual({ value: '140', unit: 'm' });
    expect(formatHudDistance(143)).toEqual({ value: '145', unit: 'm' });
    expect(formatHudDistance(995)).toEqual({ value: '995', unit: 'm' });
  });

  it('promotes 998m..999m that round to 1000m into 1.0 km', () => {
    expect(formatHudDistance(998)).toEqual({ value: '1.0', unit: 'km' });
    expect(formatHudDistance(999.4)).toEqual({ value: '1.0', unit: 'km' });
  });

  it('formats distances >= 1000m in kilometers', () => {
    expect(formatHudDistance(1000)).toEqual({ value: '1.0', unit: 'km' });
    expect(formatHudDistance(1420)).toEqual({ value: '1.4', unit: 'km' });
    expect(formatHudDistance(12360)).toEqual({ value: '12.4', unit: 'km' });
    expect(formatHudDistance(125400)).toEqual({ value: '125', unit: 'km' });
  });
});

describe('formatEtaClock', () => {
  it('formats local timestamps as 24-hour HH:MM', () => {
    const evening = new Date(2026, 5, 15, 18, 42, 0).getTime();
    expect(formatEtaClock(evening)).toBe('18:42');

    const earlyMorning = new Date(2026, 5, 15, 0, 5, 0).getTime();
    expect(formatEtaClock(earlyMorning)).toBe('00:05');

    const singleDigitHour = new Date(2026, 5, 15, 7, 9, 0).getTime();
    expect(formatEtaClock(singleDigitHour)).toBe('07:09');
  });

  it('returns placeholder for invalid timestamps', () => {
    expect(formatEtaClock(Number.NaN)).toBe('--:--');
    expect(formatEtaClock(Number.POSITIVE_INFINITY)).toBe('--:--');
  });
});

describe('formatSurfaceAlertText', () => {
  it('formats cobblestone alert with bad tone', () => {
    expect(
      formatSurfaceAlertText({
        category: 'cobblestone',
        distanceMeters: 120,
        lengthMeters: 85,
      }),
    ).toEqual({
      label: 'Cobblestones in 120 m · 85 m',
      tone: 'bad',
    });
  });

  it('formats unpaved alert with warn tone', () => {
    expect(
      formatSurfaceAlertText({
        category: 'unpaved',
        distanceMeters: 212,
        lengthMeters: 1400,
      }),
    ).toEqual({
      label: 'Unpaved path in 210 m · 1.4 km',
      tone: 'warn',
    });
  });

  it('formats paving stones alert with warn tone', () => {
    expect(
      formatSurfaceAlertText({
        category: 'paving_stones',
        distanceMeters: 45,
        lengthMeters: 62,
      }),
    ).toEqual({
      label: 'Paving stones in 45 m · 60 m',
      tone: 'warn',
    });
  });
});
