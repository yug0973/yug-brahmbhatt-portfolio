/**
 * Every value the flock simulation and renderer read from the CPU side.
 * One instance is shared by both simulation paths and the renderer, so the
 * behaviour is identical whichever path runs.
 */
import { Vector2, Vector3, Vector4 } from "three/webgpu";
import { uniform } from "three/tsl";

/**
 * Formation kinds. The numbers are shader constants: never renumber them,
 * and never reuse a retired one (2, the cold open's vortex; 7, the "Also
 * built" emblem).
 */
export const FormationKind = {
  /** No formation: the particle follows the ambient flock body. */
  Ambient: 0,
  /** The name, written by the flock: points from the points texture (the heading's glyphs). */
  Points: 1,
  /** ORVEXA: sphere, two inclined rings, two satellites that collide and re-form. */
  Orvexa: 3,
  /** InterviewAI Pro: a symmetric bar waveform pulsing with the score. */
  Waveform: 4,
  /** Analytics engine: six streams converging into one bright pulse. */
  Streams: 5,
  /** AI Mentor: a branching tree whose nodes light up in sequence. */
  Path: 6,
  /** A thin line drawn under a line of type: a principle, the "Also built" row being read. */
  Underline: 8,
  /**
   * End credits: the flock flies its own murmuration, made wide and slow
   * (Flock.finale); a band of birds circles the email while it is hovered
   * and bursts when it is copied.
   */
  Credits: 9,
  /** Opening hold gate: birds circle the cursor, then close into a progress ring. */
  Gate: 10,
} as const;

export type FormationKindId = (typeof FormationKind)[keyof typeof FormationKind];

/** The formation spring's resting frequency (rad/s): critically damped, it settles in about 1.2 s. */
export const OMEGA_FORMATION = 3.9;

/**
 * One formation slot. Two slots (A and B) exist so the flock can travel
 * from one formation to the next while both stay alive.
 *
 *   kind    which formation this slot holds
 *   center  world position of the formation's origin
 *   size    world units per formation unit, per axis
 *   param   per-kind parameters (see formations.ts)
 */
export class SlotUniforms {
  readonly kind = uniform(0);
  readonly center = uniform(new Vector3());
  readonly size = uniform(new Vector3(1, 1, 1));
  readonly param = uniform(new Vector4());
}

export class FlockUniforms {
  /** Seconds since the flock started. */
  readonly time = uniform(0);
  /**
   * The ambient body's own clock: it runs slower than `time` in the end
   * credits, so the wide murmuration turns slowly while every bird keeps
   * its airspeed.
   */
  readonly bodyTime = uniform(0);
  /** Simulation step in seconds. */
  readonly dt = uniform(1 / 60);

  /** Centre of the ambient flock body, world units on the z = 0 plane. */
  readonly center = uniform(new Vector3());
  /** Half-extents of the ambient flock body. */
  readonly bodyScale = uniform(new Vector3(2.6, 1.15, 1.4));
  /** 0..1, how far the flock has settled into its idle breath. */
  readonly breath = uniform(0);
  /** Strength of the local turbulence field. */
  readonly flow = uniform(1);

  /** The predator (cursor or finger), world units on z = 0. */
  readonly pointer = uniform(new Vector3());
  /** 0..1 presence of the predator, already scaled by its speed. */
  readonly predator = uniform(0);
  /** Repulsion radius in world units (about 12% of the view diagonal). */
  readonly predatorRadius = uniform(1.5);
  /** 0..1: the cursor is over a link and draws birds into an orbit instead. */
  readonly pull = uniform(0);
  /**
   * Boids: the bird count per neighbour-field cell the flock settles at.
   * Thinner pulls birds together (cohesion), denser pushes them apart
   * (separation). Follows the active count.
   */
  readonly densityTarget = uniform(80);

  /** Signed scroll wind, -1..1. Positive pushes the flock up the screen. */
  readonly wind = uniform(0);

  /** 0..1 how strongly particles follow formations instead of the body. */
  readonly formationWeight = uniform(0);
  /** 0..1 crossfade from slot A to slot B. */
  readonly targetMix = uniform(0);
  /** Spring frequency (rad/s) while flocking: loose and lazy. */
  readonly omegaAmbient = uniform(1.5);
  /** Spring frequency while in formation (OMEGA_FORMATION at rest; the gate and the name hold firmer). */
  readonly omegaFormation = uniform(OMEGA_FORMATION);

  readonly slotA = new SlotUniforms();
  readonly slotB = new SlotUniforms();

  /** ORVEXA: 0..1 through the conjunction (0.5 is the collision). */
  readonly orvexaMoment = uniform(0);
  /** Waveform: x = the score's level 0..1, y = strength of the beat pulse 0..1. */
  readonly waveAmp = uniform(new Vector2(0.5, 0));
  /** Streams: distance travelled along the lanes (baseline + scroll wind). */
  readonly streamTravel = uniform(0);
  /** Streams: 0..1 convergence of the six lanes into the pulse. */
  readonly streamMerge = uniform(0);
  /** 0..1 phase of the score's beat (streams pulse, waveform ripple). */
  readonly beat = uniform(0);
  /** End credits: 0..1 how far the swirl band has gathered round the email. */
  readonly swirl = uniform(0);
  /** End credits: 0..1 the burst when the email is copied (flung out, then back). */
  readonly swirlBurst = uniform(0);

  /**
   * How much of the visible flock each tinted formation owns (0..1), so the
   * renderer colours particles only while that formation is on screen.
   */
  readonly pathShare = uniform(0);
  readonly waveShare = uniform(0);
  readonly orvexaShare = uniform(0);
  readonly streamsShare = uniform(0);
  readonly underlineShare = uniform(0);
  readonly creditsShare = uniform(0);
  /** ORVEXA collision flash, already scaled by ORVEXA's share. Signal-red. */
  readonly collision = uniform(0);

  /**
   * Dense formations pack many particles into a small area; additive blending
   * would burn them white. These scale alpha and resting warmth while one is
   * on screen (1 = the ambient flock's values).
   */
  readonly formationAlpha = uniform(1);
  readonly formationWarmth = uniform(1);
  /**
   * How wide the small loop each bird flies through its spot is (1 = as
   * designed): the written name narrows it where its letters are small, so
   * the loops do not fill their counters.
   */
  readonly loopScale = uniform(1);

  /** 0..1 overall visibility of the field (the cold open fades it in). */
  readonly presence = uniform(1);
  /**
   * 0..1 how far the free birds dim while the type leads (Flock.hold); the
   * birds drawing a rule or circling the email keep their strength.
   */
  readonly bodyDim = uniform(0);
}
