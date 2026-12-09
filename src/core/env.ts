/**
 * Environment detection. Runs once at boot; every module reads the result
 * instead of probing the browser again.
 */

export type GpuPath = "webgpu" | "webgl2" | "none";

export interface Env {
  /** prefers-reduced-motion: reduce */
  readonly reducedMotion: boolean;
  /** Primary input is touch and the screen is phone or tablet sized. */
  readonly mobile: boolean;
  /** Primary pointer is coarse (touch). */
  readonly coarsePointer: boolean;
  /** Device pixel ratio, capped for fill-rate. */
  readonly pixelRatio: number;
  /** Which GPU simulation path the particle system must use. */
  readonly gpu: GpuPath;
}

interface GpuAdapterLike {
  readonly features: ReadonlySet<string>;
}

interface NavigatorGpu {
  readonly gpu?: {
    requestAdapter(): Promise<GpuAdapterLike | null>;
  };
}

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

function query(media: string): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia(media).matches;
}

async function hasWebGPU(): Promise<boolean> {
  const gpu = (navigator as Navigator & NavigatorGpu).gpu;
  if (!gpu) return false;
  try {
    const adapter = await gpu.requestAdapter();
    return adapter !== null;
  } catch {
    return false;
  }
}

/**
 * WebGL2 is only useful to us when float colour buffers can be rendered to:
 * the ping-pong simulation stores positions and velocities in RGBA32F/16F.
 */
function hasWebGL2WithFloatTargets(): boolean {
  try {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2", { failIfMajorPerformanceCaveat: true });
    if (!gl) return false;
    const ok = gl.getExtension("EXT_color_buffer_float") !== null;
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return ok;
  } catch {
    return false;
  }
}

/**
 * `?renderer=webgl2` or `?renderer=none` forces a path, so both simulation
 * paths and the document fallback can be checked on one machine.
 */
function forcedPath(): GpuPath | null {
  const value = new URLSearchParams(window.location.search).get("renderer");
  return value === "webgpu" || value === "webgl2" || value === "none" ? value : null;
}

/** `?motion=reduce` previews the reduced-motion version without changing OS settings. */
function forcedReducedMotion(): boolean {
  return new URLSearchParams(window.location.search).get("motion") === "reduce";
}

async function detectGpu(): Promise<GpuPath> {
  const forced = forcedPath();
  if (forced === "none") return "none";
  if (forced === "webgl2") return hasWebGL2WithFloatTargets() ? "webgl2" : "none";
  if (await hasWebGPU()) return "webgpu";
  if (hasWebGL2WithFloatTargets()) return "webgl2";
  return "none";
}

export async function detectEnv(): Promise<Env> {
  const coarsePointer = query("(pointer: coarse)");
  const shortSide = Math.min(window.screen.width, window.screen.height);
  const mobile = coarsePointer && shortSide < 900;
  const pixelRatio = Math.min(window.devicePixelRatio || 1, mobile ? 1.5 : 2);

  return {
    reducedMotion: query(REDUCED_MOTION_QUERY) || forcedReducedMotion(),
    mobile,
    coarsePointer,
    pixelRatio,
    gpu: await detectGpu(),
  };
}

/**
 * Calls back when the visitor flips their reduced-motion setting mid-visit.
 * The scroll film is built differently for each mode, so callers rebuild.
 */
export function onReducedMotionChange(callback: (reduced: boolean) => void): () => void {
  if (typeof window.matchMedia !== "function") return () => undefined;
  const list = window.matchMedia(REDUCED_MOTION_QUERY);
  const handler = (event: MediaQueryListEvent): void => callback(event.matches);
  list.addEventListener("change", handler);
  return () => list.removeEventListener("change", handler);
}
