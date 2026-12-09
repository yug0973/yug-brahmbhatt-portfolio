/**
 * Parts of the site that are built but held back for now.
 *
 * Each switch is a compile-time constant: a part that is off is left out of
 * the bundle (its code, its lazy chunks) and its controls stay hidden.
 * Turning one back on is a one-word change here.
 */

/**
 * Sound: the score, effects and wings (src/audio), the gate's riser, both
 * sound toggles and the M key. Off: the site is silent and asks nothing
 * about sound.
 */
export const SOUND = false;

/**
 * The scroll rail on the right edge (ui/progress.ts), which stands in for
 * the native scrollbar the film hides.
 */
export const PROGRESS_RAIL = false;
