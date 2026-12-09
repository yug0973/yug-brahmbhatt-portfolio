/**
 * The world the camera flies through: sky dome (with stars), three cloud
 * decks, the three ridge layers and the ground, and the scroll-driven
 * camera flight.
 *
 * The flock does not live here. It rides the stage's rig, a frame fixed
 * ten units in front of the lens, so formations keep composing against the
 * view while the land slides past behind them: the parallax between flock,
 * near treeline and far ridges is what makes scrolling read as travel.
 *
 * Motion:
 *   travel   station coordinate from the director, low-passed (0.35 s) so
 *            the flight has inertia on top of Lenis' smoothing
 *   drift    a slow handheld sway, a fraction of a degree
 *   stars    come out from AI Mentor on and are all out by Contact
 *   night    rises over the last stretch, toward the end credits
 *   clouds   drift along the wind on their own, very slowly
 *   push     the opening gate holds the camera back and higher; completing
 *            the hold pushes it in to the cold open's place
 * Reduced motion keeps the places but drops the inertia, the sway and the
 * clouds' own drift.
 */
import { Euler, MathUtils, Vector3 } from "three/webgpu";
import type { SceneId } from "../core/cues";
import type { FrameContext, Stage } from "../core/stage";
import { CameraPath } from "./camera-path";
import { createClouds, type Clouds } from "./clouds";
import { createLandscape } from "./landscape";
import { createSkyDome, createSkyUniforms, type SkyUniforms } from "./sky";

/** Seconds for the camera to catch up with the scroll. */
const TRAVEL_LAG = 0.35;
/** Handheld sway amplitudes: degrees of yaw/pitch, world units of height. */
const SWAY_YAW = 0.35;
const SWAY_PITCH = 0.22;
const SWAY_HEIGHT = 0.12;
/** How far back (along the view) and up the camera waits behind the gate. */
const PUSH_BACK = 26;
const PUSH_UP = 2.2;

export interface WorldOptions {
  readonly stage: Stage;
  /** The director's station order, one camera place per station. */
  readonly scenes: readonly SceneId[];
  readonly reduced: boolean;
}

export class World {
  readonly sky: SkyUniforms;
  /** 0 = at the scroll's place, 1 = held back behind the gate. */
  push = 0;

  private readonly stage: Stage;
  private readonly path: CameraPath;
  private readonly reduced: boolean;
  private readonly lastStation: number;
  /** Station where the stars begin to come out. */
  private readonly starsFrom: number;
  private readonly clouds: Clouds;
  private readonly position = new Vector3();
  private readonly aim = new Vector3();
  private readonly euler = new Euler(0, 0, 0, "YXZ");
  private readonly back = new Vector3();
  private travel = 0;
  private target = 0;
  private time = 0;
  private settled = false;

  constructor({ stage, scenes, reduced }: WorldOptions) {
    this.stage = stage;
    this.reduced = reduced;
    this.sky = createSkyUniforms();
    this.path = new CameraPath(scenes);
    this.lastStation = Math.max(1, scenes.length - 1);
    // From the last project (the one before "Also built") to Contact.
    const also = scenes.indexOf("also");
    this.starsFrom = also > 0 ? also - 1 : Math.max(0, this.lastStation - 6);

    const dome = createSkyDome(this.sky);
    stage.sky.add(dome);
    this.clouds = createClouds(this.sky);
    stage.scene.add(this.clouds.group);
    stage.scene.add(createLandscape(this.sky));
    this.place(0);
  }

  /** Where along the flight the scroll says the camera should be. */
  setTravel(travel: number): void {
    this.target = MathUtils.clamp(travel, 0, this.lastStation);
    if (!this.settled) {
      this.travel = this.target;
      this.settled = true;
    }
  }

  /** Cut, not fly: the next travel lands at once (Replay intro, behind the curtain). */
  cut(): void {
    this.settled = false;
  }

  update(frame: FrameContext): void {
    this.time += frame.delta;
    if (this.reduced) {
      this.travel = this.target;
    } else {
      this.travel += (this.target - this.travel) * (1 - Math.exp(-frame.delta / TRAVEL_LAG));
    }
    this.place(this.travel);

    // The stars come out over the second half of the film, all of them by Contact.
    const span = Math.max(1, this.lastStation - this.starsFrom);
    const dusk = MathUtils.clamp((this.travel - this.starsFrom) / span, 0, 1);
    this.sky.stars.value = dusk * dusk * (3 - 2 * dusk);

    // The sky darkens to night over the approach to the end credits.
    const approach = MathUtils.clamp(this.travel - (this.lastStation - 1), 0, 1);
    this.sky.night.value = approach * approach * (3 - 2 * approach);

    if (!this.reduced) this.clouds.drift.value += frame.delta;
  }

  private place(travel: number): void {
    const camera = this.stage.camera;
    this.path.sample(travel, this.position, this.aim);

    let yaw = this.aim.x;
    let pitch = this.aim.y;
    if (!this.reduced) {
      const t = this.time;
      yaw += MathUtils.degToRad(SWAY_YAW) * Math.sin(t * 0.13 + 0.7);
      pitch += MathUtils.degToRad(SWAY_PITCH) * Math.sin(t * 0.17 + 2.1);
      this.position.y += SWAY_HEIGHT * Math.sin(t * 0.11);
    }

    this.euler.set(pitch, yaw, this.aim.z);
    camera.quaternion.setFromEuler(this.euler);
    camera.position.copy(this.position);
    if (this.push > 0) {
      // Straight back along the line of sight, so the frame keeps its composition.
      this.back.set(0, 0, 1).applyQuaternion(camera.quaternion);
      camera.position.addScaledVector(this.back, PUSH_BACK * this.push);
      camera.position.y += PUSH_UP * this.push;
    }
  }
}
