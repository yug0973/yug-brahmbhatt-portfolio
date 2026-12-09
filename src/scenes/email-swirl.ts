/**
 * The email's swirl, in the end credits.
 *
 *   hover   while the address is hovered or focused, a band of the flock
 *           gathers round it and circles it (formations.ts, Credits)
 *   copy    the band bursts outward and toward the lens, then falls back:
 *           into the swirl while the address is still hovered, into the
 *           murmuration once it is not
 *
 * A tap on a phone has no hover, so a copy first gathers the band, bursts
 * it, and lets it go. The director places the swirl on the address every
 * frame (the address scrolls with the page). Reduced motion: no swirl and
 * no burst; copying still copies.
 */
import { cues } from "../core/cues";
import { gsap } from "../core/motion";
import type { FlockUniforms } from "../flock/uniforms";
import type { FrameState, SlotSpec } from "./director";

/** Seconds for the band to gather, and to let go. */
const GATHER = 0.35;
const RELEASE = 0.6;
/** Presence below which a copy gathers the band before it bursts (a tap, not a hover). */
const GATHERED = 0.6;
/** Margin between the address and the band, CSS pixels (and at least this share of its height). */
const MARGIN_PX = 14;
const MARGIN_SHARE = 0.32;

export class EmailSwirl {
  private readonly element: HTMLElement | null;
  private readonly reduced: boolean;
  private hovered = false;
  /** Held at full while a copy plays out, whatever the pointer does. */
  private held = false;
  private presence = 0;
  private readonly burst = { value: 0 };
  private timeline: gsap.core.Timeline | null = null;

  constructor(element: HTMLElement | null, reduced: boolean) {
    this.element = element;
    this.reduced = reduced;
  }

  /** How far the band has gathered, 0..1. */
  get gathered(): number {
    return this.presence;
  }

  setHover(on: boolean): void {
    this.hovered = on;
  }

  /** The address was copied: burst the band. */
  copied(): void {
    if (this.reduced) return;
    this.timeline?.kill();
    const gatherFirst = this.presence < GATHERED;
    this.held = true;
    const timeline = gsap.timeline({
      onComplete: () => {
        this.held = false;
        this.timeline = null;
      },
    });
    if (gatherFirst) timeline.to({}, { duration: 0.5 });
    timeline
      .call(() => cues.emit("whoosh"))
      .to(this.burst, { value: 1, duration: 0.18, ease: "power2.out" })
      .to(this.burst, { value: 0, duration: 1.9, ease: "sine.inOut" }, "+=0.12");
    this.timeline = timeline;
  }

  /**
   * Every frame, from the end-credits station: place the swirl on the
   * address and write how far it has gathered.
   */
  update(spec: SlotSpec, frame: FrameState, u: FlockUniforms): void {
    const wanted = this.reduced ? 0 : this.hovered || this.held ? 1 : 0;
    const response = wanted > this.presence ? GATHER : RELEASE;
    this.presence += (wanted - this.presence) * (1 - Math.exp(-frame.dt / response));
    if (this.presence < 1e-3) this.presence = 0;
    u.swirl.value = this.presence;
    u.swirlBurst.value = this.burst.value;

    const rect = this.element?.getBoundingClientRect();
    if (!rect || rect.width === 0) return;
    const perPixel = frame.view.width / window.innerWidth;
    const margin = Math.max(MARGIN_PX, rect.height * MARGIN_SHARE);
    const halfLength = rect.width / 2 + margin;
    const radius = rect.height / 2 + margin;
    spec.center.x = ((rect.left + rect.width / 2) / window.innerWidth - 0.5) * frame.view.width;
    spec.center.y = (0.5 - (rect.top + rect.height / 2) / window.innerHeight) * frame.view.height;
    spec.center.z = 0;
    spec.size.x = radius * perPixel;
    spec.size.y = radius * perPixel;
    spec.size.z = radius * perPixel;
    spec.param.x = Math.max(1, halfLength / radius);
  }

  dispose(): void {
    this.timeline?.kill();
  }
}
