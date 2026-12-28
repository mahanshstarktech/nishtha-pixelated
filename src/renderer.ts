import type { CameraState, PaletteMode, PortraitAtlas, ViewportLayout } from './types.ts';
import type { ParticleSimulation } from './simulation.ts';

export interface PortraitRenderer {
  readonly backend: 'webgl2' | 'canvas2d';
  resize(layout: ViewportLayout): void;
  render(
    sim: ParticleSimulation,
    layout: ViewportLayout,
    camera: CameraState,
    timeSec: number,
    palette: PaletteMode,
    reducedMotion: boolean,
  ): void;
  destroy(): void;
}

const VERT_SRC = `#version 300 es
precision highp float;

layout(location = 0) in vec2 aCorner;
layout(location = 1) in vec2 aPos;
layout(location = 2) in vec2 aVel;
layout(location = 3) in float aRadius;
layout(location = 4) in float aLum;
layout(location = 5) in vec3 aNatColor;
layout(location = 6) in float aAlpha;
layout(location = 7) in float aPhase;
layout(location = 8) in float aZone;

uniform vec2 uResolution;
uniform vec2 uCenter;
uniform vec2 uCamCenter;
uniform float uCamZoom;
uniform float uPortraitScale;
uniform float uDotScale;
uniform float uTime;
uniform vec3 uPaletteWeights; // x=champagne, y=rose, z=natural
uniform float uReducedMotion;

out vec2 vLocal;
out vec3 vColor;
out float vAlpha;
out float vGlow;

void main() {
  vec2 camPos = (aPos - uCamCenter) * uCamZoom;
  vec2 pxCenter = vec2(
    uCenter.x + camPos.x * uPortraitScale,
    uCenter.y - camPos.y * uPortraitScale
  );

  // Skip far off-screen particles when zoomed deeply into her eye
  vec2 margin = vec2(120.0);
  if (
    pxCenter.x < -margin.x || pxCenter.x > uResolution.x + margin.x ||
    pxCenter.y < -margin.y || pxCenter.y > uResolution.y + margin.y
  ) {
    gl_Position = vec4(2.0, 2.0, 0.0, 1.0);
    vLocal = vec2(0.0);
    vColor = vec3(0.0);
    vAlpha = 0.0;
    vGlow = 0.0;
    return;
  }

  vec2 screenVel = aVel * uCamZoom;
  float speed = length(screenVel);
  vec2 dir = speed > 0.002 ? (screenVel / speed) : vec2(1.0, 0.0);
  vec2 screenDir = vec2(dir.x, -dir.y);
  vec2 screenPerp = vec2(-screenDir.y, screenDir.x);

  // Dots grow softly with pow(zoom, 0.54) so iris stays rich & velvety up close
  float zoomDotBoost = pow(max(1.0, uCamZoom), 0.54);
  float baseR = max(0.85, aRadius * uDotScale * zoomDotBoost);
  float stretch = 1.0 + min(2.4, speed * 1.15) * (1.0 - uReducedMotion);
  float quadHalf = baseR * 1.45;

  vec2 offsetPx =
    screenDir * (aCorner.x * quadHalf * stretch) +
    screenPerp * (aCorner.y * quadHalf);

  vec2 finalPx = pxCenter + offsetPx;
  vec2 ndc = vec2(
    (finalPx.x / uResolution.x) * 2.0 - 1.0,
    1.0 - (finalPx.y / uResolution.y) * 2.0
  );

  gl_Position = vec4(ndc, 0.0, 1.0);
  vLocal = aCorner * 1.45;

  float twinkle = 1.0;
  if (uReducedMotion < 0.5) {
    float wave = sin(uTime * (1.4 + 0.7 * fract(aPhase)) + aPhase * 6.2831);
    float amount = aZone > 2.5 ? 0.045 : 0.085;
    twinkle = 1.0 + wave * amount;
  }

  float lumVal = clamp(aLum * twinkle, 0.02, 1.15);

  vec3 colChampagne = vec3(
    1.00 * lumVal,
    0.90 * pow(lumVal, 1.05),
    0.79 * pow(lumVal, 1.17)
  );

  vec3 colRose = vec3(
    1.00 * lumVal,
    0.81 * pow(lumVal, 1.08),
    0.84 * pow(lumVal, 1.10)
  );

  vec3 colNatural = mix(aNatColor, vec3(lumVal), 0.16) * (0.45 + 0.82 * lumVal);

  vColor =
    colChampagne * uPaletteWeights.x +
    colRose * uPaletteWeights.y +
    colNatural * uPaletteWeights.z;

  vColor += vec3(0.08, 0.06, 0.04) * min(1.0, speed * 0.65) * (1.0 - uReducedMotion);

  vAlpha = aAlpha;
  vGlow = smoothstep(0.62, 1.0, aLum);
}
`;

const FRAG_SRC = `#version 300 es
precision highp float;

in vec2 vLocal;
in vec3 vColor;
in float vAlpha;
in float vGlow;

out vec4 outColor;

void main() {
  if (vAlpha < 0.004) discard;
  float d = length(vLocal);
  float aa = max(0.06, fwidth(d) * 1.15);

  float core = 1.0 - smoothstep(1.0 - aa, 1.0 + aa, d);
  float halo = (1.0 - smoothstep(0.75, 1.45, d)) * 0.14 * vGlow;

  float mask = clamp(core + halo, 0.0, 1.0) * vAlpha;
  if (mask < 0.004) discard;

  outColor = vec4(vColor * mask, mask);
}
`;

function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) {
    throw new Error('Failed to create WebGL2 shader');
  }
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(shader) ?? 'Unknown shader compile error';
    gl.deleteShader(shader);
    throw new Error(info);
  }
  return shader;
}

function createProgram(gl: WebGL2RenderingContext): WebGLProgram {
  const vert = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
  const frag = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
  const program = gl.createProgram();
  if (!program) {
    gl.deleteShader(vert);
    gl.deleteShader(frag);
    throw new Error('Failed to create WebGL2 program');
  }
  gl.attachShader(program, vert);
  gl.attachShader(program, frag);
  gl.linkProgram(program);
  gl.deleteShader(vert);
  gl.deleteShader(frag);

  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const info = gl.getProgramInfoLog(program) ?? 'Unknown program link error';
    gl.deleteProgram(program);
    throw new Error(info);
  }
  return program;
}

function paletteWeightsFor(mode: PaletteMode): readonly [number, number, number] {
  switch (mode) {
    case 'champagne':
      return [1, 0, 0];
    case 'rose':
      return [0, 1, 0];
    case 'natural':
      return [0, 0, 1];
  }
}

class WebGL2PortraitRenderer implements PortraitRenderer {
  readonly backend = 'webgl2' as const;
  private readonly gl: WebGL2RenderingContext;
  private readonly program: WebGLProgram;
  private readonly vao: WebGLVertexArrayObject;
  private readonly count: number;

  private readonly posBuf: WebGLBuffer;
  private readonly velBuf: WebGLBuffer;
  private readonly lumBuf: WebGLBuffer;
  private readonly alphaBuf: WebGLBuffer;
  private readonly staticBuffers: WebGLBuffer[] = [];

  private readonly interleavedPos: Float32Array;
  private readonly interleavedVel: Float32Array;

  private readonly uResolution: WebGLUniformLocation | null;
  private readonly uCenter: WebGLUniformLocation | null;
  private readonly uCamCenter: WebGLUniformLocation | null;
  private readonly uCamZoom: WebGLUniformLocation | null;
  private readonly uPortraitScale: WebGLUniformLocation | null;
  private readonly uDotScale: WebGLUniformLocation | null;
  private readonly uTime: WebGLUniformLocation | null;
  private readonly uPaletteWeights: WebGLUniformLocation | null;
  private readonly uReducedMotion: WebGLUniformLocation | null;

  private currentWeights: [number, number, number] = [1, 0, 0];

  constructor(gl: WebGL2RenderingContext, atlas: PortraitAtlas) {
    this.gl = gl;
    this.count = atlas.count;
    this.program = createProgram(gl);

    const vao = gl.createVertexArray();
    if (!vao) throw new Error('Failed to create VAO');
    this.vao = vao;
    gl.bindVertexArray(vao);

    const quadData = new Float32Array([
      -1, -1,
       1, -1,
      -1,  1,
      -1,  1,
       1, -1,
       1,  1,
    ]);
    const quadBuf = this.createBuffer(quadData, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    this.interleavedPos = new Float32Array(this.count * 2);
    this.interleavedVel = new Float32Array(this.count * 2);

    this.posBuf = this.createBuffer(this.interleavedPos, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(1, 1);

    this.velBuf = this.createBuffer(this.interleavedVel, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(2, 1);

    this.createInstancedFloatAttr(3, atlas.radius);

    // 4: Dynamic luminance (allows smooth dimming/brightening during text & box morphs)
    this.lumBuf = this.createBuffer(atlas.lum, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(4);
    gl.vertexAttribPointer(4, 1, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(4, 1);

    const natColors = new Float32Array(this.count * 3);
    for (let i = 0; i < this.count; i += 1) {
      natColors[i * 3] = atlas.colorR[i] ?? 0;
      natColors[i * 3 + 1] = atlas.colorG[i] ?? 0;
      natColors[i * 3 + 2] = atlas.colorB[i] ?? 0;
    }
    const natBuf = this.createBuffer(natColors, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(5);
    gl.vertexAttribPointer(5, 3, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(5, 1);

    this.alphaBuf = this.createBuffer(new Float32Array(this.count), gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(6);
    gl.vertexAttribPointer(6, 1, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(6, 1);

    const normPhase = new Float32Array(this.count);
    const inv2Pi = 1 / (Math.PI * 2);
    for (let i = 0; i < this.count; i += 1) {
      normPhase[i] = (atlas.phase[i] ?? 0) * inv2Pi;
    }
    this.createInstancedFloatAttr(7, normPhase);

    const floatZone = new Float32Array(this.count);
    for (let i = 0; i < this.count; i += 1) {
      floatZone[i] = atlas.zone[i] ?? 1;
    }
    this.createInstancedFloatAttr(8, floatZone);

    this.staticBuffers.push(quadBuf, natBuf);
    gl.bindVertexArray(null);

    this.uResolution = gl.getUniformLocation(this.program, 'uResolution');
    this.uCenter = gl.getUniformLocation(this.program, 'uCenter');
    this.uCamCenter = gl.getUniformLocation(this.program, 'uCamCenter');
    this.uCamZoom = gl.getUniformLocation(this.program, 'uCamZoom');
    this.uPortraitScale = gl.getUniformLocation(this.program, 'uPortraitScale');
    this.uDotScale = gl.getUniformLocation(this.program, 'uDotScale');
    this.uTime = gl.getUniformLocation(this.program, 'uTime');
    this.uPaletteWeights = gl.getUniformLocation(this.program, 'uPaletteWeights');
    this.uReducedMotion = gl.getUniformLocation(this.program, 'uReducedMotion');

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  private createBuffer(data: Float32Array, usage: number): WebGLBuffer {
    const buf = this.gl.createBuffer();
    if (!buf) throw new Error('Failed to create WebGL2 buffer');
    this.gl.bindBuffer(this.gl.ARRAY_BUFFER, buf);
    this.gl.bufferData(this.gl.ARRAY_BUFFER, data, usage);
    return buf;
  }

  private createInstancedFloatAttr(location: number, data: Float32Array): void {
    const buf = this.createBuffer(data, this.gl.STATIC_DRAW);
    this.gl.enableVertexAttribArray(location);
    this.gl.vertexAttribPointer(location, 1, this.gl.FLOAT, false, 0, 0);
    this.gl.vertexAttribDivisor(location, 1);
    this.staticBuffers.push(buf);
  }

  resize(layout: ViewportLayout): void {
    this.gl.viewport(0, 0, layout.bufferWidth, layout.bufferHeight);
  }

  render(
    sim: ParticleSimulation,
    layout: ViewportLayout,
    camera: CameraState,
    timeSec: number,
    palette: PaletteMode,
    reducedMotion: boolean,
  ): void {
    const gl = this.gl;
    const targetW = paletteWeightsFor(palette);
    const morphRate = reducedMotion ? 1 : 0.14;
    this.currentWeights[0] += (targetW[0] - this.currentWeights[0]) * morphRate;
    this.currentWeights[1] += (targetW[1] - this.currentWeights[1]) * morphRate;
    this.currentWeights[2] += (targetW[2] - this.currentWeights[2]) * morphRate;

    const { posX, posY, velX, velY, renderLum, renderAlpha } = sim;
    for (let i = 0; i < this.count; i += 1) {
      const i2 = i * 2;
      this.interleavedPos[i2] = posX[i] ?? 0;
      this.interleavedPos[i2 + 1] = posY[i] ?? 0;
      this.interleavedVel[i2] = velX[i] ?? 0;
      this.interleavedVel[i2 + 1] = velY[i] ?? 0;
    }

    gl.bindBuffer(gl.ARRAY_BUFFER, this.posBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.interleavedPos);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.velBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.interleavedVel);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.lumBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, renderLum);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.alphaBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, renderAlpha);

    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);

    gl.useProgram(this.program);
    gl.uniform2f(this.uResolution, layout.bufferWidth, layout.bufferHeight);
    gl.uniform2f(this.uCenter, layout.centerX, layout.centerY);
    gl.uniform2f(this.uCamCenter, camera.x, camera.y);
    gl.uniform1f(this.uCamZoom, camera.zoom);
    gl.uniform1f(this.uPortraitScale, layout.portraitScalePx);
    gl.uniform1f(this.uDotScale, layout.dotScalePx);
    gl.uniform1f(this.uTime, timeSec);
    gl.uniform3f(
      this.uPaletteWeights,
      this.currentWeights[0],
      this.currentWeights[1],
      this.currentWeights[2],
    );
    gl.uniform1f(this.uReducedMotion, reducedMotion ? 1 : 0);

    gl.bindVertexArray(this.vao);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, this.count);
    gl.bindVertexArray(null);
  }

  destroy(): void {
    const gl = this.gl;
    gl.deleteBuffer(this.posBuf);
    gl.deleteBuffer(this.velBuf);
    gl.deleteBuffer(this.lumBuf);
    gl.deleteBuffer(this.alphaBuf);
    for (const buf of this.staticBuffers) {
      gl.deleteBuffer(buf);
    }
    gl.deleteVertexArray(this.vao);
    gl.deleteProgram(this.program);
  }
}

class Canvas2DFallbackRenderer implements PortraitRenderer {
  readonly backend = 'canvas2d' as const;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly atlas: PortraitAtlas;
  private readonly stride = 2;

  constructor(ctx: CanvasRenderingContext2D, atlas: PortraitAtlas) {
    this.ctx = ctx;
    this.atlas = atlas;
  }

  resize(layout: ViewportLayout): void {
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.clearRect(0, 0, layout.bufferWidth, layout.bufferHeight);
  }

  render(
    sim: ParticleSimulation,
    layout: ViewportLayout,
    camera: CameraState,
    _timeSec: number,
    palette: PaletteMode,
  ): void {
    const ctx = this.ctx;
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, layout.bufferWidth, layout.bufferHeight);

    const { posX, posY, renderLum, renderAlpha } = sim;
    const { radius, colorR, colorG, colorB } = this.atlas;
    const zoomDotBoost = Math.pow(Math.max(1, camera.zoom), 0.54);

    for (let i = 0; i < sim.count; i += this.stride) {
      const alpha = renderAlpha[i] ?? 0;
      if (alpha < 0.03) continue;

      const camX = ((posX[i] ?? 0) - camera.x) * camera.zoom;
      const camY = ((posY[i] ?? 0) - camera.y) * camera.zoom;
      const x = layout.centerX + camX * layout.portraitScalePx;
      const y = layout.centerY - camY * layout.portraitScalePx;

      if (x < -30 || x > layout.bufferWidth + 30 || y < -30 || y > layout.bufferHeight + 30) {
        continue;
      }

      const r = Math.max(0.8, (radius[i] ?? 1) * layout.dotScalePx * zoomDotBoost * 1.15);
      const l = renderLum[i] ?? 0.5;

      let cr = 255;
      let cg = 230;
      let cb = 200;
      if (palette === 'champagne') {
        cr = Math.round(255 * l);
        cg = Math.round(229 * Math.pow(l, 1.05));
        cb = Math.round(201 * Math.pow(l, 1.17));
      } else if (palette === 'rose') {
        cr = Math.round(255 * l);
        cg = Math.round(206 * Math.pow(l, 1.08));
        cb = Math.round(214 * Math.pow(l, 1.10));
      } else {
        cr = Math.round((colorR[i] ?? 0.8) * 255 * (0.45 + 0.7 * l));
        cg = Math.round((colorG[i] ?? 0.7) * 255 * (0.45 + 0.7 * l));
        cb = Math.round((colorB[i] ?? 0.6) * 255 * (0.45 + 0.7 * l));
      }

      ctx.fillStyle = `rgba(${cr},${cg},${cb},${alpha.toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  destroy(): void {
    // No GPU resources to free
  }
}

export function createPortraitRenderer(
  canvas: HTMLCanvasElement,
  atlas: PortraitAtlas,
): PortraitRenderer {
  const gl = canvas.getContext('webgl2', {
    alpha: false,
    antialias: false,
    powerPreference: 'high-performance',
    desynchronized: true,
  });

  if (gl) {
    return new WebGL2PortraitRenderer(gl, atlas);
  }

  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) {
    throw new Error('Neither WebGL2 nor 2D canvas context is available');
  }
  return new Canvas2DFallbackRenderer(ctx, atlas);
}
