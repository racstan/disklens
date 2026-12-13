import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { GDU_PATH_ENV, GduNotFoundError, gduVersion, resolveGduBinary } from "../src/gdu/binary.ts";
import { binaryFileName, findPlatform, PLATFORMS, platformPackageName } from "../src/gdu/platforms.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const pkgRoot = join("/fake", "node_modules", "@disklens", "gdu-win32-x64");
const fakeResolve = (id: string) => {
  if (id === "@disklens/gdu-win32-x64/package.json") return join(pkgRoot, "package.json");
  throw new Error(`Cannot find module '${id}'`);
};

describe("resolveGduBinary", () => {
  it("finds the binary in the matching platform package", () => {
    const binary = resolveGduBinary({
      platform: "win32",
      arch: "x64",
      env: {},
      resolvePackage: fakeResolve,
      exists: () => true,
    });
    expect(binary).toBe(join(pkgRoot, "bin", "gdu.exe"));
  });

  it("explains an unsupported platform and names the supported ones", () => {
    const call = () => resolveGduBinary({ platform: "freebsd", arch: "x64", env: {}, resolvePackage: fakeResolve });
    expect(call).toThrow(GduNotFoundError);
    expect(call).toThrow(/no gdu build for freebsd-x64.*win32-x64.*linux-arm64/);
  });

  it("explains a platform package skipped by npm", () => {
    const call = () =>
      resolveGduBinary({ platform: "linux", arch: "arm64", env: {}, resolvePackage: fakeResolve, exists: () => true });
    expect(call).toThrow(GduNotFoundError);
    expect(call).toThrow(/@disklens\/gdu-linux-arm64.*isn't installed.*--omit=optional/);
  });

  it("explains a platform package with its binary missing", () => {
    const call = () =>
      resolveGduBinary({ platform: "win32", arch: "x64", env: {}, resolvePackage: fakeResolve, exists: () => false });
    expect(call).toThrow(/has no gdu binary/);
  });

  it("uses DISKLENS_GDU_PATH first, and checks it exists", () => {
    const env = { [GDU_PATH_ENV]: "/opt/gdu" };
    expect(resolveGduBinary({ platform: "aix", arch: "ppc64", env, exists: (p) => p === "/opt/gdu" })).toBe("/opt/gdu");
    expect(() => resolveGduBinary({ env, exists: () => false })).toThrow(/no file there/);
  });
});

describe("platforms", () => {
  it("names packages and binaries per platform", () => {
    expect(platformPackageName({ os: "darwin", cpu: "arm64" })).toBe("@disklens/gdu-darwin-arm64");
    expect(binaryFileName({ os: "win32", cpu: "arm64" })).toBe("gdu.exe");
    expect(binaryFileName({ os: "linux", cpu: "x64" })).toBe("gdu");
    expect(findPlatform("darwin", "ia32")).toBeUndefined();
  });

  it("lists every platform package in optionalDependencies at the main package's version", () => {
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
      version: string;
      optionalDependencies: Record<string, string>;
    };
    const expected = Object.fromEntries(PLATFORMS.map((p) => [platformPackageName(p), pkg.version]));
    const gduPackages = Object.fromEntries(Object.entries(pkg.optionalDependencies).filter(([name]) => name.startsWith("@disklens/")));
    expect(gduPackages).toEqual(expected);
  });
});

// Runs the real gdu when `npm run fetch-gdu` has laid out this computer's platform package.
const here = findPlatform(process.platform, process.arch);
const localBinary = here && join(root, "npm", `gdu-${here.os}-${here.cpu}`, "bin", binaryFileName(here));
describe.skipIf(!localBinary || !existsSync(localBinary))("the real gdu binary", () => {
  it("answers --version", () => {
    const resolvePackage = (id: string) => {
      if (here && id === `${platformPackageName(here)}/package.json`) {
        return join(root, "npm", `gdu-${here.os}-${here.cpu}`, "package.json");
      }
      throw new Error(`Cannot find module '${id}'`);
    };
    expect(gduVersion({ env: {}, resolvePackage })).toMatch(/v5\.38\.0/);
  });
});
