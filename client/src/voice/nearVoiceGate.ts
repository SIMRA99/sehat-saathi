/**
 * Lets only the near voice through to the live speech-to-text.
 *
 * In a noisy room the far talk and the hum sit at a steady, lower level than the person holding the
 * phone. The gate follows that level and passes a frame only when it is clearly above it, plus a short
 * tail so the end of a word is not cut. Everything else goes out as silence of the same length, which
 * the speech service still needs in order to notice that she has stopped.
 *
 * Frames leave one frame late (about 40 ms), so the start of a word that opens the gate is kept.
 * This is a loudness gate, not speaker recognition: a loud voice right beside her still gets through.
 */
export const GATE_MIN = 0.015;   // never open below this loudness
export const GATE_RATIO = 3;     // how far above the room a voice must be
export const GATE_TAIL_MS = 700; // stays open this long after the last loud frame

export class NearVoiceGate {
  private floor = 0.008;
  private tailMs = 0;
  private held: Float32Array | null = null;
  private heldOpen = false;

  /** The room's level, as the gate currently hears it. */
  get room(): number { return this.floor; }

  /** Give the newest frame; get back the frame to send now (the one before it), or null for the very first. */
  pass(frame: Float32Array, rms: number, ms: number): Float32Array | null {
    const loud = rms > Math.max(GATE_MIN, this.floor * GATE_RATIO);
    // Quiet frames set the room's level quickly; loud ones only nudge it, so a steady loud room is learnt in time.
    this.floor = loud ? this.floor * 0.998 + rms * 0.002 : this.floor * 0.95 + rms * 0.05;
    const open = loud || this.tailMs > 0;
    const out = this.held === null ? null : this.heldOpen || loud ? this.held : new Float32Array(this.held.length);
    this.tailMs = loud ? GATE_TAIL_MS : Math.max(0, this.tailMs - ms);
    this.held = frame;
    this.heldOpen = open;
    return out;
  }
}
