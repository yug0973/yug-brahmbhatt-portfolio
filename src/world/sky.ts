/**
 * The blue-hour sky, in TSL. One function, `skyColor(direction)`, is shared
 * by the dome and by the landscape's fog, so far hills melt into exactly the
 * sky behind them.
 *
 *   zenith    deep indigo, darkening to night as `night` rises
 *   middle    --dusk-blue, with a breath of --violet-haze low down
 *   horizon   a thin --sodium band at elevation 0..2°, brightest toward the
 *             set sun's azimuth and fading around the rest of the ring; it
 *             is the one part of the land and sky that blooms, so its glow
 *             spills softly over the ridge lines
 *   stars     procedural, from about 4° up: a few faint ones at blue hour,
 *             more and brighter as `stars` rises toward Contact, all of them
 *             out at night
 *
 * The clouds are not painted on the dome: they are decks at real distances
 * (clouds.ts), so they move against each other and against the ridges.
 *
 * The dome is a back-faced sphere that follows the camera's position (never
 * its rotation), so it reads as infinitely far away.
 */
import { BackSide, Color, Mesh, MeshBasicNodeMaterial, SphereGeometry } from "three/webgpu";
import {
  abs,
  color,
  exp,
  float,
  floor,
  fract,
  length,
  max,
  mix,
  mrt,
  normalize,
  positionLocal,
  pow,
  sin,
  smoothstep,
  step,
  time,
  uniform,
  vec3,
} from "three/tsl";
import type { Node } from "three/webgpu";
import { PALETTE } from "../core/palette";

type FloatNode = Node<"float">;
type Vec3Node = Node<"vec3">;

/** Dome radius: inside the camera's far plane, beyond every hill. */
export const SKY_RADIUS = 900;

/** Azimuth of the set sun, radians from -z toward +x: ahead and a little right. */
export const SUN_AZIMUTH = 0.35;

/**
 * How strongly the horizon band feeds the bloom. Above 1 on purpose: the band
 * is a thin line, and only light past the bloom threshold glows, so its skirt
 * is lifted over the threshold and the glow spreads a little way over the
 * ridge lines. The bloom mask is a half-float target, so it holds the value.
 */
const BAND_BLOOM = 2.4;

const linear = (hex: number): Node<"color"> => color(new Color(hex));

export function createSkyUniforms() {
  return {
    /** 0 = blue hour, 1 = full night (end credits). */
    night: uniform(0),
    /** Overall horizon band strength (the gate dims it). */
    band: uniform(1),
    /** 0 = the few stars of blue hour, 1 = the full field (Contact). */
    stars: uniform(0),
  };
}

export type SkyUniforms = ReturnType<typeof createSkyUniforms>;

/** How much of the sodium band is seen along a unit direction, 0..~1.35. */
function bandAmount(d: Vec3Node, u: SkyUniforms): FloatNode {
  const elevation = d.y as FloatNode;
  // Sun-side weighting around the horizon ring.
  const flat = normalize(vec3(d.x, 0, d.z).add(vec3(0, 0, 1e-4)));
  const sunDir = vec3(Math.sin(SUN_AZIMUTH), 0, -Math.cos(SUN_AZIMUTH));
  const facing = max(flat.dot(sunDir), float(0));
  const sunSide = float(0.28).add(pow(facing, float(3)).mul(0.72));
  // Thin, sitting on the horizon, with a softer skirt above.
  const core = exp(abs(elevation.sub(0.006)).mul(-90));
  const skirt = exp(max(elevation, float(0)).mul(-22)).mul(0.35);
  return core
    .add(skirt)
    .mul(sunSide)
    .mul(u.band)
    .mul(float(1).sub(u.night.mul(0.85))) as FloatNode;
}

/** Sky radiance (linear) seen along a unit direction. */
export function skyColor(direction: Vec3Node, u: SkyUniforms): Vec3Node {
  const d = normalize(direction);
  const elevation = d.y as FloatNode;
  const up = max(elevation, float(0));

  // Base gradient: horizon haze → dusk blue → indigo zenith.
  const zenith = mix(linear(0x0c1130), linear(0x05071a), u.night);
  const middle = mix(linear(PALETTE.duskBlue), linear(0x121a3e), u.night);
  const haze = mix(linear(0x3a4372), linear(0x161d44), u.night);
  const low = mix(haze, middle, smoothstep(float(0.0), float(0.12), up));
  const base = mix(low, zenith, pow(smoothstep(float(0.04), float(0.85), up), float(0.7)));

  // A trace of violet haze in the lower third of the sky.
  const violetBand = exp(abs(elevation.sub(0.09)).mul(-14)).mul(0.06).mul(float(1).sub(u.night.mul(0.7)));
  const withViolet = mix(base, linear(PALETTE.violetHaze), violetBand);

  const sodium = linear(PALETTE.sodium);
  const withBand = mix(withViolet, sodium.mul(0.9), bandAmount(d, u).min(0.85));

  return withBand.add(stars(d, elevation, u)) as Vec3Node;
}

/** Classic sine hash of a 3D cell id, 0..1. Cell ids stay small, so precision holds. */
function hash3(cell: Vec3Node, salt: number): FloatNode {
  const seed = cell.dot(vec3(12.9898 + salt, 78.233 - salt, 37.719 + salt * 0.5));
  return fract(sin(seed).mul(43758.5453)) as FloatNode;
}

/**
 * Stars, procedurally on the dome: the direction is cut into a grid of
 * cells about a third of a degree across, and a share of the cells holds a
 * star near its centre. The share and the brightness follow `stars` (and
 * `night`, for the end credits): about one cell in 300 at blue hour, only
 * the bright ones and those faint, one in 55 at Contact. None below ~4°,
 * where the horizon haze would swallow them.
 */
function stars(d: Vec3Node, elevation: FloatNode, u: SkyUniforms): Vec3Node {
  const level = max(u.stars, u.night);
  const scaled = d.mul(STAR_CELLS);
  const cell = floor(scaled);
  const presence = hash3(cell, 0);
  const jitter = vec3(hash3(cell, 1), hash3(cell, 2), hash3(cell, 3)).mul(0.5).add(0.25);
  const offset = length(scaled.sub(cell).sub(jitter));
  // Brighter stars are rarer; the dark brings out the faint majority.
  const magnitude = hash3(cell, 4);
  const threshold = mix(float(0.9967), float(0.982), level);
  const exists = step(threshold, presence);
  const radius = mix(float(0.17), float(0.3), magnitude);
  const point = float(1).sub(smoothstep(radius.mul(0.35), radius, offset));
  const twinkle = float(0.78).add(sin(time.mul(mix(float(1.1), float(2.9), hash3(cell, 5))).add(presence.mul(40))).mul(0.22));
  const upper = smoothstep(float(0.07), float(0.3), elevation);
  const amount = exists
    .mul(point)
    .mul(twinkle)
    .mul(upper)
    .mul(mix(float(0.3), float(1), level))
    .mul(mix(float(0.45), float(1), magnitude));
  return linear(PALETTE.bone).mul(amount) as Vec3Node;
}

/** Grid density for the stars: cells per unit of direction (~0.32° each). */
const STAR_CELLS = 180;

export function createSkyDome(u: SkyUniforms): Mesh {
  const material = new MeshBasicNodeMaterial({ side: BackSide, depthWrite: false, fog: false });
  const direction = normalize(positionLocal) as Vec3Node;
  material.colorNode = skyColor(direction, u);
  // The sodium band blooms: its glow rises off the horizon over the hills.
  material.mrtNode = mrt({ bloomIntensity: bandAmount(direction, u).min(1).mul(BAND_BLOOM) });

  const dome = new Mesh(new SphereGeometry(SKY_RADIUS, 48, 24), material);
  dome.frustumCulled = false;
  dome.renderOrder = -10;
  dome.name = "sky";
  return dome;
}
