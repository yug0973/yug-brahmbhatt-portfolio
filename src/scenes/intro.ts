/**
 * The cold open, the film's one signature moment: right after the gate the
 * flock writes the name, in about 5 s.
 *
 *   0.0  the sky is empty (the gate's birds burst away); the flock streams
 *        back in and gathers into a murmuration high over the heading
 *        (FlockName.source)
 *   0.7  birds leave it to write the name, letter by letter in reading
 *        order, from the Y to the last T: each letter's outline lands first,
 *        then its fill, top down, as if poured from the flock above. The
 *        letters are sampled from the heading itself, so every bird lands
 *        on its glyph
 *   3.3  the last birds leave the sky; the letters firm up
 *   3.9  the name locks                                         (lock shimmer)
 *   4.1  the role line types in under it
 *
 * The name then stays written in birds: it is the opening's formation, and
 * scrolling on unwrites it into ORVEXA's orbit (flock-name.ts, director.ts).
 * The heading keeps its place and its text all along; its own letters are
 * never drawn over the birds.
 *
 * Any key (except Tab, M and auto-repeat), wheel or touch, or "Skip intro",
 * jumps to the end state: the birds fly straight to their letters. So does
 * a skipped gate. Reduced motion: no name formation; the heading is simply
 * there. So it is if its letters could not be sampled.
 */
import { cues } from "../core/cues";
import { gsap, SplitText } from "../core/motion";
import type { Stage } from "../core/stage";
import type { Flock } from "../flock/flock";
import { OMEGA_FORMATION } from "../flock/uniforms";
import { releaseOpeningText } from "./opening-text";
import type { FlockName } from "./flock-name";
import type { Titles } from "./titles";
import { NAME_OMEGA, type Director, type ManualState } from "./director";

export interface IntroOptions {
  readonly stage: Stage;
  readonly flock: Flock;
  readonly director: Director;
  readonly titles: Titles | null;
  /** The name the flock writes (null in reduced motion, and without split titles). */
  readonly name: FlockName | null;
  readonly heading: HTMLElement;
  readonly role: HTMLElement;
  readonly skip: HTMLButtonElement;
  readonly reduced: boolean;
  /** The visitor skipped the gate: show the end state at once. */
  readonly skipped?: boolean;
  /**
   * Replay intro: focus waits on "Skip intro" while the name is written (and
   * moves to the heading if the visitor skips).
   */
  readonly focusSkip?: boolean;
}

/** Seconds: when the writing starts, and how long it takes from the Y to the last T. */
const WRITE_AT = 0.7;
const WRITE_SECONDS = 2.6;
/** The name locks once its last birds have flown in; the role line follows. */
const LOCK_AT = WRITE_AT + WRITE_SECONDS + 0.6;
const ROLE_AT = LOCK_AT + 0.2;

/** The role line, split once: Replay intro plays the open again on the same characters. */
let roleSplit: SplitText | null = null;

export async function playIntro(options: IntroOptions): Promise<void> {
  const { stage, flock, director, titles, name, heading, role, skip, reduced, skipped = false, focusSkip = false } = options;
  const u = flock.uniforms;

  if (reduced || !titles || !name || !(await name.prepare())) {
    name?.setDrawn(false);
    director.setName(null);
    releaseOpeningText();
    return;
  }

  const spec = name.spec;
  spec.param.x = 0;
  spec.param.y = 0;
  const source = name.source();
  const manual: ManualState = {
    a: spec,
    b: spec,
    mix: 1,
    weight: 1,
    predator: 0,
    ...(source ? { body: source } : {}),
  };
  const state = { presence: 0, write: 0 };

  roleSplit ??= SplitText.create(role, { type: "words,chars", wordsClass: "title-word" });
  const roleChars = roleSplit.chars;
  // The birds draw the name; the heading keeps its place and its text.
  name.setDrawn(true);
  gsap.set(heading, { autoAlpha: 1 });
  gsap.set(roleChars, { autoAlpha: 0 });
  releaseOpeningText();
  titles.holdName();

  director.setName(name);
  director.setManual(manual);
  u.presence.value = 0;
  flock.timeScale = 1;

  const sync = (): void => {
    spec.param.y = state.write;
    u.presence.value = state.presence;
  };

  skip.hidden = false;
  if (focusSkip) skip.focus({ preventScroll: true });

  await new Promise<void>((resolve) => {
    const abort = new AbortController();

    const finish = (): void => {
      abort.abort();
      spec.param.y = 1;
      u.presence.value = 1;
      // The director holds the written name from here (and firms its spring).
      director.setManual(null);
      flock.timeScale = 1;
      stage.post.bloomStrength.value = 0.22;
      gsap.set(roleChars, { autoAlpha: 1 });
      // Ask before hiding it: a hidden button has already lost focus.
      const hadFocus = document.activeElement === skip;
      skip.hidden = true;
      if (hadFocus) heading.focus({ preventScroll: true });
      resolve();
    };

    const timeline = gsap.timeline({ onUpdate: sync, onComplete: finish });
    timeline
      .to(state, { presence: 1, duration: 1.1, ease: "power1.out" }, 0)
      .to(state, { write: 1, duration: WRITE_SECONDS, ease: "none" }, WRITE_AT)
      .fromTo(u.omegaFormation, { value: OMEGA_FORMATION }, { value: NAME_OMEGA, duration: 1, ease: "power1.in" }, LOCK_AT - 1)
      .call(() => cues.emit("lock", "open"), [], LOCK_AT)
      .fromTo(stage.post.bloomStrength, { value: 0.22 }, { value: 0.42, duration: 0.12, ease: "none" }, LOCK_AT)
      .to(stage.post.bloomStrength, { value: 0.22, duration: 1, ease: "power2.out" }, LOCK_AT + 0.12)
      .to(roleChars, { autoAlpha: 1, duration: 0.2, stagger: 0.016, ease: "none" }, ROLE_AT);

    if (import.meta.env.DEV) Object.assign(window, { __intro: timeline });
    if (skipped) {
      timeline.progress(1);
      return;
    }

    // Jump to the end state. progress(1) suppresses the cues, so a skip is silent.
    const skipToEnd = (): void => {
      if (timeline.progress() < 1) timeline.progress(1);
    };
    const { signal } = abort;
    skip.addEventListener("click", skipToEnd, { signal });
    window.addEventListener(
      "keydown",
      (event) => {
        // Tab moves focus and M toggles sound: neither should cut the open short.
        // Nor should the gate's Space or Enter, still auto-repeating after the hold.
        if (event.repeat) return;
        if (event.key === "Tab" || event.key === "Shift" || event.key.toLowerCase() === "m") return;
        skipToEnd();
      },
      { signal },
    );
    window.addEventListener("wheel", skipToEnd, { passive: true, signal });
    window.addEventListener("touchstart", skipToEnd, { passive: true, signal });
  });
}
