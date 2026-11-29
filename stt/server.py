"""
Local speech-to-text for Sehat Saathi: Whisper (via faster-whisper) running on this machine.
The browser sends one short WAV clip per thing she says; nothing leaves the computer.
"""
import io
import math
import os
import time
import wave

import numpy as np
from fastapi import FastAPI, HTTPException, Query, Request
from faster_whisper import WhisperModel

MODEL_NAME = os.environ.get("WHISPER_MODEL", "small")
DEVICE = os.environ.get("WHISPER_DEVICE", "cpu")
# More threads is not faster here: 4-8 measured best on a 22-thread laptop.
THREADS = int(os.environ.get("WHISPER_THREADS", "0")) or min(8, max(2, (os.cpu_count() or 8) // 2))
SAMPLE_RATE = 16000
MAX_BYTES = 8_000_000  # about 4 minutes of 16 kHz audio; real clips are a few seconds

# A model downloaded by download-model.ps1 (stt/models/<name>), else a Hugging Face model name.
MODEL_PATH = os.path.join(os.environ.get("MODELS_DIR", os.path.join(os.path.dirname(__file__), "models")), MODEL_NAME)
SOURCE = MODEL_PATH if os.path.isdir(MODEL_PATH) else MODEL_NAME


def load(device: str) -> WhisperModel:
    m = WhisperModel(SOURCE, device=device, compute_type="int8" if device == "cpu" else "float16", cpu_threads=THREADS)
    # Run once on a second of silence: loads everything now, and fails here (not mid-demo) if the GPU can't be used.
    list(m.transcribe(np.zeros(SAMPLE_RATE, dtype=np.float32), language="hi")[0])
    return m


try:
    model = load(DEVICE)
except Exception as error:  # e.g. no GPU visible: carry on with the CPU rather than not starting
    if DEVICE == "cpu":
        raise
    print(f"Could not use {DEVICE} ({error}); falling back to the CPU", flush=True)
    DEVICE = "cpu"
    model = load(DEVICE)
print(f"Whisper '{MODEL_NAME}' ready on {DEVICE}", flush=True)

# Words she is likely to say. Whisper leans towards these words and spellings.
PROMPTS = {
    "hi": "साथी, बेटा। हाँ, ले ली। नहीं, अभी नहीं। बाद में। याद नहीं। भूल गई। गोली, दवाई, शुगर वाली, बीपी वाली। चक्कर आ रहा है।",
    "en": "Saathi, beta. Yes, I took it. No, not yet. Later. I don't remember. Tablet, medicine, sugar, BP.",
}
# Phrases Whisper is known to invent from silence or noise (it learned them from online videos).
HALLUCINATIONS = {"thank you", "thanks for watching", "please subscribe", "subscribe", "like and subscribe", "सब्सक्राइब", "you"}

app = FastAPI(title="Sehat Saathi speech-to-text")


@app.get("/health")
def health():
    return {"ok": True, "model": MODEL_NAME, "device": DEVICE}


def read_wav(data: bytes) -> np.ndarray:
    """16-bit mono WAV -> float32 samples at 16 kHz."""
    try:
        with wave.open(io.BytesIO(data)) as w:
            if w.getsampwidth() != 2 or w.getnchannels() != 1:
                raise HTTPException(400, "Send 16-bit mono WAV")
            rate = w.getframerate()
            audio = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768.0
    except wave.Error as error:
        raise HTTPException(400, f"Not a WAV file: {error}") from error
    if rate != SAMPLE_RATE and len(audio):
        positions = np.linspace(0, len(audio) - 1, int(len(audio) * SAMPLE_RATE / rate))
        audio = np.interp(positions, np.arange(len(audio)), audio).astype(np.float32)
    return audio


@app.post("/transcribe")
async def transcribe(request: Request, lang: str = Query("hi")):
    body = await request.body()
    if not body or len(body) > MAX_BYTES:
        raise HTTPException(400, "Empty or too large")
    audio = read_wav(body)
    language = "en" if lang.lower().startswith("en") else "kn" if lang.lower().startswith("kn") else "hi"
    started = time.perf_counter()
    segments, _ = model.transcribe(
        audio, language=language, beam_size=5, temperature=0.0, condition_on_previous_text=False,
        initial_prompt=PROMPTS.get(language), vad_filter=True, vad_parameters={"min_silence_duration_ms": 500},
        no_speech_threshold=0.6,
    )
    kept = [s for s in segments if s.no_speech_prob < 0.6]
    text = " ".join(s.text.strip() for s in kept).strip()
    if text.lower().strip(" .!?।") in HALLUCINATIONS:
        text, kept = "", []
    confidence = round(math.exp(sum(s.avg_logprob for s in kept) / len(kept)), 2) if kept else 0.0
    return {
        "text": text, "confidence": confidence, "language": language,
        "audioSeconds": round(len(audio) / SAMPLE_RATE, 2), "ms": round((time.perf_counter() - started) * 1000),
    }
