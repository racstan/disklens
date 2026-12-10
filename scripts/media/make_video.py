#!/usr/bin/env python3
"""Composes the DiskLens demo video from the recorded chapters (record.mjs).

Usage: make_video.py [--out build/media/draft.mp4]

1920x1080: the 1600x900 footage sits top-centred; under it a caption band with the chapter label and
captions that fade in and out (timeline.json). H.264 crf 18, 30 fps, yuv420p, +faststart, silent.
Also writes segments.json (chapter start times) beside the output. Needs ffmpeg, ffprobe and Pillow.
"""
import json
import os
import subprocess
import sys
import tempfile

from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
MEDIA = os.path.join(ROOT, "build", "media")
RAW = os.path.join(MEDIA, "raw")
FF = os.environ.get("FFMPEG_DIR", "")
W, H, FW, FH, BAND = 1920, 1080, 1600, 900, 180
FPS, FADE = 30, 0.4
INK, TEAL, CREAM, MUTED = (20, 25, 29), (15, 118, 110), (251, 247, 234), (91, 102, 112)
FONTS = "C:/Windows/Fonts/"


def tool(name):
    return os.path.join(FF, name) if FF else name


def run(*args):
    done = subprocess.run(args, capture_output=True, text=True)
    if done.returncode != 0:
        sys.exit("failed: %s\n%s" % (" ".join(args[:3]), done.stderr[-800:]))
    return done.stdout


def font(bold, size):
    return ImageFont.truetype(FONTS + ("segoeuib.ttf" if bold else "segoeui.ttf"), size)


def background(label):
    """The 1920x1080 frame: cream with a dot grid, the footage's edges, and the band with the chapter chip."""
    img = Image.new("RGB", (W, H), CREAM)
    d = ImageDraw.Draw(img)
    for x in range(0, W, 26):
        for y in range(0, H, 26):
            d.point((x, y), fill=(222, 218, 205))
    d.rectangle([0, FH, W, H], fill=CREAM)
    d.rectangle([0, FH, W, FH + 3], fill=INK)
    for x in (160 - 3, 160 + FW):
        d.rectangle([x, 0, x + 2, FH], fill=INK)
    f = font(True, 26)
    box = d.textbbox((0, 0), label.upper() if False else label, font=f)
    cw = box[2] - box[0] + 40
    d.rounded_rectangle([60 + 5, FH + 25 + 5, 60 + cw + 5, FH + 25 + 47 + 5], 10, fill=TEAL)
    d.rounded_rectangle([60, FH + 25, 60 + cw, FH + 25 + 47], 10, fill=(213, 245, 239), outline=INK, width=3)
    d.text((60 + 20, FH + 25 + 23), label, font=f, fill=INK, anchor="lm")
    return img


def wrap(text, f, width):
    lines, cur = [], ""
    for word in text.split():
        trial = (cur + " " + word).strip()
        if f.getlength(trial) <= width or not cur:
            cur = trial
        else:
            lines.append(cur)
            cur = word
    return lines + [cur]


def caption_png(text, path):
    img = Image.new("RGBA", (W, BAND), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    f = font(False, 38)
    lines = wrap(text, f, W - 140)
    y = 82
    for line in lines:
        d.text((60, y), line, font=f, fill=INK)
        y += 48
    img.save(path)


def probe(path):
    return float(run(tool("ffprobe"), "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path).strip())


def main():
    out = os.path.join(MEDIA, "draft.mp4")
    if "--out" in sys.argv:
        out = os.path.abspath(sys.argv[sys.argv.index("--out") + 1])
    timeline = json.load(open(os.path.join(HERE, "timeline.json"), encoding="utf-8"))["chapters"]
    os.makedirs(os.path.dirname(out), exist_ok=True)
    segments, parts, start = [], [], 0.0
    with tempfile.TemporaryDirectory() as tmp:
        for ch in timeline:
            src = os.path.join(RAW, ch["id"] + ".webm")
            trim = json.load(open(os.path.join(RAW, ch["id"] + ".json")))["trim"]
            dur = round(probe(src) - trim, 2)
            bg = os.path.join(tmp, ch["id"] + "-bg.png")
            background(ch["label"]).save(bg)
            args = ["-ss", str(trim), "-t", str(dur), "-i", src, "-loop", "1", "-framerate", str(FPS), "-t", str(dur), "-i", bg]
            flt = ["[1:v]format=rgb24[bg]", "[0:v]fps=%d,scale=%d:%d:flags=lanczos,format=rgb24[v]" % (FPS, FW, FH), "[bg][v]overlay=160:0:shortest=1[b0]"]
            last = "b0"
            for i, cap in enumerate(ch["captions"]):
                png = os.path.join(tmp, "%s-c%d.png" % (ch["id"], i))
                caption_png(cap["text"], png)
                args += ["-loop", "1", "-framerate", str(FPS), "-t", str(dur), "-i", png]
                n = i + 2
                a, b = cap["from"], min(cap["to"], dur - 0.05)
                flt.append("[%d:v]format=rgba,fade=t=in:st=%s:d=%s:alpha=1,fade=t=out:st=%s:d=%s:alpha=1[c%d]" % (n, a, FADE, b - FADE, FADE, i))
                flt.append("[%s][c%d]overlay=0:%d:shortest=1[b%d]" % (last, i, FH, i + 1))
                last = "b%d" % (i + 1)
            part = os.path.join(tmp, ch["id"] + ".mp4")
            run(tool("ffmpeg"), "-hide_banner", "-loglevel", "error", "-y", *args, "-filter_complex", ";".join(flt), "-map", "[%s]" % last,
                "-t", str(dur), "-r", str(FPS), "-c:v", "libx264", "-crf", "18", "-preset", "medium", "-pix_fmt", "yuv420p", "-an", part)
            real = probe(part)
            segments.append({"id": ch["id"], "label": ch["label"], "start": round(start, 2), "duration": round(real, 2)})
            parts.append(part)
            start += real
            print("%-10s %6.1f s" % (ch["id"], real))
        listing = os.path.join(tmp, "list.txt")
        with open(listing, "w", encoding="utf-8") as f:
            f.writelines("file '%s'\n" % p.replace("\\", "/") for p in parts)
        run(tool("ffmpeg"), "-hide_banner", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", listing, "-c", "copy", "-movflags", "+faststart", out)
    json.dump({"total": round(start, 2), "chapters": segments}, open(os.path.join(os.path.dirname(out), "segments.json"), "w"), indent=2)
    print("saved %s (%.1f s, %.1f MB)" % (out, start, os.path.getsize(out) / 1e6))


if __name__ == "__main__":
    main()
