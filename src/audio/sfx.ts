/**
 * The six sound effects, synthesised in the browser with an
 * OfflineAudioContext and packed into one audio sprite for Howler.
 *
 * Original work, generated from code: no samples, no downloads, no
 * licence to track (see public/audio/CREDITS.md). Rendering takes a few
 * milliseconds and happens only after the visitor turns sound on.
 *
 * Every effect sits on the score's home pitch, D, so the sprite never
 * clashes with the pad.
 */

export type SfxName = "riser" | "impact" | "whoosh" | "shimmer" | "tick" | "thud";

export interface SfxSprite {
  /** A WAV blob URL holding every effect back to back. */
  readonly url: string;
  /** Howler sprite map: name → [offset ms, duration ms]. */
  readonly sprite: Record<SfxName, [number, number]>;
}

const SAMPLE_RATE = 48_000;
/** Silence between effects in the sprite, seconds. */
const GAP = 0.1;
const D3 = 146.83;

interface Recipe {
  readonly name: SfxName;
  readonly seconds: number;
  /** Peak level after normalising, dBFS. */
  readonly peakDb: number;
  build(context: OfflineAudioContext, out: AudioNode): void;
}

function noiseBuffer(context: BaseAudioContext, seconds: number, seed: number): AudioBuffer {
  const buffer = context.createBuffer(2, Math.ceil(seconds * context.sampleRate), context.sampleRate);
  let state = seed >>> 0;
  for (let channel = 0; channel < 2; channel++) {
    const data = buffer.getChannelData(channel);
    for (let i = 0; i < data.length; i++) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      data[i] = state / 2147483648 - 1;
    }
  }
  return buffer;
}

function noiseSource(context: OfflineAudioContext, seconds: number, seed: number): AudioBufferSourceNode {
  const source = context.createBufferSource();
  source.buffer = noiseBuffer(context, seconds, seed);
  return source;
}

const RECIPES: readonly Recipe[] = [
  {
    // Filtered noise and a rising D, swelling into the lock.
    name: "riser",
    seconds: 3.2,
    peakDb: -6,
    build(context, out) {
      const end = 3.2;
      const noise = noiseSource(context, end, 11);
      const band = context.createBiquadFilter();
      band.type = "bandpass";
      band.frequency.setValueAtTime(220, 0);
      band.frequency.exponentialRampToValueAtTime(4200, end);
      band.Q.setValueAtTime(0.8, 0);
      band.Q.linearRampToValueAtTime(4, end);
      const noiseGain = context.createGain();
      noiseGain.gain.setValueAtTime(0.0001, 0);
      noiseGain.gain.exponentialRampToValueAtTime(0.9, end - 0.15);
      noiseGain.gain.linearRampToValueAtTime(0, end);
      noise.connect(band).connect(noiseGain).connect(out);

      const tone = context.createOscillator();
      tone.type = "sine";
      tone.frequency.setValueAtTime(D3, 0);
      tone.frequency.exponentialRampToValueAtTime(D3 * 4, end);
      const toneGain = context.createGain();
      toneGain.gain.setValueAtTime(0.0001, 0);
      toneGain.gain.exponentialRampToValueAtTime(0.35, end - 0.15);
      toneGain.gain.linearRampToValueAtTime(0, end);
      tone.connect(toneGain).connect(out);

      noise.start(0);
      tone.start(0);
      tone.stop(end);
    },
  },
  {
    // A dropping sub thump, a short dark burst, and a ringing low D.
    name: "impact",
    seconds: 1.6,
    peakDb: -3,
    build(context, out) {
      const thump = context.createOscillator();
      thump.type = "sine";
      thump.frequency.setValueAtTime(110, 0);
      thump.frequency.exponentialRampToValueAtTime(42, 0.18);
      const thumpGain = context.createGain();
      thumpGain.gain.setValueAtTime(1, 0);
      thumpGain.gain.exponentialRampToValueAtTime(0.0001, 1.1);
      thump.connect(thumpGain).connect(out);

      const burst = noiseSource(context, 0.5, 23);
      const dark = context.createBiquadFilter();
      dark.type = "lowpass";
      dark.frequency.setValueAtTime(2400, 0);
      dark.frequency.exponentialRampToValueAtTime(180, 0.35);
      const burstGain = context.createGain();
      burstGain.gain.setValueAtTime(0.6, 0);
      burstGain.gain.exponentialRampToValueAtTime(0.0001, 0.45);
      burst.connect(dark).connect(burstGain).connect(out);

      const ring = context.createOscillator();
      ring.type = "triangle";
      ring.frequency.setValueAtTime(D3 / 2, 0);
      const ringGain = context.createGain();
      ringGain.gain.setValueAtTime(0.0001, 0);
      ringGain.gain.exponentialRampToValueAtTime(0.25, 0.02);
      ringGain.gain.exponentialRampToValueAtTime(0.0001, 1.6);
      ring.connect(ringGain).connect(out);

      for (const node of [thump, burst, ring]) node.start(0);
      thump.stop(1.2);
      ring.stop(1.6);
    },
  },
  {
    // Air moving past: band-passed noise sweeping down, wide and soft.
    name: "whoosh",
    seconds: 2,
    peakDb: -9,
    build(context, out) {
      const noise = noiseSource(context, 2, 37);
      const band = context.createBiquadFilter();
      band.type = "bandpass";
      band.Q.value = 1.4;
      band.frequency.setValueAtTime(2600, 0);
      band.frequency.exponentialRampToValueAtTime(260, 2);
      const gain = context.createGain();
      gain.gain.setValueAtTime(0.0001, 0);
      gain.gain.exponentialRampToValueAtTime(1, 0.55);
      gain.gain.exponentialRampToValueAtTime(0.0001, 2);
      noise.connect(band).connect(gain).connect(out);
      noise.start(0);
    },
  },
  {
    // High partials of D, slightly detuned, trembling as they fade.
    name: "shimmer",
    seconds: 1.4,
    peakDb: -12,
    build(context, out) {
      const partials = [D3 * 8, D3 * 12, D3 * 18, D3 * 8 * 1.004];
      const tremolo = context.createOscillator();
      tremolo.frequency.value = 9;
      const depth = context.createGain();
      depth.gain.value = 0.35;
      const sum = context.createGain();
      sum.gain.value = 0.65;
      tremolo.connect(depth).connect(sum.gain);
      partials.forEach((frequency, index) => {
        const osc = context.createOscillator();
        osc.type = "sine";
        osc.frequency.value = frequency;
        const gain = context.createGain();
        const start = index * 0.04;
        gain.gain.setValueAtTime(0.0001, 0);
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(0.4 / (index + 1), start + 0.05);
        gain.gain.exponentialRampToValueAtTime(0.0001, 1.4);
        osc.connect(gain).connect(sum);
        osc.start(0);
        osc.stop(1.4);
      });
      sum.connect(out);
      tremolo.start(0);
      tremolo.stop(1.4);
    },
  },
  {
    // A tiny, high, dry click for hover and focus.
    name: "tick",
    seconds: 0.06,
    peakDb: -20,
    build(context, out) {
      const osc = context.createOscillator();
      osc.type = "sine";
      osc.frequency.setValueAtTime(D3 * 16, 0);
      osc.frequency.exponentialRampToValueAtTime(D3 * 12, 0.05);
      const gain = context.createGain();
      gain.gain.setValueAtTime(1, 0);
      gain.gain.exponentialRampToValueAtTime(0.0001, 0.055);
      osc.connect(gain).connect(out);
      osc.start(0);
      osc.stop(0.06);
    },
  },
  {
    // A soft low knock for clicks and activation.
    name: "thud",
    seconds: 0.22,
    peakDb: -12,
    build(context, out) {
      const osc = context.createOscillator();
      osc.type = "sine";
      osc.frequency.setValueAtTime(D3 * 0.75, 0);
      osc.frequency.exponentialRampToValueAtTime(D3 * 0.375, 0.12);
      const gain = context.createGain();
      gain.gain.setValueAtTime(0.0001, 0);
      gain.gain.exponentialRampToValueAtTime(1, 0.004);
      gain.gain.exponentialRampToValueAtTime(0.0001, 0.22);
      osc.connect(gain).connect(out);
      osc.start(0);
      osc.stop(0.22);
    },
  },
];

async function render(recipe: Recipe): Promise<AudioBuffer> {
  const context = new OfflineAudioContext(2, Math.ceil(recipe.seconds * SAMPLE_RATE), SAMPLE_RATE);
  const out = context.createGain();
  out.connect(context.destination);
  recipe.build(context, out);
  const buffer = await context.startRendering();

  // Normalise to the recipe's peak.
  let peak = 0;
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    for (const sample of buffer.getChannelData(channel)) peak = Math.max(peak, Math.abs(sample));
  }
  const scale = peak > 0 ? 10 ** (recipe.peakDb / 20) / peak : 0;
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const data = buffer.getChannelData(channel);
    for (let i = 0; i < data.length; i++) data[i] = (data[i] ?? 0) * scale;
  }
  return buffer;
}

/** 16-bit PCM WAV of interleaved stereo samples. */
function encodeWav(left: Float32Array, right: Float32Array): Blob {
  const frames = left.length;
  const bytes = 44 + frames * 4;
  const view = new DataView(new ArrayBuffer(bytes));
  const ascii = (offset: number, text: string): void => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  ascii(0, "RIFF");
  view.setUint32(4, bytes - 8, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 2, true);
  view.setUint32(24, SAMPLE_RATE, true);
  view.setUint32(28, SAMPLE_RATE * 4, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 16, true);
  ascii(36, "data");
  view.setUint32(40, frames * 4, true);
  let offset = 44;
  for (let i = 0; i < frames; i++) {
    for (const channel of [left, right]) {
      const sample = Math.max(-1, Math.min(1, channel[i] ?? 0));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }
  return new Blob([view.buffer], { type: "audio/wav" });
}

/** Render every effect and pack them into one sprite. */
export async function buildSfxSprite(): Promise<SfxSprite> {
  const buffers = await Promise.all(RECIPES.map(render));
  const gapFrames = Math.round(GAP * SAMPLE_RATE);
  const total = buffers.reduce((sum, buffer) => sum + buffer.length + gapFrames, 0);
  const left = new Float32Array(total);
  const right = new Float32Array(total);
  const sprite = {} as Record<SfxName, [number, number]>;

  let cursor = 0;
  RECIPES.forEach((recipe, index) => {
    const buffer = buffers[index];
    if (!buffer) return;
    left.set(buffer.getChannelData(0), cursor);
    right.set(buffer.getChannelData(1), cursor);
    sprite[recipe.name] = [(cursor / SAMPLE_RATE) * 1000, (buffer.length / SAMPLE_RATE) * 1000];
    cursor += buffer.length + gapFrames;
  });

  return { url: URL.createObjectURL(encodeWav(left, right)), sprite };
}
