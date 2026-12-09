/**
 * The stage: one WebGPURenderer (WebGPU backend, or its WebGL2 backend when
 * WebGPU is unavailable), one scene, one camera, one post pipeline.
 *
 * Post (TSL RenderPipeline, the r183+ successor of PostProcessing):
 *   scene pass with MRT { output, bloomIntensity }
 *   + bloom of (output × bloomIntensity)   → only materials that write a
 *     bloomIntensity can bloom, and only sodium does: the sodium particles
 *     and the horizon band (sky.ts). Everything else is 0
 *   → chromatic aberration (strength follows scroll wind)
 *   → vignette: the frame's edges fall off a little, the corners most, so
 *     the eye settles in the middle of the sky
 *
 * Lite post (the lowest adaptive tier): the same without bloom. Bloom is a
 * mip chain of about a dozen passes, and on a slow CPU the cost of issuing
 * passes, not the particle count, is what misses the frame budget.
 *
 * Space: the world (sky, land) is fixed and the camera flies through it.
 * Two groups follow the camera every frame, just before rendering:
 *   sky   the camera's position only, so the dome reads as infinitely far
 *   rig   the camera's full transform, shifted ten units ahead: the
 *         formation plane. The flock lives here, in the same coordinates
 *         it always had (camera at z = +10 looking at the origin).
 *
 * The render loop is renderer.setAnimationLoop. It stops while the tab is
 * hidden and resumes on return.
 */
import {
  Color,
  Group,
  type Node,
  PerspectiveCamera,
  RenderPipeline,
  Scene,
  Timer,
  Vector2,
  WebGPURenderer,
} from "three/webgpu";
import { float, length, mrt, output, pass, screenUV, smoothstep, uniform, vec2, vec4 } from "three/tsl";
import { bloom } from "three/addons/tsl/display/BloomNode.js";
import { chromaticAberration } from "three/addons/tsl/display/ChromaticAberrationNode.js";
import { PALETTE } from "./palette";
import type { GpuPath } from "./env";

export type RenderPath = Exclude<GpuPath, "none">;

export interface FrameContext {
  /** Seconds since the stage started (frozen while hidden). */
  readonly time: number;
  /** Seconds since the previous frame, clamped to 1/15 s. */
  readonly delta: number;
  /** Wall-clock milliseconds of the previous frame, unclamped, for the governor. */
  readonly frameMs: number;
}

export type FrameCallback = (frame: FrameContext) => void;

export interface StageOptions {
  readonly canvas: HTMLCanvasElement;
  /** The path env detection chose; "webgl2" forces the WebGL2 backend. */
  readonly path: RenderPath;
  readonly pixelRatio: number;
}

/** Vertical field of view. Narrow, like a long lens: calm, little distortion. */
const FOV = 35;
/** Camera distance; the formation plane is z = 0. */
export const CAMERA_Z = 10;
/** Far plane: past the sky dome (900) with room to spare. */
const FAR = 1200;
/** Max aberration strength at full wind. Subtle by design. */
const MAX_ABERRATION = 0.6;
const MAX_DELTA = 1 / 15;
/** Seconds for an aberration kick (the name's impact) to fade. */
const KICK_DECAY = 0.35;

export class Stage {
  readonly renderer: WebGPURenderer;
  readonly scene: Scene;
  readonly camera: PerspectiveCamera;
  /** Follows the camera's position: the sky dome. */
  readonly sky = new Group();
  /** Follows the camera, ten units ahead: the flock's formation plane. */
  readonly rig = new Group();
  readonly pipeline: RenderPipeline;
  /** The backend that actually runs, confirmed after init. */
  readonly path: RenderPath;

  /** Post uniforms, animated by the timeline and the wind. */
  readonly post = {
    aberration: uniform(0),
    bloomStrength: uniform(0.22),
    /** Wide enough that sodium glows softly rather than haloing hard. */
    bloomRadius: uniform(0.38),
    bloomThreshold: uniform(0.22),
    /** How much the corners fall off (linear light, so about half that to the eye). */
    vignette: uniform(0.32),
  };

  private readonly callbacks = new Set<FrameCallback>();
  private readonly resumeCallbacks = new Set<() => void>();
  private readonly timer = new Timer();
  private readonly viewSize = new Vector2();
  private running = false;
  private wind = 0;
  private impulse = 0;
  private lastWallTime = 0;
  private resizeQueued = false;
  private readonly abort = new AbortController();
  private fullOutput!: Node;
  private liteOutput!: Node;

  private constructor(renderer: WebGPURenderer, path: RenderPath, pixelRatio: number) {
    this.renderer = renderer;
    this.path = path;

    this.scene = new Scene();
    this.scene.background = new Color(PALETTE.duskInk);

    this.camera = new PerspectiveCamera(FOV, 1, 0.1, FAR);
    this.camera.position.set(0, 0, CAMERA_Z);
    this.camera.lookAt(0, 0, 0);
    this.sky.name = "sky-anchor";
    this.rig.name = "formation-rig";
    this.scene.add(this.sky, this.rig);
    this.syncAnchors();

    renderer.setPixelRatio(pixelRatio);
    this.pipeline = this.buildPipeline();

    this.timer.connect(document);
    this.resize();

    const { signal } = this.abort;
    window.addEventListener("resize", this.queueResize, { passive: true, signal });
    document.addEventListener("visibilitychange", this.onVisibility, { signal });
  }

  /** Create and initialise the renderer. Rejects when no GPU backend can start. */
  static async create(options: StageOptions): Promise<Stage> {
    const renderer = new WebGPURenderer({
      canvas: options.canvas,
      antialias: false,
      alpha: false,
      forceWebGL: options.path === "webgl2",
    });
    await renderer.init();

    const backend = renderer.backend as { isWebGPUBackend?: boolean };
    const path: RenderPath = backend.isWebGPUBackend === true ? "webgpu" : "webgl2";
    return new Stage(renderer, path, options.pixelRatio);
  }

  /**
   * World-space size of the view at depth z (formation plane is z = 0).
   * Formations size themselves from this so they fit any aspect ratio.
   */
  viewSizeAt(z = 0): Vector2 {
    const distance = CAMERA_Z - z;
    const height = 2 * distance * Math.tan((FOV * Math.PI) / 360);
    return this.viewSize.set(height * this.camera.aspect, height);
  }

  /** Feed the smoothed scroll wind (0..1); aberration rises with it. */
  setWind(strength: number): void {
    this.wind = Math.min(1, Math.max(0, strength));
  }

  /** A short aberration impulse (0..1) on top of the wind, e.g. an impact. */
  kick(amount: number): void {
    this.impulse = Math.max(this.impulse, amount);
  }

  onFrame(callback: FrameCallback): () => void {
    this.callbacks.add(callback);
    return () => this.callbacks.delete(callback);
  }

  /**
   * Render one frame without starting the loop. Used behind the gate so
   * every pipeline (including the MRT variants) compiles before entry.
   */
  warmUp(): void {
    this.timer.update();
    const context: FrameContext = { time: 0, delta: 0, frameMs: 0 };
    for (const callback of this.callbacks) callback(context);
    this.syncAnchors();
    this.pipeline.render();
  }

  /** Called when rendering resumes after the tab was hidden. */
  onResume(callback: () => void): () => void {
    this.resumeCallbacks.add(callback);
    return () => this.resumeCallbacks.delete(callback);
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.lastWallTime = performance.now();
    this.timer.reset();
    this.renderer.setAnimationLoop(this.frame);
  }

  stop(): void {
    if (!this.running) return;
    this.running = false;
    this.renderer.setAnimationLoop(null);
  }

  get isRunning(): boolean {
    return this.running;
  }

  dispose(): void {
    this.stop();
    this.abort.abort();
    this.callbacks.clear();
    this.resumeCallbacks.clear();
    this.timer.dispose();
    this.pipeline.dispose();
    this.renderer.dispose();
  }

  /** Switch to the bloom-free pipeline (or back). Takes effect next frame. */
  setLitePost(lite: boolean): void {
    const node = lite ? this.liteOutput : this.fullOutput;
    if (this.pipeline.outputNode === node) return;
    this.pipeline.outputNode = node;
    this.pipeline.needsUpdate = true;
  }

  private buildPipeline(): RenderPipeline {
    const scenePass = pass(this.scene, this.camera);
    scenePass.setMRT(mrt({ output, bloomIntensity: float(0) }));

    const color = scenePass.getTextureNode("output");
    const bloomMask = scenePass.getTextureNode("bloomIntensity");

    const glow = bloom(
      color.mul(bloomMask.r),
      this.post.bloomStrength,
      this.post.bloomRadius,
      this.post.bloomThreshold,
    );
    const lit = color.add(glow);
    // r187's factory documents center = null as "screen centre" but crashes on
    // it, so the centre is passed explicitly.
    // The factory returns a node object (it has the operator methods at
    // runtime), but r187's types declare the bare class, so it is cast.
    const aberrated = chromaticAberration(lit, this.post.aberration, vec2(0.5, 0.5), float(1.1)) as unknown as Node<"vec4">;
    const plain = chromaticAberration(color, this.post.aberration, vec2(0.5, 0.5), float(1.1)) as unknown as Node<"vec4">;
    // 0 at the centre, 1 at the middle of each edge, about 1.41 in the corners.
    const reach = length(screenUV.sub(0.5).mul(2));
    const falloff = float(1).sub(this.post.vignette.mul(smoothstep(float(0.5), float(1.45), reach)));
    const vignette = vec4(falloff, falloff, falloff, 1);
    this.fullOutput = aberrated.mul(vignette);
    this.liteOutput = plain.mul(vignette);

    return new RenderPipeline(this.renderer, this.fullOutput);
  }

  private readonly frame = (): void => {
    const now = performance.now();
    const frameMs = now - this.lastWallTime;
    this.lastWallTime = now;

    this.timer.update();
    const context: FrameContext = {
      time: this.timer.getElapsed(),
      delta: Math.min(this.timer.getDelta(), MAX_DELTA),
      frameMs,
    };

    for (const callback of this.callbacks) callback(context);
    this.impulse *= Math.exp(-context.delta / KICK_DECAY);
    this.post.aberration.value = Math.min(1, this.wind + this.impulse) * MAX_ABERRATION;
    this.syncAnchors();
    this.pipeline.render();
  };

  /** Move the sky anchor and the formation rig to wherever the camera is now. */
  private syncAnchors(): void {
    const camera = this.camera;
    camera.updateMatrixWorld();
    this.sky.position.copy(camera.position);
    this.rig.position.copy(camera.position);
    this.rig.quaternion.copy(camera.quaternion);
    this.rig.translateZ(-CAMERA_Z);
  }

  private resize(): void {
    const width = window.innerWidth;
    const height = window.innerHeight;
    this.camera.aspect = width / Math.max(1, height);
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
  }

  private readonly queueResize = (): void => {
    if (this.resizeQueued) return;
    this.resizeQueued = true;
    requestAnimationFrame(() => {
      this.resizeQueued = false;
      this.resize();
    });
  };

  private readonly onVisibility = (): void => {
    if (document.hidden) {
      this.renderer.setAnimationLoop(null);
    } else if (this.running) {
      this.lastWallTime = performance.now();
      for (const callback of this.resumeCallbacks) callback();
      this.renderer.setAnimationLoop(this.frame);
    }
  };
}
