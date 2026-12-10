# Demo media

The screenshots, GIF and video in `assets/demo/` are recorded from a made-up drive. No real files
or user paths appear in them. The big files are sparse, so the ~330 GB tree uses almost no disk
space. Windows only, because the tree is mapped to a drive letter with `subst`.

```powershell
$demo = "$env:TEMP\disklens-demo"; New-Item -ItemType Directory $demo | Out-Null
subst D: $demo                                    # any free letter; record.mjs expects D:\
$env:DISKLENS_DATA_DIR = "D:\Users\sam\AppData\Local\disklens"   # keeps your own Snapshots out
./scripts/demo/make-demo-tree.ps1 -Root $demo -Phase 1
node dist/cli.js scan D:\
./scripts/demo/make-demo-tree.ps1 -Root $demo -Phase 2   # "a week later", for Growth
node dist/cli.js scan D:\
node dist/cli.js ui --port 31847 --no-open        # leave running
```

In another folder that has Playwright (`npm i playwright`, then `npx playwright install chromium`),
copy `record.mjs` there and run it:

```powershell
node record.mjs http://localhost:31847/ out all    # PNGs at 2x, and out/raw/*.webm
ffmpeg -i out/raw/<file>.webm -c:v libx264 -pix_fmt yuv420p -crf 23 -movflags +faststart assets/demo/demo.mp4
ffmpeg -i out/raw/<file>.webm -vf "fps=10,scale=960:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=96[p];[b][p]paletteuse=dither=bayer:bayer_scale=4" assets/demo/demo.gif
```

The thumbnail (`assets/demo/thumbnail.png`, also at the top of the README) is `thumbnail.html`
rendered by `thumbnail.mjs`. Take its Dashboard picture first with
`node thumbnail-dashboard.mjs assets/demo/tree-narrow.png 1220 900`; the CLI lines in the HTML are
copied from `disklens culprits --under D:\` on the demo drive.

Afterwards: `subst D: /d` and delete the demo folder.
