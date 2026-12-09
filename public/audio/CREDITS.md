# Audio credits

Every sound on this site is original and is generated in the visitor's
browser from code. No recordings, samples or third-party sound files are
used, so there is nothing here to license or attribute.

| Sound | Where it is made | Source | Licence |
| --- | --- | --- | --- |
| Score: pad and its chord progressions, sub drone, noise bed, 96 bpm pulse, the breath at formation locks | `src/audio/score.ts` (Tone.js oscillators, noise, filter, reverb) | Original, synthesised at runtime | Part of this site's code |
| Wings (the flutter that follows the close birds) | `src/audio/flutter.ts` (pink noise in three bands, each beaten by its own drifting wing rate) | Original, synthesised at runtime | Part of this site's code |
| Gate riser and impact (the hold-to-begin sound) | `src/audio/gate-sound.ts` (Web Audio sines, a band-passed noise sweep) | Original, synthesised at runtime | Part of this site's code |
| riser | `src/audio/sfx.ts` (filtered noise and a rising sine) | Original, synthesised at runtime | Part of this site's code |
| impact (also the ORVEXA collision, played a minor third lower) | `src/audio/sfx.ts` (sub thump, filtered noise burst, triangle ring) | Original, synthesised at runtime | Part of this site's code |
| whoosh | `src/audio/sfx.ts` (band-passed noise sweep) | Original, synthesised at runtime | Part of this site's code |
| shimmer | `src/audio/sfx.ts` (high sine partials with tremolo) | Original, synthesised at runtime | Part of this site's code |
| tick | `src/audio/sfx.ts` (short sine chirp) | Original, synthesised at runtime | Part of this site's code |
| thud | `src/audio/sfx.ts` (short pitched-down sine) | Original, synthesised at runtime | Part of this site's code |

The effects are rendered with an `OfflineAudioContext` once the visitor turns
sound on, packed into a WAV sprite in memory and played through Howler.

Libraries: Tone.js (MIT) and Howler.js (MIT) play the audio; neither ships
any sounds.

If a recorded sound is ever added, it must be CC0 or free with no attribution
required (for example FiftySounds, Mixkit, or the CC0 SSE Library on
archive.org), and it gets a row in this table with its source URL and
licence.
