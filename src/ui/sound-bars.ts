/**
 * The sound toggle's face: four tiny bars, top right, drawn from the real
 * mix (an analyser on the output, see audio/bands.ts).
 *
 *   off      a flat line
 *   on       sodium bars that move with the four bands of what is playing;
 *            before anything plays they stand at a low resting shape, so
 *            "on" never looks like "off"
 *   reduced  the resting shape, still (no motion)
 *
 * The button keeps one accessible name ("Sound") and reports its state with
 * aria-pressed; a hint ("Sound off  M") shows on hover and keyboard focus.
 * The gate and the page use the same markup in the same place, so the
 * toggle stays put when the gate hands over.
 */
import { BAND_COUNT } from "../audio/bands";

/** Bar height when silent, as a share of the full height. */
const FLAT = 0.14;
/** The "on" resting shape, low to high. */
const REST = [0.42, 0.62, 0.5, 0.34] as const;
/** Per-frame follow toward a louder and a quieter level. */
const RISE = 0.55;
const FALL = 0.16;

export type BandSource = (out: Float32Array) => boolean;

export class SoundBars {
  private readonly button: HTMLButtonElement;
  private readonly bars: HTMLElement[];
  private readonly state: HTMLElement | null;
  private readonly reduced: boolean;
  private readonly levels = new Float32Array(BAND_COUNT);
  private readonly shown = new Float32Array(BAND_COUNT).fill(FLAT);
  private source: BandSource | null = null;
  private on = false;
  private frame = 0;

  constructor(button: HTMLButtonElement, reduced: boolean) {
    this.button = button;
    this.reduced = reduced;
    this.bars = Array.from(button.querySelectorAll<HTMLElement>("[data-sound-bar]"));
    this.state = button.querySelector<HTMLElement>("[data-sound-state]");
    button.setAttribute("aria-label", "Sound");
    button.setAttribute("aria-keyshortcuts", "m");
    document.addEventListener("visibilitychange", this.wake);
    this.draw();
  }

  setOn(on: boolean): void {
    this.on = on;
    this.button.setAttribute("aria-pressed", String(on));
    this.button.classList.toggle("is-on", on);
    if (this.state) this.state.textContent = on ? "on" : "off";
    this.wake();
  }

  /** Where the levels come from; null until something can play. */
  setSource(source: BandSource | null): void {
    this.source = source;
    this.wake();
  }

  dispose(): void {
    window.cancelAnimationFrame(this.frame);
    document.removeEventListener("visibilitychange", this.wake);
  }

  private readonly wake = (): void => {
    if (this.reduced) {
      this.draw();
      return;
    }
    if (!this.frame && !document.hidden) this.frame = window.requestAnimationFrame(this.tick);
  };

  private readonly tick = (): void => {
    this.frame = 0;
    const live = this.on && this.source !== null && this.source(this.levels);
    let settled = true;
    for (let i = 0; i < BAND_COUNT; i++) {
      const rest = this.on ? (REST[i] ?? FLAT) * 0.55 : FLAT;
      const target = live ? Math.max(rest, FLAT + (1 - FLAT) * (this.levels[i] ?? 0)) : this.on ? (REST[i] ?? FLAT) : FLAT;
      const current = this.shown[i] ?? FLAT;
      const next = current + (target - current) * (target > current ? RISE : FALL);
      this.shown[i] = next;
      if (Math.abs(target - next) > 0.004) settled = false;
    }
    this.draw();
    // Keep running while the bars follow the sound or are still settling.
    if ((live || !settled) && !document.hidden) this.frame = window.requestAnimationFrame(this.tick);
  };

  private draw(): void {
    this.bars.forEach((bar, i) => {
      const scale = this.reduced ? (this.on ? (REST[i] ?? FLAT) : FLAT) : (this.shown[i] ?? FLAT);
      bar.style.transform = `scaleY(${scale.toFixed(3)})`;
    });
  }
}
