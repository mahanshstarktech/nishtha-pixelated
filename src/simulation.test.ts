import { describe, expect, it } from 'vitest';
import {
  EYE_TARGET_X,
  EYE_TARGET_Y,
  EYE_ZOOM_END_SEC,
  ParticleSimulation,
  PORTRAIT_HOLD_END_SEC,
} from './simulation.ts';
import type { MorphTargetResult } from './textTargets.ts';
import type { PointerState, PortraitAtlas } from './types.ts';

function makeTestAtlas(): PortraitAtlas {
  return {
    count: 3,
    aspect: 0.76,
    targetX: new Float32Array([-0.15, EYE_TARGET_X, 0.15]),
    targetY: new Float32Array([0.2, EYE_TARGET_Y, -0.2]),
    radius: new Float32Array([1.0, 1.2, 0.9]),
    lum: new Float32Array([0.9, 0.8, 0.6]),
    colorR: new Float32Array([0.9, 0.8, 0.7]),
    colorG: new Float32Array([0.8, 0.7, 0.6]),
    colorB: new Float32Array([0.7, 0.6, 0.5]),
    zone: new Uint8Array([3, 3, 1]),
    phase: new Float32Array([0, 1.5, 3.0]),
    delay: new Float32Array([0.0, 0.5, 1.0]),
  };
}

const IDLE_POINTER: PointerState = { active: false, x: 0, y: 0, vx: 0, vy: 0 };

describe('ParticleSimulation choreography', () => {
  it('assembles briskly (~6s) and zooms smoothly onto her eye until ~25s', () => {
    const atlas = makeTestAtlas();
    const sim = new ParticleSimulation(atlas, false, 12.0);

    // At 6.8s (portrait-hold), camera is at zoom=1 and particles have converged
    for (let f = 0; f < Math.round(6.8 * 30); f += 1) {
      sim.step(1 / 30, IDLE_POINTER);
    }
    expect(sim.getPhase()).toBe('portrait-hold');
    expect(sim.getCamera().zoom).toBeCloseTo(1, 4);
    expect(Math.hypot((sim.posX[1] ?? 0) - EYE_TARGET_X, (sim.posY[1] ?? 0) - EYE_TARGET_Y)).toBeLessThan(0.01);

    // Mid-zoom (~16s) camera is actively zooming toward eye
    for (let f = 0; f < Math.round(9.2 * 30); f += 1) {
      sim.step(1 / 30, IDLE_POINTER);
    }
    expect(sim.getPhase()).toBe('eye-zoom');
    expect(sim.getCamera().zoom).toBeGreaterThan(2.0);
    expect(sim.getCamera().zoom).toBeLessThan(12.0);

    // At ~25.2s (eye-hold), camera is locked on her eye at full 12x zoom
    for (let f = 0; f < Math.round(9.2 * 30); f += 1) {
      sim.step(1 / 30, IDLE_POINTER);
    }
    expect(sim.getElapsed()).toBeGreaterThanOrEqual(EYE_ZOOM_END_SEC);
    expect(sim.getPhase()).toBe('eye-hold');
    expect(sim.getCamera().x).toBeCloseTo(EYE_TARGET_X, 5);
    expect(sim.getCamera().y).toBeCloseTo(EYE_TARGET_Y, 5);
    expect(sim.getCamera().zoom).toBeCloseTo(12.0, 3);
  });

  it('prioritizes visible eye particles when rearranging into question targets', () => {
    const atlas = makeTestAtlas();
    const sim = new ParticleSimulation(atlas, false, 12.0);

    const totalSteps = Math.ceil((PORTRAIT_HOLD_END_SEC + 17.5) * 30);
    for (let f = 0; f < totalSteps; f += 1) {
      sim.step(1 / 30, IDLE_POINTER);
    }

    // Particle 1 is inside the zoomed eye; 0 and 2 are off-screen
    const targets: MorphTargetResult = {
      targetX: new Float32Array([-0.2, 0.0, 0.2]),
      targetY: new Float32Array([0.1, 0.1, 0.1]),
      targetLum: new Float32Array([0.9, 0.1, 0.02]),
      targetAlpha: new Float32Array([1.0, 0.45, 0.0]),
      activeCount: 1,
    };

    sim.morphTo(targets, 'question', 0.8, 0.5);
    expect(sim.getPhase()).toBe('question');
    expect(sim.getCamera().zoom).toBe(1);

    for (let f = 0; f < 90; f += 1) {
      sim.step(1 / 30, IDLE_POINTER);
    }

    // Visible eye particle (index 1) received the primary letter target (-0.2, 0.1)
    expect(Math.hypot((sim.posX[1] ?? 0) + 0.2, (sim.posY[1] ?? 0) - 0.1)).toBeLessThan(0.02);
    expect(sim.renderAlpha[1]).toBeGreaterThan(0.9);
  });

  it('respects reducedMotion by snapping immediately to targets without flight', () => {
    const atlas = makeTestAtlas();
    const sim = new ParticleSimulation(atlas, true, 12.0);

    expect(sim.getPhase()).toBe('portrait-hold');
    expect(sim.posX[0]).toBeCloseTo(atlas.targetX[0] ?? 0, 5);
    expect(sim.posY[2]).toBeCloseTo(atlas.targetY[2] ?? 0, 5);
  });
});
