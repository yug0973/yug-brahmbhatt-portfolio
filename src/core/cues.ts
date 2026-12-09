/**
 * Cues: the moments the score and the sound effects follow. The film emits
 * them; the audio engine (loaded after the gate) subscribes. Nothing here
 * plays anything.
 */

export type SceneId =
  | "open"
  | "orvexa"
  | "interviewai"
  | "analytics"
  | "mentor"
  | "also"
  | "principles"
  | "contact";

export interface CueMap {
  /** The dominant scene changed (the score changes key). */
  scene: SceneId;
  /** A project formation locked into place (shimmer, once per pass). */
  lock: SceneId;
  /** The cold open starts streaming in. */
  riser: undefined;
  /** The name locks. */
  impact: undefined;
  /** A departure or the tail after the impact. */
  whoosh: undefined;
  /** ORVEXA's two clusters meet. */
  collision: undefined;
  /** A "How I work" statement became the one on screen (0-based). */
  statement: number;
}

type Handler<T> = (payload: T) => void;

class CueEmitter {
  private readonly handlers = new Map<keyof CueMap, Set<Handler<never>>>();
  private readonly last = new Map<keyof CueMap, unknown>();

  /** The most recent payload of a cue, for a listener that joins late (sound turned on mid-page). */
  latest<K extends keyof CueMap>(cue: K): CueMap[K] | undefined {
    return this.last.get(cue) as CueMap[K] | undefined;
  }

  on<K extends keyof CueMap>(cue: K, handler: Handler<CueMap[K]>): () => void {
    let set = this.handlers.get(cue);
    if (!set) {
      set = new Set();
      this.handlers.set(cue, set);
    }
    set.add(handler as Handler<never>);
    return () => set.delete(handler as Handler<never>);
  }

  emit<K extends keyof CueMap>(cue: K, ...payload: CueMap[K] extends undefined ? [] : [CueMap[K]]): void {
    this.last.set(cue, payload[0]);
    const set = this.handlers.get(cue);
    if (!set) return;
    for (const handler of set) (handler as Handler<CueMap[K] | undefined>)(payload[0]);
  }
}

export const cues = new CueEmitter();
