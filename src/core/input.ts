/**
 * Visitor input as the flock perceives it.
 *
 * - pointer: the predator. Mouse and touch share one path (touch = cursor).
 * - idle: seconds since any pointer, key, wheel or touch activity. The flock
 *   settles and breathes once this grows.
 * - tilt: optional gyroscope steering on phones, enabled only from a tap
 *   because iOS requires a user gesture for the permission prompt.
 */

export interface Vec2 {
  x: number;
  y: number;
}

/** A touch "predator" lingers this long after the finger lifts, then leaves. */
const TOUCH_RELEASE_SECONDS = 0.8;
/** Smoothing time constant for pointer speed. */
const SPEED_RESPONSE = 0.12;
/** Degrees of device tilt that count as full steering. */
const FULL_TILT_DEGREES = 28;
/** Tilt at rest when a phone is held naturally (about 45 degrees back). */
const REST_BETA = 45;

interface OrientationPermissionApi {
  requestPermission?: () => Promise<"granted" | "denied">;
}

function clampUnit(value: number): number {
  return Math.max(-1, Math.min(1, value));
}

export class Input {
  /** Normalised device coordinates, x right, y up, both in [-1, 1]. */
  readonly pointer: Vec2 = { x: 0, y: 0 };
  /** Pointer position in CSS pixels. */
  readonly pointerPx: Vec2 = { x: 0, y: 0 };
  /** Smoothed pointer speed in NDC units per second. */
  pointerSpeed = 0;
  /** True while a mouse is over the page or a finger is down (plus a short release). */
  pointerActive = false;
  /** Whether the last pointer was touch. */
  pointerIsTouch = false;
  /** Seconds since the last visitor activity. */
  idleSeconds = 0;
  /** Gyroscope steering in [-1, 1]; zero unless tilt is enabled. */
  readonly tilt: Vec2 = { x: 0, y: 0 };
  tiltEnabled = false;

  private readonly previous: Vec2 = { x: 0, y: 0 };
  private hasPrevious = false;
  private rawSpeed = 0;
  private touchReleaseTimer = 0;
  private readonly abort = new AbortController();

  constructor() {
    const { signal } = this.abort;
    const passive = { passive: true, signal } as const;

    window.addEventListener("pointermove", this.onPointer, passive);
    window.addEventListener("pointerdown", this.onPointer, passive);
    window.addEventListener("pointerup", this.onPointerUp, passive);
    window.addEventListener("pointercancel", this.onPointerUp, passive);
    document.documentElement.addEventListener("pointerleave", this.onLeave, passive);
    window.addEventListener("blur", this.onLeave, { signal });

    const activity = (): void => this.markActivity();
    window.addEventListener("wheel", activity, passive);
    window.addEventListener("keydown", activity, { signal });
    window.addEventListener("touchstart", activity, passive);
  }

  /** Call once per rendered frame. */
  update(dt: number): void {
    this.idleSeconds += dt;

    if (this.touchReleaseTimer > 0) {
      this.touchReleaseTimer -= dt;
      if (this.touchReleaseTimer <= 0) this.pointerActive = false;
    }

    const follow = 1 - Math.exp(-dt / SPEED_RESPONSE);
    this.pointerSpeed += (this.rawSpeed - this.pointerSpeed) * follow;
    // Raw speed is an impulse from the last event; it decays between events.
    this.rawSpeed *= Math.exp(-dt / SPEED_RESPONSE);
  }

  /** Scroll and other non-pointer activity also wake the flock. */
  markActivity(): void {
    this.idleSeconds = 0;
  }

  /**
   * Ask for motion-sensor access and start steering. Must be called from a
   * click or tap handler. Resolves false when unavailable or denied.
   */
  async enableTilt(): Promise<boolean> {
    if (this.tiltEnabled) return true;
    if (typeof DeviceOrientationEvent === "undefined") return false;

    const api = DeviceOrientationEvent as unknown as OrientationPermissionApi;
    if (typeof api.requestPermission === "function") {
      try {
        if ((await api.requestPermission()) !== "granted") return false;
      } catch {
        return false;
      }
    }

    window.addEventListener("deviceorientation", this.onOrientation, {
      passive: true,
      signal: this.abort.signal,
    });
    this.tiltEnabled = true;
    return true;
  }

  /** Stop steering by tilt; the flock settles back to the touch-only predator. */
  disableTilt(): void {
    if (!this.tiltEnabled) return;
    window.removeEventListener("deviceorientation", this.onOrientation);
    this.tiltEnabled = false;
    this.tilt.x = 0;
    this.tilt.y = 0;
  }

  dispose(): void {
    this.abort.abort();
  }

  private readonly onPointer = (event: PointerEvent): void => {
    const width = window.innerWidth || 1;
    const height = window.innerHeight || 1;
    this.pointerPx.x = event.clientX;
    this.pointerPx.y = event.clientY;
    this.pointer.x = (event.clientX / width) * 2 - 1;
    this.pointer.y = 1 - (event.clientY / height) * 2;

    if (this.hasPrevious && event.timeStamp > 0) {
      const dx = this.pointer.x - this.previous.x;
      const dy = this.pointer.y - this.previous.y;
      // Events arrive at roughly display rate; treat each as one 60 Hz frame.
      this.rawSpeed = Math.max(this.rawSpeed, Math.hypot(dx, dy) * 60);
    }
    this.previous.x = this.pointer.x;
    this.previous.y = this.pointer.y;
    this.hasPrevious = true;

    this.pointerIsTouch = event.pointerType === "touch";
    this.pointerActive = true;
    this.touchReleaseTimer = 0;
    this.markActivity();
  };

  private readonly onPointerUp = (event: PointerEvent): void => {
    if (event.pointerType === "touch") {
      this.touchReleaseTimer = TOUCH_RELEASE_SECONDS;
      this.hasPrevious = false;
    }
  };

  private readonly onLeave = (): void => {
    this.pointerActive = false;
    this.hasPrevious = false;
  };

  private readonly onOrientation = (event: DeviceOrientationEvent): void => {
    if (event.gamma === null || event.beta === null) return;
    this.tilt.x = clampUnit(event.gamma / FULL_TILT_DEGREES);
    this.tilt.y = clampUnit((REST_BETA - event.beta) / FULL_TILT_DEGREES);
  };
}
