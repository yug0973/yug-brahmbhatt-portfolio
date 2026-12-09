/**
 * Particle state layout shared by both simulation paths.
 *
 * Particle i lives at texel (i % side, floor(i / side)) of a side × side
 * grid, the layout of the WebGL2 float textures and of the formation
 * target textures. The WebGPU path stores the same values in storage
 * buffers in index order.
 *
 *   position: xyz = world position, w = 1
 *   velocity: xyz = world velocity, w = 0 (reserved)
 *   target:   xyz = formation position, w = participation 0..1
 */
import { DataTexture, FloatType, NearestFilter, RGBAFormat } from "three/webgpu";

export interface ViewExtent {
  readonly width: number;
  readonly height: number;
}

export function gridSide(count: number): number {
  return Math.max(1, Math.ceil(Math.sqrt(count)));
}

/**
 * Small deterministic PRNG (mulberry32), so the opening frame is the same
 * on every visit and on both paths.
 */
export function createRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Initial positions sit in a band just outside the four edges of the view,
 * so the first thing the flock does is arrive from the edges.
 */
export function createInitialState(
  count: number,
  texels: number,
  view: ViewExtent,
): { positions: Float32Array; velocities: Float32Array } {
  const positions = new Float32Array(texels * 4);
  const velocities = new Float32Array(texels * 4);
  const random = createRandom(0x5eed1);

  const halfW = view.width / 2;
  const halfH = view.height / 2;
  const band = Math.max(view.width, view.height) * 0.18;

  for (let i = 0; i < count; i++) {
    const edge = random();
    const along = random() * 2 - 1;
    const depth = band * (0.15 + random());
    let x: number;
    let y: number;
    // Edges weighted by length so density is even all the way round.
    const horizontalShare = view.width / (view.width + view.height);
    if (edge < horizontalShare / 2) {
      x = along * (halfW + band);
      y = halfH + depth;
    } else if (edge < horizontalShare) {
      x = along * (halfW + band);
      y = -halfH - depth;
    } else if (edge < horizontalShare + (1 - horizontalShare) / 2) {
      x = halfW + depth;
      y = along * (halfH + band);
    } else {
      x = -halfW - depth;
      y = along * (halfH + band);
    }
    const o = i * 4;
    positions[o] = x;
    positions[o + 1] = y;
    positions[o + 2] = (random() * 2 - 1) * 1.4;
    positions[o + 3] = 1;
  }

  return { positions, velocities };
}

/** A float RGBA texture laid out on the particle grid. */
export function createGridTexture(side: number, data?: Float32Array): DataTexture {
  const texture = new DataTexture(data ?? new Float32Array(side * side * 4), side, side, RGBAFormat, FloatType);
  texture.minFilter = NearestFilter;
  texture.magFilter = NearestFilter;
  texture.generateMipmaps = false;
  texture.flipY = false;
  texture.needsUpdate = true;
  return texture;
}
