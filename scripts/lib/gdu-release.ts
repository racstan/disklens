// The pinned gdu release and the checksum of each asset DiskLens repackages, copied from that
// release's sha256sums.txt. To update gdu: change GDU_VERSION, copy the new checksums, run
// `npm run fetch-gdu`, and bump the version of disklens and every platform package together.
import type { GduPlatform } from "../../src/gdu/platforms.ts";

export const GDU_VERSION = "5.38.0";
export const GDU_REPO = "dundee/gdu";

export interface GduAsset {
  /** File name on the GitHub release. */
  asset: string;
  sha256: string;
  /** The binary's name inside the archive. */
  member: string;
}

// linux-x64 uses the static build so it also runs on musl systems such as Alpine.
const ASSETS: Record<string, GduAsset> = {
  "win32-x64": {
    asset: "gdu_windows_amd64.exe.zip",
    sha256: "22e6616e0bdc25d8d803934b4d3189996ebf74de8ac9b3635a4e4e079c3d7f8a",
    member: "gdu_windows_amd64.exe",
  },
  "win32-arm64": {
    asset: "gdu_windows_arm64.exe.zip",
    sha256: "ac557d787b0d07c7a45f32d098a6d240932b5a3d9d1aeca3f89acffea459a6df",
    member: "gdu_windows_arm64.exe",
  },
  "darwin-x64": {
    asset: "gdu_darwin_amd64.tgz",
    sha256: "713469aa9f3bbeef0cd26d0bc7982c9cba6027a0f0b83ea19cec6f026f8c624a",
    member: "gdu_darwin_amd64",
  },
  "darwin-arm64": {
    asset: "gdu_darwin_arm64.tgz",
    sha256: "cbfc4981f6d5d5bf66a1dbb1faa65bc64b15060b2782b325b888f616655415db",
    member: "gdu_darwin_arm64",
  },
  "linux-x64": {
    asset: "gdu_linux_amd64_static.tgz",
    sha256: "e7b33d9a04597ac2caa2d7ff244023735617bb029a046ca5cf6154ef6bc1d4fe",
    member: "gdu_linux_amd64_static",
  },
  "linux-arm64": {
    asset: "gdu_linux_arm64.tgz",
    sha256: "72364ae2e0b990cd5e9651f2d11995c40969b69512fb2f5d79b56839f66fb904",
    member: "gdu_linux_arm64",
  },
};

export function gduAsset(p: GduPlatform): GduAsset {
  const a = ASSETS[`${p.os}-${p.cpu}`];
  if (!a) throw new Error(`No gdu asset pinned for ${p.os}-${p.cpu}`);
  return a;
}

export function gduAssetUrl(asset: GduAsset, version = GDU_VERSION): string {
  return `https://github.com/${GDU_REPO}/releases/download/v${version}/${asset.asset}`;
}
