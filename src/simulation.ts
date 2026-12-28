import type { MorphTargetResult } from './textTargets.ts';
import type {
  CameraState,
  ChoreographyPhase,
  PointerState,
  PortraitAtlas,
} from './types.ts';

// Brisk, emotional pacing (~26.5s total to eye zoom completion -> question rearrangement)
export const ASSEMBLY_SPREAD_SEC = 2.8;
export const ASSEMBLY_FLIGHT_SEC = 3.0;
export const PORTRAIT_HOLD_END_SEC = 7.6;
export const EYE_ZOOM_END_SEC = 24.6;
export const QUESTION_START_SEC = 26.2;

// Closer eye pupil coordinates in portrait.bin normalized atlas space
export const EYE_TARGET_X = -0.01935;
export const EYE_TARGET_Y = 0.17807;

const MAX_STEP_SECONDS = 1 / 30;

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function smootherstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function curlField(x: number, y: number, t: number): readonly [number, number] {
  const s1 = 4.0;
  const s2 = 8.3;
  const p1x = x * s1 + t * 0.55;
  const p1y = y * s1 - t * 0.41;
  const p2x = x * s2 - t * 0.72;
  const p2y = y * s2 + t * 0.48;

  const dpsiDy =
    -s1 * Math.sin(p1x) * Math.sin(p1y) + 0.45 * s2 * Math.cos(p2x) * Math.cos(p2y);
  const dpsiDx =
    s1 * Math.cos(p1x) * Math.cos(p1y) - 0.45 * s2 * Math.sin(p2x) * Math.sin(p2y);

  return [dpsiDy * 0.04, -dpsiDx * 0.04];
}

export class ParticleSimulation {
  readonly count: number;
  readonly posX: Float32Array;
  readonly posY: Float32Array;
  readonly velX: Float32Array;
  readonly velY: Float32Array;
  readonly startX: Float32Array;
  readonly startY: Float32Array;
  readonly goalX: Float32Array;
  readonly goalY: Float32Array;
  readonly renderAlpha: Float32Array;
  readonly goalAlpha: Float32Array;
  readonly renderLum: Float32Array;
  readonly goalLum: Float32Array;
  readonly renderSpeed: Float32Array;

  private readonly atlas: PortraitAtlas;
  private elapsed = 0;
  private phaseElapsed = 0;
  private reducedMotion = false;
  private phase: ChoreographyPhase = 'assembly';
  private maxEyeZoom = 12.0;

  private camX = 0;
  private camY = 0;
  private camZoom = 1;

  constructor(atlas: PortraitAtlas, reducedMotion = false, maxEyeZoom = 12.0) {
    this.atlas = atlas;
    this.count = atlas.count;
    this.maxEyeZoom = maxEyeZoom;

    this.posX = new Float32Array(this.count);
    this.posY = new Float32Array(this.count);
    this.velX = new Float32Array(this.count);
    this.velY = new Float32Array(this.count);
    this.startX = new Float32Array(this.count);
    this.startY = new Float32Array(this.count);
    this.goalX = new Float32Array(this.count);
    this.goalY = new Float32Array(this.count);
    this.renderAlpha = new Float32Array(this.count);
    this.goalAlpha = new Float32Array(this.count);
    this.renderLum = new Float32Array(this.count);
    this.goalLum = new Float32Array(this.count);
    this.renderSpeed = new Float32Array(this.count);
    this.reducedMotion = reducedMotion;

    this.initStartCloud();
    this.reset(reducedMotion);
  }

  setMaxEyeZoom(zoom: number): void {
    this.maxEyeZoom = Math.max(4, zoom);
  }

  private initStartCloud(): void {
    const { targetX, targetY, phase, delay, zone } = this.atlas;
    for (let i = 0; i < this.count; i += 1) {
      const tx = targetX[i] ?? 0;
      const ty = targetY[i] ?? 0;
      const ph = phase[i] ?? 0;
      const dl = delay[i] ?? 0;
      const zn = zone[i] ?? 1;

      const radialSpread = zn === 0 ? 0.56 : 0.34 + 0.42 * dl;
      const swirlAngle = ph + ty * 2.1 - 0.6;
      const driftLeft = -0.36 - 0.46 * dl;

      this.startX[i] = tx + driftLeft + Math.cos(swirlAngle) * radialSpread;
      this.startY[i] = ty + Math.sin(swirlAngle) * radialSpread * 0.72 + (dl - 0.4) * 0.14;
    }
  }

  reset(reducedMotion = this.reducedMotion): void {
    this.reducedMotion = reducedMotion;
    this.elapsed = 0;
    this.phaseElapsed = 0;
    this.camX = 0;
    this.camY = 0;
    this.camZoom = 1;

    this.goalX.set(this.atlas.targetX);
    this.goalY.set(this.atlas.targetY);
    this.goalLum.set(this.atlas.lum);
    this.renderLum.set(this.atlas.lum);
    this.goalAlpha.fill(1);

    if (reducedMotion) {
      this.phase = 'portrait-hold';
      this.posX.set(this.atlas.targetX);
      this.posY.set(this.atlas.targetY);
      this.velX.fill(0);
      this.velY.fill(0);
      this.renderAlpha.fill(1);
      this.renderSpeed.fill(0);
      return;
    }

    this.phase = 'assembly';
    this.posX.set(this.startX);
    this.posY.set(this.startY);
    this.velX.fill(0);
    this.velY.fill(0);
    this.renderAlpha.fill(0);
    this.renderSpeed.fill(0);
  }

  getElapsed(): number {
    return this.elapsed;
  }

  getPhase(): ChoreographyPhase {
    return this.phase;
  }

  getCamera(): CameraState {
    return {
      x: this.camX,
      y: this.camY,
      zoom: this.camZoom,
    };
  }

  isPortraitPhase(): boolean {
    return (
      this.phase === 'assembly' ||
      this.phase === 'portrait-hold' ||
      this.phase === 'eye-zoom' ||
      this.phase === 'eye-hold'
    );
  }

  /**
   * Transition seamlessly from zoomed-in eye or previous text state into new screen-space dot targets.
   * Prioritizes visible on-screen eye particles so the exact eye dots visibly rearrange into letters.
   */
  morphTo(
    targets: MorphTargetResult,
    nextPhase: Extract<ChoreographyPhase, 'question' | 'declined' | 'textbox' | 'confirmed'>,
    halfViewW: number,
    halfViewH: number,
  ): void {
    const wasInCameraSpace = this.isPortraitPhase();

    if (wasInCameraSpace) {
      const visibleIdx: number[] = [];
      const hiddenIdx: number[] = [];

      for (let i = 0; i < this.count; i += 1) {
        const sx = ((this.posX[i] ?? 0) - this.camX) * this.camZoom;
        const sy = ((this.posY[i] ?? 0) - this.camY) * this.camZoom;
        this.posX[i] = sx;
        this.posY[i] = sy;
        this.velX[i] = Math.max(-0.6, Math.min(0.6, (this.velX[i] ?? 0) * Math.min(3, this.camZoom)));
        this.velY[i] = Math.max(-0.6, Math.min(0.6, (this.velY[i] ?? 0) * Math.min(3, this.camZoom)));

        if (Math.abs(sx) <= halfViewW * 1.02 && Math.abs(sy) <= halfViewH * 1.02) {
          visibleIdx.push(i);
        } else {
          hiddenIdx.push(i);
        }
      }

      // Assign visible eye particles FIRST to the letter/frame targets (`0 .. activeCount-1`)
      // so the eye dots literally break apart and rearrange into the question.
      let tCursor = 0;
      for (const pIdx of visibleIdx) {
        if (tCursor >= this.count) break;
        this.goalX[pIdx] = targets.targetX[tCursor] ?? 0;
        this.goalY[pIdx] = targets.targetY[tCursor] ?? 0;
        this.goalLum[pIdx] = targets.targetLum[tCursor] ?? 0.85;
        this.goalAlpha[pIdx] = targets.targetAlpha[tCursor] ?? 1.0;
        tCursor += 1;
      }

      for (const pIdx of hiddenIdx) {
        if (tCursor >= this.count) break;
        const gx = targets.targetX[tCursor] ?? 0;
        const gy = targets.targetY[tCursor] ?? 0;
        const ga = targets.targetAlpha[tCursor] ?? 0;
        // If an off-screen particle is recruited for text/stars, place it near a screen swirl entry
        if (ga > 0.01) {
          const angle = this.atlas.phase[pIdx] ?? 0;
          this.posX[pIdx] = Math.cos(angle) * halfViewW * 0.92;
          this.posY[pIdx] = Math.sin(angle) * halfViewH * 0.92;
        }
        this.goalX[pIdx] = gx;
        this.goalY[pIdx] = gy;
        this.goalLum[pIdx] = targets.targetLum[tCursor] ?? 0.02;
        this.goalAlpha[pIdx] = ga;
        tCursor += 1;
      }

      this.camX = 0;
      this.camY = 0;
      this.camZoom = 1;
    } else {
      // Subsequent morph (e.g. question -> textbox or textbox -> confirmed):
      // sort active visible particles first so existing letter dots rearrange directly into the new shape.
      const activeParticles: number[] = [];
      const dormantParticles: number[] = [];
      for (let i = 0; i < this.count; i += 1) {
        if ((this.goalAlpha[i] ?? 0) > 0.5) {
          activeParticles.push(i);
        } else {
          dormantParticles.push(i);
        }
      }
      let tCursor = 0;
      for (const pIdx of activeParticles) {
        this.goalX[pIdx] = targets.targetX[tCursor] ?? 0;
        this.goalY[pIdx] = targets.targetY[tCursor] ?? 0;
        this.goalLum[pIdx] = targets.targetLum[tCursor] ?? 0.85;
        this.goalAlpha[pIdx] = targets.targetAlpha[tCursor] ?? 1.0;
        tCursor += 1;
      }
      for (const pIdx of dormantParticles) {
        this.goalX[pIdx] = targets.targetX[tCursor] ?? 0;
        this.goalY[pIdx] = targets.targetY[tCursor] ?? 0;
        this.goalLum[pIdx] = targets.targetLum[tCursor] ?? 0.02;
        this.goalAlpha[pIdx] = targets.targetAlpha[tCursor] ?? 0.0;
        tCursor += 1;
      }
    }

    if (nextPhase === 'confirmed') {
      for (let i = 0; i < this.count; i += 1) {
        if ((this.goalAlpha[i] ?? 0) < 0.05) continue;
        const px = this.posX[i] ?? 0;
        const py = this.posY[i] ?? 0;
        const d = Math.hypot(px, py) || 0.01;
        const boost = 0.25 + (this.atlas.delay[i] ?? 0.5) * 0.4;
        this.velX[i] = (this.velX[i] ?? 0) + (px / d) * boost;
        this.velY[i] = (this.velY[i] ?? 0) + (py / d) * boost;
      }
    }

    this.phase = nextPhase;
    this.phaseElapsed = 0;

    if (this.reducedMotion) {
      this.posX.set(this.goalX);
      this.posY.set(this.goalY);
      this.renderLum.set(this.goalLum);
      this.renderAlpha.set(this.goalAlpha);
      this.velX.fill(0);
      this.velY.fill(0);
    }
  }

  private updatePortraitCamera(): void {
    const t = this.elapsed;
    if (t < PORTRAIT_HOLD_END_SEC) {
      this.phase = t < ASSEMBLY_SPREAD_SEC + ASSEMBLY_FLIGHT_SEC ? 'assembly' : 'portrait-hold';
      this.camX = 0;
      this.camY = 0;
      this.camZoom = 1;
      return;
    }

    if (t < EYE_ZOOM_END_SEC) {
      this.phase = 'eye-zoom';
      const u = (t - PORTRAIT_HOLD_END_SEC) / (EYE_ZOOM_END_SEC - PORTRAIT_HOLD_END_SEC);
      const panEase = smootherstep(0, 0.5, u);
      this.camX = EYE_TARGET_X * panEase;
      this.camY = EYE_TARGET_Y * panEase;

      const zoomEase = smootherstep(0, 1, u);
      this.camZoom = Math.exp(zoomEase * Math.log(this.maxEyeZoom));
      return;
    }

    this.phase = 'eye-hold';
    this.camX = EYE_TARGET_X;
    this.camY = EYE_TARGET_Y;
    this.camZoom = this.maxEyeZoom;
  }

  step(rawDt: number, pointer: PointerState): void {
    const dt = Math.max(0, Math.min(MAX_STEP_SECONDS, rawDt));
    if (dt === 0) return;

    this.elapsed += dt;
    this.phaseElapsed += dt;

    if (this.reducedMotion) {
      const fade = smoothstep(0, 0.55, this.phaseElapsed);
      for (let i = 0; i < this.count; i += 1) {
        this.renderAlpha[i] = (this.goalAlpha[i] ?? 1) * fade;
      }
      return;
    }

    if (this.isPortraitPhase()) {
      this.updatePortraitCamera();
      this.stepPortraitPhysics(dt, pointer);
    } else {
      this.stepMorphPhysics(dt, pointer);
    }
  }

  private stepPortraitPhysics(dt: number, pointer: PointerState): void {
    const { targetX, targetY, delay, zone, phase } = this.atlas;
    const t = this.elapsed;
    const ptrActive = pointer.active;
    const ptrX = pointer.x;
    const ptrY = pointer.y;
    const ptrVx = pointer.vx;
    const ptrVy = pointer.vy;
    const ptrRadius = 0.145 / Math.max(1, Math.pow(this.camZoom, 0.65));
    const ptrRadiusSq = ptrRadius * ptrRadius;

    const damp = Math.exp(-6.8 * dt);

    for (let i = 0; i < this.count; i += 1) {
      const tx = targetX[i] ?? 0;
      const ty = targetY[i] ?? 0;
      const dl = delay[i] ?? 0;
      const zn = zone[i] ?? 1;
      const ph = phase[i] ?? 0;

      const startT = dl * ASSEMBLY_SPREAD_SEC;
      const localT = t - startT;

      if (localT <= 0) {
        const idleAlpha = smoothstep(0, 0.6, t) * 0.20;
        this.renderAlpha[i] = idleAlpha;
        this.posX[i] = (this.startX[i] ?? tx) + Math.cos(t * 0.75 + ph) * 0.01;
        this.posY[i] = (this.startY[i] ?? ty) + Math.sin(t * 0.75 + ph) * 0.01;
        this.renderSpeed[i] = 0.04;
        continue;
      }

      const revealProgress = smoothstep(0, ASSEMBLY_FLIGHT_SEC, localT);
      const flightAlpha = 0.22 + 0.78 * smoothstep(0, 0.6, localT);
      this.renderAlpha[i] = flightAlpha;

      let px = this.posX[i] ?? tx;
      let py = this.posY[i] ?? ty;
      let vx = this.velX[i] ?? 0;
      let vy = this.velY[i] ?? 0;

      const dx = tx - px;
      const dy = ty - py;
      const dist = Math.hypot(dx, dy);

      const stiffness = 14.0 + 44.0 * revealProgress * revealProgress;
      let ax = dx * stiffness;
      let ay = dy * stiffness;

      if (revealProgress < 0.995 || dist > 0.012) {
        const curlEnvelope = (1 - revealProgress * 0.88) * smoothstep(0.005, 0.22, dist);
        if (curlEnvelope > 0.001) {
          const [cx, cy] = curlField(px, py, t);
          ax += cx * 14.0 * curlEnvelope;
          ay += cy * 14.0 * curlEnvelope;
        }
      }

      if (revealProgress >= 0.98 && zn !== 3) {
        const amp = zn === 0 ? 0.002 : zn === 1 ? 0.0005 : 0.00016;
        const speed = zn === 0 ? 0.7 : 1.05;
        ax += Math.cos(t * speed + ph + py * 3.0) * amp * 34;
        ay += Math.sin(t * speed * 0.9 + ph + px * 3.0) * amp * 34;
      }

      if (ptrActive) {
        const pdx = px - ptrX;
        const pdy = py - ptrY;
        const pDistSq = pdx * pdx + pdy * pdy;
        if (pDistSq < ptrRadiusSq && pDistSq > 1e-10) {
          const pDist = Math.sqrt(pDistSq);
          const falloff = 1 - pDist / ptrRadius;
          const smoothFalloff = falloff * falloff;
          const nx = pdx / pDist;
          const ny = pdy / pDist;
          const zoomAdjust = 1 / Math.max(1, Math.pow(this.camZoom, 0.5));
          ax += ((nx * 1.8 - ny * 1.25) * smoothFalloff * 2.0 + ptrVx * smoothFalloff * 0.35) * zoomAdjust;
          ay += ((ny * 1.8 + nx * 1.25) * smoothFalloff * 2.0 + ptrVy * smoothFalloff * 0.35) * zoomAdjust;
        }
      }

      vx = (vx + ax * dt) * damp;
      vy = (vy + ay * dt) * damp;
      px += vx * dt;
      py += vy * dt;

      this.posX[i] = px;
      this.posY[i] = py;
      this.velX[i] = vx;
      this.velY[i] = vy;
      this.renderSpeed[i] = Math.min(2.5, Math.hypot(vx, vy));
    }
  }

  private stepMorphPhysics(dt: number, pointer: PointerState): void {
    const { delay, phase } = this.atlas;
    const t = this.phaseElapsed;
    const ptrActive = pointer.active;
    const ptrX = pointer.x;
    const ptrY = pointer.y;
    const ptrRadius = 0.14;
    const ptrRadiusSq = ptrRadius * ptrRadius;
    const damp = Math.exp(-7.8 * dt);
    const attrLerp = 1 - Math.exp(-4.8 * dt);

    for (let i = 0; i < this.count; i += 1) {
      const tAlpha = this.goalAlpha[i] ?? 0;
      const curAlpha = this.renderAlpha[i] ?? 0;
      const nextAlpha = curAlpha + (tAlpha - curAlpha) * attrLerp;
      this.renderAlpha[i] = nextAlpha;

      if (tAlpha < 0.01 && nextAlpha < 0.01) {
        continue;
      }

      const tx = this.goalX[i] ?? 0;
      const ty = this.goalY[i] ?? 0;
      const tLum = this.goalLum[i] ?? 0.5;
      const dl = delay[i] ?? 0;
      const ph = phase[i] ?? 0;

      const curLum = this.renderLum[i] ?? tLum;
      this.renderLum[i] = curLum + (tLum - curLum) * attrLerp;

      const localProgress = smoothstep(dl * 0.35, dl * 0.35 + 1.15, t);
      let px = this.posX[i] ?? tx;
      let py = this.posY[i] ?? ty;
      let vx = this.velX[i] ?? 0;
      let vy = this.velY[i] ?? 0;

      const dx = tx - px;
      const dy = ty - py;
      const dist = Math.hypot(dx, dy);

      const stiffness = 14.0 + 48.0 * localProgress;
      let ax = dx * stiffness;
      let ay = dy * stiffness;

      if (localProgress < 0.98 && dist > 0.01) {
        const [cx, cy] = curlField(px * 1.4, py * 1.4, t);
        const curlEnv = (1 - localProgress * 0.85) * smoothstep(0.01, 0.25, dist);
        ax += cx * 14.0 * curlEnv;
        ay += cy * 14.0 * curlEnv;
      }

      if (tLum < 0.25) {
        ax += Math.cos(this.elapsed * 0.6 + ph) * 0.04;
        ay += Math.sin(this.elapsed * 0.55 + ph) * 0.04;
      } else if (localProgress >= 0.98) {
        ax += Math.cos(this.elapsed * 1.3 + ph) * 0.008;
        ay += Math.sin(this.elapsed * 1.1 + ph) * 0.008;
      }

      if (ptrActive) {
        const pdx = px - ptrX;
        const pdy = py - ptrY;
        const pDistSq = pdx * pdx + pdy * pdy;
        if (pDistSq < ptrRadiusSq && pDistSq > 1e-8) {
          const pDist = Math.sqrt(pDistSq);
          const falloff = 1 - pDist / ptrRadius;
          const sf = falloff * falloff;
          ax += ((pdx / pDist) * 1.6 - (pdy / pDist) * 1.1) * sf * 2.2;
          ay += ((pdy / pDist) * 1.6 + (pdx / pDist) * 1.1) * sf * 2.2;
        }
      }

      vx = (vx + ax * dt) * damp;
      vy = (vy + ay * dt) * damp;
      px += vx * dt;
      py += vy * dt;

      this.posX[i] = px;
      this.posY[i] = py;
      this.velX[i] = vx;
      this.velY[i] = vy;
      this.renderSpeed[i] = Math.min(2.2, Math.hypot(vx, vy));
    }
  }
}
