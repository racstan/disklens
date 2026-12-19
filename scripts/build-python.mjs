// Fills the Python package (python/) with the built program, ready for `python -m build python`.
// Run `npm run build` first; `npm run build:python` does both.
//
// The package carries dist/, package.json and the production node_modules (installed fresh from
// package-lock.json in a temporary folder, so your own node_modules is left alone), and writes the
// version from package.json, converted to Python's spelling.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const pkg = join(root, "python", "src", "disklens");
const app = join(pkg, "app");

if (!existsSync(join(root, "dist", "cli.js"))) {
  console.error("build-python: dist/ is missing. Run `npm run build` first.");
  process.exit(1);
}

/** 0.2.0 stays 0.2.0; 0.2.0-beta.1 becomes 0.2.0b1 (Python's spelling). */
function pythonVersion(v) {
  const m = /^(\d+\.\d+\.\d+)(?:-(alpha|beta|rc)\.(\d+))?$/.exec(v);
  if (!m) throw new Error(`build-python: cannot turn version ${v} into a Python version`);
  return m[2] ? `${m[1]}${{ alpha: "a", beta: "b", rc: "rc" }[m[2]]}${m[3]}` : m[1];
}

const version = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;
const py = pythonVersion(version);

rmSync(app, { recursive: true, force: true });
cpSync(join(root, "dist"), join(app, "dist"), { recursive: true });
cpSync(join(root, "package.json"), join(app, "package.json"));
cpSync(join(root, "LICENSE.md"), join(app, "LICENSE.md"));
cpSync(join(root, "LICENSE.md"), join(root, "python", "LICENSE.md"));
cpSync(join(root, "THIRD_PARTY_NOTICES.md"), join(app, "THIRD_PARTY_NOTICES.md"));
cpSync(join(root, "THIRD_PARTY_NOTICES.md"), join(root, "python", "THIRD_PARTY_NOTICES.md"));

const deps = mkdtempSync(join(tmpdir(), "disklens-python-"));
try {
  cpSync(join(root, "package.json"), join(deps, "package.json"));
  cpSync(join(root, "package-lock.json"), join(deps, "package-lock.json"));
  const npm = process.platform === "win32" ? "npm.cmd" : "npm";
  // No node_modules/.bin links: Python's build refuses links to absolute paths in a source package, and the
  // app runs dist/ with Node directly, so it needs none of them.
  execFileSync(npm, ["ci", "--omit=dev", "--ignore-scripts", "--no-audit", "--no-fund", "--no-bin-links"], {
    cwd: deps,
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  cpSync(join(deps, "node_modules"), join(app, "node_modules"), { recursive: true });
  // gdu ships as an optional @disklens/gdu-<os>-<cpu> package per platform, and npm only installs the one for
  // this machine. The wheel runs everywhere, so fetch the others too (still from package-lock.json) and add
  // them beside it; disklens picks the right one when it runs.
  for (const [os, cpu] of [["darwin", "arm64"], ["darwin", "x64"], ["linux", "arm64"], ["linux", "x64"], ["win32", "arm64"], ["win32", "x64"]]) {
    const other = mkdtempSync(join(tmpdir(), "disklens-python-"));
    try {
      cpSync(join(root, "package.json"), join(other, "package.json"));
      cpSync(join(root, "package-lock.json"), join(other, "package-lock.json"));
      execFileSync(npm, ["ci", "--omit=dev", "--ignore-scripts", "--no-audit", "--no-fund", "--no-bin-links", `--os=${os}`, `--cpu=${cpu}`], {
        cwd: other,
        stdio: "inherit",
        shell: process.platform === "win32",
      });
      const name = join("@disklens", `gdu-${os}-${cpu}`);
      if (!existsSync(join(other, "node_modules", name))) throw new Error(`build-python: ${name} was not installed`);
      cpSync(join(other, "node_modules", name), join(app, "node_modules", name), { recursive: true });
    } finally {
      rmSync(other, { recursive: true, force: true });
    }
  }
  rmSync(join(app, "node_modules", ".bin"), { recursive: true, force: true });
} finally {
  rmSync(deps, { recursive: true, force: true });
}

writeFileSync(join(pkg, "_version.py"), `# Written by scripts/build-python.mjs from package.json (${version}).\n__version__ = "${py}"\n`);
console.log(`build-python: python/ holds disklens ${version} (Python version ${py}).`);
