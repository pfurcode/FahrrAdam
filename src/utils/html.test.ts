import { describe, expect, it } from 'vitest';
import {
  escapeHtml,
  formatDeltaDistance,
  formatDistance,
  formatDuration,
} from './html';

describe('utils/html', () => {
  it('escapes all 5 HTML special characters including single quotes', () => {
    expect(escapeHtml(`<a href="x" title='y'>A & B</a>`)).toBe(
      '&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;A &amp; B&lt;/a&gt;',
    );
    expect(escapeHtml('Eimsbüttel → Elbphilharmonie')).toBe(
      'Eimsbüttel → Elbphilharmonie',
    );
  });

  it('formats distances in meters and kilometers and guards non-finite values', () => {
    expect(formatDistance(0)).toBe('0 m');
    expect(formatDistance(42.6)).toBe('43 m');
    expect(formatDistance(999)).toBe('999 m');
    expect(formatDistance(1000)).toBe('1.00 km');
    expect(formatDistance(3456)).toBe('3.46 km');
    expect(formatDistance(-1250)).toBe('-1.25 km');
    expect(formatDistance(Number.NaN)).toBe('0 m');
    expect(formatDistance(Number.POSITIVE_INFINITY)).toBe('0 m');
  });

  it('formats durations across minutes, exact hours, hours+minutes, and invalid inputs', () => {
    expect(formatDuration(0)).toBe('1 min');
    expect(formatDuration(-60)).toBe('1 min');
    expect(formatDuration(Number.NaN)).toBe('1 min');
    expect(formatDuration(25)).toBe('1 min');
    expect(formatDuration(600)).toBe('10 min');
    expect(formatDuration(3600)).toBe('1h');
    expect(formatDuration(3900)).toBe('1h 5m');
    expect(formatDuration(7500)).toBe('2h 5m');
  });

  it('formats signed delta distances using Unicode minus for negative deltas', () => {
    expect(formatDeltaDistance(0)).toBe('0 m');
    expect(formatDeltaDistance(250)).toBe('+250 m');
    expect(formatDeltaDistance(1450)).toBe('+1.45 km');
    expect(formatDeltaDistance(-180)).toBe('−180 m');
    expect(formatDeltaDistance(-1450)).toBe('−1.45 km');
  });
});
