/**
 * Wings: a soft flutter of many birds, as loud as the flock is close.
 *
 * One pink noise feeds three bands of air (1.1, 2.3 and 4.2 kHz). Each band
 * beats at its own wing rate (11, 15 and 19 Hz), every rate drifting ±15%
 * on its own slow cycle, and a cubed beat shape makes each stroke a short
 * puff rather than a tremolo. The three are spread a little across the
 * stereo field, and the whole texture is panned to where the close birds
 * are.
 *
 * Its level follows how many birds fly close to the lens (flock/hearing.ts):
 * silent while the flock is gathered into a formation; with the free flock
 * near the lens its puffs peak between -35 and -31 dBFS at the speakers.
 * That is well under the score's -15 to -21 dBFS peaks, but the score is a
 * dark bed with almost nothing above 450 Hz, so the air bands sit in a
 * room of their own. Original, synthesised at
 * runtime (public/audio/CREDITS.md).
 */
import * as Tone from "tone";

/** Air bands: centre (Hz), wing rate (Hz), level (dB), place in the stereo field. */
const BANDS = [
  { frequency: 1100, rate: 11, db: 0, pan: -0.35 },
  { frequency: 2300, rate: 15, db: -3, pan: 0.3 },
  { frequency: 4200, rate: 19, db: -8, pan: 0 },
] as const;
/** Wing rates drift by this share, each on its own slow cycle (Hz). */
const DRIFT = 0.15;
const DRIFT_RATES = [0.13, 0.19, 0.23] as const;
/** Level at near = 1, dB, and the curve from near to level. */
const FULL_DB = -4;
const CURVE = 1.6;
/** Seconds the level and the pan take to follow the flock. */
const FOLLOW = 0.45;

export class WingFlutter {
  readonly output: Tone.Gain;

  private readonly level: Tone.Gain;
  private readonly panner: Tone.Panner;
  private readonly noise: Tone.Noise;
  private readonly nodes: Tone.ToneAudioNode[] = [];

  constructor() {
    this.output = new Tone.Gain(Tone.dbToGain(FULL_DB));
    this.panner = new Tone.Panner(0).connect(this.output);
    this.level = new Tone.Gain(0).connect(this.panner);
    // Keep it airy: nothing under the score's register, nothing harsh on top.
    const air = new Tone.Filter({ type: "lowpass", frequency: 6000, rolloff: -12 }).connect(this.level);
    const floor = new Tone.Filter({ type: "highpass", frequency: 650, rolloff: -12 }).connect(air);
    this.noise = new Tone.Noise({ type: "pink" }).start();
    this.nodes.push(air, floor);

    BANDS.forEach((band, index) => {
      const filter = new Tone.Filter({ type: "bandpass", frequency: band.frequency, Q: 1.1 });
      const stroke = new Tone.Gain(0);
      const place = new Tone.Panner(band.pan);
      const trim = new Tone.Gain(Tone.dbToGain(band.db));
      this.noise.connect(filter);
      filter.chain(stroke, trim, place, floor);

      // The wing beat: 0..1, cubed so each stroke is a short puff.
      const beat = new Tone.LFO({ frequency: band.rate, min: 0, max: 1, phase: index * 120 }).start();
      const puff = new Tone.Pow(3);
      beat.chain(puff, stroke.gain);
      // The rate wanders, so the birds never beat in step.
      const wander = new Tone.LFO({
        frequency: DRIFT_RATES[index] ?? 0.17,
        min: band.rate * (1 - DRIFT),
        max: band.rate * (1 + DRIFT),
      }).start();
      wander.connect(beat.frequency);
      this.nodes.push(filter, stroke, place, trim, beat, puff, wander);
    });
  }

  /** The flock, heard: near 0..1 (birds close to the lens), and where they are (-1..1). */
  follow(near: number, pan: number): void {
    const now = Tone.now();
    const level = Math.min(1, Math.max(0, near)) ** CURVE;
    this.level.gain.cancelScheduledValues(now);
    this.level.gain.setTargetAtTime(level, now, FOLLOW / 3);
    this.panner.pan.cancelScheduledValues(now);
    this.panner.pan.setTargetAtTime(Math.min(0.8, Math.max(-0.8, pan)), now, FOLLOW / 3);
  }

  /** No flock to hear (the document version, or the grid cannot be read): the wings go quiet. */
  silence(): void {
    this.follow(0, 0);
  }

  dispose(): void {
    this.noise.dispose();
    for (const node of this.nodes) node.dispose();
    this.level.dispose();
    this.panner.dispose();
    this.output.dispose();
  }
}
