import type { SafeInsets, ViewportLayout } from './types.ts';

const MAX_BACKING_DIM = 4096;

/**
 * Compute scale-invariant backing resolution, portrait scale, eye-zoom ceiling,
 * and dot radius across iPhone 13 mini (375x812 @ 3x) up to 65-inch 4K TVs (3840x2160).
 */
export function computeViewportLayout(
  cssWidth: number,
  cssHeight: number,
  devicePixelRatio: number,
  portraitAspect: number,
  safeInsets: SafeInsets = { top: 0, right: 0, bottom: 0, left: 0 },
): ViewportLayout {
  const safeW = Math.max(1, cssWidth);
  const safeH = Math.max(1, cssHeight);
  const rawDpr = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;

  // Cap backing dimension at 4096px so ultra-high-res displays remain GPU-bound < 2ms/frame
  const maxDprForWidth = MAX_BACKING_DIM / safeW;
  const maxDprForHeight = MAX_BACKING_DIM / safeH;
  const effectiveDpr = Math.max(1, Math.min(rawDpr, 3, maxDprForWidth, maxDprForHeight));

  const bufferWidth = Math.max(1, Math.round(safeW * effectiveDpr));
  const bufferHeight = Math.max(1, Math.round(safeH * effectiveDpr));

  const insetTop = Math.max(0, safeInsets.top) * effectiveDpr;
  const insetRight = Math.max(0, safeInsets.right) * effectiveDpr;
  const insetBottom = Math.max(0, safeInsets.bottom) * effectiveDpr;
  const insetLeft = Math.max(0, safeInsets.left) * effectiveDpr;

  const usableW = Math.max(1, bufferWidth - insetLeft - insetRight);
  const usableH = Math.max(1, bufferHeight - insetTop - insetBottom);

  const isCompactPortrait = safeW < 520 && safeH > safeW;
  const heightFill = isCompactPortrait ? 0.84 : 0.88;
  const widthFill = isCompactPortrait ? 0.94 : 0.86;

  const maxH = usableH * heightFill;
  const maxW = usableW * widthFill;

  const portraitScalePx = Math.min(maxH, maxW / Math.max(0.1, portraitAspect));

  // Calibrate dot physical pixel scale proportionally to portrait size,
  // with a subtle minimum floor so crisp micro-dots remain visible on 375px phones.
  const proportionalScale = portraitScalePx / 880;
  const minFloor = Math.max(0.58 * effectiveDpr, 0.72);
  const dotScalePx = Math.max(minFloor, proportionalScale);

  const centerX = insetLeft + usableW * 0.5;
  const bottomReserve = isCompactPortrait ? 26 * effectiveDpr : 18 * effectiveDpr;
  const centerY = insetTop + (usableH - bottomReserve) * 0.5;

  const halfViewW = (bufferWidth * 0.5) / portraitScalePx;
  const halfViewH = (bufferHeight * 0.5) / portraitScalePx;

  // Eye width in atlas units is ~0.056 (iris ~0.022). Choose zoom so just her eye fills the screen.
  const targetSpan = Math.min(halfViewW * 2, halfViewH * 2);
  const eyeFeatureSpan = 0.072;
  const maxEyeZoom = Math.max(9.5, Math.min(18.0, (targetSpan / eyeFeatureSpan) * 1.12));

  return {
    cssWidth: safeW,
    cssHeight: safeH,
    dpr: effectiveDpr,
    bufferWidth,
    bufferHeight,
    portraitScalePx,
    dotScalePx,
    centerX,
    centerY,
    halfViewW,
    halfViewH,
    maxEyeZoom,
  };
}
