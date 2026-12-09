/**
 * The film hides the native scrollbar (film.css); this thin line on the
 * right edge stands in for it. A hairline track, a sodium fill for how far
 * the visitor has come, and a tick where each scene arrives (the first hold
 * of each of the director's scenes), lit once passed.
 *
 * It is a picture of the scroll, not a control: hidden from assistive
 * technology, and the pointer passes through it.
 */

export interface SceneMark {
  readonly scene: string;
  /** Scroll position, in pixels, where the scene is held. */
  readonly at: number;
}

export interface ProgressOptions {
  readonly root: HTMLElement;
  /** The scene starts, re-read on every refresh. */
  readonly marks: () => readonly SceneMark[];
  readonly scrollY: () => number;
}

export class ProgressLine {
  private readonly root: HTMLElement;
  private readonly fill: HTMLElement;
  private readonly marks: () => readonly SceneMark[];
  private readonly scrollY: () => number;
  private ticks: Array<{ readonly element: HTMLElement; readonly at: number }> = [];
  private max = 1;
  private shown = -1;

  constructor({ root, marks, scrollY }: ProgressOptions) {
    this.root = root;
    this.marks = marks;
    this.scrollY = scrollY;
    const fill = root.querySelector<HTMLElement>(".progress__fill");
    if (!fill) throw new Error("Portfolio: the progress line has no fill.");
    this.fill = fill;
    root.hidden = false;
    this.refresh();
  }

  /** Re-measure (layout changed: ScrollTrigger refreshed). */
  refresh(): void {
    this.max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    for (const tick of this.ticks) tick.element.remove();
    this.ticks = this.marks().map(({ scene, at }) => {
      const element = document.createElement("span");
      element.className = "progress__tick";
      element.dataset.scene = scene;
      element.style.top = `${((Math.min(this.max, Math.max(0, at)) / this.max) * 100).toFixed(3)}%`;
      this.root.append(element);
      return { element, at };
    });
    this.shown = -1;
    this.update();
  }

  /** Every frame. Writes only when the line has visibly moved. */
  update(): void {
    const y = this.scrollY();
    const progress = Math.min(1, Math.max(0, y / this.max));
    if (Math.abs(progress - this.shown) < 0.0005) return;
    this.shown = progress;
    this.fill.style.transform = `scaleY(${progress.toFixed(4)})`;
    for (const tick of this.ticks) tick.element.classList.toggle("is-passed", y + 2 >= tick.at);
  }
}
