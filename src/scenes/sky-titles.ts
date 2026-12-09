/**
 * Sky titles: the Analytics Engine and AI Mentor credits set very large in
 * the scene itself, standing on the formation plane, so the formation runs
 * in front of the letters and behind them.
 *
 * Each title is redrawn from its heading: every split character at the box
 * the browser laid it out in, in the heading's own computed font (as the
 * name's samples are, flock/name-points.ts), onto a canvas shown on a plane
 * on the formation rig at z = 0. Two meshes share the canvas:
 *
 *   ink    the letters in bone gone a little violet, at a third of their
 *          strength: far type in the haze, drawn before the flock so every
 *          bird adds light over them
 *   depth  the same letters written to depth alone (alpha test). The flock
 *          is depth tested, and its woven lanes and branches stand just
 *          behind the plane on alternate sides (formations.ts): where a
 *          letter stands in front of one, the letter hides it
 *
 * The heading stays in the page for reading and assistive technology, and
 * keeps laying out the composition; while a sky title stands in for it,
 * its own letters are transparent (film.css, .has-sky-titles). The sky
 * title follows the heading's reveal (titles.ts) as a wipe in reading
 * order: in as far as the letters have come, out as they leave.
 *
 * Built only in the scroll film, where the work scene is pinned: a project
 * is laid out over the whole viewport, so its boxes are where it is on
 * screen.
 */
import { CanvasTexture, Color, Group, LinearFilter, Mesh, MeshBasicNodeMaterial, PlaneGeometry } from "three/webgpu";
import type { Vector2 } from "three/webgpu";
import { color, float, smoothstep, texture, uniform, uv } from "three/tsl";
import { ScrollTrigger } from "../core/motion";
import { PALETTE } from "../core/palette";
import type { Stage } from "../core/stage";
import { useElementFont } from "../flock/name-points";
import type { Titles } from "./titles";

const SELECTOR = "[data-sky-title]";
/** Class on the root while sky titles stand in for their headings. */
const ACTIVE_CLASS = "has-sky-titles";
/** The letters' colour, bone taken a quarter of the way to the haze, and their strength over the sky. */
const HAZE = 0.25;
const INK = 0.36;
/** Softness of the reveal's edge, as a share of the title's width. */
const SOFT = 0.2;
/** Room round the letters for serifs and overhangs, in ems of the largest letter. */
const PAD_EM = 0.2;
/** Canvas resolution: device pixels per CSS pixel at most, and the largest side. */
const MAX_RATIO = 2;
const MAX_SIDE = 4096;
/** Draw order: after the sky, clouds and land, before the flock (1). */
const INK_ORDER = 0.5;
const DEPTH_ORDER = 0.6;

interface Box {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** An element's layout position within `root`, untouched by transforms (the reveal scales and blurs letters). */
function offsetWithin(element: HTMLElement, root: HTMLElement): { x: number; y: number } | null {
  let x = 0;
  let y = 0;
  let node: HTMLElement | null = element;
  while (node && node !== root) {
    x += node.offsetLeft;
    y += node.offsetTop;
    node = node.offsetParent instanceof HTMLElement ? node.offsetParent : null;
  }
  return node === root ? { x, y } : null;
}

/** The letters' canvas as a texture: drawn at screen size, so no mipmaps. */
function createMap(canvas: HTMLCanvasElement): CanvasTexture {
  const map = new CanvasTexture(canvas);
  map.generateMipmaps = false;
  map.minFilter = LinearFilter;
  map.magFilter = LinearFilter;
  return map;
}

class SkyTitle {
  readonly heading: HTMLElement;
  readonly group = new Group();
  private readonly project: HTMLElement;
  private readonly chars: HTMLElement[];
  private canvas = document.createElement("canvas");
  private map = createMap(this.canvas);
  private readonly sampler = texture(this.map, uv());
  private readonly geometry = new PlaneGeometry(1, 1);
  private readonly ink: MeshBasicNodeMaterial;
  private readonly depth: MeshBasicNodeMaterial;
  /** The reveal: letters show between the tail and the lead (shares of the width). */
  private readonly lead = uniform(0);
  private readonly tail = uniform(0);
  /** How far the letters had come when they started to leave. */
  private leaveFrom = 1;
  private box: Box | null = null;

  constructor(heading: HTMLElement, project: HTMLElement) {
    this.heading = heading;
    this.project = project;
    this.chars = Array.from(heading.querySelectorAll<HTMLElement>(".title-char"));

    const x = uv().x;
    const shown = smoothstep(this.tail.sub(SOFT), this.tail, x).mul(
      float(1).sub(smoothstep(this.lead.sub(SOFT), this.lead, x)),
    );
    const letters = this.sampler.a.mul(shown);

    this.ink = new MeshBasicNodeMaterial({ transparent: true, depthTest: false, depthWrite: false });
    this.ink.colorNode = color(new Color(PALETTE.bone).lerp(new Color(PALETTE.violetHaze), HAZE));
    this.ink.opacityNode = letters.mul(INK);

    this.depth = new MeshBasicNodeMaterial({ transparent: true, depthTest: true, depthWrite: true });
    this.depth.colorWrite = false;
    this.depth.alphaTest = 0.5;
    this.depth.opacityNode = letters;

    const ink = new Mesh(this.geometry, this.ink);
    ink.renderOrder = INK_ORDER;
    const depth = new Mesh(this.geometry, this.depth);
    depth.renderOrder = DEPTH_ORDER;
    for (const mesh of [ink, depth]) mesh.frustumCulled = false;
    this.group.add(ink, depth);
    this.group.name = `sky-title-${heading.id}`;
    this.group.visible = false;
  }

  /** Redraw the letters at the heading's current layout. */
  layout(): void {
    const boxes = this.chars
      .map((char) => ({ char, at: offsetWithin(char, this.project), width: char.offsetWidth, height: char.offsetHeight }))
      .filter((entry): entry is typeof entry & { at: { x: number; y: number } } => entry.at !== null && entry.width > 0);
    if (boxes.length === 0) {
      this.box = null;
      return;
    }

    const largest = Math.max(...boxes.map(({ char }) => Number.parseFloat(getComputedStyle(char).fontSize) || 0));
    const pad = Math.ceil(Math.max(8, largest * PAD_EM));
    const left = Math.min(...boxes.map(({ at }) => at.x)) - pad;
    const top = Math.min(...boxes.map(({ at }) => at.y)) - pad;
    const width = Math.ceil(Math.max(...boxes.map(({ at, width: w }) => at.x + w)) + pad - left);
    const height = Math.ceil(Math.max(...boxes.map(({ at, height: h }) => at.y + h)) + pad - top);
    const ratio = Math.min(MAX_RATIO, window.devicePixelRatio || 1, MAX_SIDE / width, MAX_SIDE / height);
    const pixelsWide = Math.max(1, Math.round(width * ratio));
    const pixelsHigh = Math.max(1, Math.round(height * ratio));

    // A texture keeps the size it was made at: a new size gets a new one.
    if (pixelsWide !== this.canvas.width || pixelsHigh !== this.canvas.height) {
      this.map.dispose();
      this.canvas = document.createElement("canvas");
      this.canvas.width = pixelsWide;
      this.canvas.height = pixelsHigh;
      this.map = createMap(this.canvas);
      this.sampler.value = this.map;
    }

    const context = this.canvas.getContext("2d");
    if (!context) throw new Error("Portfolio: 2D canvas unavailable for the sky titles.");
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, this.canvas.width, this.canvas.height);
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.fillStyle = "#fff";
    context.textAlign = "left";
    context.textBaseline = "alphabetic";
    for (const { char, at, height: boxHeight } of boxes) {
      const text = useElementFont(context, char);
      const metrics = context.measureText(text);
      const ascent = metrics.fontBoundingBoxAscent;
      const descent = metrics.fontBoundingBoxDescent;
      // The glyph's content area sits centred in its box (half-leading on each side).
      const baseline = at.y - top + (boxHeight - (ascent + descent)) / 2 + ascent;
      context.fillText(text, at.x - left, baseline);
    }
    this.map.needsUpdate = true;
    this.box = { left, top, width, height };
  }

  update(view: Vector2, titles: Titles): void {
    const reveal = titles.revealOf(this.heading);
    const progress = reveal?.progress ?? 0;
    if (reveal?.leaving) {
      // The letters leave in reading order: the tail follows them out.
      this.tail.value = (1 - progress / Math.max(this.leaveFrom, 1e-3)) * (this.lead.value + SOFT);
    } else {
      this.lead.value = progress * (1 + SOFT);
      this.tail.value = 0;
      this.leaveFrom = progress;
    }

    const box = this.box;
    this.group.visible = box !== null && progress > 1e-3;
    if (!box || !this.group.visible) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const centreX = box.left + box.width / 2;
    const centreY = box.top + box.height / 2;
    this.group.position.set((centreX / vw - 0.5) * view.x, (0.5 - centreY / vh) * view.y, 0);
    this.group.scale.set((box.width / vw) * view.x, (box.height / vh) * view.y, 1);
  }

  dispose(): void {
    this.map.dispose();
    this.geometry.dispose();
    this.ink.dispose();
    this.depth.dispose();
  }
}

export class SkyTitles {
  private readonly stage: Stage;
  private readonly titles: Titles;
  private readonly items: SkyTitle[];
  private readonly refresh = (): void => this.layout();

  constructor(stage: Stage, titles: Titles) {
    this.stage = stage;
    this.titles = titles;
    this.items = Array.from(document.querySelectorAll<HTMLElement>(SELECTOR)).flatMap((heading) => {
      const project = heading.closest<HTMLElement>(".project");
      return project ? [new SkyTitle(heading, project)] : [];
    });
    for (const item of this.items) stage.rig.add(item.group);
    if (this.items.length > 0) document.documentElement.classList.add(ACTIVE_CLASS);
    this.layout();
    ScrollTrigger.addEventListener("refresh", this.refresh);
  }

  /** Every frame, after the titles. */
  update(): void {
    const view = this.stage.viewSizeAt(0);
    for (const item of this.items) item.update(view, this.titles);
  }

  dispose(): void {
    ScrollTrigger.removeEventListener("refresh", this.refresh);
    document.documentElement.classList.remove(ACTIVE_CLASS);
    for (const item of this.items) {
      this.stage.rig.remove(item.group);
      item.dispose();
    }
  }

  private layout(): void {
    for (const item of this.items) item.layout();
  }
}
