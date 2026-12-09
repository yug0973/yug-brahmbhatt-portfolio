/**
 * The sound controls, in the main chunk. The engine itself (Tone.js,
 * Howler, the synthesised effects) is a separate chunk loaded only once the
 * visitor has asked for sound: at the gate, with the toggle, or with M.
 *
 *   toggle   four bars, top right, moving with the mix (ui/sound-bars.ts);
 *            M does the same
 *   ui       a tick on hover and keyboard focus, a thud on click
 *
 * A visitor who entered quietly and turns sound on later gets a fresh
 * AudioContext created inside that click or key press, which is the user
 * gesture browsers require.
 */
import { writeSoundChoice } from "../core/prefs";
import type { AudioEngine } from "../audio/engine";
import { SoundBars } from "./sound-bars";
import { toast } from "./toast";

/** Minimum gap between hover ticks, ms. */
const TICK_GAP = 70;
const INTERACTIVE = "a[href], button:not([disabled]), [role='button']";

export interface SoundController {
  /** Resolves once the engine is playing (or immediately when quiet). */
  readonly ready: Promise<void>;
  /** The live engine, once loaded. */
  readonly engine: AudioEngine | null;
}

export interface SoundOptions {
  readonly toggle: HTMLButtonElement;
  /** The context the gate click unlocked; null when the visitor entered quietly. */
  readonly context: AudioContext | null;
  /** The cold open will play: swell the score in from silence. */
  readonly swell: boolean;
  /** Reduced motion: the bars show on or off, still. */
  readonly reduced: boolean;
}

function createContext(): AudioContext | null {
  const Ctor =
    window.AudioContext ??
    (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    const context = new Ctor({ latencyHint: "playback" });
    void context.resume().catch(() => undefined);
    return context;
  } catch {
    return null;
  }
}

function isTyping(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || target.matches("input, textarea, select"))
  );
}

export function initSound({ toggle, context, swell, reduced }: SoundOptions): SoundController {
  let engine: AudioEngine | null = null;
  let loading: Promise<AudioEngine | null> | null = null;
  let on = context !== null;
  let lastTick = 0;

  const bars = new SoundBars(toggle, reduced);
  const render = (): void => bars.setOn(on);

  const load = (audioContext: AudioContext, swellIn: boolean): Promise<AudioEngine | null> => {
    loading ??= import("../audio/engine")
      .then(({ AudioEngine }) => AudioEngine.create(audioContext, { muted: !on }))
      .then((created) => {
        engine = created;
        created.begin(swellIn);
        bars.setSource((out) => created.readBands(out));
        return created;
      })
      .catch((error: unknown) => {
        console.warn("Portfolio: sound unavailable.", error);
        on = false;
        render();
        toggle.hidden = true;
        return null;
      });
    return loading;
  };

  // Must run synchronously inside the gesture when no context exists yet.
  const setOn = (next: boolean): void => {
    if (next === on) return;
    on = next;
    writeSoundChoice(on ? "sound" : "quiet");
    render();
    toast(on ? "Sound on" : "Sound off. Press M to turn it back on", "corner");
    if (engine) {
      engine.setMuted(!on);
    } else if (on && !loading) {
      const fresh = createContext();
      if (!fresh) {
        on = false;
        render();
        return;
      }
      void load(fresh, false);
    }
  };

  toggle.hidden = false;
  render();
  toggle.addEventListener("click", () => setOn(!on));

  window.addEventListener("keydown", (event) => {
    if (event.key.toLowerCase() !== "m" || event.repeat) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (isTyping(event.target)) return;
    setOn(!on);
  });

  // Interface sounds. Pointer hover only on devices that really hover.
  const hover = window.matchMedia("(hover: hover) and (pointer: fine)");
  const tick = (): void => {
    const now = performance.now();
    if (!engine || !on || now - lastTick < TICK_GAP) return;
    lastTick = now;
    engine.play("tick");
  };
  document.addEventListener("pointerover", (event) => {
    if (!hover.matches || !(event.target instanceof Element)) return;
    const target = event.target.closest(INTERACTIVE);
    if (!target) return;
    // Only on entering the control, not when moving between its children.
    if (event.relatedTarget instanceof Node && target.contains(event.relatedTarget)) return;
    tick();
  });
  document.addEventListener("focusin", (event) => {
    if (event.target instanceof Element && event.target.matches(":focus-visible")) tick();
  });
  document.addEventListener("click", (event) => {
    if (!engine || !on || !(event.target instanceof Element)) return;
    if (event.target.closest(INTERACTIVE) && event.target.closest("#sound-toggle") === null) engine.play("thud");
  });

  const ready = context ? load(context, swell).then(() => undefined) : Promise.resolve();

  return {
    ready,
    get engine() {
      return engine;
    },
  };
}
