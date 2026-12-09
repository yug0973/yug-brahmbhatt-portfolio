/**
 * WebGL2 harness: GPGPU ping-pong. Position and velocity live in float
 * render targets on the particle grid; each step runs two full-screen
 * passes with the same TSL behaviour as the compute kernel:
 *
 *   velocity pass:  (position[read], velocity[read]) → velocity[write]
 *   position pass:  (position[read], velocity[write]) → position[write]
 *
 * then read and write swap.
 *
 * Seeding: the initial state is copied from DataTextures into the "read"
 * render targets by a one-time pass. The swapped texture nodes only ever
 * hold render-target textures: a compiled WebGL program does not pick up a
 * swap from a DataTexture to a render-target texture.
 *
 * Texel addressing: three.js keeps WebGPU's top-left convention on the
 * WebGL backend in both directions. screenCoordinate is flipped, and
 * textureLoad flips render-target textures to match, so a pass that reads
 * at floor(screenCoordinate) reads the texel it is writing. Particle i is
 * texel (i % side, floor(i / side)) in that convention, the same as the
 * CPU-side target layout and the renderer's lookup.
 */
import {
  FloatType,
  NearestFilter,
  NodeMaterial,
  NoBlending,
  QuadMesh,
  RGBAFormat,
  RenderTarget,
  type DataTexture,
  type Node,
  type Texture,
  type TextureNode,
  type WebGPURenderer,
} from "three/webgpu";
import {
  Fn,
  float,
  floor,
  instanceIndex,
  int,
  ivec2,
  screenCoordinate,
  textureLoad,
  uint,
  vec4,
} from "three/tsl";
import { stepPosition, stepVelocity } from "./behaviour";
import type { NeighbourField } from "./field";
import { createGridTexture } from "./state";
import type { FormationTargets, Simulation } from "./simulation";
import type { FlockUniforms } from "./uniforms";

function createStateTarget(side: number): RenderTarget {
  return new RenderTarget(side, side, {
    type: FloatType,
    format: RGBAFormat,
    minFilter: NearestFilter,
    magFilter: NearestFilter,
    generateMipmaps: false,
    depthBuffer: false,
    stencilBuffer: false,
  });
}

function createPassMaterial(fragment: Node<"vec4">): NodeMaterial {
  const material = new NodeMaterial();
  material.fragmentNode = fragment;
  material.blending = NoBlending;
  material.depthTest = false;
  material.depthWrite = false;
  material.transparent = false;
  return material;
}

/**
 * Texture reads whose source texture swaps every step. Each textureLoad call
 * creates its own node; all nodes reading one logical buffer are kept so
 * they can be pointed at the current texture together.
 */
class SwappableSource {
  private readonly nodes: TextureNode[] = [];

  constructor(private current: Texture) {}

  load(coord: Node<"ivec2">): TextureNode {
    const node = textureLoad(this.current, coord);
    this.nodes.push(node);
    return node;
  }

  set(texture: Texture): void {
    this.current = texture;
    for (const node of this.nodes) node.value = texture;
  }
}

export class PingPongSimulation implements Simulation {
  readonly kind = "pingpong" as const;
  readonly positionNode: Node<"vec4">;
  readonly velocityNode: Node<"vec4">;

  private readonly positionTargets: [RenderTarget, RenderTarget];
  private readonly velocityTargets: [RenderTarget, RenderTarget];
  private readonly initialPosition: DataTexture;
  private readonly initialVelocity: DataTexture;

  /** Previous-state reads used by the simulation passes. */
  private readonly simPosition: SwappableSource;
  private readonly simVelocity: SwappableSource;
  /** The velocity just written, read by the position pass. */
  private readonly freshVelocity: SwappableSource;
  /** Current-state reads used by the particle renderer. */
  private readonly drawPosition: SwappableSource;
  private readonly drawVelocity: SwappableSource;

  private readonly velocityPass: QuadMesh;
  private readonly positionPass: QuadMesh;
  private write: 0 | 1 = 0;
  private seeded = false;
  private readonly velocityMaterial: NodeMaterial;
  private readonly positionMaterial: NodeMaterial;
  private readonly seedMaterials: readonly [NodeMaterial, NodeMaterial];
  private readonly seedPositionPass: QuadMesh;
  private readonly seedVelocityPass: QuadMesh;
  private readonly side: number;

  constructor(
    uniforms: FlockUniforms,
    initial: { positions: Float32Array; velocities: Float32Array },
    targets: FormationTargets,
    field: NeighbourField,
  ) {
    const { side } = targets;
    this.side = side;
    this.initialPosition = createGridTexture(side, initial.positions);
    this.initialVelocity = createGridTexture(side, initial.velocities);
    this.positionTargets = [createStateTarget(side), createStateTarget(side)];
    this.velocityTargets = [createStateTarget(side), createStateTarget(side)];

    // Index 1 holds the seeded state; the first step writes index 0.
    const positionRead = this.positionTargets[1];
    const [velocityWrite, velocityRead] = this.velocityTargets;
    this.simPosition = new SwappableSource(positionRead.texture);
    this.simVelocity = new SwappableSource(velocityRead.texture);
    this.freshVelocity = new SwappableSource(velocityWrite.texture);
    this.drawPosition = new SwappableSource(positionRead.texture);
    this.drawVelocity = new SwappableSource(velocityRead.texture);

    // The texel this fragment writes, in three's top-left convention.
    const texel = (): { coord: Node<"ivec2">; index: Node<"float"> } => {
      const x = floor(screenCoordinate.x);
      const y = floor(screenCoordinate.y);
      return {
        coord: ivec2(int(x), int(y)),
        index: y.mul(float(side)).add(x),
      };
    };

    const velocityFragment = Fn(() => {
      const { coord, index } = texel();
      const position = this.simPosition.load(coord);
      const velocity = this.simVelocity.load(coord);
      const next = stepVelocity(
        uniforms,
        position.xyz,
        velocity.xyz,
        index,
        textureLoad(targets.points, coord),
        targets.edges,
        field.sample(position.xyz),
      );
      return vec4(next, velocity.w);
    })();

    const positionFragment = Fn(() => {
      const { coord } = texel();
      const position = this.simPosition.load(coord);
      const next = this.freshVelocity.load(coord);
      return vec4(stepPosition(uniforms, position.xyz, next.xyz), position.w);
    })();

    const initialPosition = this.initialPosition;
    const initialVelocity = this.initialVelocity;
    this.seedMaterials = [
      createPassMaterial(Fn(() => textureLoad(initialPosition, texel().coord))()),
      createPassMaterial(Fn(() => textureLoad(initialVelocity, texel().coord))()),
    ];
    this.seedPositionPass = new QuadMesh(this.seedMaterials[0]);
    this.seedVelocityPass = new QuadMesh(this.seedMaterials[1]);

    this.velocityMaterial = createPassMaterial(velocityFragment);
    this.positionMaterial = createPassMaterial(positionFragment);
    this.velocityPass = new QuadMesh(this.velocityMaterial);
    this.positionPass = new QuadMesh(this.positionMaterial);

    // Renderer reads: particle instanceIndex → its grid texel.
    const sideU = uint(side);
    const drawCoord = ivec2(int(instanceIndex.mod(sideU)), int(instanceIndex.div(sideU)));
    this.positionNode = this.drawPosition.load(drawCoord);
    this.velocityNode = this.drawVelocity.load(drawCoord);
  }

  positionAt(index: Node<"uint">): Node<"vec4"> {
    return this.drawPosition.load(this.gridCoord(index)) as unknown as Node<"vec4">;
  }

  velocityAt(index: Node<"uint">): Node<"vec4"> {
    return this.drawVelocity.load(this.gridCoord(index)) as unknown as Node<"vec4">;
  }

  private gridCoord(index: Node<"uint">): Node<"ivec2"> {
    const side = uint(this.side);
    return ivec2(int(index.mod(side)), int(index.div(side)));
  }

  step(renderer: WebGPURenderer): void {
    const previousTarget = renderer.getRenderTarget();
    if (!this.seeded) {
      renderer.setRenderTarget(this.positionTargets[1]);
      this.seedPositionPass.render(renderer);
      renderer.setRenderTarget(this.velocityTargets[1]);
      this.seedVelocityPass.render(renderer);
      this.seeded = true;
    }
    const write = this.write;
    const velocityOut = this.velocityTargets[write];
    const positionOut = this.positionTargets[write];

    renderer.setRenderTarget(velocityOut);
    this.velocityPass.render(renderer);

    this.freshVelocity.set(velocityOut.texture);
    renderer.setRenderTarget(positionOut);
    this.positionPass.render(renderer);

    renderer.setRenderTarget(previousTarget);

    // The step just written becomes the state everyone reads next.
    this.simPosition.set(positionOut.texture);
    this.simVelocity.set(velocityOut.texture);
    this.drawPosition.set(positionOut.texture);
    this.drawVelocity.set(velocityOut.texture);
    this.write = write === 0 ? 1 : 0;
  }

  setCount(): void {
    // The grid is simulated whole: a full-screen pass over a few hundred
    // texels square is cheap. The renderer draws fewer instances instead.
  }

  dispose(): void {
    for (const target of [...this.positionTargets, ...this.velocityTargets]) target.dispose();
    this.initialPosition.dispose();
    this.initialVelocity.dispose();
    this.velocityMaterial.dispose();
    this.positionMaterial.dispose();
    for (const material of this.seedMaterials) material.dispose();
  }
}
