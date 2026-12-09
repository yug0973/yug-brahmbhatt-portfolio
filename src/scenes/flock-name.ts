/**
 * The name, written by the flock: the film's one signature moment, and the
 * opening's formation.
 *
 * The heading's own letters are sampled (name-points.ts) into the points
 * formation, so every bird lands on the glyph the page lays out. The cold
 * open writes the name (intro.ts) from a murmuration held over it. After
 * that it is the opening's formation (the director's first station), held
 * in the frame where it was written, like every formation of the film:
 * scrolling on, the line under it fades where it stands, then the name
 * unwrites in the order it was written, its birds rising back into the
 * murmuration over it, which flies on into ORVEXA's orbit. Scrolling back
 * writes it again.
 *
 * While the birds write the name, the heading keeps its place, its text and
 * its role for assistive technology, but its own letters are not drawn
 * (html.has-flock-name, film.css), and the titles queue leaves the name to
 * the birds (Titles.drawNameWithFlock).
 *
 * Every refresh of the scroll film (a resize, a font swap) samples the
 * letters again, where the heading stands at the top of the page.
 */
import { gsap, ScrollTrigger } from "../core/motion";
import type { Stage } from "../core/stage";
import type { Flock } from "../flock/flock";
import { fillNamePoints, loadDisplayFont, sampleHeading } from "../flock/name-points";
import { FormationKind } from "../flock/uniforms";
import { createSpec, type SlotSpec } from "./director";
import type { Titles } from "./titles";

/** On <html> while the birds draw the name. */
const DRAWN = "has-flock-name";
/**
 * Scrolling on from the written name, the role line fades over this share
 * of a screen of scroll, standing where it was (so it never crosses the
 * name), and rises this many pixels as it goes.
 */
const ROLE_FADE = 0.25;
const ROLE_LIFT = 12;
/**
 * The murmuration the name is written from and unwritten into, over the
 * heading: how far above its top (a share of the view's height) and at most
 * how high, how wide (a share of the heading's width) and how thin (a share
 * of the view's height).
 */
const SOURCE = { lift: 0.14, ceiling: 0.38, width: 0.8, height: 0.05 } as const;
/**
 * The name as designed on a 1440 x 900 screen: its height in CSS pixels, and
 * how many birds share each square pixel of it. Smaller, its loops narrow
 * with its letters; denser (a phone packs fewer birds into far less name),
 * each bird is fainter, so the letters keep their counters and do not burn
 * white. DENSITY_EASE < 1 lets a denser name stay a little brighter.
 */
const DESIGN = { height: 328, density: 0.66 } as const;
const DENSITY_EASE = 0.75;
const MIN_LOOP = 0.35;
const MIN_ALPHA = 0.25;

/** A box on the formation plane: centre and half-extents, world units. */
export interface PlaneBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export class FlockName {
  /** The name as a formation: written (param.y) and unwritten (param.x), both in its write order. */
  readonly spec: SlotSpec = createSpec(FormationKind.Points);
  /** The heading's size where its letters were sampled, CSS pixels. */
  private readonly sampledSize = { width: 0, height: 0 };

  private readonly stage: Stage;
  private readonly flock: Flock;
  private readonly titles: Titles;
  private readonly heading: HTMLElement;
  private readonly role: HTMLElement;
  private roleFade: gsap.core.Tween | null = null;
  private sampled = false;
  private readonly abort = new AbortController();

  constructor(stage: Stage, flock: Flock, titles: Titles, heading: HTMLElement, role: HTMLElement) {
    this.stage = stage;
    this.flock = flock;
    this.titles = titles;
    this.heading = heading;
    this.role = role;
    const refresh = (): void => {
      if (this.sampled) this.sample();
    };
    ScrollTrigger.addEventListener("refresh", refresh);
    this.abort.signal.addEventListener("abort", () => ScrollTrigger.removeEventListener("refresh", refresh));
  }

  /**
   * Sample the heading's letters into the points formation, once the display
   * face is in. False if there was nothing to sample (the letters are not
   * laid out): the heading then keeps its own letters.
   */
  async prepare(): Promise<boolean> {
    await loadDisplayFont();
    return this.sample();
  }

  /**
   * The birds draw the name (true): the heading's own letters step aside and
   * the role line fades as the visitor scrolls on. Or (false) the heading
   * draws its own letters again.
   */
  setDrawn(on: boolean): void {
    document.documentElement.classList.toggle(DRAWN, on);
    this.titles.drawNameWithFlock(on);
    if (on && !this.roleFade) {
      this.roleFade = gsap.fromTo(
        this.role,
        { opacity: 1, y: 0 },
        {
          opacity: 0,
          y: () => window.innerHeight * ROLE_FADE - ROLE_LIFT,
          ease: "none",
          scrollTrigger: { start: 0, end: () => window.innerHeight * ROLE_FADE, scrub: true, invalidateOnRefresh: true },
        },
      );
    } else if (!on && this.roleFade) {
      this.roleFade.scrollTrigger?.kill();
      this.roleFade.kill();
      this.roleFade = null;
      gsap.set(this.role, { clearProps: "opacity,transform" });
    }
  }

  /** Where the heading stands at the top of the page, on the formation plane (null while it is not laid out). */
  box(): PlaneBox | null {
    const rect = this.heading.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const view = this.stage.viewSizeAt(0);
    const width = window.innerWidth;
    const height = window.innerHeight;
    const top = rect.top + window.scrollY;
    return {
      x: ((rect.left + rect.width / 2) / width - 0.5) * view.x,
      y: (0.5 - (top + rect.height / 2) / height) * view.y,
      width: (rect.width / 2 / width) * view.x,
      height: (rect.height / 2 / height) * view.y,
    };
  }

  /**
   * How wide each bird's loop, and how bright each bird, against the name as
   * designed (DESIGN), for the birds flying now (the frame governor changes
   * how many).
   */
  scale(): { readonly loop: number; readonly alpha: number } {
    const { width, height } = this.sampledSize;
    if (width <= 0 || height <= 0) return { loop: 1, alpha: 1 };
    const density = this.flock.count / (width * height);
    return {
      loop: Math.min(1, Math.max(MIN_LOOP, height / DESIGN.height)),
      alpha: Math.min(1, Math.max(MIN_ALPHA, (DESIGN.density / density) ** DENSITY_EASE)),
    };
  }

  /** The murmuration over the name, on the formation plane (null while the heading is not laid out). */
  source(): PlaneBox | null {
    const box = this.box();
    if (!box) return null;
    const view = this.stage.viewSizeAt(0);
    return {
      x: box.x,
      y: Math.min(box.y + box.height + SOURCE.lift * view.y, SOURCE.ceiling * view.y),
      width: box.width * SOURCE.width,
      height: SOURCE.height * view.y,
    };
  }

  dispose(): void {
    this.setDrawn(false);
    this.abort.abort();
  }

  /** Sample the letters where they stand at the top of the page, whatever the scroll. */
  private sample(): boolean {
    const view = this.stage.viewSizeAt(0);
    const width = window.innerWidth;
    const height = window.innerHeight;
    const scrolled = window.scrollY;
    const samples = sampleHeading(
      this.titles.nameChars,
      (x, y) => ({ x: (x / width - 0.5) * view.x, y: (0.5 - (y + scrolled) / height) * view.y }),
      view.x / width,
    );
    if (samples.count === 0) return false;
    this.flock.writePoints((data, count) => fillNamePoints(data, count, samples));
    this.sampled = true;

    const rect = this.heading.getBoundingClientRect();
    this.sampledSize.width = rect.width;
    this.sampledSize.height = rect.height;
    return true;
  }
}
