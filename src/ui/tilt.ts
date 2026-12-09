/**
 * Phones: tilting the device can steer the flock's predator, but only after
 * a tap on "Steer by tilting", because iOS asks for motion-sensor permission
 * and that request has to come from a tap. A second tap turns it off.
 */
import type { Input } from "../core/input";
import { toast } from "./toast";

export function initTilt(button: HTMLButtonElement, input: Input): void {
  if (typeof DeviceOrientationEvent === "undefined") return;

  const render = (): void => {
    button.textContent = input.tiltEnabled ? "Tilt on" : "Steer by tilting";
    button.setAttribute(
      "aria-label",
      input.tiltEnabled ? "Tilt on. Stop steering by tilting" : "Steer by tilting your phone",
    );
  };

  button.hidden = false;
  render();
  button.addEventListener("click", () => {
    if (input.tiltEnabled) {
      input.disableTilt();
      render();
      toast("Tilt off");
      return;
    }
    void input.enableTilt().then((enabled) => {
      render();
      if (enabled) {
        toast("Tilt your phone to steer the flock");
      } else {
        toast("Motion sensors aren't available here");
        button.hidden = true;
      }
    });
  });
}
