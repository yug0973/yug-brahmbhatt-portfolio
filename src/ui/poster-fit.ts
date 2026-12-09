/**
 * Fitted lines: a line marked [data-fit] runs the full width of its box,
 * as the surname runs the measure of the name lockup and the email address
 * the width of the last card.
 *
 * The browser does the sizing (base.css: font-size is 100cqi / --em, the
 * box being the container); this module only measures --em, the line's
 * width in ems at its own weight and stretch. That ratio does not depend on
 * the size or the screen, so it is measured once per font load and once
 * after the titles are split into letters (splitting drops kerning between
 * letters, which widens a line a little), never on resize.
 *
 * A [data-fit-lockup] title sets all its lines at one size: it gets
 * --lockup-em, the widest of its fitted lines, so that line runs the full
 * measure and the others stand at the same size above or below it.
 */

const SELECTOR = "[data-fit]";
const LOCKUP = "[data-fit-lockup]";

/** Measure every fitted line and write its --em. */
export function fitPosterLines(root: ParentNode = document): void {
  const range = document.createRange();
  // Read everything first, then write: one layout for the whole page.
  const measured: Array<readonly [HTMLElement, number]> = [];
  for (const line of root.querySelectorAll<HTMLElement>(SELECTOR)) {
    const size = Number.parseFloat(getComputedStyle(line).fontSize);
    if (!(size > 0)) continue;
    range.selectNodeContents(line);
    const width = range.getBoundingClientRect().width;
    if (width > 0) measured.push([line, width / size]);
  }
  for (const [line, em] of measured) line.style.setProperty("--em", em.toFixed(4));
  for (const lockup of root.querySelectorAll<HTMLElement>(LOCKUP)) {
    const widest = Math.max(0, ...measured.filter(([line]) => lockup.contains(line)).map(([, em]) => em));
    if (widest > 0) lockup.style.setProperty("--lockup-em", widest.toFixed(4));
  }
}

/**
 * Fit now (with whatever face is in), and again whenever webfonts finish
 * loading. Returns a promise that settles once the first webfont pass ran.
 */
export function initPosterFit(): Promise<void> {
  fitPosterLines();
  if (!("fonts" in document)) return Promise.resolve();
  document.fonts.addEventListener("loadingdone", () => fitPosterLines());
  return document.fonts.ready.then(() => fitPosterLines());
}
