// Finds the gdu binary that npm installed for this machine, from the matching platform package.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { binaryFileName, findPlatform, PLATFORMS, platformPackageName } from "./platforms.js";

/** Set this to a gdu binary to use it instead of the bundled one. */
export const GDU_PATH_ENV = "DISKLENS_GDU_PATH";

export class GduNotFoundError extends Error {
  override name = "GduNotFoundError";
}

export interface ResolveGduOptions {
  platform?: string;
  arch?: string;
  env?: Record<string, string | undefined>;
  /** Resolves a module id to a file path; defaults to require.resolve from this package. */
  resolvePackage?: (id: string) => string;
  exists?: (path: string) => boolean;
}

const require = createRequire(import.meta.url);

export function resolveGduBinary(options: ResolveGduOptions = {}): string {
  const platform = options.platform ?? process.platform;
  const arch = options.arch ?? process.arch;
  const env = options.env ?? process.env;
  const resolvePackage = options.resolvePackage ?? ((id: string) => require.resolve(id));
  const exists = options.exists ?? existsSync;

  const override = env[GDU_PATH_ENV];
  if (override) {
    if (!exists(override)) {
      throw new GduNotFoundError(`${GDU_PATH_ENV} is set to ${override}, but there is no file there.`);
    }
    return override;
  }

  const target = findPlatform(platform, arch);
  if (!target) {
    const supported = PLATFORMS.map((p) => `${p.os}-${p.cpu}`).join(", ");
    throw new GduNotFoundError(
      `DiskLens has no gdu build for ${platform}-${arch}. Supported platforms: ${supported}. ` +
        `If you have gdu installed yourself, set ${GDU_PATH_ENV} to its path.`,
    );
  }

  const pkg = platformPackageName(target);
  let manifest: string;
  try {
    manifest = resolvePackage(`${pkg}/package.json`);
  } catch {
    throw new GduNotFoundError(
      `The package ${pkg}, which carries gdu for this computer, isn't installed. ` +
        `It is an optional dependency of disklens, so npm skips it when installing with --omit=optional ` +
        `or --no-optional, or when the lockfile was made on another platform. ` +
        `Reinstall disklens without those flags, or set ${GDU_PATH_ENV} to a gdu binary.`,
    );
  }

  const binary = join(dirname(manifest), "bin", binaryFileName(target));
  if (!exists(binary)) {
    throw new GduNotFoundError(
      `${pkg} is installed but has no gdu binary at ${binary}. Reinstall disklens to repair it.`,
    );
  }
  return binary;
}

/** Runs `gdu --version` and returns its output, such as "Version: v5.38.0 ...". */
export function gduVersion(options: ResolveGduOptions = {}): string {
  return execFileSync(resolveGduBinary(options), ["--version"], { encoding: "utf8" }).trim();
}
