/**
 * The audio engine, loaded only after the visitor turns sound on.
 *
 * One AudioContext (the one the gate click unlocked) is shared by Tone.js
 * and Howler, so both run through one mix:
 *
 *   score (Tone) ── duck ─┐
 *   wings (Tone) ─────────┼─ master ─ limiter ─ ceiling (-14 dBFS) ─ speakers
 *   sfx (Howler) ─────────┘
 *
 *   duck     the score drops 6 dB under every effect (80 ms attack,
 *            600 ms release); hover ticks are exempt so lists don't pump.
 *            A formation lock is the exception: there the score breathes
 *            (score.ts), dropping 8 dB under the shimmer's attack and
 *            filling back in as it fades, a sidechain rather than a hold
 *   whoosh   panned to where the flock is on screen (a StereoPanner on
 *            each whoosh, following the flock as it flies)
 *   wings    a flutter as loud as the flock is close to the lens (flutter.ts)
 *   voices   at most three effects at once; the oldest that isn't an
 *            impact is stolen first
 *   master   mute (M) and tab visibility fade it: out in 400 ms when the
 *            tab is hidden, back in over 1.2 s
 *   ceiling  a limiter 1 dB under it (limiter.ts: the browser's
 *            compressor would otherwise add 8.5 dB of make-up gain), then a
 *            soft clipper that never lets a sample past -14 dBFS
 *
 * An analyser on the ceiling's output feeds the sound toggle's four bars.
 *
 * Levels, measured at the speakers over the whole film: the score peaks
 * between -16 and -21 dBFS depending on the scene, an impact near -15, a
 * whoosh near -21 over the ducked score; the loudest sample of the film
 * was -14.9 dBFS. Per-scene trims live in score.ts.
 */
import * as Tone from "tone";
import { Howl, Howler } from "howler";
import { cues } from "../core/cues";
import type { FlockHearing } from "../flock/hearing";
import { BandReader, createBandAnalyser } from "./bands";
import { WingFlutter } from "./flutter";
import { createLimiter, type Limiter } from "./limiter";
import { Score } from "./score";
import { buildSfxSprite, type SfxName } from "./sfx";

/**
 * Master level. The score leaves its own chain peaking near -5 dBFS, so this
 * puts its peaks near -18 dBFS, under the limiter, with room for effects.
 */
const MASTER_DB = -13.5;
/** Effects bus level, before the master: the impact peaks near -15 dBFS, a whoosh near -21. */
const SFX_DB = 1.5;
/** Nothing leaves the mix above this, dBFS; the limiter works 1 dB under it. */
const CEILING_DB = -14;
/** The soft clipper is linear up to this, dBFS, and bends into the ceiling above it. */
const KNEE_DB = -17;
/** How fast a whoosh's pan follows the flock (seconds, time constant). */
const PAN_FOLLOW = 0.25;
/** Score level under an effect. */
const DUCK_GAIN = 10 ** (-6 / 20);
const DUCK_ATTACK = 0.08;
const DUCK_RELEASE = 0.6;
const MAX_VOICES = 3;
const HIDE_FADE = 0.4;
const SHOW_FADE = 1.2;
const MUTE_FADE = 0.3;
/** Sub-drone swell at the start of the cold open, seconds. */
const SWELL = 4;
/** Effects that never duck the score. */
const NO_DUCK: ReadonlySet<SfxName> = new Set(["tick"]);
/** Effects panned to the flock. */
const PANNED: ReadonlySet<SfxName> = new Set(["whoosh"]);
/** Hover and click sounds: dropped, never stealing, when three voices are busy. */
const INTERFACE: ReadonlySet<SfxName> = new Set(["tick", "thud"]);
/** The score's level range the visuals follow, in dBFS (quiet bed .. full swell). */
const LEVEL_FLOOR_DB = -42;
const LEVEL_CEIL_DB = -12;

interface ActiveVoice {
  readonly id: number;
  readonly name: SfxName;
}

interface PlayOptions {
  /** Playback rate (pitch). */
  readonly rate?: number;
  /** Duck the score under it (effects other than ticks do by default). */
  readonly duck?: boolean;
}

/** A transfer curve that is straight up to the knee and bends into the ceiling, never past it. */
function ceilingCurve(x: number): number {
  const knee = Tone.dbToGain(KNEE_DB);
  const ceiling = Tone.dbToGain(CEILING_DB);
  const magnitude = Math.abs(x);
  if (magnitude <= knee) return x;
  const room = ceiling - knee;
  return Math.sign(x) * (knee + room * Math.tanh((magnitude - knee) / room));
}

type HowlerWithContext = typeof Howler & {
  ctx: AudioContext;
  masterGain: GainNode;
  usingWebAudio: boolean;
  autoSuspend: boolean;
};

export class AudioEngine {
  private readonly score: Score;
  private readonly howl: Howl;
  private readonly master: Tone.Gain;
  private readonly duck: Tone.Gain;
  private readonly limiter: Limiter;
  private readonly ceiling: Tone.WaveShaper;
  private readonly sfxBus: Tone.Gain;
  private readonly wings: WingFlutter;
  /** Taps the score (before the duck), so effects never move the visuals. */
  private readonly meter = new Tone.Meter({ smoothing: 0.8 });
  /** Taps the final mix, so the toggle's bars show what is heard. */
  private readonly spectrum: AnalyserNode;
  private readonly bands: BandReader;
  private readonly durations: Record<SfxName, number>;
  private readonly voices: ActiveVoice[] = [];
  private readonly unsubscribe: Array<() => void> = [];
  private readonly spriteUrl: string;
  private muted: boolean;
  private duckUntil = 0;
  /** Where the flock is across the screen (-1..1), as last heard, and the pan the whooshes have reached. */
  private flockPan = 0;
  private whooshPan = 0;

  private constructor(parts: {
    score: Score;
    howl: Howl;
    master: Tone.Gain;
    duck: Tone.Gain;
    limiter: Limiter;
    ceiling: Tone.WaveShaper;
    sfxBus: Tone.Gain;
    wings: WingFlutter;
    durations: Record<SfxName, number>;
    spriteUrl: string;
    muted: boolean;
  }) {
    this.score = parts.score;
    this.howl = parts.howl;
    this.master = parts.master;
    this.duck = parts.duck;
    this.limiter = parts.limiter;
    this.ceiling = parts.ceiling;
    this.sfxBus = parts.sfxBus;
    this.wings = parts.wings;
    this.durations = parts.durations;
    this.spriteUrl = parts.spriteUrl;
    this.muted = parts.muted;
    this.score.output.connect(this.meter);
    this.spectrum = createBandAnalyser(Tone.getContext().rawContext);
    Tone.connect(this.ceiling, this.spectrum);
    this.bands = new BandReader(this.spectrum);

    this.howl.on("end", (id: number) => this.release(id));
    this.howl.on("stop", (id: number) => this.release(id));

    this.unsubscribe.push(
      cues.on("scene", (scene) => this.score.setScene(scene)),
      cues.on("statement", (index) => this.score.setStatement(index)),
      cues.on("riser", () => this.play("riser")),
      cues.on("impact", () => this.play("impact")),
      cues.on("whoosh", () => this.play("whoosh")),
      // A lock: the score breathes under the shimmer instead of holding a duck.
      cues.on("lock", () => {
        if (this.muted || document.hidden) return;
        this.score.breathe();
        this.play("shimmer", { duck: false });
      }),
      // The collision is the impact, a minor third lower.
      cues.on("collision", () => this.play("impact", { rate: 2 ** (-3 / 12) })),
    );
    document.addEventListener("visibilitychange", this.onVisibility);
  }

  /** Build the engine on an already unlocked context. */
  static async create(context: AudioContext, options: { muted: boolean }): Promise<AudioEngine> {
    Tone.setContext(context);

    // Howler joins the same context, through a gain node the mix owns.
    const howler = Howler as HowlerWithContext;
    howler.autoSuspend = false;
    howler.autoUnlock = false;
    howler.usingWebAudio = true;
    howler.ctx = context;
    const howlerOut = context.createGain();
    howler.masterGain = howlerOut;

    const ceiling = new Tone.WaveShaper(ceilingCurve, 4096).toDestination();
    ceiling.oversample = "2x";
    // A hard-knee limiter 1 dB under the ceiling, with the browser's make-up gain cancelled (limiter.ts).
    const limiter = createLimiter(context, { threshold: CEILING_DB - 1, ratio: 20, attack: 0.002, release: 0.1 });
    Tone.connect(limiter.output, ceiling);
    const master = new Tone.Gain(0);
    master.connect(limiter.input);
    const duck = new Tone.Gain(1).connect(master);
    const sfxBus = new Tone.Gain(Tone.dbToGain(SFX_DB)).connect(master);
    Tone.connect(howlerOut, sfxBus);
    const wings = new WingFlutter();
    wings.output.connect(master);

    const [score, sprite] = await Promise.all([Score.create(), buildSfxSprite()]);
    score.output.connect(duck);

    const howl = await new Promise<Howl>((resolve, reject) => {
      const instance: Howl = new Howl({
        src: [sprite.url],
        format: ["wav"],
        sprite: sprite.sprite,
        preload: true,
        onload: () => resolve(instance),
        onloaderror: (_id, error) => reject(new Error(`Portfolio: sound sprite failed to load (${String(error)}).`)),
      });
    });

    const durations = Object.fromEntries(
      Object.entries(sprite.sprite).map(([name, [, ms]]) => [name, ms / 1000]),
    ) as Record<SfxName, number>;

    return new AudioEngine({
      score,
      howl,
      master,
      duck,
      limiter,
      ceiling,
      sfxBus,
      wings,
      durations,
      spriteUrl: sprite.url,
      muted: options.muted,
    });
  }

  /** Bring the score in. `swell` starts it from silence, as the cold open does. */
  begin(swell: boolean): void {
    if (swell) this.score.swellIn(SWELL);
    // Joining mid-page: start in the key of the scene on screen.
    this.score.setScene(cues.latest("scene") ?? "open", true);
    if (!this.muted && !document.hidden) this.fadeMaster(Tone.dbToGain(MASTER_DB), swell ? 0.05 : SHOW_FADE);
  }

  get isMuted(): boolean {
    return this.muted;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.fadeMaster(muted ? 0 : Tone.dbToGain(MASTER_DB), MUTE_FADE);
  }

  /** Scroll wind 0..1 opens the score's low-pass. */
  setWind(strength: number): void {
    this.score.setWind(strength);
  }

  /**
   * The flock, heard (flock/hearing.ts), a few times a second: the wings
   * follow how close it is, the whooshes where it is. Null: no flock to
   * hear, so the wings go quiet and the whooshes stay central.
   */
  hearFlock(heard: FlockHearing | null): void {
    if (!heard) {
      this.flockPan = 0;
      this.wings.silence();
      return;
    }
    this.flockPan = Math.min(0.85, Math.max(-0.85, heard.pan));
    this.wings.follow(heard.near, heard.nearPan);
  }

  /** Every frame: carry the sounding whooshes along with the flock. */
  update(delta: number): void {
    const step = 1 - Math.exp(-delta / PAN_FOLLOW);
    this.whooshPan += (this.flockPan - this.whooshPan) * step;
    for (const voice of this.voices) {
      if (PANNED.has(voice.name)) this.howl.stereo(this.whooshPan, voice.id);
    }
  }

  /**
   * The score's level, 0..1, for visuals that move with it (the waveform).
   * Null while muted or hidden: the visuals then keep their own time.
   */
  level(): number | null {
    if (this.muted || document.hidden) return null;
    const value = this.meter.getValue();
    const db = typeof value === "number" ? value : Math.max(...value);
    if (!Number.isFinite(db)) return 0;
    return Math.min(1, Math.max(0, (db - LEVEL_FLOOR_DB) / (LEVEL_CEIL_DB - LEVEL_FLOOR_DB)));
  }

  /** The four bands of the mix, 0..1, for the toggle's bars. False while muted or hidden. */
  readBands(out: Float32Array): boolean {
    if (this.muted || document.hidden) return false;
    this.bands.read(out);
    return true;
  }

  /** Transport-locked beat phase, so the streams and the waveform pulse with the score. */
  beatPhase(): number {
    return this.score.beatPhase();
  }

  play(name: SfxName, { rate = 1, duck = !NO_DUCK.has(name) }: PlayOptions = {}): void {
    if (this.muted || document.hidden) return;

    // Voice limit: interface sounds never steal; others take the oldest non-impact.
    if (this.voices.length >= MAX_VOICES) {
      if (INTERFACE.has(name)) return;
      const victim = this.voices.find((voice) => voice.name !== "impact") ?? this.voices[0];
      if (victim) {
        // Howler reports "stop" on a timer, so free the slot now.
        this.release(victim.id);
        this.howl.stop(victim.id);
      }
    }

    const id = this.howl.play(name);
    if (rate !== 1) this.howl.rate(rate, id);
    // A whoosh starts where the flock is, then follows it (update).
    if (PANNED.has(name)) {
      this.whooshPan = this.flockPan;
      this.howl.stereo(this.whooshPan, id);
    }
    this.voices.push({ id, name });

    if (duck) this.duckFor(this.durations[name] / rate);
  }

  dispose(): void {
    for (const off of this.unsubscribe) off();
    document.removeEventListener("visibilitychange", this.onVisibility);
    this.howl.unload();
    URL.revokeObjectURL(this.spriteUrl);
    this.score.dispose();
    this.wings.dispose();
    this.spectrum.disconnect();
    for (const node of [this.meter, this.duck, this.sfxBus, this.master, this.ceiling]) node.dispose();
    this.limiter.disconnect();
  }

  private release(id: number): void {
    const index = this.voices.findIndex((voice) => voice.id === id);
    if (index !== -1) this.voices.splice(index, 1);
  }

  private duckFor(seconds: number): void {
    const now = Tone.now();
    this.duckUntil = Math.max(this.duckUntil, now + seconds);
    const gain = this.duck.gain;
    gain.cancelScheduledValues(now);
    gain.setTargetAtTime(DUCK_GAIN, now, DUCK_ATTACK / 3);
    gain.setTargetAtTime(1, this.duckUntil, DUCK_RELEASE / 3);
  }

  private fadeMaster(target: number, seconds: number): void {
    const gain = this.master.gain;
    const now = Tone.now();
    gain.cancelScheduledValues(now);
    gain.setTargetAtTime(target, now, Math.max(0.01, seconds / 3));
  }

  private readonly onVisibility = (): void => {
    if (document.hidden) {
      this.fadeMaster(0, HIDE_FADE);
    } else if (!this.muted) {
      this.fadeMaster(Tone.dbToGain(MASTER_DB), SHOW_FADE);
    }
  };
}
