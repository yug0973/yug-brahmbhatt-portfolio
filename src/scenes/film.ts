/**
 * The scroll film's DOM side: the pinned work scene and its one master
 * timeline, and the headline reveals.
 *
 *   Work      pinned for 4 × 150vh. Each project owns a quarter of the
 *             master timeline: the flock arrives (0-25%), the card credits
 *             in (25-40%), the hold and the moment (40-85%), the card fades
 *             as the flock departs.
 *
 * Every title (names, principles, the end-credits line) is not animated
 * here: titles.ts condenses and dissolves them through the flock, one at a
 * time.
 *
 * Reduced motion: nothing here runs. The document flows, unpinned and static.
 */
import { gsap, ScrollTrigger, type Motion } from "../core/motion";

/** Viewport heights of scroll per project. */
const PROJECT_SPAN = 1.5;
/** The card's copy follows its title (which condenses from 0.25). */
const CARD_IN = 0.31;
const CARD_OUT = 0.86;
/** Fraction of a project's quarter during which its card is interactive. */
const ACTIVE_FROM = 0.25;
const ACTIVE_TO = 0.95;

export interface ScrollFilm {
  readonly pinned: boolean;
  readonly master: gsap.core.Timeline | null;
  /** Pinned scroll length of the work scene, in pixels. */
  workSpan(): number;
  dispose(): void;
}

export function buildScrollFilm(options: { reduced: boolean; motion: Motion }): ScrollFilm {
  const projects = Array.from(document.querySelectorAll<HTMLElement>(".project"));
  const work = document.querySelector<HTMLElement>("#work");
  const workSpan = (): number => window.innerHeight * PROJECT_SPAN * projects.length;

  if (options.reduced || !work || projects.length === 0) {
    return { pinned: false, master: null, workSpan, dispose: () => undefined };
  }

  document.documentElement.classList.add("is-film");
  const context = gsap.context(() => undefined);

  const master = gsap.timeline({
    defaults: { ease: "none" },
    scrollTrigger: {
      trigger: work,
      start: "top top",
      end: () => `+=${workSpan()}`,
      pin: true,
      scrub: true,
      invalidateOnRefresh: true,
      onUpdate: (self) => setActiveCard(projects, self.progress),
    },
  });

  context.add(() => {
    projects.forEach((project, index) => {
      // The title itself condenses and dissolves through the flock (titles.ts).
      const rest = Array.from(project.querySelectorAll<HTMLElement>(".project__card > :not(.project__title)"));

      master.fromTo(rest, { opacity: 0 }, { opacity: 1, duration: 0.08 }, index + CARD_IN);
      master.fromTo(project, { opacity: 1 }, { opacity: 0, duration: 0.1, immediateRender: false }, index + CARD_OUT);
    });
    // The timeline spans exactly one unit per project.
    master.set({}, {}, projects.length);
  });

  // Keyboard: focusing a link in a card scrolls the film to that card.
  const abort = new AbortController();
  projects.forEach((project, index) => {
    project.addEventListener(
      "focusin",
      () => {
        const trigger = master.scrollTrigger;
        if (!trigger) return;
        const quarter = (trigger.end - trigger.start) / projects.length;
        options.motion.scrollTo(trigger.start + quarter * (index + 0.6), { duration: 0.9 });
      },
      { signal: abort.signal },
    );
  });

  ScrollTrigger.refresh();

  return {
    pinned: true,
    master,
    workSpan,
    dispose() {
      abort.abort();
      context.revert();
      master.scrollTrigger?.kill();
      master.kill();
      document.documentElement.classList.remove("is-film");
    },
  };
}

function setActiveCard(projects: readonly HTMLElement[], progress: number): void {
  const position = progress * projects.length;
  projects.forEach((project, index) => {
    const local = position - index;
    project.classList.toggle("is-active", local >= ACTIVE_FROM && local <= ACTIVE_TO);
  });
}
