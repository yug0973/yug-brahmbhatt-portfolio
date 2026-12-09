/**
 * The opening heading and role line stay hidden until the cold open hands
 * them over. Kept apart from the intro so the boot chunk stays free of the
 * renderer.
 */
const PENDING = "is-intro-pending";

/** Hide the opening text. Call before the gate starts to fade. */
export function holdOpeningText(): void {
  document.documentElement.classList.add(PENDING);
}

export function releaseOpeningText(): void {
  document.documentElement.classList.remove(PENDING);
}
