import { describe, expect, it } from 'vitest';
import { computeViewportLayout } from './layout.ts';

describe('computeViewportLayout', () => {
  const aspect = 0.76023;

  it('fits iPhone 13 mini (375x812 @ 3x) with safe-area insets and eye-zoom ceiling', () => {
    const layout = computeViewportLayout(375, 812, 3, aspect, {
      top: 50,
      right: 0,
      bottom: 34,
      left: 0,
    });

    expect(layout.bufferWidth).toBe(1125);
    expect(layout.bufferHeight).toBe(2436);
    expect(layout.dpr).toBe(3);

    const renderedWidth = layout.portraitScalePx * aspect;
    expect(renderedWidth).toBeLessThanOrEqual(layout.bufferWidth * 0.94 + 1e-3);
    expect(layout.portraitScalePx).toBeLessThanOrEqual((layout.bufferHeight - 84 * 3) * 0.85);
    expect(layout.dotScalePx).toBeGreaterThanOrEqual(0.58 * 3);
    expect(layout.maxEyeZoom).toBeGreaterThanOrEqual(9.5);
  });

  it('fits standard 1440x900 desktop at 2x DPR cleanly centered', () => {
    const layout = computeViewportLayout(1440, 900, 2, aspect);
    expect(layout.bufferWidth).toBe(2880);
    expect(layout.bufferHeight).toBe(1800);
    expect(layout.portraitScalePx).toBeCloseTo(1800 * 0.88, 1);
    expect(layout.centerX).toBe(1440);
    expect(layout.dotScalePx).toBeGreaterThan(1.5);
    expect(layout.maxEyeZoom).toBeGreaterThanOrEqual(12);
  });

  it('caps backing buffer safely on 65-inch 4K TV (3840x2160) while scaling portrait and dots proportionally', () => {
    const layout = computeViewportLayout(3840, 2160, 1, aspect);
    expect(layout.bufferWidth).toBe(3840);
    expect(layout.bufferHeight).toBe(2160);
    expect(layout.portraitScalePx).toBeCloseTo(2160 * 0.88, 1);
    expect(layout.dotScalePx).toBeGreaterThan(2.0);
    expect(layout.halfViewW).toBeGreaterThan(layout.halfViewH);

    const extremeDpr = computeViewportLayout(3840, 2160, 2, aspect);
    expect(extremeDpr.bufferWidth).toBeLessThanOrEqual(4096);
    expect(extremeDpr.bufferHeight).toBeLessThanOrEqual(4096);
  });

  it('handles tiny landscape viewports without zero or NaN values', () => {
    const layout = computeViewportLayout(320, 240, 1, aspect);
    expect(layout.portraitScalePx).toBeGreaterThan(0);
    expect(layout.dotScalePx).toBeGreaterThan(0);
    expect(Number.isFinite(layout.centerX)).toBe(true);
    expect(Number.isFinite(layout.centerY)).toBe(true);
  });
});
