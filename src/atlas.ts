import type { PortraitAtlas } from './types.ts';

const MAGIC_BYTES = [0x4e, 0x53, 0x50, 0x31] as const; // "NSP1"
const HEADER_SIZE = 16;
const RECORD_SIZE = 16;

/**
 * Parse compact NSP1 binary portrait particle atlas into typed arrays.
 */
export function parsePortraitAtlas(buffer: ArrayBuffer): PortraitAtlas {
  if (buffer.byteLength < HEADER_SIZE) {
    throw new Error(`Invalid portrait atlas: buffer too small (${buffer.byteLength} bytes)`);
  }

  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < MAGIC_BYTES.length; i += 1) {
    if (bytes[i] !== MAGIC_BYTES[i]) {
      throw new Error('Invalid portrait atlas: magic header mismatch');
    }
  }

  const view = new DataView(buffer);
  const count = view.getUint32(4, true);
  const aspect = view.getFloat32(8, true);

  if (!Number.isFinite(aspect) || aspect <= 0) {
    throw new Error(`Invalid portrait atlas aspect ratio: ${aspect}`);
  }

  const expectedSize = HEADER_SIZE + count * RECORD_SIZE;
  if (buffer.byteLength < expectedSize) {
    throw new Error(
      `Truncated portrait atlas: expected ${expectedSize} bytes, received ${buffer.byteLength}`,
    );
  }

  const targetX = new Float32Array(count);
  const targetY = new Float32Array(count);
  const radius = new Float32Array(count);
  const lum = new Float32Array(count);
  const colorR = new Float32Array(count);
  const colorG = new Float32Array(count);
  const colorB = new Float32Array(count);
  const zone = new Uint8Array(count);
  const phase = new Float32Array(count);
  const delay = new Float32Array(count);

  const inv255 = 1 / 255;
  const radSpan = 2.2 - 0.35;

  for (let i = 0; i < count; i += 1) {
    const offset = HEADER_SIZE + i * RECORD_SIZE;
    targetX[i] = view.getFloat32(offset, true);
    targetY[i] = view.getFloat32(offset + 4, true);

    const radByte = bytes[offset + 8] ?? 0;
    const lumByte = bytes[offset + 9] ?? 0;
    const rByte = bytes[offset + 10] ?? 0;
    const gByte = bytes[offset + 11] ?? 0;
    const bByte = bytes[offset + 12] ?? 0;
    const zoneByte = bytes[offset + 13] ?? 0;
    const phaseByte = bytes[offset + 14] ?? 0;
    const delayByte = bytes[offset + 15] ?? 0;

    radius[i] = 0.35 + radByte * inv255 * radSpan;
    lum[i] = lumByte * inv255;
    colorR[i] = rByte * inv255;
    colorG[i] = gByte * inv255;
    colorB[i] = bByte * inv255;
    zone[i] = zoneByte;
    phase[i] = phaseByte * inv255 * Math.PI * 2;
    delay[i] = delayByte * inv255;
  }

  return {
    count,
    aspect,
    targetX,
    targetY,
    radius,
    lum,
    colorR,
    colorG,
    colorB,
    zone,
    phase,
    delay,
  };
}
