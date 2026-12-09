/**
 * Motion core: GSAP plugins, the house ease, and Lenis smooth scroll driven
 * by gsap.ticker so ScrollTrigger, Lenis and every tween share one clock.
 *
 * Reduced motion: Lenis is not created. Native scroll stays 1:1 and
 * ScrollTrigger reads it directly.
 */
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { SplitText } from "gsap/SplitText";
import { CustomEase } from "gsap/CustomEase";
import Lenis from "lenis";

gsap.registerPlugin(ScrollTrigger, SplitText, CustomEase);

/** The one ease of the site: slow, settled, never bouncy. */
export const DUSK_EASE_NAME = "dusk";
export const DUSK = CustomEase.create(DUSK_EASE_NAME, "0.22,1,0.36,1");

gsap.defaults({ ease: DUSK, duration: 1.2 });

/** Lenis reports px per frame; this many px/frame counts as full wind. */
const FULL_WIND_PX_PER_FRAME = 48;
/** Seconds for the smoothed wind value to follow the raw velocity. */
const WIND_RESPONSE = 0.18;

export type TickHandler = (time: number, deltaSeconds: number) => void;

export interface ScrollToOptions {
  readonly immediate?: boolean;
  readonly duration?: number;
  readonly offset?: number;
}

export class Motion {
  private lenis: Lenis | null = null;
  private readonly handlers = new Set<TickHandler>();
  private lastNativeY = 0;
  private rawVelocity = 0;
  private smoothedWind = 0;
  private locked = false;
  private started = false;

  constructor(private readonly reducedMotion: boolean) {}

  /** Signed scroll velocity in [-1, 1], smoothed. Positive = scrolling down. */
  get wind(): number {
    return this.smoothedWind;
  }

  /** Unsigned wind in [0, 1]. Drives the low-pass filter and aberration. */
  get windStrength(): number {
    return Math.abs(this.smoothedWind);
  }

  get scrollY(): number {
    return this.lenis ? this.lenis.animatedScroll : window.scrollY;
  }

  start(): void {
    if (this.started) return;
    this.started = true;

    if (!this.reducedMotion) {
      this.lenis = new Lenis({
        autoRaf: false,
        lerp: 0.085,
        wheelMultiplier: 0.9,
        touchMultiplier: 1.4,
        smoothWheel: true,
        syncTouch: false,
        anchors: true,
      });
      this.lenis.on("scroll", ScrollTrigger.update);
      if (this.locked) this.lenis.stop();
    }

    this.lastNativeY = window.scrollY;
    gsap.ticker.lagSmoothing(0);
    gsap.ticker.add(this.tick);
  }

  /** Freeze scrolling (gate, cold open). */
  lock(): void {
    this.locked = true;
    document.documentElement.classList.add("is-scroll-locked");
    this.lenis?.stop();
  }

  unlock(): void {
    this.locked = false;
    document.documentElement.classList.remove("is-scroll-locked");
    this.lenis?.start();
    // The scrollbar may come back and change the layout width.
    ScrollTrigger.refresh();
  }

  scrollTo(target: number | string | HTMLElement, options: ScrollToOptions = {}): void {
    const immediate = options.immediate ?? this.reducedMotion;
    if (this.lenis) {
      this.lenis.scrollTo(target, {
        immediate,
        duration: options.duration ?? 1.6,
        offset: options.offset ?? 0,
        easing: (t: number) => DUSK(t),
        force: true,
      });
      return;
    }
    let top: number;
    if (typeof target === "number") {
      top = target;
    } else {
      const element =
        typeof target === "string" ? document.querySelector<HTMLElement>(target) : target;
      if (!element) return;
      top = element.getBoundingClientRect().top + window.scrollY;
    }
    window.scrollTo({ top: top + (options.offset ?? 0), behavior: immediate ? "auto" : "smooth" });
  }

  onTick(handler: TickHandler): () => void {
    this.handlers.add(handler);
    return () => this.handlers.delete(handler);
  }

  destroy(): void {
    gsap.ticker.remove(this.tick);
    this.handlers.clear();
    this.lenis?.destroy();
    this.lenis = null;
    this.started = false;
  }

  private readonly tick = (time: number, deltaMs: number): void => {
    const dt = Math.min(deltaMs / 1000, 0.1);

    if (this.lenis) {
      this.lenis.raf(time * 1000);
      this.rawVelocity = this.lenis.velocity / FULL_WIND_PX_PER_FRAME;
    } else {
      const y = window.scrollY;
      const pxPerFrame = dt > 0 ? ((y - this.lastNativeY) / dt) * (1 / 60) : 0;
      this.lastNativeY = y;
      this.rawVelocity = pxPerFrame / FULL_WIND_PX_PER_FRAME;
    }

    const target = gsap.utils.clamp(-1, 1, this.rawVelocity);
    const follow = 1 - Math.exp(-dt / WIND_RESPONSE);
    this.smoothedWind += (target - this.smoothedWind) * follow;
    if (Math.abs(this.smoothedWind) < 1e-4) this.smoothedWind = 0;

    for (const handler of this.handlers) handler(time, dt);
  };
}

export { gsap, ScrollTrigger, SplitText };
