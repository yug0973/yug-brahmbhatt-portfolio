/**
 * Titles through the flock, and never two on screen at once.
 *
 * Every title (the name, the project names, "Also built", the principles,
 * the end-credits line) is split into characters once. A title is either
 * the one on screen or hidden; scrolling picks which:
 *
 *   work scene   the project whose card is up on the pinned master timeline
 *   elsewhere    the title nearest the middle of the viewport, if it is in
 *                the central band of the screen
 *
 * Changing title is a queue, not a crossfade: the old title dissolves
 * (each character bursts into text dust and blurs away, fast), and only
 * when it has gone does the new one condense (dust falls into each
 * character's box as the character sharpens out of a blur). That ordering
 * is what removes the ghosting where two headlines overlapped mid-scroll.
 *
 * The name takes its turn in the queue like any title, but while the flock
 * writes it (flock-name.ts) its letters are not drawn: it comes and goes at
 * once, with no dust, and the birds do the writing and the unwriting.
 *
 * Reduced motion never builds this: titles stay plain, static text.
 */
import { gsap, SplitText } from "../core/motion";
import { useElementFont } from "../flock/name-points";
import type { TextDust } from "../flock/text-dust";

const SELECTOR = ".open__name, .project__title, .also__title, .principle__text, .contact__title";
/** Work timeline window (per project, 0..1) in which its title is up. */
const PROJECT_FROM = 0.25;
const PROJECT_TO = 0.86;
/** The central band a title must reach into to be chosen (fractions of the viewport). */
const BAND_TOP = 0.12;
const BAND_BOTTOM = 0.88;
/** Total stagger budgets, seconds. */
const ENTER_SPREAD = 0.55;
const LEAVE_SPREAD = 0.22;

type State = "hidden" | "entering" | "shown" | "leaving";

interface Title {
  readonly element: HTMLElement;
  readonly split: SplitText;
  readonly chars: HTMLElement[];
  readonly project: number;
  state: State;
  timeline: gsap.core.Timeline | null;
}

export interface TitlesOptions {
  readonly dust: TextDust;
  /** The pinned work timeline (one unit per project). */
  readonly master: gsap.core.Timeline | null;
}

/**
 * Splitting a title into one box per letter drops the face's kerning (the
 * browser kerns only inside a run of text). Put each pair's kerning back as
 * the first letter's trailing margin, in its own ems so it scales with the
 * fitted size: kern = width(pair) − width(first) − width(second).
 */
function restoreKerning(chars: readonly HTMLElement[]): void {
  const context = document.createElement("canvas").getContext("2d");
  if (!context) return;
  for (let i = 0; i < chars.length - 1; i++) {
    const first = chars[i];
    const second = chars[i + 1];
    // Letters of one word only: a line break or a space ends the pair.
    if (!first || !second || first.parentElement !== second.parentElement) continue;
    const a = useElementFont(context, first);
    const b = useElementFont(context, second);
    const kern = context.measureText(a + b).width - context.measureText(a).width - context.measureText(b).width;
    const size = Number.parseFloat(getComputedStyle(first).fontSize);
    if (size > 0 && Math.abs(kern) > 0.05) first.style.marginInlineEnd = `${(kern / size).toFixed(4)}em`;
  }
}

function sparksFor(rect: DOMRect): number {
  return Math.round(Math.min(40, Math.max(6, (rect.width * rect.height) / 90)));
}

export class Titles {
  private readonly titles: Title[];
  private readonly dust: TextDust;
  private readonly master: gsap.core.Timeline | null;
  private readonly projectCount: number;
  private shown: Title | null = null;
  private active = false;
  /** The name, while the flock draws it (drawNameWithFlock). */
  private flockDrawn: Title | null = null;

  constructor({ dust, master }: TitlesOptions) {
    this.dust = dust;
    this.master = master;
    const projects = Array.from(document.querySelectorAll<HTMLElement>(".project"));
    this.projectCount = projects.length;

    this.titles = Array.from(document.querySelectorAll<HTMLElement>(SELECTOR)).map((element) => {
      const split = SplitText.create(element, { type: "words,chars", wordsClass: "title-word", charsClass: "title-char" });
      restoreKerning(split.chars as HTMLElement[]);
      const project = projects.findIndex((card) => card.contains(element));
      return { element, split, chars: split.chars as HTMLElement[], project, state: "hidden", timeline: null };
    });
    // The name is handed over by the cold open; everything else waits hidden.
    for (const title of this.titles) {
      if (title.element.classList.contains("open__name")) continue;
      gsap.set(title.chars, { autoAlpha: 0 });
    }
  }

  /** The name's characters, for sampling the flock's name formation. */
  get nameChars(): HTMLElement[] {
    return this.titles.find((title) => title.element.classList.contains("open__name"))?.chars ?? [];
  }

  /**
   * How far a title's letters have come in (0..1, the mean of their
   * opacities) and whether they are on their way out: a sky title
   * (sky-titles.ts) follows its heading's reveal. Null for an element that
   * is not a title.
   */
  revealOf(element: HTMLElement): { readonly progress: number; readonly leaving: boolean } | null {
    const title = this.titles.find((candidate) => candidate.element === element);
    if (!title || title.chars.length === 0) return null;
    let sum = 0;
    for (const char of title.chars) sum += Number(gsap.getProperty(char, "autoAlpha")) || 0;
    return { progress: sum / title.chars.length, leaving: title.state === "leaving" };
  }

  /** The flock draws the name from now on (true), or its own letters do again (false). */
  drawNameWithFlock(on: boolean): void {
    this.flockDrawn = on ? (this.titles.find((title) => title.element.classList.contains("open__name")) ?? null) : null;
  }

  /** The cold open has put the name on screen: it is the current title. */
  holdName(): void {
    const name = this.titles.find((title) => title.element.classList.contains("open__name"));
    if (!name) return;
    name.state = "shown";
    this.shown = name;
  }

  /** Start following the scroll (after the cold open). */
  start(): void {
    this.active = true;
    this.update();
  }

  /** Stop following the scroll (Replay intro: the cold open takes over again). */
  stop(): void {
    this.active = false;
  }

  /**
   * Back to the state before the cold open: every title hidden except the
   * name, whose characters stay visible for the intro to fade the heading in.
   */
  reset(): void {
    for (const title of this.titles) {
      title.timeline?.kill();
      title.timeline = null;
      title.state = "hidden";
      const isName = title.element.classList.contains("open__name");
      gsap.set(title.chars, { autoAlpha: isName ? 1 : 0, clearProps: "filter,scale,xPercent,yPercent" });
    }
    this.shown = null;
  }

  /** Every frame. */
  update(): void {
    if (!this.active) return;
    const wanted = this.choose();
    const current = this.shown;
    if (wanted === current) {
      // Scrolled back to a title that was on its way out: bring it back.
      if (current && current.state === "leaving") this.enter(current);
      return;
    }
    if (current && (current.state === "shown" || current.state === "entering")) {
      this.leave(current);
      return;
    }
    if (current && current.state === "leaving") return; // wait for it to go
    this.shown = wanted;
    if (wanted) this.enter(wanted);
  }

  dispose(): void {
    for (const title of this.titles) {
      title.timeline?.kill();
      title.split.revert();
    }
  }

  private choose(): Title | null {
    const trigger = this.master?.scrollTrigger;
    if (trigger?.isActive && this.projectCount > 0) {
      const position = trigger.progress * this.projectCount;
      const index = Math.min(this.projectCount - 1, Math.floor(position));
      const local = position - index;
      if (local < PROJECT_FROM || local >= PROJECT_TO) return null;
      return this.titles.find((title) => title.project === index) ?? null;
    }

    const height = window.innerHeight;
    let best: Title | null = null;
    let bestDistance = Infinity;
    for (const title of this.titles) {
      if (title.project >= 0) continue;
      const rect = title.element.getBoundingClientRect();
      if (rect.bottom < height * BAND_TOP || rect.top > height * BAND_BOTTOM) continue;
      const distance = Math.abs(rect.top + rect.height / 2 - height / 2);
      if (distance < bestDistance) {
        best = title;
        bestDistance = distance;
      }
    }
    return best;
  }

  private enter(title: Title): void {
    title.timeline?.kill();
    if (title === this.flockDrawn) {
      title.timeline = null;
      title.state = "shown";
      gsap.set(title.chars, { autoAlpha: 1 });
      return;
    }
    title.state = "entering";
    const stagger = Math.min(0.04, ENTER_SPREAD / Math.max(1, title.chars.length));
    const timeline = gsap.timeline({
      onComplete: () => {
        title.state = "shown";
        title.timeline = null;
      },
    });
    title.chars.forEach((char, index) => {
      const at = index * stagger;
      timeline.call(() => {
        const rect = char.getBoundingClientRect();
        this.dust.emit(rect, "condense", sparksFor(rect));
      }, [], at);
      timeline.fromTo(
        char,
        { autoAlpha: 0, filter: "blur(10px)", scale: 1.2, xPercent: (index % 2 ? 1 : -1) * 18 },
        { autoAlpha: 1, filter: "blur(0px)", scale: 1, xPercent: 0, duration: 0.75, ease: "expo.out", clearProps: "filter,scale,xPercent" },
        at + 0.22,
      );
    });
    title.timeline = timeline;
  }

  private leave(title: Title): void {
    title.timeline?.kill();
    if (title === this.flockDrawn) {
      title.timeline = null;
      title.state = "hidden";
      gsap.set(title.chars, { autoAlpha: 0 });
      if (this.shown === title) this.shown = null;
      this.update();
      return;
    }
    title.state = "leaving";
    const visible = title.chars.filter((char) => Number(gsap.getProperty(char, "autoAlpha")) > 0.05);
    const stagger = Math.min(0.02, LEAVE_SPREAD / Math.max(1, visible.length));
    const timeline = gsap.timeline({
      onComplete: () => {
        title.state = "hidden";
        title.timeline = null;
        if (this.shown === title) this.shown = null;
        this.update();
      },
    });
    visible.forEach((char, index) => {
      const at = index * stagger;
      timeline.call(() => {
        const rect = char.getBoundingClientRect();
        this.dust.emit(rect, "dissolve", sparksFor(rect));
      }, [], at);
      timeline.to(char, { autoAlpha: 0, filter: "blur(8px)", yPercent: -12, duration: 0.32, ease: "power2.in" }, at);
    });
    timeline.set(title.chars, { autoAlpha: 0, clearProps: "filter,yPercent" });
    title.timeline = timeline;
  }
}
