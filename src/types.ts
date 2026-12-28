export type PaletteMode = 'champagne' | 'rose' | 'natural';

export type ChoreographyPhase =
  | 'assembly'
  | 'portrait-hold'
  | 'eye-zoom'
  | 'eye-hold'
  | 'question'
  | 'declined'
  | 'textbox'
  | 'confirmed';

export interface CameraState {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}

export interface PortraitAtlas {
  readonly count: number;
  readonly aspect: number;
  readonly targetX: Float32Array;
  readonly targetY: Float32Array;
  readonly radius: Float32Array;
  readonly lum: Float32Array;
  readonly colorR: Float32Array;
  readonly colorG: Float32Array;
  readonly colorB: Float32Array;
  readonly zone: Uint8Array;
  readonly phase: Float32Array;
  readonly delay: Float32Array;
}

export interface SafeInsets {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

export interface VisualViewportInfo {
  readonly height: number;
  readonly offsetTop: number;
}

export interface ViewportLayout {
  readonly cssWidth: number;
  readonly cssHeight: number;
  readonly dpr: number;
  readonly bufferWidth: number;
  readonly bufferHeight: number;
  readonly portraitScalePx: number;
  readonly dotScalePx: number;
  readonly centerX: number;
  readonly centerY: number;
  readonly halfViewW: number;
  readonly halfViewH: number;
  readonly maxEyeZoom: number;
}

export interface PointerState {
  readonly active: boolean;
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
}
