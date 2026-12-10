#!/usr/bin/env python3
"""Writes the YouTube title and description for the demo video, with chapter times from segments.json.

Usage: youtube.py <segments.json> <out.txt>

YouTube only shows chapters when the first starts at 0:00 and each lasts at least 10 s, so a chapter
shorter than that is joined to the next one (the last one to the one before it).
"""
import json
import sys

TITLE = "DiskLens: why is my disk full? Answers for you and your AI agents (CLI, MCP, dashboard)"
NAMES = {
    "intro": "What DiskLens is",
    "problem": "The problem",
    "cli": "Command line",
    "mcp": "For AI agents (MCP server)",
    "dashboard": "Web Dashboard",
    "how": "How it works",
    "outro": "Try it",
}
MIN_CHAPTER = 10


def stamp(seconds):
    s = int(seconds)
    return f"{s // 60}:{s % 60:02d}"


def chapters(segments):
    parts = [{"name": NAMES.get(c["id"], c["label"]), "start": c["start"], "end": c["start"] + c["duration"]}
             for c in segments["chapters"]]
    merged = []
    for p in parts:
        if merged and merged[-1]["end"] - merged[-1]["start"] < MIN_CHAPTER:
            first = merged[-1]["start"] == 0  # the intro keeps its own name
            name = merged[-1]["name"] if first else f'{merged[-1]["name"]} / {p["name"]}'
            merged[-1] = {"name": name, "start": merged[-1]["start"], "end": p["end"]}
        else:
            merged.append(p)
    if len(merged) > 1 and merged[-1]["end"] - merged[-1]["start"] < MIN_CHAPTER:
        last = merged.pop()
        merged[-1] = {**merged[-1], "name": f'{merged[-1]["name"]} / {last["name"]}', "end": last["end"]}
    merged[0]["start"] = 0
    return merged


def main():
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    segments = json.load(open(sys.argv[1], encoding="utf-8"))
    lines = "\n".join(f'{stamp(c["start"])} {c["name"]}' for c in chapters(segments))
    text = f"""{TITLE}

---

DiskLens explains where your disk space went, and why. Tree-size tools show what is big; DiskLens also tells you what it is (a Docker disk image, node_modules, a Python venv, caches, an old Windows installation), whether you still use it, what grew since last week, and how to free it.

One npm package, three ways in:
- Command line: disklens overview, culprits, largest, growth
- MCP server: Claude Code, Claude Desktop, Cursor or VS Code can ask it why your drive is full
- Web Dashboard: a local TreeSize-style page with Culprits and Growth

It is read-only: it never deletes anything. Scanning is done by gdu (github.com/dundee/gdu).

Install (Node 22.13 or newer):
npm i -g disklens

Chapters
{lines}

Links
GitHub: https://github.com/racstan/disklens
npm: https://www.npmjs.com/package/disklens

Everything in the video comes from a made-up demo drive, so the folders are examples.
Licence: PolyForm Noncommercial 1.0.0 (free for noncommercial use).
Music: generated for this video by our own script (scripts/media/add_music.py), CC0.

#DiskSpace #CLI #MCP #ClaudeCode #DevTools #Windows #OpenSource
"""
    open(sys.argv[2], "w", encoding="utf-8").write(text)
    print(text)


if __name__ == "__main__":
    main()
