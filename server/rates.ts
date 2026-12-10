/** The owner's own prices in rupees. Nothing is guessed: without all of the three main ones, no money is shown. */
export function readRates(env: Record<string, string | undefined>) {
  const read = (name: string) => {
    const n = Number(env[name]?.trim() || NaN);
    return Number.isFinite(n) && n >= 0 ? n : null;
  };
  const sttPerHour = read('RATE_INR_STT_PER_HOUR');
  const ttsPer10kChars = read('RATE_INR_TTS_PER_10K_CHARS');
  const inputPerMillion = read('RATE_INR_LLM_INPUT_PER_M');
  const outputPerMillion = read('RATE_INR_LLM_OUTPUT_PER_M');
  if (sttPerHour === null || ttsPer10kChars === null || inputPerMillion === null || outputPerMillion === null) return null;
  return { sttPerHour, ttsPer10kChars, inputPerMillion, outputPerMillion, cachedPerMillion: read('RATE_INR_LLM_CACHED_PER_M') ?? inputPerMillion };
}
