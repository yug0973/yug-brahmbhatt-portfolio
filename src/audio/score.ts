/**
 * The score: a generative pad that never gets loud.
 *
 *   key      every scene has its own key; arriving in a scene glides the
 *            sounding chord to the scene's home chord over 2 s
 *   chords   inside a scene, a slow progression of four chords, one every
 *            four bars (10 s at 96 bpm), crossfading between two banks of
 *            voices over 4 s so nothing slides in pitch. "How I work"
 *            changes chord with each statement instead
 *   voices   four chord tones a bank (root, fifth, ninth, one colour tone),
 *            each a sine plus a triangle detuned ±7 cents, with a 0.07 Hz
 *            LFO on the detune
 *   drone    a sub sine on D1, swelling at home (cold open, end credits)
 *   bed      pink noise at -34 dB through a band-pass
 *   pulse    a soft 96 bpm knock, only in the analytics scene
 *   space    one 9 s reverb, 35% wet
 *   filter   one low-pass, 300 Hz → 2.4 kHz, opened by scroll wind
 *   breath   a sidechain dip when a formation locks: the whole score drops
 *            8 dB in 36 ms and breathes back in over 1.6 s
 */
import * as Tone from "tone";
import type { SceneId } from "../core/cues";

/** Four chord tones, by role: root, fifth, ninth, colour. */
type Chord = readonly [root: string, fifth: string, ninth: string, colour: string];
/** A scene's progression; the first chord is its home, where the key change lands. */
type Progression = readonly [Chord, Chord, Chord, Chord];

const PROGRESSIONS: Record<SceneId, Progression> = {
  // D major, home: Dadd9, Bm11, Gmaj9, Asus4
  open: [
    ["D3", "A3", "E4", "F#4"],
    ["B2", "F#3", "E4", "D4"],
    ["G2", "D3", "A3", "F#4"],
    ["A2", "E3", "B3", "D4"],
  ],
  // C# minor, unresolved: C#m add9, Amaj9, F#m add9, G#7sus4
  orvexa: [
    ["C#3", "G#3", "D#4", "E4"],
    ["A2", "E3", "B3", "G#4"],
    ["F#2", "C#3", "G#3", "A3"],
    ["G#2", "D#3", "C#4", "F#4"],
  ],
  // F major, open: Fmaj9, Dm add9, B♭maj9♯11, C9sus4
  interviewai: [
    ["F3", "C4", "G4", "E4"],
    ["D3", "A3", "E4", "F4"],
    ["A#2", "F3", "C4", "E4"],
    ["C3", "G3", "D4", "F4"],
  ],
  // A, in motion: Asus2, F#m add9, Dmaj9, E9sus4
  analytics: [
    ["A2", "E3", "B3", "A3"],
    ["F#2", "C#3", "G#3", "A3"],
    ["D3", "A3", "E4", "C#4"],
    ["E3", "B3", "F#4", "A3"],
  ],
  // G lydian, lifting: Gmaj7♯11, Em9, A6/9, Bm11
  mentor: [
    ["G2", "D3", "A3", "C#4"],
    ["E3", "B3", "F#4", "G4"],
    ["A2", "E3", "B3", "F#4"],
    ["B2", "F#3", "C#4", "E4"],
  ],
  // B minor, quiet: Bm9, Gmaj9, Em9, F#7sus4
  also: [
    ["B2", "F#3", "C#4", "D4"],
    ["G2", "D3", "A3", "F#4"],
    ["E3", "B3", "D4", "F#4"],
    ["F#2", "C#3", "B3", "E4"],
  ],
  // B minor and G, one per statement (setStatement); not stepped by the bar.
  principles: [
    ["B2", "F#3", "C#4", "D4"],
    ["G2", "D3", "A3", "B3"],
    ["B2", "F#3", "C#4", "D4"],
    ["G2", "D3", "A3", "B3"],
  ],
  // D major, home resolves: Dmaj9, Gmaj9, Em11, Asus4 add9
  contact: [
    ["D3", "A3", "E4", "C#4"],
    ["G2", "D3", "A3", "F#4"],
    ["E3", "B3", "D4", "A4"],
    ["A2", "E3", "D4", "B3"],
  ],
};

/** Scenes whose chords follow the statements, not the bar. */
const STATEMENT_DRIVEN: ReadonlySet<SceneId> = new Set(["principles"]);

/**
 * Per-scene level trim, dB. Measured K-weighted (BS.1770) on the master
 * output with the filter closed, 10 s after each key change so the reverb
 * tail of the previous scene has gone, so that every scene sits at the
 * same loudness instead of the low chords reading quieter than the open ones.
 */
const TRIM: Record<SceneId, number> = {
  open: -0.1,
  orvexa: 1.3,
  interviewai: -0.2,
  analytics: -0.3,
  mentor: -1.4,
  also: -1.3,
  principles: -1.3,
  contact: -0.6,
};

/** Seconds for a key change. */
const GLIDE = 2;
/** Bars per chord, and the crossfade between chords (seconds). */
const BARS_PER_CHORD = 4;
const CROSSFADE = 4;
/** A bank that has to make way for a key change fades in this many seconds. */
const CLEAR = 1;
/** Glide for a bank that is still audible when it is handed a new chord, seconds. */
const RETUNE = 0.6;
/** Low-pass range driven by scroll wind. */
const FILTER_CLOSED = 300;
const FILTER_OPEN = 2400;
/** Sub drone level at home and away, dB. */
const DRONE_HOME = -20;
const DRONE_AWAY = -60;
/** Voice levels by role, dB (the triangle layer sits 6 dB under its sine). */
const ROLE_DB = [-4, -6, -6, -9] as const;

/** The breath: depth (gain), time to the bottom, hold, and the whole curve (seconds). */
const BREATH_FLOOR = 10 ** (-8 / 20);
const BREATH_ATTACK = 0.036;
const BREATH_HOLD = 0.08;
const BREATH_SECONDS = 1.7;
const BREATH_CURVE = buildBreath(48);

function buildBreath(points: number): number[] {
  const values: number[] = [];
  for (let i = 0; i < points; i++) {
    const t = (i / (points - 1)) * BREATH_SECONDS;
    if (t <= BREATH_ATTACK) {
      values.push(1 - (1 - BREATH_FLOOR) * (t / BREATH_ATTACK));
    } else if (t <= BREATH_ATTACK + BREATH_HOLD) {
      values.push(BREATH_FLOOR);
    } else {
      const k = (t - BREATH_ATTACK - BREATH_HOLD) / (BREATH_SECONDS - BREATH_ATTACK - BREATH_HOLD);
      // Breathing in: slow at first, then filling, then settling.
      const eased = 0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, k));
      values.push(BREATH_FLOOR + (1 - BREATH_FLOOR) * eased);
    }
  }
  return values;
}

/** Equal-power fade curves, 0 → 1 and 1 → 0. */
const FADE_STEPS = 32;
const FADE_IN = Array.from({ length: FADE_STEPS }, (_, i) => Math.sin((i / (FADE_STEPS - 1)) * (Math.PI / 2)));
const FADE_OUT = FADE_IN.map((_, i) => FADE_IN[FADE_STEPS - 1 - i] ?? 0);

interface Voice {
  readonly sine: Tone.Oscillator;
  readonly triangle: Tone.Oscillator;
}

interface Bank {
  readonly voices: Voice[];
  readonly gain: Tone.Gain;
}

export class Score {
  readonly output: Tone.Gain;

  private readonly banks: [Bank, Bank];
  /** The bank sounding now (the other is silent, or fading out). */
  private active: 0 | 1 = 0;
  private readonly drone: Tone.Oscillator;
  private readonly droneLevel: Tone.Volume;
  private readonly bed: Tone.Noise;
  private readonly filter: Tone.Filter;
  private readonly reverb: Tone.Reverb;
  private readonly trim: Tone.Volume;
  private readonly breathGain: Tone.Gain;
  private readonly lfo: Tone.LFO;
  private readonly pulse: Tone.MembraneSynth;
  private readonly pulseLevel: Tone.Volume;
  private readonly loop: Tone.Loop;
  private readonly bars: number;
  private readonly nodes: Tone.ToneAudioNode[] = [];
  private scene: SceneId = "open";
  /** The chord the sounding bank plays (or is gliding to). */
  private chord: Chord = PROGRESSIONS.open[0];
  /** Chord of the progression sounding now, and bars spent on it. */
  private step = 0;
  private barsOnChord = 0;
  private lastWind = -1;

  private constructor(reverb: Tone.Reverb) {
    this.output = new Tone.Gain(1);
    this.breathGain = new Tone.Gain(1).connect(this.output);
    this.trim = new Tone.Volume(TRIM.open).connect(this.breathGain);
    this.reverb = reverb;
    this.filter = new Tone.Filter({ type: "lowpass", frequency: FILTER_CLOSED, rolloff: -24, Q: 0.4 });
    this.filter.connect(this.reverb);
    this.reverb.connect(this.trim);

    const voiceBus = new Tone.Volume(-14).connect(this.filter);
    this.lfo = new Tone.LFO({ frequency: 0.07, min: -7, max: 7 }).start();
    // Opposite detune drift on the two layers: ±7 cents.
    const inverted = new Tone.Multiply(-1);
    this.lfo.connect(inverted);
    this.nodes.push(voiceBus, inverted);

    const makeBank = (level: number, chord: Chord): Bank => {
      const gain = new Tone.Gain(level).connect(voiceBus);
      const voices = chord.map((note, index) => {
        const frequency = Tone.Frequency(note).toFrequency();
        const db = ROLE_DB[index] ?? -9;
        const sine = new Tone.Oscillator({ type: "sine", frequency, volume: db });
        const triangle = new Tone.Oscillator({ type: "triangle", frequency, volume: db - 6 });
        this.lfo.connect(sine.detune);
        inverted.connect(triangle.detune);
        sine.connect(gain);
        triangle.connect(gain);
        sine.start();
        triangle.start();
        this.nodes.push(sine, triangle);
        return { sine, triangle };
      });
      this.nodes.push(gain);
      return { voices, gain };
    };
    const home = PROGRESSIONS.open[0];
    this.banks = [makeBank(1, home), makeBank(0, home)];

    this.droneLevel = new Tone.Volume(DRONE_AWAY).connect(this.filter);
    this.drone = new Tone.Oscillator({ type: "sine", frequency: "D1" }).connect(this.droneLevel).start();

    const band = new Tone.Filter({ type: "bandpass", frequency: 900, Q: 0.7 }).connect(this.filter);
    this.bed = new Tone.Noise({ type: "pink", volume: -34 }).connect(band).start();

    this.pulseLevel = new Tone.Volume(-60).connect(this.reverb);
    this.pulse = new Tone.MembraneSynth({
      pitchDecay: 0.04,
      octaves: 3,
      envelope: { attack: 0.002, decay: 0.32, sustain: 0, release: 0.2 },
      volume: -18,
    }).connect(this.pulseLevel);
    const transport = Tone.getTransport();
    transport.bpm.value = 96;
    this.loop = new Tone.Loop((time) => this.pulse.triggerAttackRelease("A1", "16n", time), "4n").start(0);
    // The progression counts bars on the transport, so chords change on the downbeat.
    this.bars = transport.scheduleRepeat((time) => this.onBar(time), "1m", "1m");

    this.nodes.push(this.droneLevel, this.drone, band, this.bed, this.pulse, this.pulseLevel);
  }

  static async create(): Promise<Score> {
    const reverb = new Tone.Reverb({ decay: 9, wet: 0.35, preDelay: 0.04 });
    await reverb.ready;
    const score = new Score(reverb);
    Tone.getTransport().start();
    return score;
  }

  /** 0..1 position within the current beat, from the transport (for the streams' pulse). */
  beatPhase(): number {
    const transport = Tone.getTransport();
    return (transport.seconds * (transport.bpm.value / 60)) % 1;
  }

  /** Swell in from silence: the cold open's sub-drone. */
  swellIn(seconds: number): void {
    this.output.gain.setValueAtTime(0, Tone.now());
    this.output.gain.rampTo(1, seconds);
    this.setScene("open", true);
  }

  /** A new key: glide the sounding chord to the scene's home chord, and start its progression there. */
  setScene(scene: SceneId, immediate = false): void {
    if (scene === this.scene && !immediate) return;
    this.scene = scene;
    this.step = 0;
    this.barsOnChord = 0;
    const now = Tone.now();
    const seconds = immediate ? 0.01 : GLIDE;
    const sounding = this.banks[this.active];
    const silent = this.banks[this.active === 0 ? 1 : 0];
    // A crossfade in progress makes way: the sounding bank carries the key change alone.
    this.fade(silent.gain, 0, immediate ? 0.01 : CLEAR, now);
    this.fade(sounding.gain, 1, immediate ? 0.01 : CLEAR, now);
    this.chord = PROGRESSIONS[scene][0];
    this.tune(sounding, this.chord, now, seconds);

    const home = scene === "open" || scene === "contact";
    this.droneLevel.volume.rampTo(home ? DRONE_HOME : DRONE_AWAY, immediate ? 0.01 : 4);
    this.pulseLevel.volume.rampTo(scene === "analytics" ? 0 : -60, 1.5);
    this.trim.volume.rampTo(TRIM[scene], seconds);
  }

  /** "How I work" alternates B minor and G, one per statement. */
  setStatement(index: number): void {
    if (this.scene !== "principles") return;
    const progression = PROGRESSIONS.principles;
    this.crossfadeTo(progression[index % progression.length] ?? progression[0], Tone.now());
  }

  /** A formation locked: the score ducks and breathes back in, under the shimmer. */
  breathe(): void {
    const now = Tone.now();
    const gain = this.breathGain.gain;
    gain.cancelAndHoldAtTime(now);
    gain.setValueCurveAtTime(BREATH_CURVE, now, BREATH_SECONDS);
  }

  /** Scroll wind 0..1 opens the low-pass. */
  setWind(strength: number): void {
    const clamped = Math.min(1, Math.max(0, strength));
    if (Math.abs(clamped - this.lastWind) < 0.01) return;
    this.lastWind = clamped;
    // Exponential mapping so the opening sounds even across the range.
    const frequency = FILTER_CLOSED * (FILTER_OPEN / FILTER_CLOSED) ** clamped;
    this.filter.frequency.rampTo(frequency, 0.12);
  }

  dispose(): void {
    Tone.getTransport().clear(this.bars);
    this.loop.dispose();
    this.lfo.dispose();
    for (const node of this.nodes) node.dispose();
    this.filter.dispose();
    this.reverb.dispose();
    this.trim.dispose();
    this.breathGain.dispose();
    this.output.dispose();
  }

  /** Every downbeat: after four bars on a chord, move to the next one. */
  private onBar(time: number): void {
    if (STATEMENT_DRIVEN.has(this.scene)) return;
    this.barsOnChord += 1;
    if (this.barsOnChord < BARS_PER_CHORD) return;
    this.barsOnChord = 0;
    const progression = PROGRESSIONS[this.scene];
    this.step = (this.step + 1) % progression.length;
    this.crossfadeTo(progression[this.step] ?? progression[0], time);
  }

  /** The silent bank takes the new chord and fades in while the sounding one fades out. */
  private crossfadeTo(chord: Chord, time: number): void {
    if (chord === this.chord) return;
    this.chord = chord;
    const incoming: 0 | 1 = this.active === 0 ? 1 : 0;
    const from = this.banks[this.active];
    const to = this.banks[incoming];
    // A silent bank retunes in place; one still fading out (a statement soon
    // after a key change) glides there instead, so no pitch jumps out.
    const audible = to.gain.gain.getValueAtTime(time) > 0.02;
    this.tune(to, chord, time, audible ? RETUNE : 0);
    this.fade(from.gain, 0, CROSSFADE, time);
    this.fade(to.gain, 1, CROSSFADE, time);
    this.active = incoming;
  }

  private tune(bank: Bank, chord: Chord, time: number, seconds: number): void {
    chord.forEach((note, index) => {
      const voice = bank.voices[index];
      if (!voice) return;
      const frequency = Tone.Frequency(note).toFrequency();
      for (const osc of [voice.sine, voice.triangle]) {
        if (seconds <= 0) {
          osc.frequency.cancelAndHoldAtTime(time);
          osc.frequency.setValueAtTime(frequency, time);
        } else {
          osc.frequency.cancelAndHoldAtTime(time);
          osc.frequency.exponentialRampToValueAtTime(frequency, time + seconds);
        }
      }
    });
  }

  /** Equal-power fade of a bank from wherever it is now to `target` (0 or 1). */
  private fade(gain: Tone.Gain, target: 0 | 1, seconds: number, time: number): void {
    const param = gain.gain;
    param.cancelAndHoldAtTime(time);
    const start = param.getValueAtTime(time);
    if (Math.abs(start - target) < 1e-3) {
      param.setValueAtTime(target, time);
      return;
    }
    const shape = target === 1 ? FADE_IN : FADE_OUT;
    // Scale the shape so it begins where the gain is.
    const curve = shape.map((value) => (target === 1 ? start + (1 - start) * value : start * value));
    param.setValueCurveAtTime(curve, time, seconds);
  }
}
