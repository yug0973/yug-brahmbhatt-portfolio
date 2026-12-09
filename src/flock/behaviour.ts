/**
 * The flock's behaviour, written once in TSL and compiled into both
 * simulation harnesses: a WebGPU compute kernel and a WebGL2 fragment pass.
 * Nothing here knows which harness is running.
 *
 * Model (per bird, every step):
 *   home       a place in the ambient flock body, a thin folded, twisting
 *              sheet, so the mass shows the dense bands and thin haze of a
 *              murmuration. Homes slide back and forth along the sheet, so
 *              birds travel through the body instead of hovering in it.
 *   boids      from the neighbour field (field.ts): alignment to the
 *              heading of the bird's cell; cohesion up the density gradient
 *              where the flock is thin, separation down it where it is
 *              crowded.
 *   wind       curl noise: divergence-free, so it swirls the flock without
 *              clumping it; plus scroll wind along the scroll axis.
 *   leash      a lazy pull to home keeps the body where the film wants it.
 *   formation  a formation is an attractor: a firm, critically damped pull
 *              to the bird's spot in it, with each bird flying a small loop
 *              through that spot, so the shape is made of moving birds.
 *   speed      birds never stall: a minimum airspeed while flocking (it
 *              falls to zero in formation, where the loop keeps them moving).
 *   predator   the cursor pushes birds away inside its radius.
 *   pull       over a link the cursor does the opposite: free birds within
 *              reach are drawn into a small clockwise orbit round it, and a
 *              few birds in two hundred answer from anywhere, leaving their
 *              formation for it (a project's shape uses every bird, so
 *              without them a link beside one would pull nothing).
 *
 * A few birds in fifty fly far in front of the body, close to the lens:
 * the renderer draws them as large silhouettes crossing the frame.
 */
import {
  abs,
  clamp,
  cos,
  dot,
  float,
  hash,
  length,
  max,
  min,
  mix,
  mx_noise_vec3,
  normalize,
  pow,
  sign,
  sin,
  smoothstep,
  step,
  vec2,
  vec3,
} from "three/tsl";
import type { DataTexture, Node } from "three/webgpu";
import type { NeighbourSample } from "./field";
import { formationTarget, membership } from "./formations";
import type { FlockUniforms } from "./uniforms";

type FloatNode = Node<"float">;
type Vec3Node = Node<"vec3">;
type Vec4Node = Node<"vec4">;

const TAU = Math.PI * 2;

/** Acceleration the predator applies at its centre (world units / s²). */
const PREDATOR_ACCEL = 30;
/** Pull: orbit radius and reach for free birds (shares of the predator radius). */
const PULL_RING = 0.16;
const PULL_REACH = 1.5;
/** Spring onto the orbit (1/s²), its cap (units/s², so far birds come in at a steady speed), radial damping (1/s). */
const PULL_SPRING = 30;
const PULL_MAX = 60;
const PULL_DAMP = 11;
/** The orbit's mean angular speed (rad/s; each bird flies 0.5 to 1.5 times it, so a
 *  flight that arrives together spreads round the ring) and how firmly birds are
 *  steered to it (1/s). */
const PULL_SPIN = 3;
const PULL_ORBIT_GAIN = 4;
/** Share of birds that leave a formation for the cursor over a link; their orbits spread out to this many rings. */
const PULL_CALLED = 0.005;
const PULL_SPREAD = 2.6;
/** Acceleration from full scroll wind. */
const WIND_ACCEL = 9;
/** Hard speed limit, world units per second. */
const MAX_SPEED = 7;
/** Idle breath: ±3% body scale over a 6 s cycle. */
const BREATH_AMPLITUDE = 0.03;
const BREATH_PERIOD = 6;
/** Radius of the loop each bird flies through its formation spot. */
const LOOP = 0.032;
/** Boids gains: alignment (1/s), cohesion/separation (units/s²). */
const ALIGNMENT = 1.4;
const COHESION = 1.8;
/** Curl-noise wind: acceleration and spatial frequency. */
const CURL_ACCEL = 1.25;
const CURL_SCALE = 0.32;
/** Minimum airspeed while flocking, world units per second. */
const MIN_SPEED = 0.55;
/** Share of birds that fly close to the lens, and how far in front they fly. */
const CLOSE_SHARE = 0.003;
const CLOSE_DEPTH: readonly [number, number] = [2.4, 5];

/** Deterministic per-particle random numbers in [0, 1). Same on both paths. */
export function seeds(index: FloatNode): {
  readonly a: FloatNode;
  readonly b: FloatNode;
  readonly c: FloatNode;
  readonly d: FloatNode;
} {
  return {
    a: hash(index),
    b: hash(index.add(1031.0)),
    c: hash(index.add(2063.0)),
    d: hash(index.add(4127.0)),
  };
}

/** Signed power that keeps more samples near the middle of [-1, 1]. */
function centred(value: FloatNode, exponent: number): FloatNode {
  const signed = value.mul(2).sub(1);
  return sign(signed).mul(pow(abs(signed), float(exponent)));
}

/**
 * The particle's place in the ambient flock body.
 *
 * A real murmuration is a thin, folded sheet seen from the side: where the
 * sheet turns edge-on it reads as a dark dense band, where it faces the
 * viewer it thins to haze. So the body is a sheet (u, v) with a small
 * thickness, bent by a travelling fold and twisted along its length, then
 * roughened by slow noise.
 */
export function ambientHome(u: FlockUniforms, index: FloatNode): Vec3Node {
  const s = seeds(index);
  // The body's own clock (slower in the end credits), not the flight's.
  const t = u.bodyTime;

  // Homes slide along the sheet with a per-bird phase: the birds fly the body.
  const glide = sin(t.mul(mix(float(0.05), float(0.11), s.d)).add(s.d.mul(TAU))).mul(0.22);
  const su = centred(s.a, 0.85).add(glide);
  const sv = centred(s.b, 1.15);
  const thickness = s.c.mul(2).sub(1).mul(0.07);

  // Fold: the sheet bends into a slow S that travels along its length.
  const bendY = sin(su.mul(1.7).add(t.mul(0.21))).mul(0.34);
  const bendZ = cos(su.mul(1.3).add(sv.mul(0.8)).add(t.mul(0.17))).mul(0.55);
  const sheet = vec3(su, sv.mul(0.46).add(bendY), bendZ.add(thickness)).toVar();

  // Twist about the long axis: where it turns edge-on, a dense band appears.
  const twist = sin(su.mul(0.9).add(t.mul(0.13))).mul(1.25).add(t.mul(0.02));
  const ct = cos(twist);
  const st = sin(twist);
  const twisted = vec3(
    sheet.x,
    sheet.y.mul(ct).sub(sheet.z.mul(st)),
    sheet.y.mul(st).add(sheet.z.mul(ct)),
  ).toVar();

  // Slow roughness so the edges never look drawn.
  const warp = mx_noise_vec3(twisted.mul(1.3).add(vec3(0, 0, t.mul(0.05)))).mul(0.16);
  const shaped = twisted.add(warp).toVar();

  // The whole body slowly rolls about the view axis.
  const angle = sin(t.mul(0.043)).mul(0.45);
  const ca = cos(angle);
  const sa = sin(angle);
  const rolled = vec3(
    shaped.x.mul(ca).sub(shaped.y.mul(sa)),
    shaped.x.mul(sa).add(shaped.y.mul(ca)),
    shaped.z,
  );

  const breathe = float(1).add(u.breath.mul(BREATH_AMPLITUDE).mul(sin(t.mul(TAU / BREATH_PERIOD))));
  const body = u.center.add(rolled.mul(u.bodyScale).mul(breathe));

  // The close birds: spread wider and pulled toward the lens.
  const close = step(hash(index.add(8209.0)), float(CLOSE_SHARE));
  const depth = mix(float(CLOSE_DEPTH[0]), float(CLOSE_DEPTH[1]), s.c);
  const spread = vec3(body.x.mul(1.6), body.y.mul(1.35), body.z.add(depth));
  return mix(body, spread, close);
}

/** Curl of a vector noise potential by forward differences: a swirling, divergence-free wind. */
function curlWind(position: Vec3Node, t: FloatNode): Vec3Node {
  const e = 0.45;
  const q = position.mul(CURL_SCALE).add(vec3(t.mul(0.031), t.mul(0.017), t.mul(0.043))).toVar();
  const f0 = mx_noise_vec3(q).toVar();
  const fx = mx_noise_vec3(q.add(vec3(e, 0, 0))).toVar();
  const fy = mx_noise_vec3(q.add(vec3(0, e, 0))).toVar();
  const fz = mx_noise_vec3(q.add(vec3(0, 0, e))).toVar();
  return vec3(
    fy.z.sub(f0.z).sub(fz.y.sub(f0.y)),
    fz.x.sub(f0.x).sub(fx.z.sub(f0.z)),
    fx.y.sub(f0.y).sub(fy.x.sub(f0.x)),
  ).div(e) as Vec3Node;
}

/**
 * One velocity step. Returns the new velocity. Must be called inside an Fn.
 *
 * @param position   current position (xyz)
 * @param velocity   current velocity (xyz)
 * @param index      particle index as a float
 * @param points     this particle's texel of the points texture (name glyphs)
 * @param edges      the AI Mentor path edge texture
 * @param neighbours this bird's neighbourhood from the neighbour field
 */
export function stepVelocity(
  u: FlockUniforms,
  position: Vec3Node,
  velocity: Vec3Node,
  index: FloatNode,
  points: Vec4Node,
  edges: DataTexture,
  neighbours: NeighbourSample,
): Vec3Node {
  const t = u.time;
  const s = seeds(index);
  const m = membership(index);
  const home = ambientHome(u, index).toVar();

  // Each slot: its own target, or home where the particle does not take part.
  const slotA = formationTarget(u, u.slotA, m, points, edges).toVar();
  const slotB = formationTarget(u, u.slotB, m, points, edges).toVar();
  const targetA = mix(home, slotA.xyz, slotA.w);
  const targetB = mix(home, slotB.xyz, slotB.w);
  const participation = mix(slotA.w, slotB.w, u.targetMix);
  const weight = u.formationWeight.mul(participation).toVar();

  // Each bird flies a small, tilted loop through its spot in the formation.
  const phase = s.d.mul(TAU);
  const loopRate = mix(float(2.2), float(3.6), s.b);
  const loop = vec3(
    cos(t.mul(loopRate).add(phase)),
    sin(t.mul(loopRate).add(phase)).mul(0.7),
    sin(t.mul(loopRate.mul(0.5)).add(phase)).mul(0.5),
  ).mul(LOOP).mul(u.loopScale).mul(participation);
  const formation = mix(targetA, targetB, u.targetMix).add(loop);
  const target = mix(home, formation, u.formationWeight);

  // Critically damped spring towards the target.
  const omega = mix(u.omegaAmbient, u.omegaFormation, weight).toVar();
  const acceleration = target
    .sub(position)
    .mul(omega.mul(omega))
    .sub(velocity.mul(omega.mul(2)))
    .toVar();

  // The birds a link calls let go of their target while it calls.
  const calledShare = step(float(1 - PULL_CALLED), hash(index.add(8191.0)));
  const called = calledShare.mul(u.pull).toVar();
  acceleration.mulAssign(float(1).sub(called));

  const flocking = float(1).sub(weight).toVar();

  // Boids. Alignment: steer toward the heading of the birds in this cell.
  const company = smoothstep(float(1.5), float(6), neighbours.density);
  acceleration.addAssign(
    neighbours.heading.sub(velocity).mul(ALIGNMENT).mul(company).mul(mix(float(0.15), float(1), flocking)),
  );
  // Cohesion where the flock is thin, separation where it is crowded.
  const crowd = neighbours.density.div(max(u.densityTarget, float(1)));
  const slope = length(neighbours.gradient);
  const uphill = neighbours.gradient.div(max(slope, float(1e-4)));
  const gradientTrust = min(float(1), slope.div(max(u.densityTarget, float(1)).mul(0.4)));
  acceleration.addAssign(
    uphill
      .mul(clamp(float(1).sub(crowd), float(-1.6), float(1)))
      .mul(gradientTrust)
      .mul(COHESION)
      .mul(flocking),
  );

  // Curl-noise wind; calmer in formation but never zero.
  const flow = curlWind(position, t).toVar();
  acceleration.addAssign(flow.mul(u.flow).mul(CURL_ACCEL).mul(mix(float(0.12), float(1), flocking)));

  // Predator: radial push in the view plane with a soft quadratic falloff.
  const away = vec3(position.x.sub(u.pointer.x), position.y.sub(u.pointer.y), position.z.mul(0.25));
  const distance = length(away.xy);
  const falloff = float(1).sub(smoothstep(float(0), u.predatorRadius, distance));
  acceleration.addAssign(
    normalize(away.add(vec3(0, 0, 1e-4)))
      .mul(falloff.mul(falloff))
      .mul(u.predator)
      .mul(PREDATOR_ACCEL),
  );

  // Pull: a damped spring onto a ring round the cursor, plus a steer toward a
  // steady clockwise orbit along it. Free birds answer within reach; birds in
  // a formation keep to it, except the called few, who come from anywhere.
  const radial = away.xy.div(max(distance, float(1e-3))).toVar();
  const tangent = vec2(radial.y, radial.x.negate());
  const ring = u.predatorRadius.mul(PULL_RING).mul(mix(float(1), float(PULL_SPREAD), s.a));
  const reach = float(1).sub(smoothstep(ring, u.predatorRadius.mul(PULL_REACH), distance));
  const radialSpeed = dot(velocity.xy, radial);
  const tangentSpeed = dot(velocity.xy, tangent).toVar();
  // The spring, its damping, and the centripetal pull a circle at this radius
  // needs, so the birds settle on the ring rather than outside it.
  const inward = clamp(ring.sub(distance).mul(PULL_SPRING), float(-PULL_MAX), float(PULL_MAX))
    .sub(radialSpeed.mul(PULL_DAMP))
    .sub(tangentSpeed.mul(tangentSpeed).div(max(distance, ring.mul(0.5))));
  const along = ring.mul(mix(float(0.5 * PULL_SPIN), float(1.5 * PULL_SPIN), s.b)).sub(tangentSpeed).mul(PULL_ORBIT_GAIN);
  const orbit = radial.mul(inward).add(tangent.mul(along));
  const level = clamp(position.z.mul(-PULL_SPRING), float(-PULL_MAX), float(PULL_MAX)).sub(velocity.z.mul(PULL_DAMP));
  acceleration.addAssign(vec3(orbit, level).mul(max(reach.mul(u.pull).mul(flocking), called)));

  // Scroll wind: streams the field along the scroll axis with a little shear.
  const windResponse = mix(float(1), float(0.35), weight);
  acceleration.addAssign(vec3(flow.x.mul(0.35), 1, 0).mul(u.wind.mul(WIND_ACCEL).mul(windResponse)));

  const next = velocity.add(acceleration.mul(u.dt)).toVar();
  const speed = length(next).toVar();
  // Birds never stall while flocking; a bird with no heading yet takes the wind's.
  const heading = normalize(mix(flow, next, smoothstep(float(0), float(0.02), speed)).add(vec3(1e-4, 2e-4, 0)));
  const minSpeed = float(MIN_SPEED).mul(mix(float(0.7), float(1.3), s.c)).mul(flocking).mul(u.presence);
  return heading.mul(clamp(speed, minSpeed, float(MAX_SPEED)));
}

/** One position step from the new velocity (semi-implicit Euler). */
export function stepPosition(u: FlockUniforms, position: Vec3Node, nextVelocity: Vec3Node): Vec3Node {
  return position.add(nextVelocity.mul(u.dt));
}
