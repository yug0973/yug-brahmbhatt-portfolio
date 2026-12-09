/**
 * The birds behind the hold gate.
 *
 * Only the first few hundred birds fly. They sit just in front of the
 * formation plane, close enough to the lens to draw as starling
 * silhouettes, and follow the Gate formation:
 *
 *   idle      circling the cursor (the ring's centre on touch screens)
 *   holding   the circle slides onto the ring and the birds join it
 *             clockwise as the hold fills; letting go releases them
 *   complete  the ring bursts outward and toward the lens while the camera
 *             pushes in from behind the gate to the cold open's place
 *
 * The ring in the flock and the ring in the DOM share one centre and
 * radius, read from the gate every frame, so they stay in register at any
 * size.
 */
import { gsap } from "../core/motion";
import type { Input } from "../core/input";
import type { Stage } from "../core/stage";
import type { Flock } from "../flock/flock";
import { FormationKind } from "../flock/uniforms";
import type { Gate } from "../ui/gate";
import type { World } from "../world/world";
import { createSpec, type Director, type ManualState } from "./director";

/** Birds in flight behind the gate. */
const DESKTOP_BIRDS = 420;
const MOBILE_BIRDS = 300;
/** Rig depth of the gate's birds: near enough to be silhouettes. */
const GATE_Z = 3;
/** Seconds for the circle's centre to follow the cursor, and to settle on the ring. */
const FOLLOW_IDLE = 0.35;
const FOLLOW_HOLD = 0.16;
/** Spring frequency while circling: tight, so the ring keeps up with the hold. */
const GATE_OMEGA = 6.5;
/** The burst: duration (s) and the spring that flings the birds. */
const BURST_SECONDS = 0.9;
const BURST_OMEGA = 9;
/** The push-in from behind the gate. */
const PUSH_SECONDS = 2.6;
/** Horizon band strength behind the gate; it comes up with the push. */
const GATE_BAND = 0.62;

export interface GateFlockOptions {
  readonly stage: Stage;
  readonly flock: Flock;
  readonly director: Director;
  readonly world: World;
  readonly gate: Gate;
  readonly input: Input;
  readonly mobile: boolean;
  readonly reduced: boolean;
}

export class GateFlock {
  private readonly options: GateFlockOptions;
  private readonly spec = createSpec(FormationKind.Gate);
  private readonly manual: ManualState;
  private readonly centre = { x: 0, y: 0 };
  private readonly omegaRest: number;
  private placed = false;
  private bursting = false;

  constructor(options: GateFlockOptions) {
    this.options = options;
    this.manual = { a: this.spec, b: this.spec, mix: 0, weight: 1, predator: 0 };
    this.omegaRest = options.flock.uniforms.omegaFormation.value;
  }

  /** Take the flock and the camera for the gate. */
  begin(): void {
    const { flock, director, world, mobile } = this.options;
    flock.setLimit(mobile ? MOBILE_BIRDS : DESKTOP_BIRDS);
    flock.uniforms.omegaFormation.value = GATE_OMEGA;
    director.setManual(this.manual);
    world.push = 1;
    world.sky.band.value = GATE_BAND;
    this.update(0);
  }

  /** Every frame while the gate is open (before the director runs). */
  update(delta: number): void {
    if (this.bursting) return;
    const { stage, gate, input, mobile, reduced } = this.options;
    const view = stage.viewSizeAt(GATE_Z);
    const width = window.innerWidth;
    const height = window.innerHeight;
    const toWorldX = (px: number): number => (px / width - 0.5) * view.x;
    const toWorldY = (px: number): number => (0.5 - px / height) * view.y;

    const ring = gate.ringCentre();
    const followCursor = !mobile && !reduced && input.pointerActive && !input.pointerIsTouch && !gate.holding;
    const targetX = toWorldX(followCursor ? input.pointerPx.x : ring.x);
    const targetY = toWorldY(followCursor ? input.pointerPx.y : ring.y);
    if (!this.placed) {
      this.centre.x = targetX;
      this.centre.y = targetY;
      this.placed = true;
    } else {
      const tau = gate.holding || gate.progress > 0.02 ? FOLLOW_HOLD : FOLLOW_IDLE;
      const follow = 1 - Math.exp(-delta / tau);
      this.centre.x += (targetX - this.centre.x) * follow;
      this.centre.y += (targetY - this.centre.y) * follow;
    }

    const radius = (gate.ringRadius() / width) * view.x;
    this.spec.center.x = this.centre.x;
    this.spec.center.y = this.centre.y;
    this.spec.center.z = GATE_Z;
    this.spec.size.x = radius;
    this.spec.size.y = radius;
    this.spec.size.z = radius;
    this.spec.param.x = gate.progress;
  }

  /**
   * The hold completed: burst and push in. Resolves when the birds have
   * left the ring and the full flock can take over; the push keeps easing
   * in under whatever comes next.
   */
  complete(instant = false): Promise<void> {
    const { stage, flock, world, director } = this.options;
    const u = flock.uniforms;
    this.bursting = true;
    this.spec.param.x = 1;

    const handOver = (): void => {
      u.omegaFormation.value = this.omegaRest;
      flock.setLimit(null);
      // Back to the scroll's formations until the cold open takes over.
      director.setManual(null);
    };

    if (this.options.reduced || instant) {
      world.push = 0;
      world.sky.band.value = 1;
      handOver();
      return Promise.resolve();
    }

    stage.kick(0.8);
    gsap.fromTo(stage.post.bloomStrength, { value: 0.6 }, { value: 0.22, duration: 1.2, ease: "power2.out" });
    gsap.to(world, { push: 0, duration: PUSH_SECONDS, ease: "power3.out" });
    gsap.to(world.sky.band, { value: 1, duration: PUSH_SECONDS, ease: "sine.inOut" });
    u.omegaFormation.value = BURST_OMEGA;

    // The birds fade as they fly out, so the cold open starts from an empty sky.
    gsap.to(u.presence, { value: 0, duration: BURST_SECONDS, ease: "power4.in" });

    return new Promise((resolve) => {
      gsap.to(this.spec.param, {
        y: 1,
        duration: BURST_SECONDS,
        ease: "power2.out",
        onComplete: () => {
          handOver();
          resolve();
        },
      });
    });
  }
}
