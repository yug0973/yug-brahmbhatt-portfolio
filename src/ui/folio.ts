/**
 * The folio: where the film is, in the corner.
 *
 * It stands in for the scrollbar the film hides (film.css), top right: the
 * number of the scene on screen in the display face, out of the film's
 * scenes, with the scene's name in the small print. A hairline under them
 * fills with sodium as the visitor scrolls through the scene, from nothing
 * where the scene is first held to its full length where the next one is;
 * then the next scene's number fades in over an empty line.
 *
 * A picture of the scroll, not a control: hidden from assistive technology,
 * and the pointer passes through it. Film only; everywhere else the native
 * scrollbar shows.
 */
import type { SceneId } from "../core/cues";

export interface FolioMark {
  readonly scene: SceneId;
  /** Scroll position, in pixels, where the scene is first held. */
  readonly at: number;
}

/** The name each scene goes by in the small print: its heading on the page. */
const NAMES: Readonly<Record<SceneId, string>> = {
  open: "Yug Brahmbhatt",
  orvexa: "ORVEXA",
  interviewai: "InterviewAI Pro",
  analytics: "Analytics Engine",
  mentor: "AI Mentor",
  also: "Also built",
  principles: "How I work",
  contact: "Contact",
};

/** Smallest change of the line worth a style write (of its length, 0..1). */
const STEP = 0.004;

export interface FolioOptions {
  readonly root: HTMLElement;
  /** The scene starts, re-read on every refresh. */
  readonly marks: () => readonly FolioMark[];
  readonly scrollY: () => number;
}

const pad = (value: number): string => String(value).padStart(2, "0");

export class Folio {
  private readonly root: HTMLElement;
  private readonly number: HTMLElement;
  private readonly name: HTMLElement;
  private readonly total: HTMLElement;
  private readonly mark: HTMLElement;
  private readonly marks: () => readonly FolioMark[];
  private readonly scrollY: () => number;
  private starts: FolioMark[] = [];
  private max = 1;
  private index = -1;
  private drawn = -1;

  constructor({ root, marks, scrollY }: FolioOptions) {
    const number = root.querySelector<HTMLElement>("[data-folio-number]");
    const name = root.querySelector<HTMLElement>("[data-folio-name]");
    const total = root.querySelector<HTMLElement>("[data-folio-total]");
    const mark = root.querySelector<HTMLElement>("[data-folio-mark]");
    if (!number || !name || !total || !mark) throw new Error("Portfolio: the folio is missing a part.");
    this.root = root;
    this.number = number;
    this.name = name;
    this.total = total;
    this.mark = mark;
    this.marks = marks;
    this.scrollY = scrollY;
    root.hidden = false;
    this.refresh();
  }

  /** Fade in (the cold open has handed over). */
  show(): void {
    this.root.classList.add("is-shown");
  }

  /** Fade out (Replay intro plays the cold open again). */
  hide(): void {
    this.root.classList.remove("is-shown");
  }

  /** Re-measure (layout changed: ScrollTrigger refreshed). */
  refresh(): void {
    this.starts = [...this.marks()].sort((a, b) => a.at - b.at);
    this.max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    this.total.textContent = `/${pad(this.starts.length)}`;
    this.index = -1;
    this.drawn = -1;
    this.update();
  }

  /** Every frame. Writes only when the number or the line visibly moves. */
  update(): void {
    const count = this.starts.length;
    if (count === 0) return;
    const y = this.scrollY();
    let index = 0;
    while (index + 1 < count && y >= (this.starts[index + 1]?.at ?? Infinity)) index++;

    const from = this.starts[index]?.at ?? 0;
    const to = index + 1 < count ? (this.starts[index + 1]?.at ?? this.max) : this.max;
    const through = to > from ? Math.min(1, Math.max(0, (y - from) / (to - from))) : 1;

    if (index !== this.index) {
      const turning = this.index >= 0;
      this.index = index;
      const scene = this.starts[index]?.scene;
      this.number.textContent = pad(index + 1);
      this.name.textContent = scene ? NAMES[scene] : "";
      if (turning) this.turn();
    }
    if (Math.abs(through - this.drawn) >= STEP || (through === 1 && this.drawn !== 1)) {
      this.drawn = through;
      this.mark.style.transform = `scaleX(${through.toFixed(3)})`;
    }
  }

  /** The next scene's number fades in (a CSS animation, restarted). */
  private turn(): void {
    this.root.classList.remove("is-turning");
    void this.root.offsetWidth;
    this.root.classList.add("is-turning");
  }
}
