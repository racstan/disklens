// The files of one gdu platform package, apart from the binary itself.
import { binaryFileName, type GduPlatform, platformPackageName } from "../../src/gdu/platforms.ts";
import { GDU_REPO } from "./gdu-release.ts";

export function platformDirName(p: GduPlatform): string {
  return `gdu-${p.os}-${p.cpu}`;
}

export function platformPackageJson(p: GduPlatform, version: string, gduVersion: string): Record<string, unknown> {
  return {
    name: platformPackageName(p),
    version,
    description: `gdu ${gduVersion} for ${p.os}-${p.cpu}: the unmodified upstream release binary, used by disklens.`,
    license: "MIT",
    repository: { type: "git", url: "git+https://github.com/racstan/disklens.git" },
    homepage: "https://github.com/racstan/disklens#readme",
    os: [p.os],
    cpu: [p.cpu],
    files: ["bin", "LICENSE.md", "README.md"],
    gdu: { version: gduVersion, source: `https://github.com/${GDU_REPO}/releases/tag/v${gduVersion}` },
    preferUnplugged: true,
  };
}

export function platformReadme(p: GduPlatform, gduVersion: string): string {
  return `# ${platformPackageName(p)}

The unmodified [gdu](https://github.com/${GDU_REPO}) ${gduVersion} release binary for ${p.os}-${p.cpu}
(\`bin/${binaryFileName(p)}\`), downloaded from
https://github.com/${GDU_REPO}/releases/tag/v${gduVersion} and checked against its published SHA-256.

This package is installed automatically by [disklens](https://www.npmjs.com/package/disklens) on
matching computers; you don't need to install it yourself.

gdu is Copyright Daniel Milde and is released under the MIT licence, included here as LICENSE.md.
`;
}
