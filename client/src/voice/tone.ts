let context: AudioContext | null = null;

/** A soft two-note ring, made with WebAudio so no sound file is needed. */
export function playRing(): void {
  try {
    context ??= new AudioContext();
    void context.resume();
    [523, 659].forEach((frequency, i) => {
      const oscillator = context!.createOscillator();
      const gain = context!.createGain();
      const start = context!.currentTime + i * 0.25;
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.12, start + 0.05);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.4);
      oscillator.connect(gain).connect(context!.destination);
      oscillator.start(start);
      oscillator.stop(start + 0.45);
    });
  } catch {
    // Audio is a nicety; the ringing animation still shows.
  }
}
