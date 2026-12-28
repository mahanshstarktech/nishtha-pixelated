import { describe, expect, it } from 'vitest';
import { parsePortraitAtlas } from './atlas.ts';

function buildMockAtlasBuffer(count: number, aspect: number): ArrayBuffer {
  const buf = new ArrayBuffer(16 + count * 16);
  const bytes = new Uint8Array(buf);
  const view = new DataView(buf);
  // Magic NSP1
  bytes[0] = 0x4e;
  bytes[1] = 0x53;
  bytes[2] = 0x50;
  bytes[3] = 0x31;
  view.setUint32(4, count, true);
  view.setFloat32(8, aspect, true);
  view.setUint32(12, 0, true);

  for (let i = 0; i < count; i += 1) {
    const off = 16 + i * 16;
    view.setFloat32(off, i * 0.1 - 0.05, true);
    view.setFloat32(off + 4, 0.25 - i * 0.1, true);
    bytes[off + 8] = 128; // radius
    bytes[off + 9] = 255; // lum
    bytes[off + 10] = 240; // r
    bytes[off + 11] = 200; // g
    bytes[off + 12] = 180; // b
    bytes[off + 13] = 3; // zone
    bytes[off + 14] = 128; // phase
    bytes[off + 15] = 64; // delay
  }
  return buf;
}

describe('parsePortraitAtlas', () => {
  it('parses valid NSP1 binary buffer accurately', () => {
    const buf = buildMockAtlasBuffer(2, 0.75);
    const atlas = parsePortraitAtlas(buf);

    expect(atlas.count).toBe(2);
    expect(atlas.aspect).toBeCloseTo(0.75, 5);
    expect(atlas.targetX[0]).toBeCloseTo(-0.05, 5);
    expect(atlas.targetY[0]).toBeCloseTo(0.25, 5);
    expect(atlas.lum[0]).toBeCloseTo(1, 3);
    expect(atlas.zone[0]).toBe(3);
    expect(atlas.radius[0]).toBeGreaterThan(1.0);
  });

  it('rejects invalid magic headers and truncated buffers', () => {
    const badMagic = new ArrayBuffer(32);
    expect(() => parsePortraitAtlas(badMagic)).toThrow(/magic header/i);

    const truncated = buildMockAtlasBuffer(2, 0.75).slice(0, 24);
    expect(() => parsePortraitAtlas(truncated)).toThrow(/truncated/i);
  });
});
