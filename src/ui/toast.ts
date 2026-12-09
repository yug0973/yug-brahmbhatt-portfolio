/**
 * One polite live region for short confirmations ("Email copied",
 * "Sound off"). A new message replaces the old one and restarts the timer.
 * It shows near the control it answers: at the foot of the page by default
 * (the tilt toggle, the address), or in the top corner under the sound
 * toggle.
 */
const VISIBLE_MS = 2600;
let timer = 0;

export type ToastPlace = "foot" | "corner";

export function toast(message: string, place: ToastPlace = "foot"): void {
  const element = document.querySelector<HTMLElement>("#toast");
  if (!element) return;
  window.clearTimeout(timer);
  // Clearing first makes screen readers announce a repeated message again.
  element.textContent = "";
  element.classList.remove("is-visible");
  // A timer, not a frame: the message must arrive even when rendering is throttled.
  timer = window.setTimeout(() => {
    element.textContent = message;
    element.classList.toggle("is-corner", place === "corner");
    element.classList.add("is-visible");
    timer = window.setTimeout(() => {
      element.classList.remove("is-visible");
      timer = window.setTimeout(() => (element.textContent = ""), 400);
    }, VISIBLE_MS);
  }, 50);
}
