/**
 * The opening hold gate.
 *
 * A full-screen sky with a few hundred birds circling the cursor and one
 * line: "Press and hold to begin". Holding (pointer anywhere on the gate,
 * or Space / Enter) for 1.6 s closes the birds into a progress ring while a
 * sub riser builds; letting go early relaxes the ring. While the renderer
 * and shaders are still loading, the ring's hairline track shows how far
 * loading has got, and the hold cannot finish before it is complete.
 *
 * The first press is also the user gesture that unlocks audio: the
 * AudioContext is created and resumed synchronously inside that event
 * (Safari and Chrome honour it only there). Sound is on by default on this
 * screen; the toggle (top right, four bars that move with the riser, or M)
 * turns it off before entry. With SOUND off (core/features.ts) the gate is
 * silent: no context, no riser, no toggle, and M does nothing.
 *
 * Screen readers get a "Skip intro" button first in the dialog; a click on
 * the hold control that did not come from a held pointer or key (assistive
 * technology's activation) also completes the gate at once.
 *
 * This module owns only the DOM, the hold and the gate's sound. The birds
 * read `progress` and the ring geometry every frame (scenes/gate-flock.ts).
 */
import { GateSound } from "../audio/gate-sound";
import { SOUND } from "../core/features";
import { readSoundChoice, writeSoundChoice, type SoundChoice } from "../core/prefs";
import { SoundBars } from "./sound-bars";

export interface GateEntry {
  readonly choice: SoundChoice;
  /** The AudioContext the hold unlocked; null when sound is off. */
  readonly audioContext: AudioContext | null;
  /** Completed with "Skip intro" (or assistive activation): skip the cold open too. */
  readonly skipped: boolean;
}

export interface GateOptions {
  readonly root: HTMLElement;
  /** Elements made inert while the gate is open. */
  readonly behind: readonly HTMLElement[];
  readonly reducedMotion: boolean;
}

export interface Gate {
  /** Resolves the moment the hold completes (the impact). */
  readonly done: Promise<GateEntry>;
  /** 0..1 hold progress, already relaxed when released. */
  readonly progress: number;
  readonly holding: boolean;
  /** Loading progress, 0..1. The hold cannot finish before 1. */
  setLoad(fraction: number): void;
  /** The sky and birds are rendering: drop the CSS backdrop. */
  setLive(): void;
  /** No renderer after all: the ring itself shows the hold. */
  setFallback(): void;
  /** Centre of the ring, CSS pixels from the top left of the viewport. */
  ringCentre(): { x: number; y: number };
  /** Ring radius in CSS pixels. */
  ringRadius(): number;
}

/** Seconds of holding to complete. */
const HOLD_SECONDS = 1.6;
/** Seconds for a released ring to relax from full back to nothing. */
const RELAX_SECONDS = 0.7;
/** Matches --dur-calm, the gate's fade. */
const LEAVE_MS = 1200;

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

function require<T extends Element>(root: HTMLElement, selector: string): T {
  const element = root.querySelector<T>(selector);
  if (!element) throw new Error(`Portfolio: the gate is missing ${selector}`);
  return element;
}

export function openGate({ root, behind, reducedMotion }: GateOptions): Gate {
  const hold = require<HTMLButtonElement>(root, "[data-gate-hold]");
  const soundToggle = require<HTMLButtonElement>(root, "[data-gate-sound]");
  const skip = require<HTMLButtonElement>(root, "[data-gate-skip]");
  const ring = require<HTMLElement>(root, "[data-gate-ring]");
  const track = require<SVGCircleElement>(root, "[data-gate-track]");
  const fill = require<SVGCircleElement>(root, "[data-gate-fill]");
  const status = require<HTMLElement>(root, "[data-gate-status]");
  soundToggle.hidden = !SOUND;
  const focusables = SOUND ? [skip, hold, soundToggle] : [skip, hold];

  for (const element of behind) element.inert = true;
  root.hidden = false;
  // The dialog itself takes focus (a screen reader announces it; Tab reaches
  // "Skip intro" first); Space and Enter hold from anywhere in it.
  root.focus({ preventScroll: true });

  let soundOn = SOUND && readSoundChoice() !== "quiet";
  let context: AudioContext | null = null;
  let sound: GateSound | null = null;
  let load = 0;
  let progress = 0;
  let pointerId: number | null = null;
  let keyHeld = false;
  let complete = false;
  let lastTime = performance.now();
  let frame = 0;
  let resolveDone!: (entry: GateEntry) => void;
  const done = new Promise<GateEntry>((resolve) => (resolveDone = resolve));
  const abort = new AbortController();
  const { signal } = abort;

  const soundBars = SOUND ? new SoundBars(soundToggle, reducedMotion) : null;
  const renderSound = (): void => soundBars?.setOn(soundOn);
  renderSound();

  /** Call only inside a user-gesture event handler. */
  const unlock = (): void => {
    if (!SOUND || !soundOn) return;
    if (!context) {
      context = createContext();
      if (!context) {
        soundOn = false;
        renderSound();
        return;
      }
      const gateSound = new GateSound(context);
      sound = gateSound;
      soundBars?.setSource((out) => gateSound.readBands(out));
    } else if (context.state !== "running") {
      void context.resume().catch(() => undefined);
    }
  };

  const setSound = (next: boolean): void => {
    soundOn = next;
    writeSoundChoice(next ? "sound" : "quiet");
    renderSound();
    if (next) unlock();
    sound?.setMuted(!next);
  };

  const holding = (): boolean => pointerId !== null || keyHeld;

  const finish = (skipped: boolean): void => {
    if (complete) return;
    complete = true;
    progress = 1;
    draw();
    window.cancelAnimationFrame(frame);
    abort.abort();
    if (soundOn) sound?.impact();
    else sound?.dispose();

    let audioContext: AudioContext | null = soundOn ? context : null;
    if (!soundOn && context) void context.close().catch(() => undefined);
    if (audioContext?.state === "closed") audioContext = null;

    for (const element of behind) element.inert = false;
    leave();
    resolveDone({ choice: soundOn ? "sound" : "quiet", audioContext, skipped });
  };

  const leave = (): void => {
    const hide = (): void => {
      root.hidden = true;
      root.classList.remove("is-leaving");
      soundBars?.dispose();
    };
    if (reducedMotion) {
      hide();
      return;
    }
    root.classList.add("is-leaving");
    // transitionend can be skipped (hidden tab); the timer is the backstop.
    const backstop = window.setTimeout(hide, LEAVE_MS + 200);
    root.addEventListener("transitionend", (event) => {
      if (event.target !== root || event.propertyName !== "opacity") return;
      window.clearTimeout(backstop);
      hide();
    });
  };

  // The ring is drawn as two SVG arcs: the loading track and (fallback only) the hold.
  const circumference = 2 * Math.PI * Number(track.getAttribute("r") ?? 48);
  for (const circle of [track, fill]) circle.style.strokeDasharray = `${circumference}`;
  const draw = (): void => {
    track.style.strokeDashoffset = `${circumference * (1 - load)}`;
    fill.style.strokeDashoffset = `${circumference * (1 - progress)}`;
    root.style.setProperty("--gate-progress", progress.toFixed(3));
  };

  const tick = (now: number): void => {
    const dt = Math.min(0.1, (now - lastTime) / 1000);
    lastTime = now;
    if (holding()) {
      // While loading, the hold waits at the edge of what has loaded.
      const cap = load >= 1 ? 1 : load * 0.92;
      progress = Math.min(cap, progress + dt / HOLD_SECONDS);
    } else {
      progress = Math.max(0, progress - dt / RELAX_SECONDS);
    }
    sound?.setProgress(progress);
    draw();
    if (progress >= 1 && load >= 1) {
      finish(false);
      return;
    }
    frame = window.requestAnimationFrame(tick);
  };
  frame = window.requestAnimationFrame(tick);

  const release = (): void => {
    pointerId = null;
    keyHeld = false;
    root.classList.remove("is-holding");
  };

  const isControl = (target: EventTarget | null): boolean =>
    target instanceof Element && target.closest("[data-gate-sound], [data-gate-skip]") !== null;

  root.addEventListener(
    "pointerdown",
    (event) => {
      if (!event.isPrimary || event.button > 0 || isControl(event.target)) return;
      event.preventDefault();
      unlock();
      pointerId = event.pointerId;
      root.setPointerCapture(event.pointerId);
      root.classList.add("is-holding");
    },
    { signal },
  );
  // Touch pointerdown is not a user gesture for audio; the lift is.
  root.addEventListener(
    "pointerup",
    (event) => {
      if (event.pointerType !== "mouse") unlock();
      if (event.pointerId === pointerId) release();
    },
    { signal },
  );
  root.addEventListener("pointercancel", release, { signal });
  root.addEventListener("lostpointercapture", (event) => {
    if (event.pointerId === pointerId) release();
  }, { signal });
  root.addEventListener("contextmenu", (event) => event.preventDefault(), { signal });

  const isHoldKey = (event: KeyboardEvent): boolean => event.key === " " || event.key === "Enter";

  window.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Tab") {
        trapFocus(event);
        return;
      }
      if (SOUND && event.key.toLowerCase() === "m" && !event.repeat && !event.ctrlKey && !event.metaKey && !event.altKey) {
        setSound(!soundOn);
        return;
      }
      if (!isHoldKey(event) || isControl(event.target)) return;
      event.preventDefault();
      if (event.repeat) return;
      unlock();
      keyHeld = true;
      root.classList.add("is-holding");
    },
    { signal },
  );
  window.addEventListener(
    "keyup",
    (event) => {
      if (!isHoldKey(event) || isControl(event.target)) return;
      event.preventDefault();
      if (keyHeld) release();
    },
    { signal },
  );
  window.addEventListener("blur", release, { signal });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) release();
  }, { signal });

  // A click no held pointer or key produced: assistive technology activating the control.
  hold.addEventListener(
    "click",
    (event) => {
      if (event.detail !== 0 || keyHeld || pointerId !== null) return;
      unlock();
      finish(true);
    },
    { signal },
  );
  skip.addEventListener(
    "click",
    () => {
      unlock();
      finish(true);
    },
    { signal },
  );
  if (SOUND) soundToggle.addEventListener("click", () => setSound(!soundOn), { signal });

  const trapFocus = (event: KeyboardEvent): void => {
    const visible = focusables.filter((element) => !element.hidden);
    const first = visible[0];
    const last = visible[visible.length - 1];
    if (!first || !last) return;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    } else if (!root.contains(document.activeElement)) {
      event.preventDefault();
      first.focus();
    }
  };

  return {
    done,
    get progress() {
      return progress;
    },
    get holding() {
      return holding();
    },
    setLoad(fraction: number) {
      const next = Math.min(1, Math.max(load, fraction));
      if (next >= 1 && load < 1) {
        status.textContent = "Ready";
        ring.setAttribute("aria-label", "Loaded");
        root.classList.add("is-ready");
      }
      load = next;
      ring.setAttribute("aria-valuenow", String(Math.round(load * 100)));
    },
    setLive() {
      root.classList.add("is-live");
    },
    setFallback() {
      root.classList.add("is-fallback");
    },
    ringCentre() {
      const rect = ring.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    },
    ringRadius() {
      return ring.getBoundingClientRect().width / 2;
    },
  };
}
