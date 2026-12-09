/**
 * The blue-hour palette for the WebGL scene. Mirrors src/styles/tokens.css.
 * --violet-haze and --signal-red exist only here, never in the DOM.
 */
export const PALETTE = {
  duskInk: 0x141b33,
  duskBlue: 0x2a3a6b,
  violetHaze: 0x6e5a8c,
  sodium: 0xf2b66d,
  bone: 0xe8e4dc,
  signalRed: 0xe2574c,
} as const;

export type PaletteName = keyof typeof PALETTE;
