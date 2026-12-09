/**
 * A peak limiter that adds no level of its own.
 *
 * The Web Audio DynamicsCompressorNode applies an automatic make-up gain
 * (Web Audio spec, "DynamicsCompressorNode", makeup gain): with a -15 dB
 * threshold at 20:1 it lifts everything by 8.55 dB, so a "limiter" built on
 * it boosts the whole mix and then squashes it. With a hard knee the make-up
 * is exactly (1 / curve(1.0)) ^ 0.6, that is 0.6 * |threshold| * (1 - 1/ratio)
 * dB, which this module cancels with a gain right after the compressor.
 * Measured in Chrome to the third decimal at -15/-16/-18 dB and 12:1/20:1;
 * Firefox and Safari share the same compressor kernel.
 */

export interface LimiterOptions {
  /** dBFS; signals above it are held down at the ratio. */
  readonly threshold: number;
  readonly ratio?: number;
  /** Seconds. */
  readonly attack?: number;
  readonly release?: number;
}

export interface Limiter {
  readonly input: DynamicsCompressorNode;
  readonly output: GainNode;
  disconnect(): void;
}

/** The spec's make-up gain for a hard-knee compressor, in dB. */
export function makeupDb(threshold: number, ratio: number): number {
  return -0.6 * threshold * (1 - 1 / ratio);
}

export function createLimiter(context: BaseAudioContext, options: LimiterOptions): Limiter {
  const ratio = options.ratio ?? 20;
  const input = context.createDynamicsCompressor();
  input.threshold.value = options.threshold;
  input.knee.value = 0;
  input.ratio.value = ratio;
  input.attack.value = options.attack ?? 0.002;
  input.release.value = options.release ?? 0.1;
  const output = context.createGain();
  output.gain.value = 10 ** (-makeupDb(options.threshold, ratio) / 20);
  input.connect(output);
  return {
    input,
    output,
    disconnect(): void {
      input.disconnect();
      output.disconnect();
    },
  };
}
