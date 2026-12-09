/**
 * The sodium-ring cursor.
 *
 *   open sky   a small ring with a centre dot; the flock scatters from it
 *              (the predator, flock/behaviour.ts)
 *   link       the ring opens out and the dot goes; over a link or button
 *              it pulls birds into an orbit round it instead (the address
 *              in the end credits has its own swirl, so it only opens out)
 *   pressed    the ring tightens
 *   text input the native cursor comes back and the ring hides
 *
 * The ring sits exactly on the pointer (no lag: it is the cursor). Only on
 * devices that really hover with a fine pointer, and only in the film (not
 * in the reduced-motion or document versions); a touch on a hybrid device
 * hides it until the mouse moves again.
 */

const INTERACTIVE = "a[href], button:not([disabled]), [role='button'], label, summary";
const NATIVE = "input, textarea, select, [contenteditable]:not([contenteditable='false'])";
/** The address has its own swirl of birds: it does not pull. */
const OWN_BIRDS = ".contact__address";

export interface CursorOptions {
  /** The cursor is over a link (true) or not: the flock pulls birds in instead of scattering them. */
  readonly onPull: (on: boolean) => void;
}

export class RingCursor {
  private readonly root: HTMLElement;
  private readonly onPull: (on: boolean) => void;
  private readonly abort = new AbortController();
  private pulling = false;
  private x = -100;
  private y = -100;

  /** Null where the device has no fine hovering pointer. */
  static create(options: CursorOptions): RingCursor | null {
    if (!window.matchMedia("(hover: hover) and (pointer: fine)").matches) return null;
    return new RingCursor(options);
  }

  private constructor({ onPull }: CursorOptions) {
    this.onPull = onPull;
    this.root = document.createElement("div");
    this.root.className = "cursor is-away";
    this.root.setAttribute("aria-hidden", "true");
    this.root.innerHTML = '<span class="cursor__ring"></span><span class="cursor__dot"></span>';
    document.body.append(this.root);
    document.documentElement.classList.add("has-ring-cursor");

    const { signal } = this.abort;
    const options = { passive: true, signal } as const;
    window.addEventListener("pointermove", this.move, options);
    window.addEventListener("pointerdown", this.press, options);
    window.addEventListener("pointerup", this.release, options);
    window.addEventListener("pointercancel", this.release, options);
    document.addEventListener("pointerover", this.over, options);
    document.documentElement.addEventListener("pointerleave", this.away, options);
    window.addEventListener("blur", this.away, options);
    // Scrolling moves the page under a still pointer: re-read what is under it.
    window.addEventListener("scroll", this.rehover, options);
  }

  dispose(): void {
    this.abort.abort();
    this.setPull(false);
    this.root.remove();
    document.documentElement.classList.remove("has-ring-cursor");
  }

  private readonly move = (event: PointerEvent): void => {
    if (event.pointerType === "touch") {
      this.root.classList.add("is-away");
      this.setPull(false);
      return;
    }
    this.x = event.clientX;
    this.y = event.clientY;
    this.root.style.transform = `translate3d(${this.x}px, ${this.y}px, 0)`;
    this.root.classList.remove("is-away");
  };

  private readonly press = (event: PointerEvent): void => {
    if (event.pointerType !== "touch") this.root.classList.add("is-down");
  };

  private readonly release = (): void => {
    this.root.classList.remove("is-down");
  };

  private readonly away = (): void => {
    this.root.classList.add("is-away");
    this.setPull(false);
  };

  private readonly over = (event: PointerEvent): void => {
    if (event.pointerType === "touch") return;
    this.read(event.target instanceof Element ? event.target : null);
  };

  private readonly rehover = (): void => {
    if (this.root.classList.contains("is-away")) return;
    this.read(document.elementFromPoint(this.x, this.y));
  };

  private read(target: Element | null): void {
    const native = target?.closest(NATIVE) ?? null;
    const link = native ? null : (target?.closest(INTERACTIVE) ?? null);
    this.root.classList.toggle("is-native", native !== null);
    this.root.classList.toggle("is-link", link !== null);
    this.setPull(link !== null && !link.matches(OWN_BIRDS));
  }

  private setPull(on: boolean): void {
    if (on === this.pulling) return;
    this.pulling = on;
    this.onPull(on);
  }
}
