/**
 * Cloud decks: three thin layers of stratus at real distances behind the far
 * ridge, so the sky has depth. Each is a wide vertical plane fixed in the
 * world; as the camera flies along the ridges the near deck slides past
 * faster than the middle one, the middle faster than the high one, and all
 * of them slower than the hills.
 *
 *   low      just over the far ridge, 1.5..8° up, the densest, its
 *            underside lit by the set sun
 *   middle   5..15°, thinner, a little of the sun's warmth
 *   high     11..25°, long faint streaks, cool
 *
 * The shapes come from one tileable noise texture made once on the CPU
 * (three taps per pixel: the streaks, finer detail, and a slow "bank" that
 * thins and thickens a deck along the wind, so the tiling never shows). Each
 * deck drifts along the wind at its own very slow speed. Opacity stays low:
 * the clouds are atmosphere, not subject. As `night` rises they darken into
 * silhouettes and thin out, so the stars come through.
 *
 * Reduced motion: the decks still part for the camera's travel, but do not
 * drift on their own.
 */
import {
  Color,
  DataTexture,
  Group,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  MeshBasicNodeMaterial,
  PlaneGeometry,
  RepeatWrapping,
  RGBAFormat,
  UnsignedByteType,
} from "three/webgpu";
import {
  cameraPosition,
  color,
  float,
  max,
  mix,
  normalize,
  positionWorld,
  pow,
  smoothstep,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
} from "three/tsl";
import type { Node } from "three/webgpu";
import { PALETTE } from "../core/palette";
import { SUN_AZIMUTH, type SkyUniforms } from "./sky";

type FloatNode = Node<"float">;

interface DeckSpec {
  readonly name: string;
  /** World z of the deck (the far ridge stands at -330). */
  readonly z: number;
  /** Lowest and highest elevation it covers, degrees, seen from the flight. */
  readonly from: number;
  readonly to: number;
  /** World units per noise tile: along the wind, and up. Long and flat = streaks. */
  readonly tile: readonly [number, number];
  /** Noise level where cloud begins (0..1): higher leaves more clear sky. */
  readonly coverage: number;
  /** Peak opacity. */
  readonly opacity: number;
  /** Drift along the wind, world units per second. */
  readonly speed: number;
  /** How much the set sun warms the deck's low, sun-side edge. */
  readonly warmth: number;
  /** Noise offset, so no two decks share a shape. */
  readonly seed: number;
}

const DECKS: readonly DeckSpec[] = [
  { name: "low", z: -440, from: 1.5, to: 8, tile: [300, 26], coverage: 0.5, opacity: 0.24, speed: 1.2, warmth: 0.85, seed: 0.13 },
  { name: "middle", z: -610, from: 5, to: 15, tile: [470, 46], coverage: 0.55, opacity: 0.16, speed: 0.75, warmth: 0.45, seed: 0.47 },
  { name: "high", z: -790, from: 11, to: 25, tile: [720, 100], coverage: 0.6, opacity: 0.1, speed: 0.45, warmth: 0.15, seed: 0.81 },
];

/** The flight's mean height and depth, for placing each deck's elevation band. */
const FLIGHT_Y = 9.5;
const FLIGHT_Z = -12;
/** The decks span this x range: the flight (0..338) plus a wide lens turned 10°. */
const X_FROM = -900;
const X_TO = 1250;

/** Side of the square noise texture, pixels. */
const NOISE_SIZE = 256;

/** Small deterministic PRNG, so the sky is the same on every visit. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const fade = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10);

/**
 * Periodic fractal gradient noise on a square: every octave's lattice wraps
 * at the edge, so the texture tiles without a seam. Normalised to a mean of
 * 0.5 with one standard deviation at ±0.18.
 */
function tileableFbm(size: number, seed: number, cells: number, octaves: number): Float32Array {
  const random = mulberry32(seed);
  const field = new Float32Array(size * size);
  let amplitude = 1;
  for (let octave = 0; octave < octaves; octave++) {
    const n = cells << octave;
    const gradients = new Float32Array(n * n * 2);
    for (let i = 0; i < n * n; i++) {
      const angle = random() * Math.PI * 2;
      gradients[i * 2] = Math.cos(angle);
      gradients[i * 2 + 1] = Math.sin(angle);
    }
    const dot = (cx: number, cy: number, dx: number, dy: number): number => {
      const i = (cy * n + cx) * 2;
      return (gradients[i] ?? 0) * dx + (gradients[i + 1] ?? 0) * dy;
    };
    for (let y = 0; y < size; y++) {
      const fy = (y / size) * n;
      const y0 = Math.floor(fy);
      const ty = fy - y0;
      const y1 = (y0 + 1) % n;
      const sy = fade(ty);
      for (let x = 0; x < size; x++) {
        const fx = (x / size) * n;
        const x0 = Math.floor(fx);
        const tx = fx - x0;
        const x1 = (x0 + 1) % n;
        const sx = fade(tx);
        const bottom = dot(x0, y0, tx, ty) + sx * (dot(x1, y0, tx - 1, ty) - dot(x0, y0, tx, ty));
        const top = dot(x0, y1, tx, ty - 1) + sx * (dot(x1, y1, tx - 1, ty - 1) - dot(x0, y1, tx, ty - 1));
        field[y * size + x] = (field[y * size + x] ?? 0) + (bottom + sy * (top - bottom)) * amplitude;
      }
    }
    amplitude *= 0.5;
  }
  let mean = 0;
  for (const value of field) mean += value;
  mean /= field.length;
  let variance = 0;
  for (const value of field) variance += (value - mean) * (value - mean);
  const deviation = Math.sqrt(variance / field.length) || 1;
  for (let i = 0; i < field.length; i++) field[i] = 0.5 + (((field[i] ?? 0) - mean) / deviation) * 0.18;
  return field;
}

/** R: the streaks. G: an independent field for detail and the slow banks. */
function createNoiseTexture(): DataTexture {
  const streaks = tileableFbm(NOISE_SIZE, 7, 4, 5);
  const detail = tileableFbm(NOISE_SIZE, 41, 4, 4);
  const data = new Uint8Array(NOISE_SIZE * NOISE_SIZE * 4);
  const byte = (value: number): number => Math.round(Math.min(1, Math.max(0, value)) * 255);
  for (let i = 0; i < NOISE_SIZE * NOISE_SIZE; i++) {
    data[i * 4] = byte(streaks[i] ?? 0.5);
    data[i * 4 + 1] = byte(detail[i] ?? 0.5);
    data[i * 4 + 2] = 0;
    data[i * 4 + 3] = 255;
  }
  const noise = new DataTexture(data, NOISE_SIZE, NOISE_SIZE, RGBAFormat, UnsignedByteType);
  noise.wrapS = RepeatWrapping;
  noise.wrapT = RepeatWrapping;
  noise.magFilter = LinearFilter;
  noise.minFilter = LinearMipmapLinearFilter;
  noise.generateMipmaps = true;
  noise.needsUpdate = true;
  return noise;
}

const linear = (hex: number): Node<"color"> => color(new Color(hex));

function deckMaterial(spec: DeckSpec, noise: DataTexture, sky: SkyUniforms, drift: Node<"float">): MeshBasicNodeMaterial {
  const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false });

  // Shape: streaks along the wind, detail at an off-integer scale, banks far slower.
  const along = positionWorld.x.add(drift.mul(spec.speed)).div(spec.tile[0]);
  const up = positionWorld.y.div(spec.tile[1]).add(spec.seed);
  const streaks = texture(noise, vec2(along, up)).r;
  const detail = texture(noise, vec2(along.mul(2.37).add(0.31), up.mul(2.11).add(0.57))).g;
  const bank = texture(noise, vec2(along.mul(0.23).add(spec.seed), float(spec.seed * 3))).g;
  const shape = streaks.mul(0.68).add(detail.mul(0.32));
  const coverage = float(spec.coverage).add(bank.sub(0.5).mul(0.35));
  const density = smoothstep(coverage, coverage.add(0.14), shape);

  // Soft at the deck's top and bottom, and at its far ends.
  const local = uv();
  const envelope = smoothstep(float(0), float(0.3), local.y).mul(float(1).sub(smoothstep(float(0.55), float(1), local.y)));
  const ends = smoothstep(float(0), float(0.06), local.x).mul(float(1).sub(smoothstep(float(0.94), float(1), local.x)));

  // Light: violet-grey, a touch brighter than the sky; warm low on the sun side.
  const toPoint = normalize(positionWorld.sub(cameraPosition));
  const flat = normalize(vec3(toPoint.x, 0, toPoint.z));
  const sunDir = vec3(Math.sin(SUN_AZIMUTH), 0, -Math.cos(SUN_AZIMUTH));
  const facing = max(flat.dot(sunDir), float(0));
  const lowness = float(1).sub(smoothstep(float(0.02), float(0.2), toPoint.y));
  const warm = pow(facing, float(2)).mul(lowness).mul(spec.warmth).mul(float(1).sub(sky.night)) as FloatNode;
  const lit = mix(linear(0x5b5486), linear(PALETTE.sodium).mul(0.75), warm.min(0.8));
  material.colorNode = mix(lit, linear(0x0c1129), sky.night);

  material.opacityNode = density
    .mul(envelope)
    .mul(ends)
    .mul(spec.opacity)
    .mul(float(1).sub(sky.night.mul(0.3)));
  return material;
}

export interface Clouds {
  readonly group: Group;
  /** Seconds of drift so far; the world advances it (and holds it for reduced motion). */
  readonly drift: Node<"float"> & { value: number };
}

export function createClouds(sky: SkyUniforms): Clouds {
  const noise = createNoiseTexture();
  const drift = uniform(0);
  const group = new Group();
  group.name = "clouds";
  const width = X_TO - X_FROM;
  for (const spec of DECKS) {
    const distance = FLIGHT_Z - spec.z;
    const bottom = FLIGHT_Y + distance * Math.tan((spec.from * Math.PI) / 180);
    const top = FLIGHT_Y + distance * Math.tan((spec.to * Math.PI) / 180);
    const mesh = new Mesh(new PlaneGeometry(width, top - bottom), deckMaterial(spec, noise, sky, drift));
    mesh.position.set((X_FROM + X_TO) / 2, (bottom + top) / 2, spec.z);
    mesh.name = `clouds-${spec.name}`;
    mesh.frustumCulled = false;
    // After the sky, before the flock: the particles add over the clouds,
    // never under them. The ridges occlude them by depth.
    mesh.renderOrder = -8;
    group.add(mesh);
  }
  return { group, drift };
}
