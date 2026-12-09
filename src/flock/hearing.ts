/**
 * What the sound hears of the flock, from the neighbour field's bird counts
 * (field.ts reads them back a few times a second):
 *
 *   pan      where the flock is across the screen, -1 (left) to 1 (right):
 *            the count-weighted centre of every bird in view, each cell
 *            projected through the lens
 *   near     how many birds fly close to the lens, 0..1, relative to the
 *            flock's size (so the adaptive count does not change it): the
 *            free flock's close birds read about 1, a flock gathered into a
 *            formation near 0
 *   nearPan  where those close birds are, -1..1
 */
import type { Vector3 } from "three/webgpu";
import { FIELD_X, FIELD_Y, FIELD_Z } from "./field";

export interface FlockHearing {
  readonly pan: number;
  readonly near: number;
  readonly nearPan: number;
}

/** The camera, in rig units: ten units in front of the formation plane. */
const LENS_Z = 10;
/** Cells this far in front of the plane start to count as close, fully from the second value. */
const NEAR_FROM = 1.2;
const NEAR_FULL = 3;
/** Share of the flock flying close that reads as near = 1 (behaviour.ts flies 0.3% close in the free flock). */
const NEAR_SHARE_FULL = 0.004;
/** Slack beyond the frame edge that still counts as in view (birds about to enter). */
const VIEW_SLACK = 1.15;

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * @param counts  birds per cell (NeighbourField.readCounts)
 * @param min     the grid's corner, rig units
 * @param size    the grid's extent, rig units
 * @param view    the view's size on the formation plane, rig units
 * @param flock   birds flying now
 */
export function hearFlock(
  counts: Float32Array,
  min: Vector3,
  size: Vector3,
  view: { readonly x: number; readonly y: number },
  flock: number,
): FlockHearing {
  const cellX = size.x / FIELD_X;
  const cellY = size.y / FIELD_Y;
  const cellZ = size.z / FIELD_Z;
  const halfW = view.x / 2;
  const halfH = view.y / 2;

  let total = 0;
  let sumX = 0;
  let close = 0;
  let closeX = 0;
  for (let k = 0; k < FIELD_Z; k++) {
    const z = min.z + (k + 0.5) * cellZ;
    const depth = LENS_Z - z;
    if (depth <= 0.5) continue;
    const scale = LENS_Z / depth;
    const nearness = smoothstep(NEAR_FROM, NEAR_FULL, z);
    for (let j = 0; j < FIELD_Y; j++) {
      const sy = ((min.y + (j + 0.5) * cellY) * scale) / halfH;
      if (Math.abs(sy) > VIEW_SLACK) continue;
      const base = (k * FIELD_Y + j) * FIELD_X;
      for (let i = 0; i < FIELD_X; i++) {
        const count = counts[base + i] ?? 0;
        if (count <= 0) continue;
        const sx = ((min.x + (i + 0.5) * cellX) * scale) / halfW;
        if (Math.abs(sx) > VIEW_SLACK) continue;
        const x = Math.max(-1, Math.min(1, sx));
        total += count;
        sumX += count * x;
        if (nearness > 0) {
          const weight = count * nearness;
          close += weight;
          closeX += weight * x;
        }
      }
    }
  }

  return {
    pan: total > 0 ? sumX / total : 0,
    near: Math.min(1, close / Math.max(1, flock) / NEAR_SHARE_FULL),
    nearPan: close > 0 ? closeX / close : 0,
  };
}
