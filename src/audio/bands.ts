/**
 * Four frequency bands of what is actually playing, for the sound toggle's
 * bars. Shared by the gate's plain Web Audio graph and the score engine,
 * so the bars read the same before and after the hand-over.
 *
 * The score is a dark, low-passed bed: measured on the limiter output,
 * almost all of it sits between 45 and 450 Hz (above that it is 40 dB down
 * until the scroll wind opens the filter), and the sub drone below 90 Hz
 * plays only at the open and in the credits. So the four bands split that
 * range where every scene has something in each: the sub and low end, then
 * three bands of the pads. A band's level is its total power, mapped from
 * its own 16 dB window to 0..1; the windows put each band's median, over
 * all scenes, a little above half height (medians measured at the
 * speakers: about -45, -43, -46 and -46 dB of band power).
 */

export const BAND_COUNT = 4;

/** Band edges, Hz. */
const EDGES_HZ = [45, 141, 200, 282, 450] as const;
/** Each band's zero (dBFS); full height is this plus RANGE_DB. */
const FLOOR_DB = [-54, -52, -55.5, -54.5] as const;
const RANGE_DB = 16;

export function createBandAnalyser(context: BaseAudioContext): AnalyserNode {
  const analyser = context.createAnalyser();
  // 2048 points: about 23 Hz a bin at 48 kHz, so each band spans several bins.
  analyser.fftSize = 2048;
  analyser.smoothingTimeConstant = 0.4;
  analyser.minDecibels = -110;
  analyser.maxDecibels = -10;
  return analyser;
}

export class BandReader {
  private readonly analyser: AnalyserNode;
  private readonly bins: Float32Array<ArrayBuffer>;
  private readonly ranges: Array<readonly [number, number]>;

  constructor(analyser: AnalyserNode) {
    this.analyser = analyser;
    this.bins = new Float32Array(analyser.frequencyBinCount);
    const hzPerBin = analyser.context.sampleRate / analyser.fftSize;
    this.ranges = [];
    for (let band = 0; band < BAND_COUNT; band++) {
      const from = Math.max(1, Math.round((EDGES_HZ[band] ?? 0) / hzPerBin));
      const to = Math.max(from + 1, Math.round((EDGES_HZ[band + 1] ?? 0) / hzPerBin));
      this.ranges.push([from, Math.min(to, this.bins.length)]);
    }
  }

  /** Fill `out` (length 4) with 0..1 levels, low to high. */
  read(out: Float32Array): void {
    this.analyser.getFloatFrequencyData(this.bins);
    for (let band = 0; band < BAND_COUNT; band++) {
      const [from, to] = this.ranges[band] ?? [1, 2];
      let power = 0;
      for (let i = from; i < to; i++) {
        const db = this.bins[i] ?? -Infinity;
        if (Number.isFinite(db)) power += 10 ** (db / 10);
      }
      const db = 10 * Math.log10(power + 1e-14);
      out[band] = Math.min(1, Math.max(0, (db - (FLOOR_DB[band] ?? -60)) / RANGE_DB));
    }
  }
}
