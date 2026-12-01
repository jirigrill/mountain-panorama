import type { AudioTrack, Clock, Rng } from "../contracts.js";

export interface PlaylistRotatorOptions {
  /** Number of recently played tracks to avoid repeating when possible. */
  noRepeatWindow: number;
}

export class PlaylistRotator {
  constructor(
    private readonly tracks: readonly AudioTrack[],
    private readonly rng: Rng,
    private readonly clock: Clock,
    private readonly options: PlaylistRotatorOptions,
  ) {}

  nextTrack(): AudioTrack | null {
    throw new Error(`PlaylistRotator.nextTrack is not implemented yet (tracks=${String(this.tracks.length)}, window=${String(this.options.noRepeatWindow)}, rng=${typeof this.rng}, clock=${typeof this.clock})`);
  }
}
