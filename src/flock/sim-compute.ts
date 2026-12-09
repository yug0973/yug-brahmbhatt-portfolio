/**
 * WebGPU harness: the flock behaviour runs as a TSL compute kernel over two
 * storage buffers. The renderer reads the same buffers as instance
 * attributes, and the neighbour field's splat reads them by vertex index,
 * so particle data never leaves the GPU.
 */
import { Fn, instanceIndex, instancedArray, int, ivec2, textureLoad, uint, vec4 } from "three/tsl";
import type { ComputeNode, Node, StorageBufferNode, WebGPURenderer } from "three/webgpu";
import { stepPosition, stepVelocity } from "./behaviour";
import type { NeighbourField } from "./field";
import type { FormationTargets, Simulation } from "./simulation";
import type { FlockUniforms } from "./uniforms";

export class ComputeSimulation implements Simulation {
  readonly kind = "compute" as const;
  readonly positionNode: Node<"vec4">;
  readonly velocityNode: Node<"vec4">;

  private readonly kernel: ComputeNode;
  private readonly capacity: number;
  private readonly positions: StorageBufferNode<"vec4">;
  private readonly velocities: StorageBufferNode<"vec4">;

  constructor(
    uniforms: FlockUniforms,
    capacity: number,
    initial: { positions: Float32Array; velocities: Float32Array },
    targets: FormationTargets,
    field: NeighbourField,
  ) {
    this.capacity = capacity;
    const positions = instancedArray(initial.positions.slice(0, capacity * 4), "vec4");
    const velocities = instancedArray(initial.velocities.slice(0, capacity * 4), "vec4");
    this.positions = positions;
    this.velocities = velocities;

    const side = uint(targets.side);

    this.kernel = Fn(() => {
      const position = positions.element(instanceIndex);
      const velocity = velocities.element(instanceIndex);

      const coord = ivec2(int(instanceIndex.mod(side)), int(instanceIndex.div(side)));
      const next = stepVelocity(
        uniforms,
        position.xyz,
        velocity.xyz,
        instanceIndex.toFloat(),
        textureLoad(targets.points, coord),
        targets.edges,
        field.sample(position.xyz),
      ).toVar();

      velocity.assign(vec4(next, velocity.w));
      position.assign(vec4(stepPosition(uniforms, position.xyz, next), position.w));
    })().compute(capacity);

    this.positionNode = positions.toAttribute();
    this.velocityNode = velocities.toAttribute();
  }

  positionAt(index: Node<"uint">): Node<"vec4"> {
    return this.positions.element(index) as unknown as Node<"vec4">;
  }

  velocityAt(index: Node<"uint">): Node<"vec4"> {
    return this.velocities.element(index) as unknown as Node<"vec4">;
  }

  step(renderer: WebGPURenderer): void {
    renderer.compute(this.kernel);
  }

  setCount(count: number): void {
    // r187's typings declare setCount(), but the runtime only has the field;
    // the bounds-check uniform follows it on the next dispatch.
    this.kernel.count = Math.max(1, Math.min(this.capacity, count));
  }

  dispose(): void {
    this.kernel.dispose();
  }
}
