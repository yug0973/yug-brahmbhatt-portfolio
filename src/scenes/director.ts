/**
 * The director: turns the scroll position into the flock's formation state.
 *
 * The page is a list of stations. A station is a scroll range where one
 * formation is held (ORVEXA's sphere, a principle's underline...). Between
 * two stations the flock travels: the departing formation sits in one slot,
 * the arriving one in the other, and the crossfade follows scroll, so
 * everything scrubs and reverses. The weight dips mid-flight, so the flock
 * loosens into a murmuration between formations instead of morphing.
 *
 * Each station also drives its scene's one moment from its local progress:
 * the ORVEXA conjunction, the waveform's pulse, the streams merging, the
 * roadmap lighting, the underline being drawn. The end credits make the
 * body a wide, slow murmuration and keep the email's swirl on the address.
 *
 * Each scene is composed differently, and the director places the flock
 * for it: in the opening the flock is the name (flock-name.ts), written by
 * the cold open and unwritten, letter by letter, as the visitor scrolls on
 * into ORVEXA's orbit; each project
 * formation stands where its credit's layout leaves room (film.css lays out
 * the stage; placeProject reads it), and where the type leads ("Also
 * built", the principles) the body waits high in the sky, dimmed, while a
 * few birds draw the one rule the text asks for.
 *
 * Reduced motion: no scrub. When the dominant station changes, the field
 * fades out, the formation is swapped while it is invisible, and it fades
 * back in, already settled. Moments are shown in one static state.
 */
import { Vector2 } from "three/webgpu";
import { cues, type SceneId } from "../core/cues";
import type { Input } from "../core/input";
import { gsap, ScrollTrigger } from "../core/motion";
import type { Stage } from "../core/stage";
import type { Flock } from "../flock/flock";
import { TREE_EXTENT } from "../flock/roadmap-tree";
import { FormationKind, OMEGA_FORMATION, type FormationKindId, type SlotUniforms } from "../flock/uniforms";
import { AlsoRule } from "./also-rule";
import { EmailSwirl } from "./email-swirl";
import type { FlockName, PlaneBox } from "./flock-name";

/** What a slot should hold. Owned by a station and updated in place. */
export interface SlotSpec {
  kind: FormationKindId;
  readonly center: { x: number; y: number; z: number };
  readonly size: { x: number; y: number; z: number };
  readonly param: { x: number; y: number; z: number; w: number };
}

export function createSpec(kind: FormationKindId): SlotSpec {
  return {
    kind,
    center: { x: 0, y: 0, z: 0 },
    size: { x: 1, y: 1, z: 1 },
    param: { x: 0, y: 0, z: 0, w: 0 },
  };
}

/** A fully specified formation state, for the cold open's manual control. */
export interface ManualState {
  readonly a: SlotSpec;
  readonly b: SlotSpec;
  mix: number;
  weight: number;
  /** Predator strength while in manual control (the gate's birds circle the cursor: 0). */
  predator?: number;
  /** Where the free body waits meanwhile (the cold open writes the name from above it); behind the name if absent. */
  body?: PlaneBox;
}

export interface FrameState {
  readonly dt: number;
  readonly time: number;
  /** World size of the view on the formation plane. */
  readonly view: { readonly width: number; readonly height: number };
  /** Phone layout: text at the bottom, formations in the top 60%. */
  readonly stacked: boolean;
  readonly reduced: boolean;
  readonly input: Input;
  readonly windStrength: number;
  /** Pointer on the formation plane, world units. */
  readonly pointer: Vector2;
  /** Right edge of the text column, as a fraction of the viewport width. */
  readonly textRight: number;
}

interface Station {
  readonly scene: SceneId;
  readonly spec: SlotSpec;
  /** Whether arriving at this station is a "lock" (shimmer cue). */
  readonly locks: boolean;
  /** Index of the "How I work" statement this station underlines. */
  statement?: number;
  start: number;
  end: number;
  /** Re-measure start/end in scroll pixels. Called on every ScrollTrigger refresh. */
  measure(): void;
  /**
   * Update the spec and drive the scene's moment.
   * @param local  progress through the hold, 0..1
   * @param share  how much of the flock this station owns right now, 0..1
   */
  update(frame: FrameState, local: number, share: number): void;
}

export interface DirectorOptions {
  readonly stage: Stage;
  readonly flock: Flock;
  readonly input: Input;
  readonly reduced: boolean;
  /** Scroll position as the visitor sees it (Lenis' animated scroll). */
  readonly scrollY: () => number;
  /** Signed and unsigned scroll wind. */
  readonly windStrength: () => number;
  /** Pinned scroll film (false in reduced motion: the document flows). */
  readonly pinned: boolean;
  readonly master: gsap.core.Timeline | null;
  /** The pinned span of the work scene in pixels, for station layout. */
  readonly workSpan: () => number;
}

/** Per-kind alpha and resting-warmth multipliers for dense formations. */
const DENSITY: ReadonlyArray<readonly [FormationKindId, number, number]> = [
  [FormationKind.Points, 0.5, 0.85],
  [FormationKind.Orvexa, 0.45, 0.3],
  [FormationKind.Waveform, 0.55, 0.4],
  [FormationKind.Streams, 0.6, 0.45],
  [FormationKind.Path, 0.7, 0.4],
];

/** Fraction of a project's pinned span: arrive, hold, depart. */
const PROJECT_ARRIVE = 0.25;
const PROJECT_DEPART = 0.85;
/** The moment runs over the second part of the hold. */
const MOMENT_START = 0.25;
/** How far the formation weight dips mid-flight between two formations. */
const FLIGHT_DIP = 0.5;
/** Reduced motion crossfade timings (seconds). */
const FADE_OUT = 0.35;
const FADE_HOLD = 0.9;
const FADE_IN = 0.6;
/** Share of a segment the camera drifts through while a station holds. */
const HOLD_DRIFT = 0.1;
/**
 * Spring frequency (rad/s) while the name holds: firmer than the other
 * formations (OMEGA_FORMATION), so its hairlines and serifs stay sharp.
 */
export const NAME_OMEGA = 5.6;
/**
 * How hard a moving cursor scatters the birds while the name holds (1 = as
 * it scatters the free flock): enough to ripple the letters it passes. A
 * resting cursor leaves them be (Flock.predatorRest), so it never holds a
 * hole open in one.
 */
const NAME_PREDATOR = 0.45;
/**
 * Leaving the opening, the name is unwritten in the order it was written,
 * from this far through the opening's hold to this far through the flight
 * to ORVEXA: every letter has let go before the flight carries the birds
 * far, so none is dragged out of shape on the way.
 */
const UNWRITE = { fromHold: 0.3, toFlight: 0.2 } as const;
/**
 * The opening: the free body flies behind the name, a little inside its
 * box (half-extents as a share of the name's), so the birds pass through
 * the letters rather than round them.
 */
const HERO_SPAN = { x: 0.7, y: 0.8 } as const;
/**
 * Where the type leads, the free body waits high in the sky, clear of the
 * text: centre and half-extents as shares of the view, and how far the
 * free birds dim.
 */
const RECEDE = {
  desktop: { x: 0.28, y: 0.33, width: 0.15, height: 0.06 },
  phone: { x: -0.06, y: 0.36, width: 0.3, height: 0.045 },
  dim: 0.45,
} as const;
/**
 * The weave, in formation units: how far alternate lanes (Analytics) and
 * branches (AI Mentor) stand in front of and behind the plane their title
 * is drawn on (sky-titles.ts), so the title hides the ones behind it.
 */
const WEAVE = { analytics: 0.14, mentor: 0.1 } as const;

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function absoluteTop(element: Element): number {
  return element.getBoundingClientRect().top + window.scrollY;
}

/** World position of a CSS pixel on the formation plane. */
function pxToWorld(x: number, y: number, view: FrameState["view"]): { x: number; y: number } {
  return {
    x: (x / window.innerWidth - 0.5) * view.width,
    y: (0.5 - y / window.innerHeight) * view.height,
  };
}

/** Where analytic formations live: right of the text, or the top on phones. */
function formationFrame(frame: FrameState): { x: number; y: number; r: number } {
  const { width, height } = frame.view;
  if (frame.stacked) {
    // Centred a little high: the longest title (analytics) runs three lines.
    return { x: 0, y: height * 0.24, r: Math.min(width * 0.36, height * 0.17) };
  }
  const left = Math.min(0.75, frame.textRight + 0.03);
  const right = 0.97;
  const half = ((right - left) / 2) * width;
  return {
    x: ((left + right) / 2 - 0.5) * width,
    y: height * 0.02,
    r: Math.min(half / 1.25, height * 0.3),
  };
}

/** A project's stage box, CSS pixels within the pinned frame. */
interface StageBox {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/**
 * How far each project formation reaches from its centre, in units of its
 * size. The waveform's is its bars at a high level; a beat's pulse lifts the
 * centre bars past it for a moment.
 */
const STAGE_EXTENT: Record<ProjectScene, { readonly x: number; readonly y: number }> = {
  orvexa: { x: 1.05, y: 1.0 },
  interviewai: { x: 1.3, y: 0.8 },
  analytics: { x: 1.3, y: 0.72 },
  mentor: TREE_EXTENT,
};

/**
 * How each project's formation fills the frame. The formation is the
 * subject and the credit its caption, so its size comes from the screen,
 * not from the room the type leaves: it may reach past its stage, behind
 * the type.
 *
 * fit "reach": as tall as the fill asks, as wide as the frame allows
 *   height   its reach top to bottom, as a share of the viewport height
 *   width    the widest it may run, as a share of the viewport width; above
 *            1 it runs off both edges (ORVEXA's outer ring, on a phone)
 *   stretch  how much taller than its own proportions it may be drawn where
 *            the screen is too narrow to reach that height (a portrait
 *            phone): bars, lanes and branches stretch, the sphere never does
 *   anchor   the point of the stage it stands on: its centre, or its foot
 *            (the tree roots on the ridge at the stage's bottom edge)
 *
 * fit "band": a band across the frame, through the middle of its stage
 *   width    its run, as a share of the viewport width (the bars and gaps
 *            spread to it); its height is the stage's, whatever the screen
 */
type Fill =
  | {
      readonly fit: "reach";
      readonly height: number;
      readonly width: number;
      readonly stretch: number;
      readonly anchor: "centre" | "foot";
    }
  | { readonly fit: "band"; readonly width: number };

const FILL: Record<ProjectScene, Fill> = {
  orvexa: { fit: "reach", height: 0.62, width: 1.18, stretch: 1, anchor: "centre" },
  interviewai: { fit: "band", width: 0.94 },
  analytics: { fit: "reach", height: 0.62, width: 0.96, stretch: 2.2, anchor: "centre" },
  mentor: { fit: "reach", height: 0.7, width: 0.96, stretch: 1.2, anchor: "foot" },
};

/** Sky kept clear above and below a formation, as a share of the viewport height. */
const FILL_MARGIN = 0.04;

/**
 * Stand a project's formation on the stage its composition leaves for it
 * (film.css lays the stage out; the director only reads where it is), at
 * the size its fill asks for, kept inside the frame. Without a stage
 * (reduced motion: the document flows), it stands right of the text.
 */
function placeProject(
  spec: SlotSpec,
  frame: FrameState,
  box: StageBox | null,
  extent: { readonly x: number; readonly y: number },
  fill: Fill,
): void {
  spec.center.z = 0;
  if (!box) {
    const f = formationFrame(frame);
    spec.center.x = f.x;
    spec.center.y = f.y;
    spec.size.x = f.r;
    spec.size.y = f.r;
    spec.size.z = f.r;
    return;
  }
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const perPixel = frame.view.width / vw;
  if (fill.fit === "band") {
    // Pixels per formation unit, each way: the run of the frame, the height of the stage.
    const across = (fill.width * vw) / 2 / extent.x;
    const up = box.height / 2 / extent.y;
    const centre = pxToWorld(vw / 2, box.top + box.height / 2, frame.view);
    spec.center.x = centre.x;
    spec.center.y = centre.y;
    spec.size.x = across * perPixel;
    spec.size.y = up * perPixel;
    spec.size.z = Math.min(across, up) * perPixel;
    return;
  }
  // Pixels per formation unit: as tall as the fill asks, as wide as the frame allows.
  const wanted = (fill.height * vh) / 2 / extent.y;
  const across = Math.min(wanted, (fill.width * vw) / 2 / extent.x);
  const up = Math.min(wanted, across * fill.stretch);
  const halfWidth = extent.x * across;
  const halfHeight = extent.y * up;

  let x = box.left + box.width / 2;
  x = halfWidth * 2 <= vw ? Math.min(Math.max(x, halfWidth), vw - halfWidth) : vw / 2;
  const margin = FILL_MARGIN * vh;
  let y = fill.anchor === "foot" ? box.top + box.height - halfHeight : box.top + box.height / 2;
  y = halfHeight * 2 <= vh - margin * 2 ? Math.min(Math.max(y, margin + halfHeight), vh - margin - halfHeight) : vh / 2;

  const centre = pxToWorld(x, y, frame.view);
  spec.center.x = centre.x;
  spec.center.y = centre.y;
  spec.size.x = across * perPixel;
  spec.size.y = up * perPixel;
  spec.size.z = across * perPixel;
}

export class Director {
  /** The rule the flock draws under the "Also built" row being read. */
  readonly rule: AlsoRule;
  /** The band of birds that swirls round the email in the end credits. */
  readonly email: EmailSwirl;

  private readonly stage: Stage;
  private readonly flock: Flock;
  private readonly options: DirectorOptions;
  private readonly stations: Station[] = [];
  private readonly owners: [Station | null, Station | null] = [null, null];
  private readonly pointer = new Vector2();
  private manual: ManualState | null = null;
  private currentScene: SceneId | null = null;
  private heldStation: Station | null = null;
  private currentStatement = -1;
  /** 0..1 this frame: how much the predator yields to the "Also built" rule. */
  private ruleShare = 0;
  private readonly name = document.querySelector<HTMLElement>(".open__name");
  /** The name the flock writes, once the cold open has written it (null in reduced motion). */
  private flockName: FlockName | null = null;
  /** 0..1 this frame: how much of the screen the written name has (it firms the spring, narrows the loops). */
  private nameShare = 0;
  /**
   * Beat phase 0..1 for the analytics pulse. The audio engine installs the
   * score's transport here; without sound the pulse keeps its own 96 bpm.
   */
  beatSource: (() => number | null) | null = null;
  /**
   * The score's level 0..1 (null without sound): the waveform moves with it.
   * Without sound the waveform breathes on its own.
   */
  levelSource: (() => number | null) | null = null;
  /**
   * Where the camera should be, in stations: 2 = holding the third station,
   * 2.5 = halfway between the third and the fourth. A hold drifts through
   * the first tenth of its segment so the camera never stops dead.
   */
  travel = 0;
  private textRight = 0.43;
  /** Each project's stage, measured on every refresh. */
  private readonly stages = new Map<ProjectScene, StageBox | null>();
  private time = 0;
  private readonly abort = new AbortController();

  /** Reduced motion: the station shown, and the crossfade in progress. */
  private shown: Station | null = null;
  private fade: gsap.core.Timeline | null = null;

  constructor(options: DirectorOptions) {
    this.options = options;
    this.stage = options.stage;
    this.flock = options.flock;
    this.rule = new AlsoRule(options.reduced);
    this.email = new EmailSwirl(document.querySelector<HTMLElement>(".contact__address"), options.reduced);
    this.buildStations();

    const refresh = (): void => this.measure();
    ScrollTrigger.addEventListener("refresh", refresh);
    this.abort.signal.addEventListener("abort", () => ScrollTrigger.removeEventListener("refresh", refresh));
    this.measure();
  }

  /** Hand formation control to the caller (the cold open), or back with null. */
  setManual(state: ManualState | null): void {
    this.manual = state;
  }

  /** The opening holds the name the flock has written (or, with null, the free body behind the heading). */
  setName(name: FlockName | null): void {
    this.flockName = name;
  }

  /** Where each scene's first station is held, in scroll pixels (the progress line's ticks). */
  sceneStarts(): Array<{ readonly scene: SceneId; readonly at: number }> {
    const marks: Array<{ scene: SceneId; at: number }> = [];
    for (const station of this.stations) {
      if (marks.at(-1)?.scene !== station.scene) marks.push({ scene: station.scene, at: station.start });
    }
    return marks;
  }

  /** The scene of every station, in scroll order (one camera place each). */
  get stationScenes(): readonly SceneId[] {
    return this.stations.map((station) => station.scene);
  }

  /** Place a project's formation on its stage (see placeProject). */
  placeProject(scene: ProjectScene, spec: SlotSpec, frame: FrameState): void {
    placeProject(spec, frame, this.stages.get(scene) ?? null, STAGE_EXTENT[scene], FILL[scene]);
  }

  /** Scroll pixel at which a project's formation is fully held. */
  projectHoldY(index: number): number {
    const station = this.stations.find((s) => s.scene === PROJECT_SCENES[index]);
    return station ? (station.start + station.end) / 2 : 0;
  }

  update(dt: number, input: Input): void {
    this.time += dt;
    const view = this.stage.viewSizeAt(0);
    const stacked = window.innerWidth < 768;
    this.pointer.set((input.pointer.x * view.width) / 2, (input.pointer.y * view.height) / 2);

    const frame: FrameState = {
      dt,
      time: this.time,
      view: { width: view.x, height: view.y },
      stacked,
      reduced: this.options.reduced,
      input,
      windStrength: this.options.windStrength(),
      pointer: this.pointer,
      textRight: this.textRight,
    };

    this.rule.update(frame);
    // The end-credits station widens the body while it is in play; nothing else does.
    this.flock.finale = 0;
    // Stations on screen say where the free body stands (Flock.holdBody).
    this.flock.hold.weight = 0;
    this.ruleShare = 0;

    if (this.manual) {
      // The camera still follows the scroll: Replay intro cuts from the end
      // credits back to the top while the cold open has the flock.
      const body = this.manual.body;
      if (body) this.flock.holdBody(body.x, body.y, body.width, body.height, 0, 1);
      else this.holdHero(frame, 1);
      if (!this.options.reduced) this.travel = this.travelAt(this.options.scrollY());
      this.apply(this.manual.a, this.manual.b, this.manual.mix, this.manual.weight);
      this.flock.predatorScale = this.manual.predator ?? 1;
      this.flock.predatorRest = 1;
      // As much as the cold open has written of the name.
      this.scaleForName(this.manual.a.kind === FormationKind.Points ? this.manual.a.param.y : 0);
      return;
    }

    this.nameShare = 0;
    if (this.options.reduced) {
      this.updateReduced(frame);
    } else {
      this.updateScrubbed(frame);
    }
    this.flock.uniforms.omegaFormation.value = OMEGA_FORMATION + (NAME_OMEGA - OMEGA_FORMATION) * this.nameShare;
    this.flock.predatorScale *= 1 + (NAME_PREDATOR - 1) * this.nameShare;
    this.flock.predatorRest = 1 - this.nameShare;
    this.scaleForName(this.nameShare);
  }

  /** Narrow the loops and fade each bird to the name's size, as much as it holds the screen (`share`). */
  private scaleForName(share: number): void {
    const u = this.flock.uniforms;
    const scale = this.flockName?.scale();
    u.loopScale.value = scale ? 1 + (scale.loop - 1) * share : 1;
    if (scale) u.formationAlpha.value *= 1 + (scale.alpha - 1) * share;
  }

  dispose(): void {
    this.abort.abort();
    this.fade?.kill();
    this.rule.dispose();
    this.email.dispose();
  }

  /* -------------------------------------------------------------- */

  /**
   * The free body, as strongly as `share`: the murmuration over the name the
   * flock writes (it stays in the frame), or behind the heading as it scrolls.
   */
  private holdHero(frame: FrameState, share: number): void {
    const source = this.flockName?.source();
    if (source) {
      this.flock.holdBody(source.x, source.y, source.width, source.height, 0, share);
      return;
    }
    const box = this.name?.getBoundingClientRect();
    if (!box || box.width <= 0 || box.height <= 0) return;
    const centre = pxToWorld(box.left + box.width / 2, box.top + box.height / 2, frame.view);
    const perPixel = frame.view.width / window.innerWidth;
    this.flock.holdBody(
      centre.x,
      centre.y,
      (box.width / 2) * perPixel * HERO_SPAN.x,
      (box.height / 2) * perPixel * HERO_SPAN.y,
      0,
      share,
    );
  }

  /** Where the type leads: the free body high in the sky, dimmed, as strongly as `share`. */
  private recede(frame: FrameState, share: number): void {
    const place = frame.stacked ? RECEDE.phone : RECEDE.desktop;
    const { width, height } = frame.view;
    this.flock.holdBody(place.x * width, place.y * height, place.width * width, place.height * height, RECEDE.dim, share);
  }

  /** The camera's station coordinate for a scroll position. */
  private travelAt(y: number): number {
    const { from, to, t } = this.locate(y);
    const index = this.stations.indexOf(from);
    if (to === from) return index;
    const eased = t * t * (3 - 2 * t);
    return index + (t === 0 ? HOLD_DRIFT * this.holdProgress(from, y) : HOLD_DRIFT + (1 - HOLD_DRIFT) * eased);
  }

  private updateScrubbed(frame: FrameState): void {
    const y = this.options.scrollY();
    const { from, to, t } = this.locate(y);

    const eased = t * t * (3 - 2 * t);
    this.travel = this.travelAt(y);
    from.update(frame, to === from || t === 0 ? this.holdProgress(from, y) : 1, 1 - eased);
    if (to !== from) to.update(frame, 0, eased);

    // Between two formations the flock loosens in flight. The written name
    // needs no loosening: it lets its birds go itself, letter by letter.
    const dips = [from, to].every(
      (station) => station.spec.kind !== FormationKind.Ambient && station.spec.kind !== FormationKind.Points,
    );
    const weight = dips ? 1 - FLIGHT_DIP * Math.sin(Math.PI * t) : 1;
    this.assign(from, to, eased, weight);

    // Scene and lock cues.
    const dominant = t < 0.5 ? from : to;
    if (dominant.scene !== this.currentScene) {
      this.currentScene = dominant.scene;
      cues.emit("scene", dominant.scene);
      if (t > 0 && t < 1) cues.emit("whoosh");
    }
    this.emitStatement(dominant);
    const holding = t === 0 ? from : null;
    if (holding !== this.heldStation) {
      if (holding?.locks) cues.emit("lock", holding.scene);
      this.heldStation = holding;
    }
  }

  private updateReduced(frame: FrameState): void {
    const y = this.options.scrollY();
    const { from, to, t } = this.locate(y);
    const target = t < 0.5 ? from : to;

    if (!this.shown) {
      this.shown = target;
      this.travel = this.stations.indexOf(target);
    } else if (target !== this.shown && !this.fade) {
      const next = target;
      const presence = this.flock.uniforms.presence;
      this.fade = gsap
        .timeline({ onComplete: () => (this.fade = null) })
        .to(presence, { value: 0, duration: FADE_OUT, ease: "none" })
        .call(() => {
          this.shown = next;
          // The camera cuts while the field is invisible: no travel to watch.
          this.travel = this.stations.indexOf(next);
          if (this.currentScene !== next.scene) {
            this.currentScene = next.scene;
            cues.emit("scene", next.scene);
          }
          this.emitStatement(next);
        })
        .to(presence, { value: 1, duration: FADE_IN, ease: "none" }, `+=${FADE_HOLD}`);
    }

    const shown = this.shown;
    shown.update(frame, 0.5, 1);
    this.assign(shown, shown, 0, 1);
  }

  private emitStatement(station: Station): void {
    const statement = station.statement ?? -1;
    if (statement === this.currentStatement) return;
    this.currentStatement = statement;
    if (statement >= 0) cues.emit("statement", statement);
  }

  /** Which two stations the scroll position sits between. */
  private locate(y: number): { from: Station; to: Station; t: number } {
    const stations = this.stations;
    const first = stations[0];
    if (!first) throw new Error("Portfolio: the director has no stations.");
    let index = 0;
    for (let i = 0; i < stations.length; i++) {
      if ((stations[i]?.start ?? Infinity) <= y) index = i;
    }
    const from = stations[index] ?? first;
    const to = stations[index + 1] ?? from;
    if (y <= from.end || to === from) return { from, to, t: 0 };
    const gap = Math.max(1, to.start - from.end);
    return { from, to, t: clamp01((y - from.end) / gap) };
  }

  private holdProgress(station: Station, y: number): number {
    return clamp01((y - station.start) / Math.max(1, station.end - station.start));
  }

  /**
   * Put `from` and `to` into the two slots. A station already in a slot
   * stays there, so the crossfade never jumps when the pair moves on.
   */
  private assign(from: Station, to: Station, t: number, weight: number): void {
    let fromSlot: 0 | 1;
    if (this.owners[0] === from) fromSlot = 0;
    else if (this.owners[1] === from) fromSlot = 1;
    else if (this.owners[1] === to) fromSlot = 0;
    else fromSlot = 0;
    const toSlot: 0 | 1 = fromSlot === 0 ? 1 : 0;
    this.owners[fromSlot] = from;
    this.owners[toSlot] = to;

    const a = fromSlot === 0 ? from.spec : to.spec;
    const b = fromSlot === 0 ? to.spec : from.spec;
    const mix = fromSlot === 0 ? t : 1 - t;
    this.apply(a, b, mix, weight);

    // The rule is drawn and the swirl flown right under the cursor: the
    // predator yields while either shows, so it cannot scatter their shapes.
    const u = this.flock.uniforms;
    const swirlShare = u.swirl.value * u.creditsShare.value;
    this.flock.predatorScale = 1 - Math.max(this.ruleShare, swirlShare);
  }

  private apply(a: SlotSpec, b: SlotSpec, mix: number, weight: number): void {
    const u = this.flock.uniforms;
    writeSlot(u.slotA, a);
    writeSlot(u.slotB, b);
    u.targetMix.value = mix;
    u.formationWeight.value = weight;

    const share = (kind: FormationKindId): number =>
      weight * ((a.kind === kind ? 1 - mix : 0) + (b.kind === kind ? mix : 0));
    u.pathShare.value = share(FormationKind.Path);
    u.waveShare.value = share(FormationKind.Waveform);
    u.orvexaShare.value = share(FormationKind.Orvexa);
    u.streamsShare.value = share(FormationKind.Streams);
    u.underlineShare.value = share(FormationKind.Underline);
    u.creditsShare.value = share(FormationKind.Credits);

    // Dense formations: less alpha and less sodium, so they read as structure.
    let alpha = 1;
    let warmth = 1;
    for (const [kind, kindAlpha, kindWarmth] of DENSITY) {
      const s = share(kind);
      alpha += (kindAlpha - 1) * s;
      warmth += (kindWarmth - 1) * s;
    }
    u.formationAlpha.value = alpha;
    u.formationWarmth.value = warmth;
  }

  private measure(): void {
    const first = document.querySelector(".project");
    if (first && window.innerWidth > 0) {
      const parts = Array.from(first.querySelectorAll(".project__title, .project__copy"));
      const right = Math.max(0, ...parts.map((part) => part.getBoundingClientRect().right));
      if (right > 0) this.textRight = clamp01(right / window.innerWidth);
    }
    this.measureStages();
    for (const station of this.stations) station.measure();
    // Holds must not overlap, or the flock would jump instead of travelling.
    for (let i = 0; i < this.stations.length - 1; i++) {
      const station = this.stations[i];
      const next = this.stations[i + 1];
      if (station && next) station.end = Math.max(station.start, Math.min(station.end, next.start - 40));
    }
  }

  /**
   * Stage boxes relative to the work scene's top: while the scene is pinned
   * its top is the viewport's, so the box is where the stage is on screen.
   */
  private measureStages(): void {
    const work = document.querySelector("#work");
    const workTop = work?.getBoundingClientRect().top ?? 0;
    const projects = Array.from(document.querySelectorAll<HTMLElement>(".project"));
    PROJECT_SCENES.forEach((scene, index) => {
      const stage = projects[index]?.querySelector("[data-stage]");
      const rect = stage?.getBoundingClientRect();
      this.stages.set(
        scene,
        this.options.pinned && rect && rect.width > 0 && rect.height > 0
          ? { left: rect.left, top: rect.top - workTop, width: rect.width, height: rect.height }
          : null,
      );
    });
  }

  /* -------------------------------------------------------------- */

  private buildStations(): void {
    const { flock, options } = this;
    const viewH = (): number => window.innerHeight;

    const workEl = document.querySelector<HTMLElement>("#work");
    const projects = Array.from(document.querySelectorAll<HTMLElement>(".project"));

    // Where the work scene starts and how long its pinned span is.
    const workStart = (): number => (options.master?.scrollTrigger?.start ?? (workEl ? absoluteTop(workEl) : 0));

    // 0. Opening: the name, written by the flock. Without it (reduced
    // motion), the free body behind the heading.
    const open = this.station("open", FormationKind.Ambient, false, function () {
      this.start = 0;
      this.end = options.pinned ? Math.max(0, workStart() - viewH() * 0.6) : viewH() * 0.3;
    });
    open.update = (frame, _local, share) => {
      // The birds the name lets go rise into the murmuration over it.
      this.holdHero(frame, share);
      const spec = open.spec;
      if (!this.flockName) {
        spec.kind = FormationKind.Ambient;
        return;
      }
      spec.kind = FormationKind.Points;
      spec.param.y = 1;
      // Scrolling on to ORVEXA, the name unwrites in the order it was written.
      const next = this.stations[this.stations.indexOf(open) + 1];
      const from = open.start + (open.end - open.start) * UNWRITE.fromHold;
      const to = next ? open.end + (next.start - open.end) * UNWRITE.toFlight : open.end;
      spec.param.x = clamp01((this.options.scrollY() - from) / Math.max(1, to - from));
      this.nameShare = Math.max(this.nameShare, share * (1 - spec.param.x));
    };
    this.stations.push(open);

    // 1-4. Projects.
    const projectKinds: Record<SceneId, FormationKindId> = {
      orvexa: FormationKind.Orvexa,
      interviewai: FormationKind.Waveform,
      analytics: FormationKind.Streams,
      mentor: FormationKind.Path,
      open: FormationKind.Ambient,
      also: FormationKind.Underline,
      principles: FormationKind.Underline,
      contact: FormationKind.Credits,
    };
    PROJECT_SCENES.forEach((scene, index) => {
      const element = projects[index];
      const director = this;
      const station = this.station(scene, projectKinds[scene], true, function () {
        if (options.pinned) {
          const span = options.workSpan() / PROJECT_SCENES.length;
          const base = workStart() + span * index;
          this.start = base + span * PROJECT_ARRIVE;
          this.end = base + span * PROJECT_DEPART;
        } else if (element) {
          const top = absoluteTop(element);
          this.start = top - viewH() * 0.6;
          this.end = top + element.offsetHeight - viewH() * 0.5;
        }
      });
      station.update = projectUpdaters[scene](director, flock, station.spec);
      this.stations.push(station);
    });

    // 5. Also built: the list leads; a rule under the row being read.
    const also = document.querySelector<HTMLElement>("#also");
    const rule = this.rule;
    const alsoStation = this.station("also", FormationKind.Underline, false, function () {
      if (!also) return;
      const top = absoluteTop(also);
      this.start = top - viewH() * 0.7;
      this.end = top + also.offsetHeight - viewH() * 0.3;
    });
    alsoStation.update = (frame, _local, share) => {
      rule.writeSpec(alsoStation.spec, frame, share);
      this.ruleShare = Math.max(this.ruleShare, rule.presence * share);
      this.recede(frame, share);
    };
    this.stations.push(alsoStation);

    // 6-9. How I work: one underline per statement.
    const principles = Array.from(document.querySelectorAll<HTMLElement>(".principle__text"));
    principles.forEach((text, statement) => {
      const range = document.createRange();
      range.selectNodeContents(text);
      const station = this.station("principles", FormationKind.Underline, false, function () {
        const top = absoluteTop(text);
        this.start = top - viewH() * 0.75;
        this.end = top + text.offsetHeight - viewH() * 0.25;
      });
      station.statement = statement;
      station.update = (frame, local, share) => {
        this.recede(frame, share);
        const rect = range.getBoundingClientRect();
        const spec = station.spec;
        const lineY = rect.bottom + Math.max(12, rect.height * 0.05);
        const left = pxToWorld(rect.left, lineY, frame.view);
        const right = pxToWorld(rect.right, lineY, frame.view);
        spec.center.x = left.x;
        spec.center.y = left.y;
        spec.size.x = right.x - left.x;
        spec.size.y = frame.view.height * 0.006;
        spec.size.z = 1;
        // The line is drawn over the first 40% of the hold, left to right.
        spec.param.x = frame.reduced ? 1 : clamp01(local / 0.4);
      };
      this.stations.push(station);
    });

    // 10. End credits: from the first credit rising to the end of the page.
    const roll = document.querySelector<HTMLElement>(".roll") ?? document.querySelector<HTMLElement>("#contact");
    const email = this.email;
    const creditsStation = this.station("contact", FormationKind.Credits, false, function () {
      if (!roll) return;
      const maxScroll = Math.max(0, document.documentElement.scrollHeight - viewH());
      // Held once the first credit is 60% of the way up the screen.
      this.start = Math.min(absoluteTop(roll) - viewH() * 0.6, maxScroll);
      this.end = Math.max(this.start + 1, maxScroll + 1);
    });
    creditsStation.update = (frame, _local, share) => {
      email.update(creditsStation.spec, frame, flock.uniforms);
      flock.finale = Math.max(flock.finale, share);
    };
    this.stations.push(creditsStation);
  }

  private station(
    scene: SceneId,
    kind: FormationKindId,
    locks: boolean,
    measure: (this: Station) => void,
  ): Station {
    const station: Station = {
      scene,
      spec: createSpec(kind),
      locks,
      start: 0,
      end: 0,
      measure() {
        measure.call(station);
      },
      update: () => undefined,
    };
    return station;
  }
}

export const PROJECT_SCENES = ["orvexa", "interviewai", "analytics", "mentor"] as const satisfies readonly SceneId[];

type ProjectScene = (typeof PROJECT_SCENES)[number];
type Updater = (frame: FrameState, local: number, share: number) => void;

/** Moment progress within a project's hold. */
function moment(local: number): number {
  return clamp01((local - MOMENT_START) / (1 - MOMENT_START));
}

const projectUpdaters: Record<ProjectScene, (director: Director, flock: Flock, spec: SlotSpec) => Updater> = {
  orvexa: (director, flock, spec) => {
    let lastMoment = 0;
    return (frame, local, share) => {
      director.placeProject("orvexa", spec, frame);
      const u = flock.uniforms;
      // Reduced motion: the two clusters closing in, no collision.
      const m = frame.reduced ? 0.3 : moment(local);
      u.orvexaMoment.value = m;
      const flash = smoothstep(0.47, 0.5, m) * (1 - smoothstep(0.52, 0.7, m));
      u.collision.value = flash * share;
      if (lastMoment < 0.5 && m >= 0.5 && share > 0.5) cues.emit("collision");
      lastMoment = m;
    };
  },

  interviewai: (director, flock, spec) => {
    // The waveform follows the score: its bars move with the score's level
    // and a pulse runs out from the centre on every beat. Without sound it
    // breathes on the film clock at the score's tempo.
    let level = 0.55;
    return (frame) => {
      director.placeProject("interviewai", spec, frame);
      const u = flock.uniforms;
      const live = frame.reduced ? null : (director.levelSource?.() ?? null);
      const target =
        frame.reduced
          ? 0.55
          : (live ?? 0.55 + 0.2 * Math.sin(frame.time * 0.9) + 0.08 * Math.sin(frame.time * 2.3 + 1));
      level += (target - level) * (1 - Math.exp(-frame.dt / 0.12));
      u.waveAmp.value.set(level, frame.reduced ? 0 : 1);
      u.beat.value = frame.reduced ? 0 : (director.beatSource?.() ?? (frame.time * 1.6) % 1);
    };
  },

  analytics: (director, flock, spec) => {
    let travel = 0;
    return (frame, local) => {
      director.placeProject("analytics", spec, frame);
      spec.param.w = WEAVE.analytics;
      const u = flock.uniforms;
      // Lane speed: a baseline plus scroll wind.
      travel += frame.dt * (0.08 + frame.windStrength * 0.7) * (frame.reduced ? 0.4 : 1);
      u.streamTravel.value = travel;
      // The six partitions converge on the pulse over the first half of the moment.
      u.streamMerge.value = frame.reduced ? 1 : smoothstep(0.15, 0.55, moment(local));
      // Locked to the score's transport when sound is on, else 96 bpm on the film clock.
      u.beat.value = frame.reduced ? 0.6 : (director.beatSource?.() ?? (frame.time * 1.6) % 1);
    };
  },

  mentor: (director, flock, spec) => {
    return (frame, local) => {
      director.placeProject("mentor", spec, frame);
      spec.param.w = WEAVE.mentor;
      // The light climbs the tree as the credit arrives, then the roadmap
      // lights node by node through the hold. Reduced motion: grown, part lit.
      const grow = frame.reduced ? 1 : smoothstep(0, 0.4, local);
      const light = frame.reduced ? 0.6 : smoothstep(0.3, 0.92, local);
      flock.roadmap.update(frame.dt, grow, light);
    };
  },
};

function writeSlot(slot: SlotUniforms, spec: SlotSpec): void {
  slot.kind.value = spec.kind;
  slot.center.value.set(spec.center.x, spec.center.y, spec.center.z);
  slot.size.value.set(spec.size.x, spec.size.y, spec.size.z);
  slot.param.value.set(spec.param.x, spec.param.y, spec.param.z, spec.param.w);
}
