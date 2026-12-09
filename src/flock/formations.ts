/**
 * Formation targets, in TSL, shared by both simulation harnesses and (for
 * colour) by the renderer.
 *
 * A formation is a function of the particle index and a few uniforms that
 * returns a target position and a participation weight (0 = this particle
 * stays with the ambient flock body). Everything is analytic except the
 * name, whose glyph samples come from the points texture. Because the
 * targets depend only on uniforms, every scrubbed moment reverses exactly
 * when the visitor scrolls back.
 *
 * Formation units are roughly -1.2..1.2 wide. A slot maps them to the world
 * with `center + local * size`.
 *
 * Per-kind slot params:
 *   Streams    w = weave depth (formation units): alternate lanes stand in
 *              front of the formation plane and behind it
 *   Path       w = weave depth: alternate branches, the same way
 *   Underline  x = drawn progress 0..1
 *   Credits    x = the swirl's aspect (half length / end radius, >= 1)
 *   Points     y = written 0..1, x = unwritten 0..1: how far the flock has
 *              written the name, and unwritten it again, both in the name's
 *              write order (letter by letter, each letter's outline before
 *              its fill; name-points.ts)
 *   Gate       x = hold progress 0..1, y = burst 0..1
 */
import {
  If,
  abs,
  cos,
  exp,
  float,
  floor,
  fract,
  hash,
  int,
  ivec2,
  length,
  max,
  mix,
  normalize,
  pow,
  sin,
  smoothstep,
  sqrt,
  step,
  textureLoad,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import type { DataTexture, Node } from "three/webgpu";
import { CAMERA_Z } from "../core/stage";
import { TREE_EDGES } from "./roadmap-tree";
import { FormationKind, type FlockUniforms, type SlotUniforms } from "./uniforms";

type FloatNode = Node<"float">;
type Vec3Node = Node<"vec3">;
type Vec4Node = Node<"vec4">;

const TAU = Math.PI * 2;

/** Share of the flock that draws an underline (about 9.5k at 240k). */
export const UNDERLINE_SHARE = 0.04;
/** Share of the flock that swirls round the email in the end credits (about 6k at 240k). */
export const SWIRL_SHARE = 0.025;
/** ORVEXA split: 76% sphere, 21% rings, 3% the two satellites. */
const ORVEXA_SPHERE = 0.76;
export const ORVEXA_CLUSTERS = 0.97;
/** InterviewAI: bars across the waveform (odd, so one stands at the centre). */
const WAVE_BARS = 31;
/** Analytics: share of the stream particles that form the pulse, and where it sits. */
const STREAM_CORE = 0.1;
const CORE_X = 0.9;
/** AI Mentor: share of the tree's particles on its branches; the rest sit on nodes. */
const TREE_BRANCH_SHARE = 0.78;
/**
 * The name, in its write order: how soft each bird's turn is as the writing
 * passes it (a bird sets off at its turn and flies in on the spring), and as
 * the unwriting does (it lets go over a wider window, so a letter frays).
 */
const WRITE_SOFT = 0.03;
const UNWRITE_SOFT = 0.1;

/**
 * Per-particle random numbers used by the formations. Integer offsets keep
 * them independent of the ambient-body seeds (0, 1031, 2063, 4127).
 */
export interface Membership {
  readonly orvexa: FloatNode;
  readonly path: FloatNode;
  readonly underline: FloatNode;
  readonly credits: FloatNode;
  readonly e1: FloatNode;
  readonly e2: FloatNode;
  readonly e3: FloatNode;
  readonly e4: FloatNode;
}

export function membership(index: FloatNode): Membership {
  return {
    orvexa: hash(index.add(31)),
    path: hash(index.add(57)),
    underline: hash(index.add(113)),
    credits: hash(index.add(137)),
    e1: hash(index.add(211)),
    e2: hash(index.add(263)),
    e3: hash(index.add(307)),
    e4: hash(index.add(353)),
  };
}

function rotateX(v: Vec3Node, angle: number | FloatNode): Vec3Node {
  const a = typeof angle === "number" ? float(angle) : angle;
  const c = cos(a);
  const s = sin(a);
  return vec3(v.x, v.y.mul(c).sub(v.z.mul(s)), v.y.mul(s).add(v.z.mul(c)));
}

function rotateZ(v: Vec3Node, angle: number | FloatNode): Vec3Node {
  const a = typeof angle === "number" ? float(angle) : angle;
  const c = cos(a);
  const s = sin(a);
  return vec3(v.x.mul(c).sub(v.y.mul(s)), v.x.mul(s).add(v.y.mul(c)), v.z);
}

/* ------------------------------------------------------------------ */
/* Opening hold gate                                                   */
/* ------------------------------------------------------------------ */

/**
 * A few hundred birds around the slot centre, in ring-radius units.
 *
 *   orbit   loose circling at 1.45..2.3 radii, each bird on its own lap
 *   ring    the progress ring: a bird joins it once the hold passes its own
 *           place on the clock face (e1), filling clockwise from 12 o'clock,
 *           and the band tightens as the ring closes
 *   burst   on completion every bird is flung outward and toward the lens
 */
function gate(u: FlockUniforms, m: Membership, progress: FloatNode, burst: FloatNode): Vec3Node {
  const laps = float(0.45).add(m.e4.mul(0.5));
  const r = float(1.45).add(m.e2.mul(0.85));
  const theta = m.e3.mul(TAU).add(u.time.mul(laps).div(r.mul(0.5)));
  const orbit = vec3(cos(theta).mul(r), sin(theta).mul(r).mul(0.72), m.e4.sub(0.5).mul(0.7));

  const angle = float(Math.PI / 2).sub(m.e1.mul(TAU));
  const band = mix(float(0.28), float(0.05), progress);
  const radius = float(1).add(m.e2.sub(0.5).mul(band));
  const ring = vec3(cos(angle).mul(radius), sin(angle).mul(radius), m.e3.sub(0.5).mul(0.12));

  const joined = smoothstep(m.e1.sub(0.035), m.e1, progress);
  const settled = mix(orbit, ring, joined);

  const outward = normalize(vec3(settled.x, settled.y, 0).add(vec3(1e-3, 2e-3, 0)));
  const fling = burst.mul(float(4).add(m.e2.mul(7)));
  return settled.add(outward.mul(fling)).add(vec3(0, 0, burst.mul(float(1.5).add(m.e3.mul(2.2)))));
}

/* ------------------------------------------------------------------ */
/* ORVEXA                                                              */
/* ------------------------------------------------------------------ */

/**
 * Both rings lie in planes through the x axis, so they cross at (1, 0, 0):
 * the conjunction point. Satellite A rides ring A towards it from one side,
 * satellite B rides ring B from the other. At moment 0.5 they collide: each
 * bursts into debris that smears along both orbits and outwards (signal red
 * in the renderer), hangs, then pulls back together by 0.9, and the two
 * satellites fly on past each other.
 */
export function orvexaDebris(moment: FloatNode): FloatNode {
  return smoothstep(0.49, 0.53, moment).mul(float(1).sub(smoothstep(0.68, 0.9, moment)));
}

function orvexa(u: FlockUniforms, m: Membership): Vec3Node {
  const moment = u.orvexaMoment;
  const t = u.time;
  const result = vec3(0).toVar();

  If(m.orvexa.lessThan(ORVEXA_SPHERE), () => {
    const y = m.e1.mul(2).sub(1);
    const phi = m.e2.mul(TAU).add(t.mul(0.12));
    const ring = sqrt(max(float(0), float(1).sub(y.mul(y))));
    result.assign(vec3(cos(phi).mul(ring), y, sin(phi).mul(ring)).mul(0.56));
  })
    .ElseIf(m.orvexa.lessThan(ORVEXA_CLUSTERS), () => {
      const ringB = step(0.5, m.e3);
      const theta = m.e2.mul(TAU).add(t.mul(mix(float(0.22), float(-0.16), ringB)));
      const radius = float(1).add(m.e4.sub(0.5).mul(0.022));
      const flat = vec3(cos(theta), sin(theta), m.e1.sub(0.5).mul(0.03)).mul(radius);
      result.assign(rotateX(flat, mix(float(0.42), float(-0.68), ringB)));
    })
    .Else(() => {
      const clusterB = step(0.5, m.e3);
      const before = float(1).sub(smoothstep(0, 0.5, moment)).mul(1.9);
      const after = smoothstep(0.62, 1, moment).mul(1.3);
      const direction = mix(float(-1), float(1), clusterB);
      const theta = direction.mul(before).sub(direction.mul(after));
      const debris = orvexaDebris(moment);
      // Debris smears along the orbit (either way) as well as outwards.
      const smear = m.e1.sub(0.5).mul(2).mul(debris).mul(1.15);
      const onRing = rotateX(vec3(cos(theta.add(smear)), sin(theta.add(smear)), 0), mix(float(0.42), float(-0.68), clusterB));
      const jitter = vec3(m.e1.sub(0.5), m.e2.sub(0.5), m.e4.sub(0.5));
      const outward = normalize(jitter.add(vec3(1e-4, 0, 0))).mul(debris).mul(m.e3.mul(0.4).add(0.08));
      // A tight, bright satellite until the collision.
      result.assign(onRing.add(jitter.mul(0.045)).add(outward));
    });

  // View tilt so the rings read as two crossing ellipses.
  return rotateZ(result, 0.3);
}

/* ------------------------------------------------------------------ */
/* InterviewAI Pro                                                     */
/* ------------------------------------------------------------------ */

/** The bar a particle belongs to, as its centre on -1..1. */
function waveBar(m: Membership): FloatNode {
  return floor(m.e1.mul(WAVE_BARS)).add(0.5).div(WAVE_BARS).mul(2).sub(1);
}

/** On every beat a pulse leaves the centre and runs out to both ends. */
function waveRipple(u: FlockUniforms, distance: FloatNode): FloatNode {
  const gap = distance.sub(u.beat.mul(1.15));
  return exp(gap.mul(gap).mul(-55)).mul(exp(u.beat.mul(-2.2))).mul(u.waveAmp.y);
}

/**
 * A mirrored bar waveform, symmetric about its centre: tallest in the
 * middle, its bars moving with the score's level, and a pulse running out
 * from the centre on every beat. The bars stand tall at any level and the
 * partials move only their upper part, so the envelope keeps most of its
 * height (about 0.66 at the centre at the film's resting level, 0.8 at a
 * high one): the waveform reads as one large figure, not a low strip with a
 * few spikes.
 */
function waveform(u: FlockUniforms, m: Membership): Vec3Node {
  const t = u.time;
  const bar = waveBar(m);
  const distance = abs(bar);
  const partials: ReadonlyArray<readonly [number, number, number, number]> = [
    [4.3, 1.3, 0.4, 0.34],
    [9.7, -2.1, 1.9, 0.26],
    [17.9, 3.3, 0.8, 0.2],
    [29.3, -4.7, 2.7, 0.14],
  ];
  // The partials' amplitudes sum to 0.94; dividing by it puts the motion on 0..1.
  let wave: FloatNode = float(0);
  for (const [frequency, speed, phase, amplitude] of partials) {
    wave = wave.add(abs(sin(distance.mul(frequency).add(t.mul(speed)).add(phase))).mul(amplitude / 0.94));
  }
  const taper = pow(max(float(0), float(1).sub(distance.mul(distance))), float(1.3));
  const drive = u.waveAmp.x.mul(0.4).add(0.6);
  const body = drive.mul(wave.mul(0.42).add(0.4));
  const height = float(0.04).add(taper.mul(body.add(waveRipple(u, distance).mul(0.22))));
  const y = m.e2.mul(2).sub(1).mul(height);
  // Bars take 40% of their pitch: clear gaps, legible even small.
  const x = bar.add(m.e4.sub(0.5).mul((2 / WAVE_BARS) * 0.4));
  return vec3(x.mul(1.25), y, m.e3.sub(0.5).mul(0.12));
}

/* ------------------------------------------------------------------ */
/* Analytics engine                                                    */
/* ------------------------------------------------------------------ */

/** 0..1 position along the lanes. Exported so the renderer can hide the wrap. */
export function streamPhase(u: FlockUniforms, m: Membership): FloatNode {
  const speed = m.e3.mul(0.25).add(1);
  return fract(m.e2.add(u.streamTravel.mul(speed).mul(0.5)));
}

/** Whether a stream particle belongs to the pulse (0..1, scaled by convergence). */
function streamCore(u: FlockUniforms, m: Membership): FloatNode {
  return step(m.path, STREAM_CORE).mul(u.streamMerge);
}

/** The pulse's beat envelope: a hard attack on the beat, then a decay. */
function streamBeat(u: FlockUniforms): FloatNode {
  return exp(u.beat.mul(-5)).mul(u.streamMerge);
}

/** -1 or +1, alternating with n: which side of the formation plane a woven lane or branch runs. */
function weaveSide(n: FloatNode): FloatNode {
  return fract(n.mul(0.5)).mul(4).sub(1);
}

/**
 * Six partitions flow left to right. As streamMerge rises they bend in and
 * converge on one point, where a tenth of the particles form a bright core
 * that swells on every beat and throws a ring outwards.
 *
 * The weave (-1..1, scaled by the slot's depth): alternate lanes run in
 * front of the formation plane and behind it, where the title stands, and
 * every lane comes forward as it merges, so the pulse burns in front.
 */
function streams(u: FlockUniforms, m: Membership): { position: Vec3Node; weave: FloatNode } {
  const merge = u.streamMerge;
  const lane = floor(m.e1.mul(6));
  const laneY = lane.sub(2.5).mul(0.25);
  const phase = streamPhase(u, m);
  const end = mix(float(1.25), float(CORE_X), merge);
  const x = phase.mul(end.add(1.25)).sub(1.25);
  const converge = smoothstep(float(-0.35), float(CORE_X), x).mul(merge);
  const ease = converge.mul(converge).mul(float(3).sub(converge.mul(2)));
  const laneTarget = vec3(
    x,
    mix(laneY, float(0), ease).add(m.e4.sub(0.5).mul(0.035)),
    m.e3.sub(0.5).mul(0.1),
  );

  const beat = streamBeat(u);
  const direction = normalize(vec3(m.e2.sub(0.5), m.e3.sub(0.5), m.e4.sub(0.5).mul(0.6)).add(vec3(1e-4, 0, 0)));
  const swell = pow(m.e4, float(0.6)).mul(float(0.06).add(beat.mul(0.1)));
  const ring = step(0.72, m.e3);
  const angle = m.e2.mul(TAU);
  const shock = vec3(cos(angle), sin(angle), 0).mul(float(0.1).add(u.beat.mul(0.55)));
  const coreTarget = vec3(CORE_X, 0, 0).add(mix(direction.mul(swell), shock, ring));

  const core = streamCore(u, m);
  return {
    position: mix(laneTarget, coreTarget, core),
    weave: mix(mix(weaveSide(lane), float(1), ease), float(1), core),
  };
}

/* ------------------------------------------------------------------ */
/* AI Mentor                                                           */
/* ------------------------------------------------------------------ */

/** Which tree edge a particle belongs to (see roadmap-tree.ts for the order). */
export function pathEdgeIndex(m: Membership): FloatNode {
  return floor(m.e1.mul(TREE_EDGES)).min(TREE_EDGES - 1);
}

interface TreeParticle {
  readonly position: Vec3Node;
  /** 0..1 whether the growth has reached this particle. */
  readonly grown: FloatNode;
  /** 1 on a node, 0 on a branch. */
  readonly onNode: FloatNode;
  /** Row 1 of the edge texture: grown, -, lit, dim. */
  readonly state: Vec4Node;
}

/**
 * A particle of the roadmap tree: branch particles flow up their edge,
 * node particles gather at the edge's end, larger once the node is lit.
 * Ahead of the growth front a particle loosens into faint dust.
 */
function treeParticle(u: FlockUniforms, m: Membership, edges: DataTexture): TreeParticle {
  const e = int(pathEdgeIndex(m));
  const ends = textureLoad(edges, ivec2(e, int(0)));
  const state = textureLoad(edges, ivec2(e, int(1)));
  const a = ends.xy;
  const b = ends.zw;
  const span = b.sub(a);
  const len = max(length(span), float(0.05));
  const onNode = step(TREE_BRANCH_SHARE, m.path);
  const s = mix(fract(m.e2.add(u.time.mul(0.09).div(len))), float(1), onNode);
  const grown = mix(smoothstep(s.sub(0.06), s, state.x), smoothstep(0.9, 1, state.x), onNode);
  const direction = span.div(len);
  const normal = vec2(direction.y.negate(), direction.x);
  const nodeSize = mix(float(0.032), float(0.07), state.z);
  const loose = float(1).sub(grown).mul(0.07);
  const angle = m.e4.mul(TAU);
  const along = mix(a, b, s)
    .add(normal.mul(m.e3.sub(0.5).mul(mix(float(0.02), nodeSize, onNode))))
    .add(direction.mul(m.e4.sub(0.5).mul(mix(float(0), nodeSize, onNode))))
    .add(vec2(cos(angle), sin(angle)).mul(loose.mul(m.e3)));
  return { position: vec3(along, m.e4.sub(0.5).mul(0.08)), grown, onNode, state };
}

function path(u: FlockUniforms, m: Membership, edges: DataTexture): Vec3Node {
  return treeParticle(u, m, edges).position;
}

/* ------------------------------------------------------------------ */
/* End credits                                                         */
/* ------------------------------------------------------------------ */

/** Whether this bird belongs to the band that swirls round the email. */
function swirlMember(m: Membership): FloatNode {
  return step(m.credits, SWIRL_SHARE);
}

/**
 * The swirl band round the email, for the birds that belong to it (the
 * rest of the flock flies the ambient murmuration).
 *
 * The birds circle a stadium that hugs the address: two straight runs
 * along its top and bottom and a half circle round each end. A bird's place
 * on it is arc length, so the band is evenly dense all the way round, and
 * it runs clockwise. Formation units: 1 = the end radius (the address's
 * half height plus a margin); `aspect` = half length / end radius.
 *
 * On copy (`swirlBurst`) each bird is flung out along its side's normal
 * and toward the lens, then falls back into the band.
 */
function credits(u: FlockUniforms, m: Membership, aspect: FloatNode): Vec3Node {
  const straight = max(aspect.sub(1), float(0));
  const run = straight.mul(2);
  const arc = float(Math.PI);
  const perimeter = run.add(arc).mul(2);
  // Formation units per second: a lap of the address in roughly 5 to 9 s.
  const speed = mix(float(3.2), float(5.6), m.e2);
  const s = fract(m.e1.add(u.time.mul(speed).div(perimeter))).mul(perimeter).toVar();

  const along = vec2(0).toVar();
  const normal = vec2(0, 1).toVar();
  If(s.lessThan(run), () => {
    // Top run, left to right.
    along.assign(vec2(straight.negate().add(s), 1));
    normal.assign(vec2(0, 1));
  })
    .ElseIf(s.lessThan(run.add(arc)), () => {
      // Right end, over the top and down.
      const angle = float(Math.PI / 2).sub(s.sub(run));
      normal.assign(vec2(cos(angle), sin(angle)));
      along.assign(vec2(straight, 0).add(normal));
    })
    .ElseIf(s.lessThan(run.mul(2).add(arc)), () => {
      // Bottom run, right to left.
      along.assign(vec2(straight.sub(s.sub(run.add(arc))), -1));
      normal.assign(vec2(0, -1));
    })
    .Else(() => {
      // Left end, under and up.
      const angle = float(-Math.PI / 2).sub(s.sub(run.mul(2).add(arc)));
      normal.assign(vec2(cos(angle), sin(angle)));
      along.assign(vec2(straight.negate(), 0).add(normal));
    });

  // A band, not a line: each bird keeps its own lane, and the lanes breathe.
  const lane = m.e3.sub(0.5).mul(0.55).add(sin(s.mul(1.3).add(u.time.mul(1.7)).add(m.e4.mul(TAU))).mul(0.08));
  const ring = along.add(normal.mul(lane));

  const burst = u.swirlBurst;
  const scatter = normalize(normal.add(vec2(m.e4.sub(0.5), m.e1.sub(0.5)).mul(0.9)));
  const fling = burst.mul(float(2.5).add(m.e2.mul(9)));
  const flung = ring.add(scatter.mul(fling));
  return vec3(flung, m.e4.sub(0.5).mul(0.4).add(burst.mul(float(1.2).add(m.e3.mul(3)))));
}

/* ------------------------------------------------------------------ */
/* Slot evaluation                                                     */
/* ------------------------------------------------------------------ */

/**
 * One slot's target for this particle: world position in xyz,
 * participation in w. Must be called inside an Fn (it branches on the
 * slot's kind; the branch is uniform across all particles).
 */
export function formationTarget(
  u: FlockUniforms,
  slot: SlotUniforms,
  m: Membership,
  points: Vec4Node,
  edges: DataTexture,
): Vec4Node {
  const local = vec4(0).toVar();
  // The weave, formation units toward the lens (Streams, Path).
  const weave = float(0).toVar();
  const kind = slot.kind;
  const param = slot.param;

  If(kind.equal(float(FormationKind.Points)), () => {
    // w holds the write order: a bird joins the letters once the writing
    // passes it, and leaves them once the unwriting does.
    const written = smoothstep(points.w, points.w.add(WRITE_SOFT), param.y.mul(1 + WRITE_SOFT));
    const unwritten = smoothstep(points.w, points.w.add(UNWRITE_SOFT), param.x.mul(1 + UNWRITE_SOFT));
    local.assign(vec4(points.xyz, written.mul(float(1).sub(unwritten))));
  })
    .ElseIf(kind.equal(float(FormationKind.Orvexa)), () => {
      local.assign(vec4(orvexa(u, m), 1));
    })
    .ElseIf(kind.equal(float(FormationKind.Waveform)), () => {
      local.assign(vec4(waveform(u, m), 1));
    })
    .ElseIf(kind.equal(float(FormationKind.Streams)), () => {
      const flow = streams(u, m);
      local.assign(vec4(flow.position, 1));
      weave.assign(flow.weave.mul(param.w));
    })
    .ElseIf(kind.equal(float(FormationKind.Path)), () => {
      local.assign(vec4(path(u, m, edges), 1));
      weave.assign(weaveSide(pathEdgeIndex(m)).mul(param.w));
    })
    .ElseIf(kind.equal(float(FormationKind.Underline)), () => {
      const member = step(m.underline, UNDERLINE_SHARE);
      const drawn = smoothstep(m.e1.sub(0.015), m.e1.add(0.015), param.x.mul(1.03));
      local.assign(vec4(m.e1, m.e2.sub(0.5), m.e3.sub(0.5).mul(0.1), member.mul(drawn)));
    })
    .ElseIf(kind.equal(float(FormationKind.Credits)), () => {
      // Only the swirl band takes part, and only as far as it has gathered.
      local.assign(vec4(credits(u, m, param.x), swirlMember(m).mul(u.swirl)));
    })
    .ElseIf(kind.equal(float(FormationKind.Gate)), () => {
      local.assign(vec4(gate(u, m, param.x, param.y), 1));
    });

  // The weave moves a bird along its own line of sight: it changes how deep
  // the bird is (what stands in front of it), not where it is drawn.
  const placed = slot.center.add(local.xyz.mul(slot.size)).toVar();
  const lift = weave.mul(slot.size.z);
  const distance = float(CAMERA_Z).sub(placed.z);
  const sightline = distance.sub(lift).div(distance);
  return vec4(placed.xy.mul(sightline), placed.z.add(lift), local.w);
}

/**
 * Per-particle colour accents, computed in the renderer from the same
 * membership so they always agree with the simulation.
 *
 *   sodium  extra warmth: lit roadmap nodes, the streams' pulse, the
 *           waveform's beat, the satellites, the underline, the swirl
 *           band round the email
 *   dim     cooling towards violet haze (unlit roadmap)
 *   red     the ORVEXA debris (signal-red, satellites only)
 *   fade    alpha multiplier (the streams' lane wrap, the shock ring,
 *           the roadmap ahead of its growth, the free birds while the
 *           type leads)
 */
export function formationAccent(
  u: FlockUniforms,
  m: Membership,
  edges: DataTexture,
): { sodium: FloatNode; dim: FloatNode; red: FloatNode; fade: FloatNode } {
  const tree = treeParticle(u, m, edges);
  const underline = step(m.underline, UNDERLINE_SHARE).mul(u.underlineShare);
  // End credits: the swirl band burns as it gathers round the email, brightest in the burst.
  const swirl = swirlMember(m)
    .mul(u.swirl)
    .mul(u.creditsShare)
    .mul(float(0.75).add(u.swirlBurst.mul(0.25)));

  // ORVEXA: warm satellites, then red debris until it re-forms.
  const satellite = step(ORVEXA_CLUSTERS, m.orvexa).mul(u.orvexaShare);
  const debris = orvexaDebris(u.orvexaMoment);
  const red = satellite.mul(max(debris, u.collision));

  // Waveform: the beat pulse glows as it runs along the bars.
  const wave = waveRipple(u, abs(waveBar(m))).mul(u.waveShare);

  // Streams: the core burns on the beat; the lanes warm as they converge.
  const phase = streamPhase(u, m);
  const core = streamCore(u, m);
  const coreGlow = core.mul(mix(float(0.55), float(1), streamBeat(u)));
  const laneX = phase.mul(mix(float(1.25), float(CORE_X), u.streamMerge).add(1.25)).sub(1.25);
  const laneGlow = float(1)
    .sub(core)
    .mul(smoothstep(float(CORE_X - 0.7), float(CORE_X), laneX))
    .mul(u.streamMerge)
    .mul(0.35);
  const streamsGlow = coreGlow.add(laneGlow).mul(u.streamsShare);

  // Roadmap: lit nodes burn, their branches warm; unlit and ungrown cool.
  const treeGlow = tree.state.z.mul(tree.grown).mul(mix(float(0.45), float(1), tree.onNode)).mul(u.pathShare);
  const treeDim = mix(float(0.85), tree.state.w, tree.grown).mul(u.pathShare);

  const sodium = treeGlow
    .add(underline)
    .add(swirl)
    .add(satellite.mul(float(1).sub(debris)).mul(0.9))
    .add(wave.mul(0.9))
    .add(streamsGlow)
    .min(1);

  const wrapFade = smoothstep(0, 0.15, phase).mul(float(1).sub(smoothstep(0.93, 1, phase)));
  const shockFade = mix(float(1), pow(float(1).sub(u.beat), float(1.5)), step(0.72, m.e3).mul(core));
  const streamFade = mix(wrapFade, shockFade, core);
  const treeFade = mix(float(0.22), float(1), tree.grown);
  // While the type leads, the free birds step back; the rule and the swirl band do not.
  const kept = max(underline, swirlMember(m).mul(u.swirl).mul(u.creditsShare));
  const stepBack = float(1).sub(u.bodyDim.mul(float(1).sub(kept)));
  const fade = mix(float(1), streamFade, u.streamsShare)
    .mul(mix(float(1), treeFade, u.pathShare))
    .mul(stepBack);

  return { sodium, dim: treeDim, red, fade };
}
