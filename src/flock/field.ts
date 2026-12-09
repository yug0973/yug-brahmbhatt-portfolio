/**
 * The neighbour field: how boids work at 240k birds on both backends.
 *
 * A bird cannot visit its neighbours one by one at this count, so the flock
 * is summarised once per frame on a coarse 3D grid around the formation
 * plane, and each bird reads its neighbourhood from that grid instead:
 *
 *   splat    every bird is drawn as one point into its cell, with additive
 *            blending: the cell ends up holding Σ velocity (rgb) and the
 *            bird count (a)
 *   read     a bird loads its own cell (average heading → alignment) and the
 *            six around it (density gradient → cohesion where the flock is
 *            thin, separation where it is crowded)
 *
 * The grid is 48 × 32 × 12 cells, flattened into a 4 × 3 atlas of slices
 * (192 × 96 texels, RGBA half float: blendable on WebGPU and WebGL2).
 * Splatting and reading both address texels with integer coordinates in
 * three's top-left convention (as the ping-pong harness does), so the two
 * sides agree on every backend.
 */
import {
  DataUtils,
  CustomBlending,
  BufferGeometry,
  Float32BufferAttribute,
  HalfFloatType,
  NearestFilter,
  OneFactor,
  AddEquation,
  OrthographicCamera,
  Points,
  PointsNodeMaterial,
  RGBAFormat,
  RenderTarget,
  Scene,
  Color,
  Vector3,
  type Node,
  type WebGPURenderer,
} from "three/webgpu";
import { clamp, float, floor, int, ivec2, max, textureLoad, uniform, varying, vec3, vec4, vertexIndex } from "three/tsl";

type FloatNode = Node<"float">;
type Vec3Node = Node<"vec3">;
type Vec4Node = Node<"vec4">;

export const FIELD_X = 48;
export const FIELD_Y = 32;
export const FIELD_Z = 12;
const TILES_X = 4;
const TILES_Y = 3;
const ATLAS_W = FIELD_X * TILES_X;
const ATLAS_H = FIELD_Y * TILES_Y;

if (TILES_X * TILES_Y !== FIELD_Z) throw new Error("Portfolio: field atlas must hold every slice.");

export interface NeighbourSample {
  /** Average velocity of the birds in this bird's cell. */
  readonly heading: Vec3Node;
  /** Birds in this bird's cell (itself included). */
  readonly density: FloatNode;
  /** Density gradient, birds per cell per world unit (toward the crowd). */
  readonly gradient: Vec3Node;
}

export interface FieldSource {
  /** Particle position (xyz) by index, readable in a vertex shader. */
  positionAt(index: Node<"uint">): Vec4Node;
  /** Particle velocity (xyz) by index, readable in a vertex shader. */
  velocityAt(index: Node<"uint">): Vec4Node;
}

export class NeighbourField {
  /** World-space corner of the grid and its extent (rig coordinates). */
  readonly min = uniform(new Vector3(-8, -5, -4));
  readonly size = uniform(new Vector3(16, 10, 9));

  private readonly target: RenderTarget;
  private readonly scene = new Scene();
  private readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly capacity: number;
  private points: Points | null = null;
  private material: PointsNodeMaterial | null = null;
  private drawCount: number;
  private readonly clearColor = new Color();

  /**
   * The grid exists first (the simulation's kernel reads it); the splat
   * attaches once the simulation, its source, exists.
   */
  constructor(capacity: number) {
    this.capacity = capacity;
    this.drawCount = capacity;
    this.target = new RenderTarget(ATLAS_W, ATLAS_H, {
      type: HalfFloatType,
      format: RGBAFormat,
      minFilter: NearestFilter,
      magFilter: NearestFilter,
      generateMipmaps: false,
      depthBuffer: false,
      stencilBuffer: false,
    });
  }

  /** Build the splat pass over the simulation's state. Call once. */
  attach(source: FieldSource): void {
    if (this.points) throw new Error("Portfolio: the neighbour field is already attached.");
    const capacity = this.capacity;
    // One point per bird. The positions are never read: the vertex shader
    // places each point from the simulation state by vertex index.
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new Float32BufferAttribute(new Float32Array(capacity * 3), 3));

    const material = new PointsNodeMaterial({ transparent: true, depthTest: false, depthWrite: false });
    material.blending = CustomBlending;
    material.blendEquation = AddEquation;
    material.blendSrc = OneFactor;
    material.blendDst = OneFactor;
    material.blendEquationAlpha = AddEquation;
    material.blendSrcAlpha = OneFactor;
    material.blendDstAlpha = OneFactor;

    const index = vertexIndex;
    const position = source.positionAt(index).xyz;
    const velocity = source.velocityAt(index).xyz;
    const texel = this.texelOf(this.cellOf(position));
    // Texel centre → clip space, top-left convention (y = 0 is the top row).
    const clipX = texel.x.add(0.5).div(ATLAS_W).mul(2).sub(1);
    const clipY = float(1).sub(texel.y.add(0.5).div(ATLAS_H).mul(2));
    material.vertexNode = vec4(clipX, clipY, 0, 1);
    material.fragmentNode = vec4(varying(velocity, "vFieldVelocity"), 1);

    this.material = material;
    const points = new Points(geometry, material);
    points.frustumCulled = false;
    geometry.setDrawRange(0, this.drawCount);
    this.points = points;
    this.scene.add(points);
  }

  /** Fit the grid around the formation plane's view (rig units). */
  fit(viewWidth: number, viewHeight: number): void {
    // Half a screen of margin each side; depth covers the far haze to the
    // birds that fly close past the lens.
    this.min.value.set(-viewWidth, -viewHeight, -4);
    this.size.value.set(viewWidth * 2, viewHeight * 2, 10);
  }

  setCount(count: number): void {
    this.drawCount = count;
    this.points?.geometry.setDrawRange(0, count);
  }

  /**
   * The grid's bird counts read back to the CPU, for the sound (where the
   * flock is on screen, how many birds fly close to the lens). `out` holds
   * one count per cell, x fastest, then y (up the view), then z (toward the
   * lens). A few reads a second, asynchronous, never in the frame's path.
   */
  async readCounts(renderer: WebGPURenderer, out: Float32Array): Promise<void> {
    if (out.length < FIELD_X * FIELD_Y * FIELD_Z) throw new Error("Portfolio: count buffer too small.");
    const data = (await renderer.readRenderTargetPixelsAsync(this.target, 0, 0, ATLAS_W, ATLAS_H)) as
      | Uint16Array
      | Float32Array;
    const half = data instanceof Uint16Array;
    // The WebGL2 backend reads rows bottom up; the atlas is addressed top down.
    const flip = (renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend !== true;
    for (let z = 0; z < FIELD_Z; z++) {
      const tileX = (z % TILES_X) * FIELD_X;
      const tileY = Math.floor(z / TILES_X) * FIELD_Y;
      for (let y = 0; y < FIELD_Y; y++) {
        const row = flip ? ATLAS_H - 1 - (tileY + y) : tileY + y;
        for (let x = 0; x < FIELD_X; x++) {
          const alpha = (row * ATLAS_W + tileX + x) * 4 + 3;
          const raw = data[alpha] ?? 0;
          out[(z * FIELD_Y + y) * FIELD_X + x] = half ? DataUtils.fromHalfFloat(raw) : raw;
        }
      }
    }
  }

  /** Splat the current flock state into the grid. Call before the simulation step. */
  update(renderer: WebGPURenderer): void {
    if (!this.points) return;
    const previous = renderer.getRenderTarget();
    renderer.getClearColor(this.clearColor);
    const previousAlpha = renderer.getClearAlpha();
    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(this.target);
    renderer.clear(true, false, false);
    renderer.render(this.scene, this.camera);
    renderer.setRenderTarget(previous);
    renderer.setClearColor(this.clearColor, previousAlpha);
  }

  /**
   * The neighbourhood of a world position. Seven texel loads: the bird's
   * cell and its six face neighbours. Usable in compute and fragment stages.
   */
  sample(position: Vec3Node): NeighbourSample {
    const cell = this.cellOf(position);
    const load = (offset: [number, number, number]): Vec4Node => {
      const shifted = clamp(
        cell.add(vec3(...offset)),
        vec3(0, 0, 0),
        vec3(FIELD_X - 1, FIELD_Y - 1, FIELD_Z - 1),
      ) as Vec3Node;
      const texel = this.texelOf(shifted);
      return textureLoad(this.target.texture, ivec2(int(texel.x), int(texel.y))) as unknown as Vec4Node;
    };
    const centre = load([0, 0, 0]);
    const cellSize = this.size.div(vec3(FIELD_X, FIELD_Y, FIELD_Z));
    const gradient = vec3(
      load([1, 0, 0]).w.sub(load([-1, 0, 0]).w),
      load([0, 1, 0]).w.sub(load([0, -1, 0]).w),
      load([0, 0, 1]).w.sub(load([0, 0, -1]).w),
    )
      .mul(0.5)
      .div(cellSize) as Vec3Node;
    return {
      heading: centre.xyz.div(max(centre.w, float(1))) as Vec3Node,
      density: centre.w as FloatNode,
      gradient,
    };
  }

  dispose(): void {
    this.target.dispose();
    this.material?.dispose();
    this.points?.geometry.dispose();
  }

  /** Integer cell (as floats) of a world position, clamped to the grid. */
  private cellOf(position: Vec3Node): Vec3Node {
    const normalised = position.sub(this.min).div(this.size);
    return clamp(
      floor(normalised.mul(vec3(FIELD_X, FIELD_Y, FIELD_Z))),
      vec3(0, 0, 0),
      vec3(FIELD_X - 1, FIELD_Y - 1, FIELD_Z - 1),
    ) as Vec3Node;
  }

  /** Atlas texel (as floats) of an integer cell. */
  private texelOf(cell: Vec3Node): { x: FloatNode; y: FloatNode } {
    const tileX = cell.z.mod(TILES_X);
    const tileY = floor(cell.z.div(TILES_X));
    return {
      x: cell.x.add(tileX.mul(FIELD_X)) as FloatNode,
      y: cell.y.add(tileY.mul(FIELD_Y)) as FloatNode,
    };
  }
}
