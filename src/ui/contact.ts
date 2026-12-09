/**
 * The final card's address and clock.
 *
 * Without JavaScript the address is a plain mailto link. With it, a click
 * copies the address (a modified click, a middle click or a "copy link"
 * still treat it as the mailto link it is) and the toast says so. When the
 * Clipboard API is missing or refused, the address is selected instead so
 * the visitor can copy it themselves.
 *
 * Hovering or focusing the address, and copying it, are reported to the
 * film (the swirl of birds round it) when there is one.
 */
import { toast } from "./toast";

export interface AddressHooks {
  hover(on: boolean): void;
  copied(): void;
}

export interface ContactCard {
  /** Connect the film once it exists (the document version has none). */
  connect(hooks: AddressHooks): void;
}

function selectText(element: Element): void {
  const selection = window.getSelection();
  if (!selection) return;
  const range = document.createRange();
  range.selectNodeContents(element);
  selection.removeAllRanges();
  selection.addRange(range);
}

let card: ContactCard | null = null;

/** Wire the address and start the clock. Safe to call more than once. */
export function initContact(): ContactCard {
  if (card) return card;
  let hooks: AddressHooks | null = null;

  const address = document.querySelector<HTMLAnchorElement>(".contact__address");
  const email = address?.dataset.email;
  if (address && email) {
    const hint = document.querySelector<HTMLElement>("#email-hint");
    if (hint) {
      hint.hidden = false;
      address.setAttribute("aria-describedby", hint.id);
    }

    address.addEventListener("click", (event) => {
      // Let the browser handle a modified click: new window, tab, download.
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      if (!navigator.clipboard?.writeText) {
        selectText(address);
        toast("Couldn't copy. The address is selected.");
        return;
      }
      navigator.clipboard.writeText(email).then(
        () => {
          toast("Email copied");
          hooks?.copied();
        },
        () => {
          selectText(address);
          toast("Couldn't copy. The address is selected.");
        },
      );
    });

    // The pointer over it, or keyboard focus on it (a mouse click also
    // focuses a link, but the swirl must follow the pointer away).
    let pointer = false;
    let keyboard = false;
    const report = (): void => hooks?.hover(pointer || keyboard);
    address.addEventListener("pointerenter", () => {
      pointer = true;
      report();
    });
    address.addEventListener("pointerleave", () => {
      pointer = false;
      report();
    });
    address.addEventListener("focus", () => {
      keyboard = address.matches(":focus-visible");
      report();
    });
    address.addEventListener("blur", () => {
      keyboard = false;
      report();
    });
  }

  startClock();

  card = {
    connect(next) {
      hooks = next;
    },
  };
  return card;
}

/* ------------------------------------------------------------------ */

const ZONE = "Asia/Kolkata";

/**
 * "Vadodara, 17:28 IST": the local time where Yug is, on the 24-hour
 * clock, kept to the minute. It is not a live region: a clock that
 * announces itself every minute would talk over the page.
 */
function startClock(): void {
  const line = document.querySelector<HTMLElement>("[data-clock]");
  const time = line?.querySelector<HTMLTimeElement>("[data-clock-time]");
  if (!line || !time) return;

  let parts: Intl.DateTimeFormat;
  try {
    parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: ZONE,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
  } catch {
    // No time-zone data: leave the line out rather than show the wrong time.
    return;
  }

  const render = (): void => {
    const now = new Date();
    const value = (type: Intl.DateTimeFormatPartTypes): string =>
      parts.formatToParts(now).find((part) => part.type === type)?.value ?? "00";
    const hhmm = `${value("hour")}:${value("minute")}`;
    if (time.textContent !== hhmm) time.textContent = hhmm;
    time.dateTime = `${value("year")}-${value("month")}-${value("day")}T${hhmm}+05:30`;
  };

  let timer = 0;
  const schedule = (): void => {
    window.clearTimeout(timer);
    render();
    // Wake just after the next minute turns.
    const now = Date.now();
    timer = window.setTimeout(schedule, 60_000 - (now % 60_000) + 50);
  };
  // Timers sleep in a hidden tab: catch up as soon as it is visible again.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") schedule();
  });
  schedule();
  line.hidden = false;
}
