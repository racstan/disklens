#!/usr/bin/env python3
"""Puts a calm generated music bed under the demo video, for the YouTube version.

Usage: add_music.py <video.mp4> <out.mp4>

The music is made here from sine-wave chords (Am, F, C, G, 8 s each, soft attack, a slow shimmer), so it
is our own and free to use (CC0); nothing is downloaded. It is brought to a low background loudness
(LOUDNESS LUFS), softened above SOFTEN_HZ, faded in over 2 s and out over 5 s. The picture is copied as it
is; the sound is AAC 192 kb/s. Exits 1 if ffmpeg fails.
"""
import subprocess
import sys
import tempfile
import wave
from pathlib import Path

import numpy as np

RATE = 44100
CHORD_SECONDS = 8
LOUDNESS = -30
SOFTEN_HZ = 3500
FADE_IN, FADE_OUT = 2, 5
# Am, F, C, G, voiced low and close so they blend into a pad.
CHORDS = [
    [110.00, 164.81, 220.00, 261.63, 329.63],
    [87.31, 130.81, 174.61, 220.00, 261.63],
    [130.81, 196.00, 261.63, 329.63, 392.00],
    [98.00, 146.83, 196.00, 246.94, 293.66],
]


def duration(path):
    out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path],
                         capture_output=True, text=True, check=True).stdout
    return float(out.strip())


def pad(seconds):
    n = int(seconds * RATE)
    t = np.arange(n) / RATE
    out = np.zeros(n)
    step = int(CHORD_SECONDS * RATE)
    fade = int(2.5 * RATE)  # chords overlap by this much, so changes are smooth
    env = np.ones(step + fade)
    env[:fade] = np.linspace(0, 1, fade) ** 2
    env[-fade:] = np.linspace(1, 0, fade) ** 2
    for k, start in enumerate(range(0, n, step)):
        end = min(n, start + step + fade)
        seg = t[start:end]
        tone = np.zeros(end - start)
        for i, f in enumerate(CHORDS[k % len(CHORDS)]):
            shimmer = 1 + 0.25 * np.sin(2 * np.pi * (0.07 + 0.03 * i) * seg + i)
            tone += shimmer * (np.sin(2 * np.pi * f * seg) + 0.3 * np.sin(2 * np.pi * 2 * f * seg + i)) / (1 + 0.4 * i)
        out[start:end] += tone * env[: end - start]
    return out / np.max(np.abs(out)) * 0.5


def main():
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    video, out = sys.argv[1], sys.argv[2]
    length = duration(video)
    with tempfile.TemporaryDirectory() as tmp:
        wav = Path(tmp) / "pad.wav"
        samples = (pad(length + 1) * 32767).astype(np.int16)
        with wave.open(str(wav), "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(RATE)
            w.writeframes(samples.tobytes())
        audio = (f"[1:a]atrim=0:{length:.2f},lowpass=f={SOFTEN_HZ},loudnorm=I={LOUDNESS}:TP=-3,"
                 f"afade=t=in:d={FADE_IN},afade=t=out:st={length - FADE_OUT:.2f}:d={FADE_OUT},"
                 f"aformat=channel_layouts=stereo[a]")
        cmd = ["ffmpeg", "-v", "error", "-y", "-i", video, "-i", str(wav), "-filter_complex", audio,
               "-map", "0:v", "-map", "[a]", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-shortest",
               "-movflags", "+faststart", out]
        if subprocess.run(cmd).returncode != 0:
            sys.exit(1)


if __name__ == "__main__":
    main()
