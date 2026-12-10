// Downloads the pinned gdu release for every platform, checks each file against its pinned SHA-256,
// and lays out the platform packages in npm/gdu-<os>-<cpu>/. The binaries are never committed.
//
//   npm run fetch-gdu                    all platforms
//   npm run fetch-gdu -- --current       only this computer's platform
//   npm run fetch-gdu -- linux-x64 ...   only the named platforms
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { binaryFileName, type GduPlatform, PLATFORMS } from "../src/gdu/platforms.ts";
import { extractMember, sha256 } from "./lib/archive.ts";
import { GDU_VERSION, gduAsset, gduAssetUrl } from "./lib/gdu-release.ts";
import { platformDirName, platformPackageJson, platformReadme } from "./lib/layout.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const cacheDir = join(root, ".cache", "gdu", GDU_VERSION);
const outDir = join(root, "npm");

function selectPlatforms(args: string[]): GduPlatform[] {
  if (args.includes("--current")) {
    const p = PLATFORMS.find((x) => x.os === process.platform && x.cpu === process.arch);
    if (!p) throw new Error(`No gdu platform package for ${process.platform}-${process.arch}`);
    return [p];
  }
  const named = args.filter((a) => !a.startsWith("-"));
  if (named.length === 0) return [...PLATFORMS];
  return named.map((n) => {
    const p = PLATFORMS.find((x) => `${x.os}-${x.cpu}` === n);
    if (!p) throw new Error(`Unknown platform ${n}; use one of ${PLATFORMS.map((x) => `${x.os}-${x.cpu}`).join(", ")}`);
    return p;
  });
}

async function download(platform: GduPlatform): Promise<Buffer> {
  const asset = gduAsset(platform);
  const cached = join(cacheDir, asset.asset);
  if (existsSync(cached)) {
    const data = readFileSync(cached);
    if (sha256(data) === asset.sha256) return data;
    rmSync(cached);
  }
  const url = gduAssetUrl(asset);
  const response = await fetch(url, { redirect: "follow" });
  if (!response.ok) throw new Error(`Downloading ${url} failed: HTTP ${response.status}`);
  const data = Buffer.from(await response.arrayBuffer());
  const actual = sha256(data);
  if (actual !== asset.sha256) {
    throw new Error(`Checksum mismatch for ${asset.asset}: expected ${asset.sha256}, got ${actual}`);
  }
  mkdirSync(cacheDir, { recursive: true });
  writeFileSync(cached, data);
  return data;
}

async function layOut(platform: GduPlatform, version: string): Promise<string> {
  const asset = gduAsset(platform);
  const archive = await download(platform);
  const binary = extractMember(asset.asset, archive, asset.member);

  const dir = join(outDir, platformDirName(platform));
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(join(dir, "bin"), { recursive: true });
  const binPath = join(dir, "bin", binaryFileName(platform));
  writeFileSync(binPath, binary);
  chmodSync(binPath, 0o755);
  writeFileSync(join(dir, "package.json"), `${JSON.stringify(platformPackageJson(platform, version, GDU_VERSION), null, 2)}\n`);
  writeFileSync(join(dir, "README.md"), platformReadme(platform, GDU_VERSION));
  copyFileSync(join(root, "third_party", "gdu", "LICENSE.md"), join(dir, "LICENSE.md"));
  return dir;
}

const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { version: string };
for (const platform of selectPlatforms(process.argv.slice(2))) {
  const dir = await layOut(platform, version);
  console.log(`${platformDirName(platform)}: gdu ${GDU_VERSION} -> ${dir}`);
}
