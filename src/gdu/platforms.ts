// The platforms DiskLens ships gdu for. Each one is its own npm package (see docs/adr/0001), listed in
// the main package's optionalDependencies, so npm installs only the one whose os and cpu match.

export type GduOs = "win32" | "darwin" | "linux";
export type GduCpu = "x64" | "arm64";

export interface GduPlatform {
  /** Node's process.platform value, also the package's "os" field. */
  os: GduOs;
  /** Node's process.arch value, also the package's "cpu" field. */
  cpu: GduCpu;
}

export const PLATFORMS: readonly GduPlatform[] = [
  { os: "win32", cpu: "x64" },
  { os: "win32", cpu: "arm64" },
  { os: "darwin", cpu: "x64" },
  { os: "darwin", cpu: "arm64" },
  { os: "linux", cpu: "x64" },
  { os: "linux", cpu: "arm64" },
];

export const PACKAGE_SCOPE = "@disklens";

/** The npm package that carries gdu for this platform, such as "@disklens/gdu-win32-x64". */
export function platformPackageName(p: GduPlatform): string {
  return `${PACKAGE_SCOPE}/gdu-${p.os}-${p.cpu}`;
}

/** The binary's file name inside the package's bin/ folder. */
export function binaryFileName(p: GduPlatform): string {
  return p.os === "win32" ? "gdu.exe" : "gdu";
}

export function findPlatform(os: string, cpu: string): GduPlatform | undefined {
  return PLATFORMS.find((p) => p.os === os && p.cpu === cpu);
}
