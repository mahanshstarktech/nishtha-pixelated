import { describe, expect, it } from 'vitest';
import { hash32 } from './textTargets.ts';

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
