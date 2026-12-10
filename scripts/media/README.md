# Demo video

A chaptered 2-3 minute video of DiskLens, made from the made-up demo drive (see
[../demo/README.md](../demo/README.md); no real files or user paths appear). The app drives itself:
every chapter is a Playwright `recordVideo` of a page at 1600x900, with no real mouse, keyboard or
screen capture. Everything lands in `build/media/` (not in git).

Set up the demo drive first (`D:` via `subst`, scanned twice) and set `DISKLENS_DATA_DIR` and
`DISKLENS_GDU_PATH`. Then, from the repo root after `npm install && npm run build`:

```powershell
node scripts/media/capture.mjs            # real CLI text and MCP tool results -> build/media/captured/
node scripts/media/pages.mjs              # HTML pages for the card, CLI and MCP chapters
node dist/cli.js ui --port 31848 --no-open   # leave running (the Dashboard chapter records it)
$env:PLAYWRIGHT_DIR = "<folder with playwright + chromium installed>"
node scripts/media/record.mjs             # build/media/raw/<chapter>.webm (or name chapters to redo one)
$env:FFMPEG_DIR = "C:\ffmpeg\bin"         # if ffmpeg is not on PATH
python scripts/media/make_video.py        # build/media/draft.mp4 + segments.json
```

`timeline.json` holds the chapter order, labels and caption times (seconds into each chapter's
footage); edit it and rerun only `make_video.py`. Output: 1920x1080, footage top-centred, caption band
below, H.264 crf 18, 30 fps, yuv420p, `+faststart`, silent. Needs ffmpeg, Python with Pillow and
Segoe UI. Check it with a frame sheet:

```powershell
ffmpeg -i build/media/draft.mp4 -vf "fps=1/5,scale=480:-1,tile=4x8" -frames:v 1 build/media/sheet.png
```

Before publishing, grep `build/media/captured` for the Windows user name (`capture.mjs` already fails
if it appears) and look at the sheet for paths outside the demo drive.

## For YouTube

```powershell
python scripts/media/add_music.py build/media/draft.mp4 build/media/disklens-demo-music.mp4   # generated pad, CC0
python scripts/media/youtube.py build/media/segments.json build/media/youtube-description.txt  # title, text, chapters
node thumbnail.mjs scripts/demo/thumbnail.html build/media/youtube-thumbnail.png youtube       # from the Playwright folder
```

The description's first line is the title. Uploading is the Developer's step.
