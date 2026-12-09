/**
 * One continuous camera flight through the land, driven by scroll.
 *
 * Every station of the film (the cold open, each project, "Also built",
 * each statement, the end credits) is a place on a CatmullRomCurve3. The
 * camera's aim (yaw, pitch, roll) rides a second curve sampled at the same
 * parameter, so position and attitude stay in step. Waypoint i sits exactly
 * at t = i / (n - 1) (getPoint, not getPointAt), so station i is the place
 * it was designed as.
 *
 * Pitch: the lens is 35° tall, so pitching up 11.4° puts the horizon 18%
 * from the bottom of the frame. Each place nudges that by a degree or two.
 */
import { CatmullRomCurve3, MathUtils, Vector3 } from "three/webgpu";
import type { SceneId } from "../core/cues";

interface Place {
  /** World position. The ground is y = 0; ridges run along x. */
  readonly position: readonly [number, number, number];
  /** Yaw (degrees, + turns left), pitch (degrees up), roll (degrees). */
  readonly aim: readonly [number, number, number];
}

/** Horizon at 18% from the bottom of a 35° frame. */
export const HORIZON_PITCH = 11.4;

/** Places by scene. Principles repeat, so they step along their own stretch. */
const PLACES: Record<Exclude<SceneId, "principles">, Place> = {
  open: { position: [0, 8.5, 0], aim: [0, HORIZON_PITCH, 0] },
  orvexa: { position: [42, 10.5, -8], aim: [7, HORIZON_PITCH + 0.8, -1.2] },
  interviewai: { position: [80, 7.6, -3], aim: [-5, HORIZON_PITCH - 0.4, 0.6] },
  analytics: { position: [118, 9.2, -12], aim: [10, HORIZON_PITCH + 0.4, -0.8] },
  mentor: { position: [156, 7.2, -6], aim: [-8, HORIZON_PITCH - 0.6, 1] },
  also: { position: [190, 8.8, -14], aim: [4, HORIZON_PITCH, -0.4] },
  contact: { position: [338, 11.5, -24], aim: [0, HORIZON_PITCH + 1.6, 0] },
};

/** The principles' stretch: steady, level flight between "also" and the credits. */
const PRINCIPLES_FROM = 220;
const PRINCIPLES_STEP = 26;

function placeFor(scene: SceneId, principleIndex: number): Place {
  if (scene !== "principles") return PLACES[scene];
  const x = PRINCIPLES_FROM + principleIndex * PRINCIPLES_STEP;
  const sway = principleIndex % 2 === 0 ? 1 : -1;
  return {
    position: [x, 9.4 + principleIndex * 0.35, -16 - principleIndex * 1.5],
    aim: [sway * 3, HORIZON_PITCH + 0.3, sway * -0.5],
  };
}

export class CameraPath {
  private readonly positions: CatmullRomCurve3;
  private readonly aims: CatmullRomCurve3;
  private readonly segments: number;
  private readonly aimScratch = new Vector3();

  /** Build from the director's station order (one waypoint per station). */
  constructor(scenes: readonly SceneId[]) {
    let principle = 0;
    const places = scenes.map((scene) => placeFor(scene, scene === "principles" ? principle++ : 0));
    if (places.length < 2) {
      // A single place still needs a curve; hold still there.
      const only = places[0] ?? PLACES.open;
      places.push(only);
    }
    this.positions = new CatmullRomCurve3(
      places.map((place) => new Vector3(...place.position)),
      false,
      "centripetal",
    );
    this.aims = new CatmullRomCurve3(
      places.map((place) => new Vector3(...place.aim)),
      false,
      "catmullrom",
      0.5,
    );
    this.segments = places.length - 1;
  }

  /**
   * Sample the flight at a station coordinate: 0 = first station, 1 = the
   * next, fractions between. Writes position and yaw/pitch/roll in radians.
   */
  sample(travel: number, position: Vector3, aim: Vector3): void {
    const t = MathUtils.clamp(travel / this.segments, 0, 1);
    this.positions.getPoint(t, position);
    this.aims.getPoint(t, this.aimScratch);
    aim.set(
      MathUtils.degToRad(this.aimScratch.x),
      MathUtils.degToRad(this.aimScratch.y),
      MathUtils.degToRad(this.aimScratch.z),
    );
  }
}
