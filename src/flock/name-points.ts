/**
 * The name formation, sampled from the heading itself.
 *
 * The heading is split into characters (titles.ts does that for every
 * title). Each character is redrawn on an offscreen canvas at exactly the
 * box the browser laid it out in, in the heading's own computed font, so the
 * flock writes the name where the DOM will show it: the crossfade from birds
 * to text is pixel-aligned at any size, on any layout, in any font.
 *
 * Samples favour the glyph outlines (every edge pixel) over the interior
 * (a jittered 3 px grid), so the name reads crisp even as light points.
 * Each sample also carries its write order: letter by letter in reading
 * order, and within a letter the outline before the fill, each from the top
 * down. The flock writes the name in that order and unwrites it in the same
 * order (formations.ts, Points).
 */
import { createRandom } from "./state";

/** Interior grid step and edge test distance, CSS pixels. */
const INTERIOR_STEP = 3;
const EDGE_REACH = 2;
/** Keep one edge pixel in this many (edges are dense). */
const EDGE_EVERY = 2;
/** How long to wait for webfonts before sampling with whatever is ready. */
const FONT_TIMEOUT_MS = 2500;
/**
 * Write order within a letter's turn (0..1): the outline lands over its
 * first part, the fill from a little before the outline is done to the end.
 */
const OUTLINE_SPAN = 0.45;
const FILL_FROM = 0.35;
/** How far one letter's turn runs on into the next letter's, in letters. */
const LETTER_OVERLAP = 0.6;
/** Share of a sample's place in its turn left to chance (the rest is how far down the letter it is). */
const ORDER_NOISE = 0.25;

export interface NameSamples {
  /** World positions on the formation plane, x/y pairs. */
  readonly xy: Float32Array;
  /** Write order per sample, 0 (written first) .. 1. */
  readonly order: Float32Array;
  readonly count: number;
  /** World units per CSS pixel, for jitter. */
  readonly spacing: number;
}

/** The canvas's width keywords and the font-stretch percentage each stands for. */
const STRETCH_KEYWORDS: ReadonlyArray<readonly [CanvasFontStretch, number]> = [
  ["ultra-condensed", 50],
  ["extra-condensed", 62.5],
  ["condensed", 75],
  ["semi-condensed", 87.5],
  ["normal", 100],
  ["semi-expanded", 112.5],
  ["expanded", 125],
  ["extra-expanded", 150],
  ["ultra-expanded", 200],
];

/** The canvas keyword nearest a computed font-stretch ("150%" or a keyword). */
function stretchKeyword(computed: string): CanvasFontStretch {
  const named = STRETCH_KEYWORDS.find(([keyword]) => keyword === computed);
  if (named) return named[0];
  const percent = Number.parseFloat(computed);
  if (!Number.isFinite(percent)) return "normal";
  let best = STRETCH_KEYWORDS[4] ?? (["normal", 100] as const);
  for (const entry of STRETCH_KEYWORDS) {
    if (Math.abs(entry[1] - percent) < Math.abs(best[1] - percent)) best = entry;
  }
  return best[0];
}

/**
 * Set a 2D context to draw `element`'s text exactly as the page does (font,
 * width, kerning) and return that text with its text-transform applied.
 */
export function useElementFont(context: CanvasRenderingContext2D, element: HTMLElement): string {
  const style = getComputedStyle(element);
  context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  // The canvas takes only keyword widths; the display face's 62.5% is one
  // (extra-condensed).
  context.fontStretch = stretchKeyword(style.fontStretch);
  context.fontKerning = "normal";
  const raw = element.textContent ?? "";
  return style.textTransform === "uppercase" ? raw.toLocaleUpperCase(document.documentElement.lang || undefined) : raw;
}

/** Resolve once the page's webfonts are ready (or after a timeout). */
export async function loadDisplayFont(): Promise<void> {
  if (!("fonts" in document)) return;
  const timeout = new Promise<void>((resolve) => window.setTimeout(resolve, FONT_TIMEOUT_MS));
  await Promise.race([document.fonts.ready.then(() => undefined), timeout]);
}

/** A letter's box on the sampling canvas. */
interface Cell {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** The letter a sample belongs to: the box it falls in, else the nearest. */
function letterOf(cells: readonly Cell[], x: number, y: number): number {
  let best = 0;
  let bestDistance = Number.POSITIVE_INFINITY;
  cells.forEach((cell, index) => {
    const dx = Math.max(cell.left - x, 0, x - cell.right);
    const dy = Math.max(cell.top - y, 0, y - cell.bottom);
    const distance = dx * dx + dy * dy;
    if (distance < bestDistance) {
      best = index;
      bestDistance = distance;
    }
  });
  return best;
}

/**
 * Sample the split characters of a heading. `toWorld` maps viewport CSS
 * pixels to formation-plane world units.
 */
export function sampleHeading(
  chars: readonly HTMLElement[],
  toWorld: (x: number, y: number) => { x: number; y: number },
  worldPerPixel: number,
): NameSamples {
  const boxes = chars.map((char) => ({ char, rect: char.getBoundingClientRect() })).filter(({ rect }) => rect.width > 0);
  if (boxes.length === 0) return { xy: new Float32Array(0), order: new Float32Array(0), count: 0, spacing: 0 };

  // Serifs and round letters overhang their boxes a little: room for them.
  const largest = Math.max(...boxes.map(({ char }) => Number.parseFloat(getComputedStyle(char).fontSize) || 0));
  const pad = Math.ceil(Math.max(8, largest * 0.2));
  const left = Math.min(...boxes.map(({ rect }) => rect.left)) - pad;
  const top = Math.min(...boxes.map(({ rect }) => rect.top)) - pad;
  const right = Math.max(...boxes.map(({ rect }) => rect.right)) + pad;
  const bottom = Math.max(...boxes.map(({ rect }) => rect.bottom)) + pad;
  const width = Math.ceil(right - left);
  const height = Math.ceil(bottom - top);

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("Portfolio: 2D canvas unavailable for name sampling.");
  context.fillStyle = "#fff";
  context.textAlign = "left";
  context.textBaseline = "alphabetic";

  for (const { char, rect } of boxes) {
    const text = useElementFont(context, char);
    const metrics = context.measureText(text);
    const ascent = metrics.fontBoundingBoxAscent;
    const descent = metrics.fontBoundingBoxDescent;
    // The glyph's content area sits centred in its box (half-leading on each side).
    const baseline = rect.top - top + (rect.height - (ascent + descent)) / 2 + ascent;
    context.fillText(text, rect.left - left, baseline);
  }

  const { data } = context.getImageData(0, 0, width, height);
  const inside = (x: number, y: number): boolean =>
    x >= 0 && y >= 0 && x < width && y < height && (data[(y * width + x) * 4 + 3] ?? 0) > 128;

  const random = createRandom(0x9a3e);
  const found: number[] = [];
  const outline: boolean[] = [];
  let edgeCount = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!inside(x, y)) continue;
      const edge =
        !inside(x - EDGE_REACH, y) || !inside(x + EDGE_REACH, y) || !inside(x, y - EDGE_REACH) || !inside(x, y + EDGE_REACH);
      if (edge) {
        if (edgeCount++ % EDGE_EVERY === 0) {
          found.push(x, y);
          outline.push(true);
        }
      } else if (x % INTERIOR_STEP === 0 && y % INTERIOR_STEP === 0) {
        found.push(x + (random() - 0.5) * INTERIOR_STEP, y + (random() - 0.5) * INTERIOR_STEP);
        outline.push(false);
      }
    }
  }

  const cells: Cell[] = boxes.map(({ rect }) => ({
    left: rect.left - left,
    top: rect.top - top,
    right: rect.right - left,
    bottom: rect.bottom - top,
  }));
  const letters = cells.length;
  const count = found.length / 2;
  const xy = new Float32Array(count * 2);
  const order = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const cx = found[i * 2] ?? 0;
    const cy = found[i * 2 + 1] ?? 0;
    const world = toWorld(cx + left, cy + top);
    xy[i * 2] = world.x;
    xy[i * 2 + 1] = world.y;

    // Its letter's turn, and its place in that turn: outline or fill, then how far down.
    const letter = letterOf(cells, cx, cy);
    const cell = cells[letter];
    const down = cell ? Math.min(1, Math.max(0, (cy - cell.top) / Math.max(1, cell.bottom - cell.top))) : 0;
    const place = down * (1 - ORDER_NOISE) + random() * ORDER_NOISE;
    const phase = outline[i] ? place * OUTLINE_SPAN : FILL_FROM + place * (1 - FILL_FROM);
    order[i] = (letter + phase * (1 + LETTER_OVERLAP)) / (letters + LETTER_OVERLAP);
  }
  return { xy, order, count, spacing: worldPerPixel };
}

/** Spread the samples over `count` particles: xyz, and the write order in w. */
export function fillNamePoints(data: Float32Array, count: number, samples: NameSamples): void {
  data.fill(0);
  if (samples.count === 0) return;
  const random = createRandom(0x7a11);
  const jitter = samples.spacing * 0.8;
  for (let i = 0; i < count; i++) {
    // A large odd stride spreads neighbouring indices across the glyphs.
    const j = (i * 7919) % samples.count;
    const o = i * 4;
    data[o] = (samples.xy[j * 2] ?? 0) + (random() - 0.5) * jitter;
    data[o + 1] = (samples.xy[j * 2 + 1] ?? 0) + (random() - 0.5) * jitter;
    data[o + 2] = (random() - 0.5) * 0.04;
    data[o + 3] = samples.order[j] ?? 0;
  }
}
