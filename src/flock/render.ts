/**
 * The visible flock: one instanced sprite per particle, additive, reading
 * position and velocity straight from whichever simulation runs.
 *
 * Colour follows the blue-hour palette: a bird at rest and near the camera
 * burns --sodium; one far away or moving fast cools to --violet-haze and,
 * in the deepest layer, --dusk-blue. Only the sodium share writes to the
 * bloomIntensity MRT channel, so bloom stays on sodium alone.
 *
 * Birds near the lens are drawn as silhouettes instead (birds.ts): their
 * point shrinks and fades as the silhouette takes over.
 */
import { AdditiveBlending, Color, Sprite, SpriteNodeMaterial } from "three/webgpu";
import {
  color,
  float,
  instanceIndex,
  length,
  mix,
  mrt,
  smoothstep,
  uv,
  varying,
} from "three/tsl";
import type { DataTexture } from "three/webgpu";
import { PALETTE } from "../core/palette";
import { seeds } from "./behaviour";
import { nearness } from "./birds";
import { formationAccent, membership } from "./formations";
import type { Simulation } from "./simulation";
import type { FlockUniforms } from "./uniforms";

/** Base sprite diameter in world units at the formation plane. */
const BASE_SIZE = 0.015;

export function createFlockSprite(
  uniforms: FlockUniforms,
  simulation: Simulation,
  count: number,
  edges: DataTexture,
): { sprite: Sprite; material: SpriteNodeMaterial } {
  // Depth tested, not written: the birds never hide one another, but a sky
  // title's letters (scenes/sky-titles.ts) hide the birds woven behind them.
  const material = new SpriteNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: AdditiveBlending,
  });
  material.sizeAttenuation = true;

  const position = simulation.positionNode;
  const velocity = simulation.velocityNode;
  const s = seeds(instanceIndex.toFloat());

  // Depth 0 = far (z ≈ -2.5), 1 = near (z ≈ +1.5).
  const depth = smoothstep(float(-2.5), float(1.5), position.z);
  const speed = length(velocity.xyz);
  const rest = float(1).sub(smoothstep(float(0.35), float(2.6), speed));
  const pointShare = float(1).sub(nearness(position.z));

  material.positionNode = position.xyz;
  material.scaleNode = float(BASE_SIZE)
    .mul(mix(float(0.55), float(1.45), s.a))
    .mul(mix(float(0.7), float(1.35), depth))
    .mul(mix(float(0.3), float(1), pointShare));

  // Formation accents (path routing, underline, emblem, collision), from
  // the same per-particle membership the simulation uses.
  const accent = formationAccent(uniforms, membership(instanceIndex.toFloat()), edges);

  // Sodium is the minority: birds at rest in the nearer half of the body,
  // plus whatever a formation marks as warm.
  const restingWarmth = rest.mul(smoothstep(float(0.45), float(0.95), depth)).mul(uniforms.formationWarmth);
  const sodiumShare = varying(restingWarmth.add(accent.sodium).min(1), "vSodium");
  const vDepth = varying(depth, "vDepth");
  const vDim = varying(accent.dim, "vDim");
  const vRed = varying(accent.red, "vRed");
  const vFade = varying(accent.fade.mul(float(1).add(accent.sodium.mul(0.6))).mul(pointShare), "vFade");

  const violet = color(new Color(PALETTE.violetHaze));
  const haze = mix(color(new Color(PALETTE.duskBlue)), violet, vDepth.mul(1.6).min(1));
  const warm = mix(haze, color(new Color(PALETTE.sodium)), sodiumShare);
  const cooled = mix(warm, violet, vDim);
  const birdColor = mix(cooled, color(new Color(PALETTE.signalRed)), vRed);

  // Soft round point.
  const radial = length(uv().sub(0.5));
  const disc = float(1).sub(smoothstep(float(0.18), float(0.5), radial));
  const alpha = disc
    .mul(mix(float(0.1), float(0.42), vDepth))
    .mul(float(1).add(vRed.mul(0.8)))
    .mul(vFade)
    .mul(uniforms.formationAlpha)
    .mul(uniforms.presence);

  // AdditiveBlending is (src × srcAlpha) + dst, so colour stays unpremultiplied.
  material.colorNode = birdColor;
  material.opacityNode = alpha;
  // Only sodium blooms; the collision red and the violet stay flat.
  material.mrtNode = mrt({
    bloomIntensity: sodiumShare.mul(float(1).sub(vRed)).mul(disc).mul(uniforms.presence),
  });

  const sprite = new Sprite(material);
  sprite.count = count;
  sprite.frustumCulled = false;
  sprite.renderOrder = 1;
  return { sprite, material };
}
