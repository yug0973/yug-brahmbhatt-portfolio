/**
 * The flock: chooses the simulation path once, owns the formation target
 * textures, translates visitor input into uniforms every frame, and steps
 * the particle count down when the frame budget is missed.
 *
 * The ambient body stands where the film leaves it (the right two thirds
 * on desktop, the top on phones) unless a scene holds it somewhere else:
 * behind the name in the opening, high and dimmed while the type leads
 * (holdBody).
 */
import type { InstancedBufferGeometry, Mesh, MeshBasicNodeMaterial, Sprite, SpriteNodeMaterial } from "three/webgpu";
import type { Input } from "../core/input";
import { FrameGovernor, PARTICLE_TIERS } from "../core/perf";
import type { FrameContext, RenderPath, Stage } from "../core/stage";
import { FIELD_X, FIELD_Y, FIELD_Z, NeighbourField } from "./field";
import { hearFlock, type FlockHearing } from "./hearing";
import { RoadmapTree } from "./roadmap-tree";
import { createBirdMesh } from "./birds";
import { createFlockSprite } from "./render";
import { ComputeSimulation } from "./sim-compute";
import { PingPongSimulation } from "./sim-pingpong";
import type { FormationTargets, Simulation } from "./simulation";
import { createGridTexture, createInitialState, gridSide } from "./state";
import { FlockUniforms } from "./uniforms";

export interface FlockOptions {
  readonly stage: Stage;
  readonly path: RenderPath;
  /** Starting particle count: 240k desktop, 60k mobile. */
  readonly startCount: number;
  readonly mobile: boolean;
  /** Reduced motion: calmer field, no predator, no wind. */
  readonly calm: boolean;
}

export interface FlockFrameInput {
  readonly input: Input;
  /** Signed scroll wind, -1..1. */
  readonly wind: number;
}

/** Fraction of the view diagonal the predator clears. */
const PREDATOR_RADIUS = 0.12;
/** Seconds for the predator to arrive or leave. */
const PREDATOR_RESPONSE = 0.25;
/** Seconds for the pull over a link to take hold or let go. */
const PULL_RESPONSE = 0.3;
/** Idle seconds before the flock starts to breathe, and when it is fully settled. */
const IDLE_START = 4;
const IDLE_FULL = 7;

/**
 * The end credits' body: wide, flat and slow, high in the night sky so the
 * final card stands under it. Fractions of the view; tempo scales the
 * body's clock (the folds and the roll), never the birds' airspeed.
 */
const FINALE = {
  desktop: { y: 0.3, width: 0.46, height: 0.1 },
  mobile: { y: 0.36, width: 0.56, height: 0.075 },
  tempo: 0.5,
} as const;

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export class Flock {
  readonly uniforms = new FlockUniforms();
  readonly targets: FormationTargets;
  readonly capacity: number;
  /** AI Mentor's roadmap tree; the director feeds it the scroll moment. */
  readonly roadmap = new RoadmapTree();
  /** Multiplies simulated time (the cold open holds the flock still at 0). */
  timeScale = 1;
  /** Multiplies the predator (it yields while the "Also built" rule or the email swirl shows). */
  predatorScale = 1;
  /**
   * How much of the predator stays while the pointer rests, 0..1 (the name
   * the flock writes heals under a resting cursor and ripples under a moving
   * one). The director sets it.
   */
  predatorRest = 1;
  /** 0..1 how far the body has become the end credits' wide, slow murmuration. The director sets it. */
  finale = 0;
  /**
   * Where the scenes on screen want the ambient body this frame: centre and
   * half-extents in world units on the formation plane, how far the free
   * birds dim (0..1), and how strongly the body is held there (0 = where the
   * film leaves it, 1 = exactly there). The director clears it every frame
   * (weight 0) and each station on screen adds its request (holdBody).
   */
  readonly hold = { x: 0, y: 0, width: 0, height: 0, dim: 0, weight: 0 };
  /** 1 while the cursor is over a link: it draws birds in rather than scattering them (ui/cursor.ts). */
  pull = 0;

  private readonly stage: Stage;
  private readonly simulation: Simulation;
  private readonly field: NeighbourField;
  private readonly sprite: Sprite;
  private readonly material: SpriteNodeMaterial;
  private readonly birds: Mesh;
  private readonly birdMaterial: MeshBasicNodeMaterial;
  private readonly birdGeometry: InstancedBufferGeometry;
  private readonly governor: FrameGovernor;
  private readonly mobile: boolean;
  private readonly calm: boolean;
  private readonly pointsData: Float32Array;
  private elapsed = 0;
  private bodyClock = 0;
  private predator = 0;
  private pullLevel = 0;
  private activeCount: number;
  /** The count the frame governor allows; the drawn count is min(this, limit). */
  private governedCount: number;
  private limit = Number.POSITIVE_INFINITY;
  /** Bird counts read back from the neighbour field, for the sound. */
  private readonly heard = new Float32Array(FIELD_X * FIELD_Y * FIELD_Z);
  /** The backend could not read the field back: the sound goes without. */
  private deaf = false;

  constructor(options: FlockOptions) {
    const { stage, path, startCount, mobile, calm } = options;
    this.stage = stage;
    this.mobile = mobile;
    this.calm = calm;
    this.capacity = Math.min(startCount, PARTICLE_TIERS[0]);
    this.activeCount = this.capacity;
    this.governedCount = this.capacity;

    const side = gridSide(this.capacity);
    const texels = side * side;
    this.pointsData = new Float32Array(texels * 4);
    this.targets = {
      points: createGridTexture(side, this.pointsData),
      edges: this.roadmap.texture,
      side,
    };

    const view = stage.viewSizeAt(0);
    const initial = createInitialState(this.capacity, texels, { width: view.x, height: view.y });

    // Boids read their neighbourhood from the field; the field splats the
    // simulation's state. The grid exists first, the splat attaches after.
    this.field = new NeighbourField(this.capacity);
    this.simulation =
      path === "webgpu"
        ? new ComputeSimulation(this.uniforms, this.capacity, initial, this.targets, this.field)
        : new PingPongSimulation(this.uniforms, initial, this.targets, this.field);
    this.field.attach(this.simulation);

    const { sprite, material } = createFlockSprite(
      this.uniforms,
      this.simulation,
      this.capacity,
      this.roadmap.texture,
    );
    this.sprite = sprite;
    this.material = material;
    // The rig carries the formation plane in front of the lens wherever it flies.
    stage.rig.add(sprite);

    const birds = createBirdMesh(this.uniforms, this.simulation, this.capacity);
    this.birds = birds.mesh;
    this.birdMaterial = birds.material;
    this.birdGeometry = birds.geometry;
    stage.rig.add(birds.mesh);

    if (calm) this.uniforms.flow.value = 0.35;

    this.governor = new FrameGovernor(this.capacity, (count, tierIndex) => {
      this.setCount(count);
      // The last tier also drops bloom: past this point the CPU, not the GPU, is the limit.
      if (tierIndex === PARTICLE_TIERS.length - 1) stage.setLitePost(true);
      // Visible in the DevTools performance panel, next to the frame that missed the budget.
      performance.mark("portfolio:tier", { detail: { particles: count } });
    });
  }

  get count(): number {
    return this.activeCount;
  }

  get simulationKind(): Simulation["kind"] {
    return this.simulation.kind;
  }

  /**
   * Write the points formation (xyz in formation units + participation per
   * particle). `fill` receives the raw grid data and the particle capacity.
   */
  writePoints(fill: (data: Float32Array, count: number) => void): void {
    fill(this.pointsData, this.capacity);
    this.targets.points.needsUpdate = true;
  }

  /**
   * Ask for the ambient body to stand here, as strongly as `weight` (the
   * share of the screen the asking station has). Requests add up: two
   * stations asking for the same place while the flock travels between
   * them hold it there all the way.
   */
  holdBody(x: number, y: number, width: number, height: number, dim: number, weight: number): void {
    if (!(weight > 0)) return;
    const hold = this.hold;
    const total = hold.weight + weight;
    const k = weight / total;
    hold.x += (x - hold.x) * k;
    hold.y += (y - hold.y) * k;
    hold.width += (width - hold.width) * k;
    hold.height += (height - hold.height) * k;
    hold.dim += (dim - hold.dim) * k;
    hold.weight = total;
  }

  /** Advance the flock one frame. Call from the stage's frame callback. */
  update(frame: FrameContext, { input, wind }: FlockFrameInput): void {
    const u = this.uniforms;
    const dt = frame.delta * this.timeScale;
    this.elapsed += dt;
    const t = this.elapsed;

    const view = this.stage.viewSizeAt(0);
    const width = view.x;
    const height = view.y;

    u.time.value = t;
    u.dt.value = dt;

    // The flock owns the right two thirds on desktop and the top 60% on phones;
    // in the end credits it spreads wide and high, centred over the final card.
    // A scene that holds the body moves it from there (holdBody).
    const f = Math.min(1, Math.max(0, this.finale));
    const finale = this.mobile ? FINALE.mobile : FINALE.desktop;
    const hold = this.hold;
    const held = Math.min(1, Math.max(0, hold.weight));
    this.bodyClock += dt * lerp(1, FINALE.tempo, f);
    u.bodyTime.value = this.bodyClock;

    const baseX = lerp(lerp(this.mobile ? 0 : width * 0.17, 0, f), hold.x, held);
    const baseY = lerp(lerp(this.mobile ? height * 0.16 : height * 0.02, height * finale.y, f), hold.y, held);
    // A held body wanders less, so it stays where it was put.
    const sway = lerp(1, 0.4, f) * (1 - held * 0.6);
    u.center.value.set(
      baseX + Math.sin(t * 0.031) * width * 0.06 * sway + input.tilt.x * width * 0.12,
      baseY + Math.sin(t * 0.047 + 1) * height * 0.05 * sway + input.tilt.y * height * 0.1,
      0,
    );

    const stretch = Math.sin(this.bodyClock * 0.07);
    u.bodyScale.value.set(
      lerp(lerp(width * (this.mobile ? 0.4 : 0.21), width * finale.width, f), hold.width, held) * (1 + stretch * 0.14),
      lerp(lerp(height * (this.mobile ? 0.2 : 0.3), height * finale.height, f), hold.height, held) * (1 - stretch * 0.1),
      1.4,
    );
    u.bodyDim.value = hold.dim * held;

    u.breath.value = smoothstep(IDLE_START, IDLE_FULL, input.idleSeconds);

    // Predator: arrives with the pointer, harder when the pointer moves fast.
    u.pointer.value.set((input.pointer.x * width) / 2, (input.pointer.y * height) / 2, 0);
    u.predatorRadius.value = PREDATOR_RADIUS * Math.hypot(width, height);
    const predatorTarget =
      this.calm || !input.pointerActive
        ? 0
        : Math.min(1.6, 0.6 * this.predatorRest + input.pointerSpeed * 0.5) * this.predatorScale * (1 - this.pull);
    this.predator += (predatorTarget - this.predator) * (1 - Math.exp(-frame.delta / PREDATOR_RESPONSE));
    u.predator.value = this.predator;
    const pullTarget = this.calm || !input.pointerActive || input.pointerIsTouch ? 0 : this.pull;
    this.pullLevel += (pullTarget - this.pullLevel) * (1 - Math.exp(-frame.delta / PULL_RESPONSE));
    u.pull.value = this.pullLevel;

    u.wind.value = this.calm ? 0 : wind;

    this.updateDensityTarget(width, height);
    this.field.fit(width, height);
    this.field.update(this.stage.renderer);
    this.simulation.step(this.stage.renderer);
    this.governor.sample(frame.frameMs);
  }

  /**
   * Where the flock is on screen and how many birds fly close to the lens,
   * for the sound (flock/hearing.ts). Null where the field cannot be read
   * back; the sound then keeps to the centre and leaves the wings out.
   */
  async hear(): Promise<FlockHearing | null> {
    if (this.deaf) return null;
    try {
      await this.field.readCounts(this.stage.renderer, this.heard);
    } catch (error) {
      this.deaf = true;
      console.warn("Portfolio: the flock cannot be read back for the sound.", error);
      return null;
    }
    const view = this.stage.viewSizeAt(0);
    return hearFlock(this.heard, this.field.min.value, this.field.size.value, view, this.activeCount);
  }

  /** Compile the simulation with a zero-length step (state does not change). */
  warmUp(): void {
    this.uniforms.dt.value = 0;
    const view = this.stage.viewSizeAt(0);
    this.field.fit(view.x, view.y);
    this.field.update(this.stage.renderer);
    this.simulation.step(this.stage.renderer);
  }

  /** The tab was hidden: the next frames are not a fair measure of load. */
  resume(): void {
    this.governor.resetGrace();
  }

  /**
   * Fly only the first `count` birds (the gate's few hundred), or the whole
   * flock again with null. The frame governor's tier still applies.
   */
  setLimit(count: number | null): void {
    this.limit = count === null ? Number.POSITIVE_INFINITY : Math.max(1, count);
    this.applyCount();
  }

  setCount(count: number): void {
    this.governedCount = Math.max(1, Math.min(this.capacity, count));
    this.applyCount();
  }

  private applyCount(): void {
    this.activeCount = Math.min(this.governedCount, this.limit);
    this.simulation.setCount(this.activeCount);
    this.field.setCount(this.activeCount);
    this.sprite.count = this.activeCount;
    this.birdGeometry.instanceCount = this.activeCount;
  }

  /**
   * Boids settle at the density the body already has: birds over the cells
   * the body's sheet fills. Otherwise separation would inflate the body (or
   * cohesion collapse it) whatever the tier and the screen shape.
   */
  private updateDensityTarget(width: number, height: number): void {
    const scale = this.uniforms.bodyScale.value;
    // The folded sheet's extent: its length, its bent height, its twisted depth.
    const bodyVolume = scale.x * 2.2 * (scale.y * 1.6) * (scale.z * 0.9);
    const cellVolume = ((width * 2) / FIELD_X) * ((height * 2) / FIELD_Y) * (10 / FIELD_Z);
    const cells = Math.max(1, bodyVolume / cellVolume);
    this.uniforms.densityTarget.value = Math.max(4, this.activeCount / cells);
  }

  dispose(): void {
    this.stage.rig.remove(this.sprite, this.birds);
    this.birdMaterial.dispose();
    this.birdGeometry.dispose();
    this.material.dispose();
    this.simulation.dispose();
    this.field.dispose();
    this.targets.points.dispose();
    this.roadmap.dispose();
  }
}
