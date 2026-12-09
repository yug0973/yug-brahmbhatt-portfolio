/**
 * AI Mentor's roadmap: a branching tree that grows up from the bottom left.
 *
 * A trunk, then four levels of two-way splits: 31 edges, and 31 nodes (each
 * node is the end of exactly one edge, so edge k and node k share an index).
 * The tree leans right as it climbs, so its trunk stands in the lower-left
 * corner of its own box and the crown opens toward the copy.
 *
 * The moment has two parts, both scrubbed by scroll:
 *
 *   grow    light climbs from the root to the leaves, level by level; an
 *           ungrown branch is only faint dust where it will be
 *   light   the nodes light up one after another in roadmap order (depth
 *           first: one route to its leaf, then back to the next fork), each
 *           with a brief flare as it is reached
 *
 * Edge order is breadth first (edge 0 is the trunk, then each level left to
 * right); the shader picks a particle's edge from its index, so this order is
 * part of the shader contract.
 *
 * Edge data lives in a tiny float texture (31 × 2):
 *   row 0  x0, y0, x1, y1 (formation units, the tree fits -1..1)
 *   row 1  grown 0..1 along the edge, (unused), lit 0..1, dim 0..1
 */
import { DataTexture, FloatType, NearestFilter, RGBAFormat } from "three/webgpu";

/** Split levels above the trunk. */
const LEVELS = 4;
export const TREE_EDGES = 2 ** (LEVELS + 1) - 1;
/** Depths: the trunk is 0, the leaves LEVELS. */
const DEPTHS = LEVELS + 1;
/** Seconds a node's flare lasts once it lights. */
const FLARE = 0.7;
/** Seconds for a node to follow its lit target (keeps scrubbing smooth). */
const FOLLOW = 0.12;

interface Point {
  readonly x: number;
  readonly y: number;
}

interface Edge {
  readonly a: Point;
  readonly b: Point;
  readonly depth: number;
  readonly parent: number;
}

/** Deterministic, so the tree is the same on every visit and every backend. */
function build(): Edge[] {
  const edges: Edge[] = [];
  const trunk = { angle: (64 * Math.PI) / 180, length: 0.62 };
  const root = { x: 0, y: 0 };
  edges.push({
    a: root,
    b: { x: Math.cos(trunk.angle) * trunk.length, y: Math.sin(trunk.angle) * trunk.length },
    depth: 0,
    parent: -1,
  });
  const angles: number[] = [trunk.angle];
  const lengths: number[] = [trunk.length];

  // Breadth first: the children of edge k are 2k + 1 and 2k + 2.
  for (let k = 0; edges.length < TREE_EDGES; k++) {
    const parent = edges[k];
    if (!parent) break;
    const base = angles[k] ?? trunk.angle;
    const length = (lengths[k] ?? trunk.length) * 0.74;
    // Wider forks near the trunk, tighter at the leaves; a steady lean right.
    const spread = ((34 - parent.depth * 4) * Math.PI) / 180;
    const lean = (-7 * Math.PI) / 180;
    for (const side of [1, -1]) {
      const wobble = 0.06 * Math.sin(k * 2.3 + side * 1.1);
      const angle = base + side * spread + lean + wobble;
      const stretch = 1 + 0.12 * Math.sin(k * 1.7 + side);
      edges.push({
        a: parent.b,
        b: { x: parent.b.x + Math.cos(angle) * length * stretch, y: parent.b.y + Math.sin(angle) * length * stretch },
        depth: parent.depth + 1,
        parent: k,
      });
      angles.push(angle);
      lengths.push(length);
    }
  }

  // Fit the larger side to -1..1 and centre the box on the origin.
  const xs = edges.flatMap((edge) => [edge.a.x, edge.b.x]);
  const ys = edges.flatMap((edge) => [edge.a.y, edge.b.y]);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const scale = 2 / Math.max(maxX - minX, maxY - minY);
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const fit = (p: Point): Point => ({ x: (p.x - cx) * scale, y: (p.y - cy) * scale });
  return edges.map((edge) => ({ ...edge, a: fit(edge.a), b: fit(edge.b) }));
}

const EDGES = build();

/** Half-extent of the fitted tree, formation units (for placing it in its stage). */
export const TREE_EXTENT: { readonly x: number; readonly y: number } = (() => {
  const xs = EDGES.flatMap((edge) => [Math.abs(edge.a.x), Math.abs(edge.b.x)]);
  const ys = EDGES.flatMap((edge) => [Math.abs(edge.a.y), Math.abs(edge.b.y)]);
  // Lit nodes swell by about 0.07 units.
  return { x: Math.max(...xs) + 0.08, y: Math.max(...ys) + 0.08 };
})();

/** Depth-first rank of every node: the order in which the roadmap lights. */
function lightingOrder(): number[] {
  const rank = new Array<number>(TREE_EDGES).fill(0);
  let next = 0;
  const visit = (k: number): void => {
    if (k >= TREE_EDGES) return;
    rank[k] = next++;
    visit(2 * k + 1);
    visit(2 * k + 2);
  };
  visit(0);
  return rank;
}

export class RoadmapTree {
  readonly texture: DataTexture;
  private readonly data = new Float32Array(TREE_EDGES * 2 * 4);
  private readonly rank = lightingOrder();
  private readonly lit = new Float32Array(TREE_EDGES);
  private readonly flare = new Float32Array(TREE_EDGES);

  constructor() {
    EDGES.forEach((edge, k) => {
      const o = k * 4;
      this.data[o] = edge.a.x;
      this.data[o + 1] = edge.a.y;
      this.data[o + 2] = edge.b.x;
      this.data[o + 3] = edge.b.y;
    });
    this.texture = new DataTexture(this.data, TREE_EDGES, 2, RGBAFormat, FloatType);
    this.texture.minFilter = NearestFilter;
    this.texture.magFilter = NearestFilter;
    this.texture.generateMipmaps = false;
    this.texture.flipY = false;
    this.update(0, 1, 0);
  }

  /**
   * @param grow   0..1 how far the light has climbed (root to leaves)
   * @param light  0..1 how much of the roadmap is lit, in roadmap order
   */
  update(dt: number, grow: number, light: number): void {
    const follow = dt > 0 ? 1 - Math.exp(-dt / FOLLOW) : 1;
    const decay = dt > 0 ? Math.exp(-dt / (FLARE / 3)) : 0;
    const row = TREE_EDGES * 4;

    EDGES.forEach((edge, k) => {
      const grown = Math.min(1, Math.max(0, grow * DEPTHS - edge.depth));
      // A node lights only once its branch has grown to it.
      const target = grown >= 1 ? Math.min(1, Math.max(0, light * TREE_EDGES - (this.rank[k] ?? 0))) : 0;
      const before = this.lit[k] ?? 0;
      const now = before + (target - before) * follow;
      this.lit[k] = now;
      let flare = (this.flare[k] ?? 0) * decay;
      if (before < 0.5 && now >= 0.5) flare = 1;
      this.flare[k] = flare;

      const o = row + k * 4;
      this.data[o] = grown;
      this.data[o + 1] = 0;
      this.data[o + 2] = Math.min(1, now * 0.8 + flare * 0.45);
      this.data[o + 3] = 0.35 * (1 - now);
    });
    this.texture.needsUpdate = true;
  }

  dispose(): void {
    this.texture.dispose();
  }
}
