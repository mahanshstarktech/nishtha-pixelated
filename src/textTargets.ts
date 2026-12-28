import type { ViewportLayout, VisualViewportInfo } from './types.ts';

export interface MorphTargetResult {
  readonly targetX: Float32Array;
  readonly targetY: Float32Array;
  readonly targetLum: Float32Array;
  readonly targetAlpha: Float32Array;
  readonly activeCount: number;
}

export interface TextBoxGeometry {
  readonly widthNorm: number;
  readonly heightNorm: number;
  readonly centerYNorm: number;
  readonly cssWidthPx: number;
  readonly cssHeightPx: number;
  readonly cssCenterYFromTopPx: number;
}

/**
 * 32-bit integer hash using Math.imul so all bits stay strictly in [0, 2^32 - 1]
 * with zero 64-bit float overflow bias.
 */
export function hash32(index: number): number {
  let x = (index + 1) | 0;
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
  x = x ^ (x >>> 16);
  return (x >>> 0) / 0x100000000;
}

/**
 * Compute responsive dot-framed text box dimensions in both portrait-normalized units
 * and CSS pixels, automatically lifting cleanly above any mobile soft keyboard / numpad.
 */
export function computeTextBoxGeometry(
  layout: ViewportLayout,
  visualViewport?: VisualViewportInfo,
): TextBoxGeometry {
  const boxCssW = Math.max(256, Math.min(layout.cssWidth * 0.86, 560));
  const boxCssH = Math.max(54, Math.min(layout.cssHeight * 0.105, 84));

  const vvHeight =
    visualViewport && visualViewport.height > 0 ? visualViewport.height : layout.cssHeight;
  const vvOffsetTop = visualViewport ? visualViewport.offsetTop : 0;
  const isMobileLike = layout.cssWidth < 640;
  const keyboardOpen = vvHeight < layout.cssHeight * 0.82;

  // On phones (even before the numpad opens) sit comfortably in the upper-middle (~36%),
  // and whenever the soft keyboard shrinks visualViewport, keep the box & feedback clear above it.
  let cssCenterYFromTopPx = keyboardOpen
    ? vvOffsetTop + vvHeight * 0.54
    : isMobileLike
      ? layout.cssHeight * 0.36
      : layout.cssHeight * 0.52;

  const minTopCenter = vvOffsetTop + boxCssH * 0.5 + 88;
  const maxBottomCenter = vvOffsetTop + vvHeight - boxCssH * 0.5 - 38;
  if (maxBottomCenter > minTopCenter) {
    cssCenterYFromTopPx = Math.max(minTopCenter, Math.min(maxBottomCenter, cssCenterYFromTopPx));
  } else {
    cssCenterYFromTopPx = vvOffsetTop + vvHeight * 0.52;
  }

  const pxToNorm = (px: number): number => (px * layout.dpr) / layout.portraitScalePx;
  const centerYFromCanvasCenterPx = layout.centerY / layout.dpr - cssCenterYFromTopPx;

  return {
    widthNorm: pxToNorm(boxCssW),
    heightNorm: pxToNorm(boxCssH),
    centerYNorm: pxToNorm(centerYFromCanvasCenterPx),
    cssWidthPx: boxCssW,
    cssHeightPx: boxCssH,
    cssCenterYFromTopPx,
  };
}

function createSamplerCanvas(width: number, height: number): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
} {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('Could not create 2D context for text particle sampling');
  }
  return { canvas, ctx };
}

function sampleLitPixelsToTargets(
  imgData: ImageData,
  width: number,
  height: number,
  layout: ViewportLayout,
  totalParticles: number,
  desiredActiveDots: number,
): MorphTargetResult {
  const { data } = imgData;
  const litCoords: number[] = [];

  const stride = width * height > 650000 ? 2 : 1;
  for (let y = 0; y < height; y += stride) {
    for (let x = 0; x < width; x += stride) {
      const alpha = data[(y * width + x) * 4 + 3] ?? 0;
      if (alpha > 40) {
        litCoords.push(x, y, alpha);
      }
    }
  }

  const targetX = new Float32Array(totalParticles);
  const targetY = new Float32Array(totalParticles);
  const targetLum = new Float32Array(totalParticles);
  const targetAlpha = new Float32Array(totalParticles);

  const litCount = Math.floor(litCoords.length / 3);
  const activeCount = Math.min(totalParticles, desiredActiveDots);

  if (litCount > 0) {
    const offsetSeed = Math.floor(hash32(activeCount) * litCount);
    for (let i = 0; i < activeCount; i += 1) {
      const pick =
        activeCount <= litCount
          ? Math.floor(((i * litCount) / activeCount + offsetSeed) % litCount)
          : Math.floor(hash32(i * 7 + 13) * litCount);
      const base = pick * 3;
      const px = (litCoords[base] ?? 0) + (hash32(i * 11 + 3) - 0.5) * stride * 0.9;
      const py = (litCoords[base + 1] ?? 0) + (hash32(i * 17 + 5) - 0.5) * stride * 0.9;
      const alpha = (litCoords[base + 2] ?? 255) / 255;

      targetX[i] = (px / width - 0.5) * 2 * layout.halfViewW;
      targetY[i] = (0.5 - py / height) * 2 * layout.halfViewH;
      targetLum[i] = 0.68 + 0.32 * alpha;
      targetAlpha[i] = 1.0;
    }
  }

  const ambientStarCount = Math.min(totalParticles - activeCount, 900);
  for (let i = activeCount; i < activeCount + ambientStarCount; i += 1) {
    const u = hash32(i * 3 + 1);
    const v = hash32(i * 5 + 2);
    const w = hash32(i * 13 + 7);
    targetX[i] = (u - 0.5) * 2.04 * layout.halfViewW;
    targetY[i] = (v - 0.5) * 2.04 * layout.halfViewH;
    targetLum[i] = 0.08 + 0.16 * w;
    targetAlpha[i] = 0.45;
  }

  for (let i = activeCount + ambientStarCount; i < totalParticles; i += 1) {
    const u = hash32(i * 19 + 1);
    const v = hash32(i * 23 + 2);
    targetX[i] = (u - 0.5) * 2.2 * layout.halfViewW;
    targetY[i] = (v - 0.5) * 2.2 * layout.halfViewH;
    targetLum[i] = 0.02;
    targetAlpha[i] = 0.0;
  }

  return { targetX, targetY, targetLum, targetAlpha, activeCount };
}

/**
 * Sample responsive dot coordinates forming crisp serif/editorial text lines.
 */
export function buildTextMorphTargets(
  lines: readonly string[],
  layout: ViewportLayout,
  totalParticles: number,
  verticalOffsetRatio = 0.10,
): MorphTargetResult {
  const sampleW = Math.max(360, Math.min(1100, Math.round(layout.cssWidth * 1.2)));
  const sampleH = Math.max(420, Math.round(sampleW * (layout.cssHeight / layout.cssWidth)));
  const { ctx } = createSamplerCanvas(sampleW, sampleH);

  ctx.clearRect(0, 0, sampleW, sampleH);
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const maxTextWidth = sampleW * 0.82;
  let fontSize = Math.round(Math.min(sampleW * 0.10, sampleH * 0.09));
  const setFont = (sz: number): void => {
    ctx.font = `500 ${sz}px Georgia, "Times New Roman", serif`;
  };
  setFont(fontSize);

  let widest = 0;
  for (const line of lines) {
    widest = Math.max(widest, ctx.measureText(line).width);
  }
  if (widest > maxTextWidth && widest > 0) {
    fontSize = Math.max(18, Math.floor(fontSize * (maxTextWidth / widest)));
    setFont(fontSize);
  }

  const lineHeight = fontSize * 1.34;
  const totalBlockH = lines.length * lineHeight;
  const centerY = sampleH * (0.5 - verticalOffsetRatio);
  const startY = centerY - totalBlockH * 0.5 + lineHeight * 0.5;

  lines.forEach((line, idx) => {
    ctx.fillText(line, sampleW * 0.5, startY + idx * lineHeight);
  });

  const imgData = ctx.getImageData(0, 0, sampleW, sampleH);
  return sampleLitPixelsToTargets(
    imgData,
    sampleW,
    sampleH,
    layout,
    totalParticles,
    Math.min(11000, Math.round(totalParticles * 0.17)),
  );
}

/**
 * Sample dots forming a heading above + a luminous rounded pill border framing the phone textbox.
 */
export function buildTextboxMorphTargets(
  headerLines: readonly string[],
  layout: ViewportLayout,
  totalParticles: number,
  visualViewport?: VisualViewportInfo,
): MorphTargetResult {
  const sampleW = Math.max(360, Math.min(1100, Math.round(layout.cssWidth * 1.2)));
  const sampleH = Math.max(420, Math.round(sampleW * (layout.cssHeight / layout.cssWidth)));
  const { ctx } = createSamplerCanvas(sampleW, sampleH);

  ctx.clearRect(0, 0, sampleW, sampleH);

  const boxGeom = computeTextBoxGeometry(layout, visualViewport);
  const boxW = (boxGeom.widthNorm / (2 * layout.halfViewW)) * sampleW;
  const boxH = (boxGeom.heightNorm / (2 * layout.halfViewH)) * sampleH;
  // Map CSS center Y exact to sampler canvas coordinates so particles align 1:1 with HTML input
  const boxCenterY = (boxGeom.cssCenterYFromTopPx / layout.cssHeight) * sampleH;

  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  let fontSize = Math.round(Math.min(sampleW * 0.082, sampleH * 0.068));
  ctx.font = `500 ${fontSize}px Georgia, "Times New Roman", serif`;

  let widest = 0;
  for (const line of headerLines) {
    widest = Math.max(widest, ctx.measureText(line).width);
  }
  if (widest > sampleW * 0.82 && widest > 0) {
    fontSize = Math.max(16, Math.floor(fontSize * ((sampleW * 0.82) / widest)));
    ctx.font = `500 ${fontSize}px Georgia, "Times New Roman", serif`;
  }

  const headerBaseY = boxCenterY - boxH * 0.5 - fontSize * 1.15;
  headerLines.forEach((line, idx) => {
    ctx.fillText(line, sampleW * 0.5, headerBaseY - (headerLines.length - 1 - idx) * fontSize * 1.22);
  });

  const rx = sampleW * 0.5 - boxW * 0.5;
  const ry = boxCenterY - boxH * 0.5;
  const radius = boxH * 0.5;

  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = Math.max(3, Math.round(sampleW * 0.0052));
  ctx.beginPath();
  ctx.roundRect(rx, ry, boxW, boxH, radius);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.42)';
  ctx.lineWidth = Math.max(6, Math.round(sampleW * 0.011));
  ctx.beginPath();
  ctx.roundRect(rx, ry, boxW, boxH, radius);
  ctx.stroke();

  const imgData = ctx.getImageData(0, 0, sampleW, sampleH);
  return sampleLitPixelsToTargets(
    imgData,
    sampleW,
    sampleH,
    layout,
    totalParticles,
    Math.min(11000, Math.round(totalParticles * 0.17)),
  );
}

export function questionLinesForLayout(layout: ViewportLayout): readonly string[] {
  return layout.cssWidth < 540
    ? ['Can I have', 'your phone', 'number?']
    : ['Can I have your', 'phone number?'];
}
