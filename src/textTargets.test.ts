import { describe, expect, it } from 'vitest';
import { computeViewportLayout } from './layout.ts';
import { computeTextBoxGeometry, hash32 } from './textTargets.ts';

describe('hash32', () => {
  it('distributes values uniformly across [0, 1) without quadrant bias', () => {
    let min = 1;
    let max = 0;
    let sum = 0;
    let aboveHalf = 0;
    const samples = 2000;

    for (let i = 0; i < samples; i += 1) {
      const v = hash32(i * 7 + 13);
      min = Math.min(min, v);
      max = Math.max(max, v);
      sum += v;
      if (v >= 0.5) aboveHalf += 1;
    }

    expect(min).toBeLessThan(0.05);
    expect(max).toBeGreaterThan(0.95);
    expect(sum / samples).toBeGreaterThan(0.45);
    expect(sum / samples).toBeLessThan(0.55);
    expect(aboveHalf / samples).toBeGreaterThan(0.45);
    expect(aboveHalf / samples).toBeLessThan(0.55);
  });
});

describe('computeTextBoxGeometry', () => {
  it('keeps the phone input box cleanly above a mobile numpad when visualViewport shrinks', () => {
    const mobileLayout = computeViewportLayout(375, 812, 3, 0.76);
    // Simulate a tall mobile numpad + toolbar leaving only 410px visible height
    const geom = computeTextBoxGeometry(mobileLayout, { height: 410, offsetTop: 0 });
    const boxBottomPx = geom.cssCenterYFromTopPx + geom.cssHeightPx * 0.5;

    expect(boxBottomPx).toBeLessThanOrEqual(410 - 30);
    expect(geom.cssCenterYFromTopPx - geom.cssHeightPx * 0.5).toBeGreaterThan(60);
  });

  it('positions the phone input in the upper-middle on mobile even before numpad opens', () => {
    const mobileLayout = computeViewportLayout(390, 844, 3, 0.76);
    const geom = computeTextBoxGeometry(mobileLayout);
    expect(geom.cssCenterYFromTopPx).toBeLessThan(844 * 0.42);
  });
});
