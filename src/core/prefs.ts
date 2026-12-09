/**
 * Persistent visitor preferences. localStorage can throw (private mode,
 * storage disabled, quota), so every access is guarded and failure simply
 * means "no remembered preference".
 */

const PREFIX = "portfolio:";

export type SoundChoice = "sound" | "quiet";

const SOUND_CHOICES: readonly SoundChoice[] = ["sound", "quiet"];

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(PREFIX + key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    window.localStorage.setItem(PREFIX + key, value);
  } catch {
    /* storage unavailable: the choice lasts for this visit only */
  }
}

function isSoundChoice(value: string | null): value is SoundChoice {
  return value !== null && (SOUND_CHOICES as readonly string[]).includes(value);
}

export function readSoundChoice(): SoundChoice | null {
  const value = read("sound");
  return isSoundChoice(value) ? value : null;
}

export function writeSoundChoice(choice: SoundChoice): void {
  write("sound", choice);
}

/** Whether the visitor muted with the toggle or the M key, independent of the gate choice. */
export function readMuted(): boolean | null {
  const value = read("muted");
  if (value === "1") return true;
  if (value === "0") return false;
  return null;
}

export function writeMuted(muted: boolean): void {
  write("muted", muted ? "1" : "0");
}
