/**
 * "Also built": the row being read gets a rule, and nothing else.
 *
 * The underline's share of the flock (about 9.5k birds at 240k) draws a
 * line along the foot of the row that is hovered or focused, over the
 * hairline that parts it from the next, left to right, and draws it back
 * when the row is left. Moving to the other row, the line glides there.
 * With no row chosen (and on touch screens) there is no rule: the list
 * reads on its own while the flock waits high in the sky.
 *
 * Reduced motion: no rule (the hairline between the rows already parts them).
 */
import type { FrameState, SlotSpec } from "./director";

/** Seconds for the line to glide to another row, and to draw or undraw. */
const FOLLOW = 0.22;
const DRAW = 0.32;
/** Line thickness, as a share of the view height. */
const THICKNESS = 0.005;

export class AlsoRule {
  /** 0..1 how much of the line is drawn. */
  private drawn = 0;
  private drawTarget = 0;
  /** The line, in viewport CSS pixels. */
  private readonly line = { left: 0, right: 0, y: 0 };
  private placed = false;
  private hovered: HTMLElement | null = null;
  private focused: HTMLElement | null = null;
  /** The row the line stands at the foot of: the last one chosen, kept while it undraws. */
  private anchor: HTMLElement | null = null;
  private readonly abort = new AbortController();

  constructor(reduced: boolean) {
    if (reduced) return;
    const { signal } = this.abort;
    const hover = window.matchMedia("(hover: hover) and (pointer: fine)");

    for (const link of document.querySelectorAll<HTMLElement>(".index__link")) {
      link.addEventListener(
        "pointerenter",
        () => {
          if (!hover.matches) return;
          this.hovered = link;
          this.show(link);
        },
        { signal },
      );
      link.addEventListener(
        "pointerleave",
        () => {
          if (this.hovered === link) this.hovered = null;
          this.settle();
        },
        { signal },
      );
      link.addEventListener(
        "focus",
        () => {
          if (!link.matches(":focus-visible")) return;
          this.focused = link;
          this.show(link);
        },
        { signal },
      );
      link.addEventListener(
        "blur",
        () => {
          if (this.focused === link) this.focused = null;
          this.settle();
        },
        { signal },
      );
    }
  }

  /** How much of the rule is drawn (0..1): the predator yields while it shows. */
  get presence(): number {
    return this.drawn;
  }

  update(frame: FrameState): void {
    if (this.anchor) {
      const box = this.anchor.getBoundingClientRect();
      if (box.width > 0) {
        const y = box.bottom;
        if (!this.placed || this.drawn < 0.02) {
          // Draw where it stands; glide only between rows.
          this.line.left = box.left;
          this.line.right = box.right;
          this.line.y = y;
          this.placed = true;
        }
        const follow = 1 - Math.exp(-frame.dt / FOLLOW);
        this.line.left += (box.left - this.line.left) * follow;
        this.line.right += (box.right - this.line.right) * follow;
        this.line.y += (y - this.line.y) * follow;
      }
    }
    this.drawn += (this.drawTarget - this.drawn) * (1 - Math.exp(-frame.dt / DRAW));
  }

  /** The rule as an underline formation, drawn only while the list is the scene on screen. */
  writeSpec(spec: SlotSpec, frame: FrameState, share: number): void {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const { width, height } = frame.view;
    const left = (this.line.left / vw - 0.5) * width;
    const right = (this.line.right / vw - 0.5) * width;
    spec.center.x = left;
    spec.center.y = (0.5 - this.line.y / vh) * height;
    spec.center.z = 0;
    spec.size.x = Math.max(0, right - left);
    spec.size.y = height * THICKNESS;
    spec.size.z = 1;
    spec.param.x = this.placed ? this.drawn * smoothstepShare(share) : 0;
  }

  dispose(): void {
    this.abort.abort();
  }

  private show(row: HTMLElement): void {
    this.anchor = row;
    this.drawTarget = 1;
  }

  /** Whichever row is still hovered or focused keeps the rule; with neither, it undraws. */
  private settle(): void {
    const keep = this.hovered ?? this.focused;
    if (keep) this.show(keep);
    else this.drawTarget = 0;
  }
}

function smoothstepShare(share: number): number {
  const t = Math.min(1, Math.max(0, (share - 0.5) / 0.5));
  return t * t * (3 - 2 * t);
}
