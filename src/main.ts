/**
 * Boot sequence.
 *
 *  1. Detect the environment once (reduced motion, mobile, GPU path).
 *  2. Show the hold gate. Behind it the renderer, the flock, the world and
 *     every pipeline load and compile; loading progress feeds the gate's
 *     ring, and once the sky renders, a few hundred birds circle the cursor.
 *  3. The completed hold (the gesture that unlocks audio) bursts the ring,
 *     pushes the camera in, starts the score if sound is on, and runs the
 *     cold open. Then scrolling is released.
 *
 * Without any usable GPU path there is no gate: the page is a fully
 * readable document from the first paint.
 */
import "./styles/fonts.css";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/film.css";
import "lenis/dist/lenis.css";

import { detectEnv, onReducedMotionChange, type Env } from "./core/env";
import { Input } from "./core/input";
import { gsap, Motion, ScrollTrigger } from "./core/motion";
import type { FrameContext, Stage } from "./core/stage";
import type { Flock } from "./flock/flock";
import type { Director } from "./scenes/director";
import type { ScrollFilm } from "./scenes/film";
import { holdOpeningText, releaseOpeningText } from "./scenes/opening-text";
import { initContact } from "./ui/contact";
import { RingCursor } from "./ui/cursor";
import { PROGRESS_RAIL, SOUND } from "./core/features";
import { Folio } from "./ui/folio";
import { fitPosterLines, initPosterFit } from "./ui/poster-fit";
import { ProgressLine } from "./ui/progress";
import { openGate, type GateEntry } from "./ui/gate";
import { initTilt } from "./ui/tilt";
import { initSound, type SoundController } from "./ui/sound";

/** Wind above this counts as visitor activity (keeps the flock awake). */
const ACTIVE_WIND = 0.02;
/** Longest the cold open waits (after the burst) for the score before starting without it. */
const SOUND_WAIT_MS = 700;
/** How often the sound reads the flock back from the GPU (where it is, how close), seconds. */
const HEAR_EVERY = 0.25;

function requireElement<T extends HTMLElement>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`Portfolio: missing required element ${selector}`);
  return element;
}

interface Film {
  readonly stage: Stage;
  readonly flock: Flock;
  readonly scenes: typeof import("./scenes/scenes");
  readonly World: typeof import("./world/world").World;
}

/** Particle counts at the top tier: desktop and phone (the frame governor steps down from here). */
const DESKTOP_PARTICLES = 240_000;
const MOBILE_PARTICLES = 60_000;

function nextFrame(): Promise<void> {
  return new Promise((resolve) => window.requestAnimationFrame(() => window.setTimeout(resolve, 0)));
}

/** Time one boot stage; it shows as a named span in the DevTools performance panel. */
async function measure<T>(name: string, run: () => Promise<T>): Promise<T> {
  const start = performance.now();
  try {
    return await run();
  } finally {
    performance.measure(name, { start, end: performance.now() });
  }
}

/** Loading milestones, as shares of the gate's ring. */
const LOAD = { imported: 0.22, renderer: 0.42, flock: 0.55, world: 0.62, font: 0.7, compute: 0.84 } as const;

async function loadFilm(env: Env, canvas: HTMLCanvasElement, progress: (fraction: number) => void): Promise<Film | null> {
  const path = env.gpu;
  if (path === "none") return null;
  try {
    const [{ Stage }, { Flock }, scenes, { World }] = await measure("portfolio:import", () =>
      Promise.all([
        import("./core/stage"),
        import("./flock/flock"),
        import("./scenes/scenes"),
        import("./world/world"),
      ]),
    );
    progress(LOAD.imported);
    const stage = await measure("portfolio:renderer", () =>
      Stage.create({ canvas, path, pixelRatio: env.pixelRatio }),
    );
    progress(LOAD.renderer);
    const flock = await measure("portfolio:flock", async () =>
      new Flock({
        stage,
        path: stage.path,
        startCount: env.mobile ? MOBILE_PARTICLES : DESKTOP_PARTICLES,
        mobile: env.mobile,
        calm: env.reducedMotion,
      }),
    );
    progress(LOAD.flock);
    return { stage, flock, scenes, World };
  } catch (error) {
    console.warn("Portfolio: renderer unavailable, showing the document version.", error);
    return null;
  }
}

function enterDocument(entry: GateEntry, heading: HTMLElement): void {
  // Move focus into the content so keyboard and screen-reader users start at the top.
  heading.tabIndex = -1;
  heading.focus({ preventScroll: true });
  document.documentElement.dataset.sound = entry.choice;
}

async function boot(): Promise<void> {
  const root = document.documentElement;
  // Poster titles fit their width in every version of the page.
  void initPosterFit();
  // The inline watchdog in index.html already gave up on us (the app loaded
  // after 10 s): the visitor is reading the document, so leave it be.
  if (root.classList.contains("no-js")) {
    initContact();
    return;
  }
  root.dataset.booted = "";
  // The film starts at the cold open: a reload mustn't drop the visitor
  // mid-page behind the gate. A link to a section (#contact) still lands there.
  // ScrollTrigger owns history.scrollRestoration (it re-applies its own copy
  // on every refresh), so set it through ScrollTrigger.
  ScrollTrigger.clearScrollMemory("manual");
  if (!window.location.hash) window.scrollTo(0, 0);
  const env = await detectEnv();

  root.classList.toggle("reduced-motion", env.reducedMotion);
  root.classList.toggle("is-mobile", env.mobile);
  if (env.gpu === "none") root.classList.add("no-webgl");
  root.dataset.gpu = env.gpu;

  const canvas = requireElement<HTMLCanvasElement>("#flock");
  const filmElement = requireElement<HTMLElement>("#film");
  const chrome = requireElement<HTMLElement>("#chrome");
  const skipLinks = requireElement<HTMLElement>(".skip-links");
  const heading = requireElement<HTMLElement>("#name");
  const role = requireElement<HTMLElement>(".open__role");
  const skip = requireElement<HTMLButtonElement>("#skip-intro");
  const gateRoot = requireElement<HTMLElement>("#gate");
  const footer = requireElement<HTMLElement>("#footer");
  const soundToggle = requireElement<HTMLButtonElement>("#sound-toggle");

  const motion = new Motion(env.reducedMotion);

  // No renderer at all: no gate, no film. The document reads as it is.
  if (env.gpu === "none") {
    gateRoot.hidden = true;
    initContact();
    if (SOUND) initSound({ toggle: soundToggle, context: null, swell: false, reduced: env.reducedMotion });
    motion.start();
    return;
  }

  motion.lock();
  motion.start();

  const input = new Input();
  motion.onTick(() => {
    if (motion.windStrength > ACTIVE_WIND) input.markActivity();
  });

  // The cold open hands the opening text over; hide it before the gate fades.
  if (!env.reducedMotion) holdOpeningText();

  const gate = openGate({ root: gateRoot, behind: [filmElement, footer, chrome, soundToggle, skipLinks], reducedMotion: env.reducedMotion });
  gate.setLoad(0.04);

  const film = await loadFilm(env, canvas, (fraction) => gate.setLoad(fraction));

  if (!film) {
    // The renderer failed after the gate opened: the ring itself carries the hold.
    gate.setFallback();
    gate.setLoad(1);
    const entry = await gate.done;
    root.classList.add("no-webgl");
    releaseOpeningText();
    enterDocument(entry, heading);
    initContact();
    if (SOUND) initSound({ toggle: soundToggle, context: entry.audioContext, swell: false, reduced: env.reducedMotion });
    motion.unlock();
    return;
  }

  const { stage, flock, scenes, World } = film;
  // The ring cursor belongs to the film: the birds answer it.
  if (!env.reducedMotion) RingCursor.create({ onPull: (on) => (flock.pull = on ? 1 : 0) });
  const scroll: ScrollFilm = scenes.buildScrollFilm({ reduced: env.reducedMotion, motion });
  const director: Director = new scenes.Director({
    stage,
    flock,
    input,
    reduced: env.reducedMotion,
    scrollY: () => motion.scrollY,
    windStrength: () => motion.windStrength,
    pinned: scroll.pinned,
    master: scroll.master,
    workSpan: () => scroll.workSpan(),
  });
  const world = new World({ stage, scenes: director.stationScenes, reduced: env.reducedMotion });
  // The film hides the native scrollbar; the progress line stands in for it (when it is on).
  if (PROGRESS_RAIL && scroll.pinned) {
    const progress = new ProgressLine({
      root: requireElement<HTMLElement>("#progress"),
      marks: () => director.sceneStarts(),
      scrollY: () => motion.scrollY,
    });
    // After the director has re-measured its stations (it listens first).
    ScrollTrigger.addEventListener("refresh", () => progress.refresh());
    motion.onTick(() => progress.update());
  }
  // The folio is the film's corner mark: the scene's number, pulled wider
  // through the scene. It shows once the cold open has handed over.
  const folio = scroll.pinned
    ? new Folio({ root: requireElement<HTMLElement>("#folio"), marks: () => director.sceneStarts(), scrollY: () => motion.scrollY })
    : null;
  if (folio) {
    ScrollTrigger.addEventListener("refresh", () => folio.refresh());
    motion.onTick(() => folio.update());
  }
  gate.setLoad(LOAD.world);

  // Titles split by character once the display face is in (splitting earlier
  // would measure the fallback face).
  await scenes.loadDisplayFont();
  const dust = env.reducedMotion ? null : new scenes.TextDust(stage);
  const titles = dust ? new scenes.Titles({ dust, master: scroll.master }) : null;
  // Split letters lose their kerning: measure the fitted lines again.
  if (titles) fitPosterLines();
  // In the film, two credits are set very large in the sky behind their formations.
  const skyTitles = titles && scroll.pinned ? new scenes.SkyTitles(stage, titles) : null;
  // The cold open's flock writes the name, and the opening holds it written.
  const flockName = titles ? new scenes.FlockName(stage, flock, titles, heading, role) : null;
  gate.setLoad(LOAD.font);

  const gateFlock = new scenes.GateFlock({
    stage,
    flock,
    director,
    world,
    gate,
    input,
    mobile: env.mobile,
    reduced: env.reducedMotion,
  });
  gateFlock.begin();
  let gateOpen = true;

  // Compile every pipeline (flock, sky, land) now. The hold cannot finish
  // before this is done; the ring shows how far it has got.
  await nextFrame();
  await measure("portfolio:warm-compute", async () => flock.warmUp());
  gate.setLoad(LOAD.compute);
  await nextFrame();
  await measure("portfolio:warm-render", async () => stage.warmUp());
  root.dataset.gpu = stage.path;

  let sound: SoundController | null = null;
  const step = (frame: FrameContext): void => {
    input.update(frame.delta);
    if (gateOpen) gateFlock.update(frame.delta);
    director.update(frame.delta * flock.timeScale, input);
    world.setTravel(director.travel);
    world.update(frame);
    flock.update(frame, { input, wind: motion.wind });
    dust?.update(frame.delta);
    titles?.update();
    skyTitles?.update();
    stage.setWind(motion.windStrength);
  };
  director.beatSource = () => sound?.engine?.beatPhase() ?? null;
  director.levelSource = () => sound?.engine?.level() ?? null;
  stage.onFrame(step);
  stage.onResume(() => flock.resume());
  stage.start();
  gate.setLive();
  gate.setLoad(1);

  if (import.meta.env.DEV) {
    // Dev-only: step the film deterministically when the tab is throttled.
    Object.assign(window, {
      __portfolio: {
        stage,
        flock,
        input,
        director,
        world,
        motion,
        gate,
        titles,
        get sound() {
          return sound;
        },
        advance(frames = 60): void {
          for (let i = 0; i < frames; i++) step({ time: 0, delta: 1 / 60, frameMs: 1000 / 60 });
          stage.pipeline.render();
        },
      },
    });
  }

  const entry = await gate.done;
  enterDocument(entry, heading);
  // The address's swirl of birds lives in the film.
  initContact().connect({
    hover: (on) => director.email.setHover(on),
    copied: () => director.email.copied(),
  });

  let engineReady: Promise<unknown> = Promise.resolve();
  if (SOUND) {
    // The score loads during the burst; the gate's own riser and impact covered the wait.
    const controller = initSound({
      toggle: soundToggle,
      context: entry.audioContext,
      swell: !env.reducedMotion && !entry.skipped,
      reduced: env.reducedMotion,
    });
    sound = controller;
    engineReady = controller.ready;
    // The sound follows the flock: a few readbacks a second, only while it is heard.
    let sinceHeard = HEAR_EVERY;
    let hearing = false;
    motion.onTick((_time, delta) => {
      const engine = controller.engine;
      if (!engine) return;
      engine.setWind(motion.windStrength);
      engine.update(delta);
      sinceHeard += delta;
      if (hearing || sinceHeard < HEAR_EVERY || engine.isMuted || document.hidden) return;
      sinceHeard = 0;
      hearing = true;
      void flock
        .hear()
        .then((heard) => engine.hearFlock(heard))
        .finally(() => (hearing = false));
    });
  }
  if (env.mobile && !env.reducedMotion) initTilt(requireElement<HTMLButtonElement>("#tilt-toggle"), input);

  await gateFlock.complete(entry.skipped);
  gateOpen = false;

  await Promise.race([engineReady, new Promise((resolve) => window.setTimeout(resolve, SOUND_WAIT_MS))]);

  await scenes.playIntro({
    stage,
    flock,
    director,
    titles,
    name: flockName,
    heading,
    role,
    skip,
    reduced: env.reducedMotion,
    skipped: entry.skipped,
  });

  titles?.start();
  folio?.show();
  motion.unlock();

  // Replay intro: dip to night, cut back to the start, and play the cold
  // open again. Only where there is a cold open to play.
  if (titles && !env.reducedMotion) {
    const replay = requireElement<HTMLButtonElement>("[data-replay]");
    const curtain = requireElement<HTMLElement>("#curtain");
    let replaying = false;
    replay.hidden = false;
    replay.addEventListener("click", () => {
      if (replaying) return;
      replaying = true;
      void (async () => {
        motion.lock();
        titles.stop();
        folio?.hide();
        await gsap.to(curtain, { autoAlpha: 1, duration: 0.5, ease: "power1.in" });
        motion.scrollTo(0, { immediate: true });
        ScrollTrigger.update();
        world.cut();
        titles.reset();
        gsap.to(curtain, { autoAlpha: 0, duration: 0.9, delay: 0.15, ease: "power1.out" });
        // Focus follows the visitor back to the top of the page.
        await scenes.playIntro({
          stage,
          flock,
          director,
          titles,
          name: flockName,
          heading,
          role,
          skip,
          reduced: false,
          focusSkip: true,
        });
        titles.start();
        folio?.show();
        motion.unlock();
      })().finally(() => {
        replaying = false;
      });
    });
  }

  // The scroll film is built per motion mode; a mid-visit switch rebuilds the page.
  onReducedMotionChange(() => window.location.reload());
}

void boot().catch((error: unknown) => {
  // Any boot failure leaves the readable document in place.
  console.error("Portfolio: boot failed.", error);
  document.documentElement.classList.add("no-webgl");
  document.documentElement.classList.remove("is-scroll-locked", "is-intro-pending");
  const gate = document.querySelector<HTMLElement>("#gate");
  if (gate) gate.hidden = true;
  for (const element of document.querySelectorAll<HTMLElement>("[inert]")) element.inert = false;
});
