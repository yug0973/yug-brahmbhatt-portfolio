/**
 * The gate's own sound, in plain Web Audio: it has to answer the first
 * press at once, before the score engine (Tone.js) has even loaded.
 *
 *   riser    a sub sine (36 → 58 Hz) with its octave, plus band-passed air
 *            sweeping 240 → 2200 Hz; every level follows the hold, so
 *            letting go early lets it sink back
 *   impact   on completion: a pitched-down sine thump and a short low
 *            noise burst
 *
 * Everything runs through one bus with a limiter in front of the output
 * (limiter.ts, which cancels the browser compressor's make-up gain); the
 * loudest moment, the hold at full, measures about -15 dBFS at the speakers.
 * An analyser on the output feeds the sound toggle's bars.
 */
import { BandReader, createBandAnalyser } from "./bands";
import { createLimiter, type Limiter } from "./limiter";

/** Bus level and the impact's peak, linear. 0.18 ≈ -15 dBFS. */
const BUS_GAIN = 0.9;
const RISER_PEAK = 0.11;
const IMPACT_PEAK = 0.18;
/** The bus limiter's threshold, dBFS: the impact's attack is held here. */
const LIMIT_DB = -16;
/** Seconds the level glides when it follows the hold. */
const FOLLOW = 0.05;

function noiseBuffer(context: AudioContext, seconds: number): AudioBuffer {
  const length = Math.round(context.sampleRate * seconds);
  const buffer = context.createBuffer(1, length, context.sampleRate);
  const data = buffer.getChannelData(0);
  // Deterministic noise: the same texture on every visit.
  let seed = 0x2f6b;
  for (let i = 0; i < length; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    data[i] = (seed / 0x7fffffff) * 2 - 1;
  }
  return buffer;
}

export class GateSound {
  private readonly context: AudioContext;
  private readonly bus: GainNode;
  private readonly riser: GainNode;
  private readonly sub: OscillatorNode;
  private readonly octave: OscillatorNode;
  private readonly air: AudioBufferSourceNode;
  private readonly airFilter: BiquadFilterNode;
  private readonly noise: AudioBuffer;
  private readonly bands: BandReader;
  private readonly limiter: Limiter;
  private muted = false;
  private finished = false;

  constructor(context: AudioContext) {
    this.context = context;
    // The browser's compressor adds its own make-up gain; this one cancels it (limiter.ts).
    this.limiter = createLimiter(context, { threshold: LIMIT_DB, ratio: 12, attack: 0.002, release: 0.12 });
    this.limiter.output.connect(context.destination);
    const analyser = createBandAnalyser(context);
    this.limiter.output.connect(analyser);
    this.bands = new BandReader(analyser);

    this.bus = context.createGain();
    this.bus.gain.value = BUS_GAIN;
    this.bus.connect(this.limiter.input);

    this.riser = context.createGain();
    this.riser.gain.value = 0;
    this.riser.connect(this.bus);

    this.sub = context.createOscillator();
    this.sub.type = "sine";
    this.sub.frequency.value = 36;
    this.sub.connect(this.riser);

    const octaveGain = context.createGain();
    octaveGain.gain.value = 0.32;
    octaveGain.connect(this.riser);
    this.octave = context.createOscillator();
    this.octave.type = "triangle";
    this.octave.frequency.value = 72;
    this.octave.connect(octaveGain);

    this.noise = noiseBuffer(context, 2);
    this.airFilter = context.createBiquadFilter();
    this.airFilter.type = "bandpass";
    this.airFilter.frequency.value = 240;
    this.airFilter.Q.value = 1.4;
    const airGain = context.createGain();
    airGain.gain.value = 0.22;
    this.airFilter.connect(airGain);
    airGain.connect(this.riser);
    this.air = context.createBufferSource();
    this.air.buffer = this.noise;
    this.air.loop = true;
    this.air.connect(this.airFilter);

    this.sub.start();
    this.octave.start();
    this.air.start();
  }

  /** Follow the hold, 0..1. */
  setProgress(progress: number): void {
    if (this.finished) return;
    const p = Math.min(1, Math.max(0, progress));
    const now = this.context.currentTime;
    const level = this.muted ? 0 : RISER_PEAK * p * p;
    this.riser.gain.setTargetAtTime(level, now, FOLLOW);
    this.sub.frequency.setTargetAtTime(36 + 22 * p, now, FOLLOW);
    this.octave.frequency.setTargetAtTime(72 + 44 * p, now, FOLLOW);
    this.airFilter.frequency.setTargetAtTime(240 + 1960 * p * p, now, FOLLOW);
  }

  /** The four bands of the gate's output, for the toggle; false once it has gone quiet for good. */
  readBands(out: Float32Array): boolean {
    if (this.muted) return false;
    this.bands.read(out);
    return true;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    const now = this.context.currentTime;
    this.bus.gain.setTargetAtTime(muted ? 0 : BUS_GAIN, now, 0.03);
  }

  /** The hold completed: cut the riser into the impact, then release everything. */
  impact(): void {
    if (this.finished) return;
    this.finished = true;
    const context = this.context;
    const now = context.currentTime;

    this.riser.gain.cancelScheduledValues(now);
    this.riser.gain.setValueAtTime(this.riser.gain.value, now);
    this.riser.gain.linearRampToValueAtTime(0, now + 0.04);

    const thump = context.createOscillator();
    thump.type = "sine";
    thump.frequency.setValueAtTime(96, now);
    thump.frequency.exponentialRampToValueAtTime(34, now + 0.7);
    const thumpGain = context.createGain();
    thumpGain.gain.setValueAtTime(0, now);
    thumpGain.gain.linearRampToValueAtTime(IMPACT_PEAK, now + 0.006);
    thumpGain.gain.exponentialRampToValueAtTime(0.0008, now + 1.4);
    thump.connect(thumpGain);
    thumpGain.connect(this.bus);
    thump.start(now);
    thump.stop(now + 1.5);

    const burst = context.createBufferSource();
    burst.buffer = this.noise;
    const burstFilter = context.createBiquadFilter();
    burstFilter.type = "lowpass";
    burstFilter.frequency.setValueAtTime(1800, now);
    burstFilter.frequency.exponentialRampToValueAtTime(160, now + 0.5);
    const burstGain = context.createGain();
    burstGain.gain.setValueAtTime(IMPACT_PEAK * 0.45, now);
    burstGain.gain.exponentialRampToValueAtTime(0.0005, now + 0.6);
    burst.connect(burstFilter);
    burstFilter.connect(burstGain);
    burstGain.connect(this.bus);
    burst.start(now);
    burst.stop(now + 0.65);

    // Free the riser's sources once the tail has gone.
    window.setTimeout(() => this.dispose(), 2000);
  }

  /** Stop and disconnect everything (the score engine takes the context over). */
  dispose(): void {
    this.finished = true;
    for (const source of [this.sub, this.octave, this.air]) {
      try {
        source.stop();
      } catch {
        /* already stopped */
      }
      source.disconnect();
    }
    this.riser.disconnect();
  }
}
