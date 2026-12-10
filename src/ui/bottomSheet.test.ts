/**
 * @ai-generated Created with Artificial Intelligence (AI-assisted development).
 */
import { describe, expect, it } from 'vitest';
import { computeVisualViewportMetrics } from './bottomSheet';

describe('computeVisualViewportMetrics', () => {
  it('returns zero bottom inset when visualViewport is unavailable', () => {
    const metrics = computeVisualViewportMetrics(844, null);
    expect(metrics).toEqual({
      visibleHeight: 844,
      bottomInset: 0,
      topOffset: 0,
      isKeyboardOpen: false,
    });
  });

  it('detects iOS virtual keyboard inset when visualViewport shrinks', () => {
    // Typical iPhone 14/15 portrait: layout 844px, visualViewport 468px above keyboard
    const metrics = computeVisualViewportMetrics(844, {
      height: 468,
      offsetTop: 0,
    });
    expect(metrics.visibleHeight).toBe(468);
    expect(metrics.bottomInset).toBe(376);
    expect(metrics.isKeyboardOpen).toBe(true);
  });

  it('accounts for non-zero visualViewport.offsetTop on iOS Safari', () => {
    const metrics = computeVisualViewportMetrics(844, {
      height: 450,
      offsetTop: 44,
    });
    expect(metrics.visibleHeight).toBe(450);
    expect(metrics.topOffset).toBe(44);
    expect(metrics.bottomInset).toBe(350);
    expect(metrics.isKeyboardOpen).toBe(true);
  });

  it('does not treat small Safari address-bar shifts as an open keyboard', () => {
    const metrics = computeVisualViewportMetrics(844, {
      height: 790,
      offsetTop: 0,
    });
    expect(metrics.bottomInset).toBe(54);
    expect(metrics.isKeyboardOpen).toBe(false);
  });
});
