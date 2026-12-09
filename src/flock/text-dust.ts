/**
 * Text dust: the particles a title dissolves into and condenses out of.
 *
 * A ring buffer of small additive sparks on the formation rig, just in front
 * of the flock. The CPU writes one record per spark when a character
 * bursts (where, when, which way); the vertex shader animates every spark
 * analytically from that record, so a burst costs one partial attribute
 * upload and nothing per frame.
 *
 *   dissolve  sparks leave the character's box, drifting up and down-wind
 *             toward the flock, and fade
 *   condense  sparks start scattered around the character and fall into its
 *             box as the character sharpens
 *
 * Instanced quads (not sprites) so the same geometry path runs on WebGPU and
 * on the WebGL2 fallback.
 */
import {
  AdditiveBlending,
  Color,
  Float32BufferAttribute,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  MeshBasicNodeMaterial,
} from "three/webgpu";
import {
  attribute,
  clamp,
  color,
  cos,
  float,
  length,
  max,
  mix,
  positionGeometry,
  pow,
  sin,
  smoothstep,
  step,
  uniform,
  varying,
  vec2,
  vec3,
} from "three/tsl";
import type { Node } from "three/webgpu";
import { PALETTE } from "../core/palette";
import type { Stage } from "../core/stage";

type FloatNode = Node<"float">;

/** Sparks alive at once (oldest are reused). */
const CAPACITY = 12_000;
/** Rig depth of the dust: a touch in front of the formation plane. */
export const DUST_Z = 0.3;
/** Spark diameter in world units at that depth. */
const SIZE = 0.016;

export type DustMode = "dissolve" | "condense";

export interface DustBox {
  /** Viewport CSS pixels. */
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export class TextDust {
  private readonly stage: Stage;
  private readonly geometry = new InstancedBufferGeometry();
  private readonly material: MeshBasicNodeMaterial;
  private readonly mesh: Mesh;
  private readonly spawn: InstancedBufferAttribute;
  private readonly motion: InstancedBufferAttribute;
  private readonly time = uniform(0);
  private cursor = 0;
  private elapsed = 0;
  private random = 0x51f15e;

  constructor(stage: Stage) {
    this.stage = stage;
    // One quad, two triangles, in the rig's xy plane (it faces the lens).
    const quad = [-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0];
    this.geometry.setAttribute("position", new Float32BufferAttribute(quad, 3));
    // spawn: x, y (world), birth time (s), mode (0 dissolve, 1 condense)
    this.spawn = new InstancedBufferAttribute(new Float32Array(CAPACITY * 4), 4);
    // motion: direction angle, travel distance (world), life (s), size scale
    this.motion = new InstancedBufferAttribute(new Float32Array(CAPACITY * 4), 4);
    // Unborn sparks are far in the past: fully faded.
    for (let i = 0; i < CAPACITY; i++) this.spawn.setZ(i, -1e4);
    this.geometry.setAttribute("aSpawn", this.spawn);
    this.geometry.setAttribute("aMotion", this.motion);
    this.geometry.instanceCount = CAPACITY;

    const material = new MeshBasicNodeMaterial({
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: AdditiveBlending,
    });
    const spawn = attribute<"vec4">("aSpawn", "vec4");
    const motion = attribute<"vec4">("aMotion", "vec4");
    const life = max(motion.z, float(0.05));
    const t = clamp(this.time.sub(spawn.z).div(life), 0, 1) as FloatNode;
    const born = step(spawn.z, this.time);
    const condense = spawn.w;

    const direction = vec2(cos(motion.x), sin(motion.x));
    // Dissolve: ease out away from the glyph, with a lift and a down-wind drift.
    const away = float(1).sub(pow(float(1).sub(t), float(2.4)));
    const dissolved = direction.mul(motion.y.mul(away)).add(vec2(motion.y.mul(0.6), motion.y.mul(0.5)).mul(t.mul(t)));
    // Condense: start out at the travel distance and fall in, landing at t = 1.
    const fall = float(1).sub(pow(t, float(1.8)));
    const condensed = direction.mul(motion.y.mul(fall)).add(vec2(motion.y.mul(-0.4), 0).mul(fall.mul(fall)));
    const offset = mix(dissolved, condensed, condense);

    const scale = float(SIZE).mul(motion.w).mul(mix(float(1), float(0.55), condense.mul(t)));
    material.positionNode = vec3(spawn.xy.add(offset), float(DUST_Z)).add(positionGeometry.mul(scale));

    const fadeOut = pow(float(1).sub(t), float(1.6));
    const fadeCondense = smoothstep(float(0), float(0.25), t).mul(float(1).sub(smoothstep(float(0.8), float(1), t)));
    const alpha = mix(fadeOut, fadeCondense, condense).mul(born).mul(float(1).sub(step(float(1), t)));
    const radial = length(positionGeometry.xy);
    const disc = float(1).sub(smoothstep(float(0.15), float(0.5), radial));

    const warm = mix(color(new Color(PALETTE.bone)), color(new Color(PALETTE.sodium)), varying(motion.w.sub(0.6), "vDustWarm").clamp(0, 1));
    material.colorNode = warm;
    material.opacityNode = varying(alpha, "vDustAlpha").mul(disc).mul(0.85);

    this.material = material;
    this.mesh = new Mesh(this.geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
    this.mesh.name = "text-dust";
    stage.rig.add(this.mesh);
  }

  /** Burst `count` sparks from a character's box. */
  emit(box: DustBox, mode: DustMode, count: number, delay = 0): void {
    if (count <= 0 || box.width <= 0 || box.height <= 0) return;
    const view = this.stage.viewSizeAt(DUST_Z);
    const width = window.innerWidth;
    const height = window.innerHeight;
    const perPixel = view.x / width;
    const birth = this.elapsed + delay;
    const condense = mode === "condense" ? 1 : 0;
    const first = this.cursor;

    for (let n = 0; n < count; n++) {
      const i = this.cursor;
      this.cursor = (this.cursor + 1) % CAPACITY;
      const px = box.left + this.next() * box.width;
      // Glyph ink sits in the middle of the line box, not at its edges.
      const py = box.top + (0.2 + this.next() * 0.6) * box.height;
      this.spawn.setXYZW(i, (px / width - 0.5) * view.x, (0.5 - py / height) * view.y, birth + this.next() * 0.08, condense);
      const reach = box.height * perPixel * (condense ? 0.9 + this.next() * 1.6 : 0.6 + this.next() * 1.4);
      this.motion.setXYZW(i, this.next() * Math.PI * 2, reach, condense ? 0.55 + this.next() * 0.35 : 0.7 + this.next() * 0.6, 0.6 + this.next() * 0.8);
    }

    // Upload only what changed (two ranges when the write wrapped). The
    // renderer clears the ranges after each upload, so several bursts in one
    // frame add up.
    for (const buffer of [this.spawn, this.motion]) {
      if (first + count <= CAPACITY) {
        buffer.addUpdateRange(first * 4, count * 4);
      } else {
        buffer.addUpdateRange(first * 4, (CAPACITY - first) * 4);
        buffer.addUpdateRange(0, (first + count - CAPACITY) * 4);
      }
      buffer.needsUpdate = true;
    }
  }

  update(delta: number): void {
    this.elapsed += delta;
    this.time.value = this.elapsed;
  }

  dispose(): void {
    this.stage.rig.remove(this.mesh);
    this.geometry.dispose();
    this.material.dispose();
  }

  /** Small deterministic PRNG (mulberry32). */
  private next(): number {
    this.random = (this.random + 0x6d2b79f5) >>> 0;
    let t = this.random;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
}
