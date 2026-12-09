/**
 * What the renderer needs from a simulation harness, whichever path runs.
 */
import type { DataTexture, Node, WebGPURenderer } from "three/webgpu";
import type { FieldSource } from "./field";

export interface FormationTargets {
  /**
   * Formation points on the particle grid (xyz in formation units +
   * participation), read by the Points formation kind (the name glyphs).
   */
  readonly points: DataTexture;
  /** AI Mentor roadmap tree edges (see roadmap-tree.ts). */
  readonly edges: DataTexture;
  /** Grid side length in texels. */
  readonly side: number;
}

export interface Simulation extends FieldSource {
  readonly kind: "compute" | "pingpong";
  /** Position of particle `instanceIndex`, usable in the vertex stage. */
  readonly positionNode: Node<"vec4">;
  /** Velocity of particle `instanceIndex`, usable in the vertex stage. */
  readonly velocityNode: Node<"vec4">;
  /** Advance one step. Call once per frame before rendering. */
  step(renderer: WebGPURenderer): void;
  /** Simulate only the first `count` particles (never more than allocated). */
  setCount(count: number): void;
  dispose(): void;
}
