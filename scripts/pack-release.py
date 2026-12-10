#!/usr/bin/env python3
"""Packs the seven npm packages for a release into release/ and checks them.

Usage (after `npm run fetch-gdu` and `npm run build`): python scripts/pack-release.py

`npm pack` on Windows stores every file as 0644, so the macOS and Linux gdu binaries would arrive
without their executable bit and DiskLens could not start them there. This script packs each
platform package, sets `package/bin/gdu` to 0755 inside the tarball, and checks the result. Then
publish the tarballs (platform packages first, disklens last), as docs/architecture/release.md says.
Exits 1 if anything is missing or wrong.
"""
import gzip
import io
import json
import shutil
import subprocess
import sys
import tarfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "release"
PLATFORMS = ["darwin-arm64", "darwin-x64", "linux-arm64", "linux-x64", "win32-arm64", "win32-x64"]


def npm_pack(folder: Path) -> Path:
    npm = shutil.which("npm") or "npm"
    out = subprocess.run([npm, "pack", str(folder), "--pack-destination", str(OUT), "--json"],
                         capture_output=True, text=True, check=True, cwd=ROOT).stdout
    return OUT / json.loads(out)[0]["filename"]


def make_executable(tgz: Path, member: str) -> None:
    src = tarfile.open(tgz, "r:gz")
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w", format=tarfile.PAX_FORMAT) as dst:
        for info in src.getmembers():
            data = src.extractfile(info) if info.isfile() else None
            if info.name == member:
                info.mode = 0o755
            dst.addfile(info, data)
    src.close()
    tgz.write_bytes(gzip.compress(buf.getvalue(), mtime=0))


def check(tgz: Path, version: str, binary: str | None) -> None:
    with tarfile.open(tgz, "r:gz") as t:
        names = {m.name: m for m in t.getmembers()}
        pkg = json.load(t.extractfile("package/package.json"))
    if pkg["version"] != version:
        sys.exit(f"{tgz.name}: version {pkg['version']}, expected {version}")
    if binary:
        m = names.get(f"package/bin/{binary}")
        if m is None or m.size < 1_000_000:
            sys.exit(f"{tgz.name}: bin/{binary} is missing or too small (run npm run fetch-gdu)")
        if binary == "gdu" and not m.mode & 0o111:
            sys.exit(f"{tgz.name}: bin/gdu is not executable")
    print(f"ok  {tgz.name}  {tgz.stat().st_size / 1e6:.1f} MB")


def main() -> None:
    version = json.loads((ROOT / "package.json").read_text())["version"]
    if not (ROOT / "dist" / "cli.js").exists():
        sys.exit("dist/ is missing: run npm run build")
    shutil.rmtree(OUT, ignore_errors=True)
    OUT.mkdir()
    for p in PLATFORMS:
        binary = "gdu.exe" if p.startswith("win32") else "gdu"
        tgz = npm_pack(ROOT / "npm" / f"gdu-{p}")
        if binary == "gdu":
            make_executable(tgz, "package/bin/gdu")
        check(tgz, version, binary)
    check(npm_pack(ROOT), version, None)


if __name__ == "__main__":
    main()
