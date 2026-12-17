"""Write the timer alarm sound: four short beeps, then a pause, as one loopable WAV.

Generated rather than downloaded, so there is no licensing question.

    python3 scripts/make_sounds.py
"""

import math
import struct
import wave
from pathlib import Path

RATE = 22050
FREQ = 880.0  # A5: cuts through kitchen noise without being shrill
BEEP = 0.12
GAP = 0.08
PAUSE = 0.8
VOLUME = 0.6
FADE = 0.008  # seconds of fade in/out per beep, so beeps don't click


def tone(seconds: float) -> list[float]:
    n = int(RATE * seconds)
    fade = int(RATE * FADE)
    out = []
    for i in range(n):
        envelope = min(1.0, i / fade, (n - 1 - i) / fade)
        out.append(VOLUME * envelope * math.sin(2 * math.pi * FREQ * i / RATE))
    return out


def silence(seconds: float) -> list[float]:
    return [0.0] * int(RATE * seconds)


def pattern() -> list[float]:
    samples: list[float] = []
    for i in range(4):
        samples += tone(BEEP)
        samples += silence(GAP if i < 3 else PAUSE)
    return samples


if __name__ == "__main__":
    out = Path(__file__).resolve().parent.parent / "public" / "sounds" / "timer.wav"
    out.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(out), "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(RATE)
        wav.writeframes(b"".join(struct.pack("<h", round(s * 32767)) for s in pattern()))
    print(f"wrote {out.relative_to(out.parents[2])}")
