/**
 * Frame-time governor. Watches real frame times and steps the particle tier
 * down when the budget is missed: if the smoothed frame time stays above
 * 20 ms for a full second, drop one tier. It never climbs back up within a
 * visit, so the count cannot oscillate.
 */

export const PARTICLE_TIERS = [240_000, 150_000, 90_000, 60_000, 40_000, 15_000] as const;
const MIN_TIER = 15_000;

export type TierChangeHandler = (count: number, tierIndex: number) => void;

/** Frame budget in ms; above this the visit is "slow". */
const BUDGET_MS = 20;
/** How long the budget must be missed before dropping a tier. */
const SUSTAIN_MS = 1000;
/** After a change (or a stall), ignore frames this long while things settle. */
const GRACE_MS = 1500;
/** A single frame longer than this is a stall (tab switch, GC, shader compile), not load. */
const STALL_MS = 250;
/** Smoothing factor for the frame-time average. */
const EMA_ALPHA = 0.1;

export class FrameGovernor {
  private tierIndex: number;
  private averageMs = 1000 / 60;
  private overBudgetMs = 0;
  private graceMs = GRACE_MS;

  constructor(
    startCount: number,
    private readonly onChange: TierChangeHandler,
  ) {
    const index = PARTICLE_TIERS.findIndex((count) => count <= startCount);
    this.tierIndex = index === -1 ? PARTICLE_TIERS.length - 1 : index;
  }

  get count(): number {
    return PARTICLE_TIERS[this.tierIndex] ?? MIN_TIER;
  }

  get averageFrameMs(): number {
    return this.averageMs;
  }

  /** Feed the wall-clock duration of the last frame, in milliseconds. */
  sample(frameMs: number): void {
    if (frameMs > STALL_MS) {
      this.graceMs = GRACE_MS;
      this.overBudgetMs = 0;
      return;
    }
    if (this.graceMs > 0) {
      this.graceMs -= frameMs;
      this.averageMs = frameMs;
      return;
    }

    this.averageMs += (frameMs - this.averageMs) * EMA_ALPHA;
    this.overBudgetMs = this.averageMs > BUDGET_MS ? this.overBudgetMs + frameMs : 0;

    if (this.overBudgetMs >= SUSTAIN_MS && this.tierIndex < PARTICLE_TIERS.length - 1) {
      this.tierIndex += 1;
      this.overBudgetMs = 0;
      this.graceMs = GRACE_MS;
      this.onChange(this.count, this.tierIndex);
    }
  }

  /** After the tab was hidden, the first frames back are not representative. */
  resetGrace(): void {
    this.graceMs = GRACE_MS;
    this.overBudgetMs = 0;
  }
}
