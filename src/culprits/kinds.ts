// The built-in Culprit kinds: known reasons a folder or file uses space, each with the rule that
// recognises it and how the User can free it. Rules are deliberately conservative (risk r3): a folder
// is only called a Culprit when its name AND its surroundings say what it is, such as `target` next to
// a Cargo.toml. DiskLens never runs these commands itself (docs/adr/0002).

// ---- Marker files: small files that say what a folder is. The index records them per folder. ----

export const MARKER = {
  packageJson: 1 << 0,
  pyvenvCfg: 1 << 1,
  cargoToml: 1 << 2,
  pomXml: 1 << 3,
  gradle: 1 << 4,
  dotnetProject: 1 << 5,
  goMod: 1 << 6,
  git: 1 << 7,
  pubspec: 1 << 8,
  composerJson: 1 << 9,
  python: 1 << 10,
  angularJson: 1 << 11,
} as const;

const MARKER_NAMES: Record<string, number> = {
  "package.json": MARKER.packageJson,
  "pyvenv.cfg": MARKER.pyvenvCfg,
  "cargo.toml": MARKER.cargoToml,
  "pom.xml": MARKER.pomXml,
  "build.gradle": MARKER.gradle,
  "build.gradle.kts": MARKER.gradle,
  "settings.gradle": MARKER.gradle,
  "settings.gradle.kts": MARKER.gradle,
  "go.mod": MARKER.goMod,
  ".git": MARKER.git,
  "pubspec.yaml": MARKER.pubspec,
  "composer.json": MARKER.composerJson,
  "pyproject.toml": MARKER.python,
  "setup.py": MARKER.python,
  "requirements.txt": MARKER.python,
  "angular.json": MARKER.angularJson,
};

/** The marker bit for an entry name (file, or the `.git` folder), or 0. */
export function markerBit(name: string): number {
  const lower = name.toLowerCase();
  const bit = MARKER_NAMES[lower];
  if (bit) return bit;
  if (/\.(csproj|fsproj|vbproj|sln)$/.test(lower)) return MARKER.dotnetProject;
  return 0;
}

// ---- Kinds ----

export type CulpritGroup = "dev" | "windows" | "apps" | "ai";

export interface MatchItem {
  /** Lower-case name. */
  name: string;
  /** Lower-case full path with forward slashes, such as "c:/users/ana/.npm". */
  lpath: string;
  /** Marker bits of the folder itself (0 for a file). */
  markers: number;
  /** Marker bits of the folder that holds it. */
  parentMarkers: number;
  /** Lower-case name of the folder that holds it. */
  parentName: string;
  /** Bytes of online-only cloud files under the folder. */
  cloud?: number;
  /** The folder is the Scan's Root. */
  isRoot?: boolean;
}

export interface CommandContext {
  /** The Culprit's path. */
  path: string;
  /** The project folder, for kinds that have one. */
  project?: string;
  platform: string;
}

export interface CulpritKind {
  id: string;
  name: string;
  group: CulpritGroup;
  /** Whether the rule matches folders or files. */
  appliesTo: "dir" | "file";
  /** Lives inside a project, so it can be Stale. User-wide caches and system folders don't. */
  inProject: boolean;
  /** Marks a folder without hiding the Culprits inside it, and has no Disk usage of its own. */
  overlay?: boolean;
  match(item: MatchItem): boolean;
  /** How to free it, in a sentence or two. */
  howToFree: string;
  /** A command the User (or an Agent in its own shell) can run to free it. DiskLens never runs it. */
  command?(ctx: CommandContext): string;
}

const HOME = String.raw`(?:[a-z]:/users/[^/]+|/home/[^/]+|/users/[^/]+|/root)`;
const DRIVE = String.raw`[a-z]:`;
const atHome = (...paths: string[]) => new RegExp(`^${HOME}/(?:${paths.join("|")})$`);
const atDrive = (...paths: string[]) => new RegExp(`^${DRIVE}/(?:${paths.join("|")})$`);
const names = (...list: string[]) => new Set(list);

function quote(path: string, platform: string): string {
  return platform === "win32" ? `'${path.replace(/'/g, "''")}'` : `'${path.replace(/'/g, `'\\''`)}'`;
}

/** The plain delete command for a folder that rebuilds itself or is re-downloaded when needed. */
function removeFolder({ path, platform }: CommandContext): string {
  return platform === "win32" ? `Remove-Item -Recurse -Force -LiteralPath ${quote(path, platform)}` : `rm -rf ${quote(path, platform)}`;
}

function inProject(tool: string) {
  return ({ project, platform }: CommandContext) => `cd ${quote(project ?? ".", platform)}; ${tool}`;
}

const NODE_MODULES = names("node_modules");
const PY_CACHES = names("__pycache__", ".pytest_cache", ".mypy_cache", ".ruff_cache");
const JS_CACHES = names(".next", ".nuxt", ".svelte-kit", ".turbo", ".parcel-cache");

// Compiled once: the rules run on every folder of a Snapshot.
const SYNC_ROOT_PATHS = ["onedrive[^/]*", "dropbox[^/]*", "icloud ?drive", "google drive", "library/cloudstorage/[^/]+", "library/mobile documents"];
const SYNC_ROOT = atHome(...SYNC_ROOT_PATHS);
const IN_SYNC_ROOT = new RegExp(`^${HOME}/(?:${SYNC_ROOT_PATHS.join("|")})/`);
const RE0 = atHome(String.raw`\.npm`, "appdata/local/npm-cache");
const RE1 = atHome("appdata/local/pnpm/store", String.raw`\.local/share/pnpm/store`, "library/pnpm/store");
const RE2 = atHome("appdata/local/yarn/cache", String.raw`\.cache/yarn`, "library/caches/yarn", String.raw`\.yarn/berry/cache`);
const RE3 = atHome("appdata/local/pip/cache", String.raw`\.cache/pip`, "library/caches/pip");
const RE4 = atHome("appdata/local/uv/cache", String.raw`\.cache/uv`, "library/caches/uv");
const RE5 = atHome("(?:miniconda3|anaconda3|miniforge3|mambaforge)/pkgs");
const RE6 = atHome(String.raw`\.gradle/caches`);
const RE7 = atHome(String.raw`\.m2/repository`);
const RE8 = atHome(String.raw`\.cargo/registry`);
const RE9 = atHome(String.raw`\.nuget/packages`);
const RE10 = atHome("go/pkg/mod", "appdata/local/go-build", String.raw`\.cache/go-build`, "library/caches/go-build");
const RE11 = atHome("library/developer/xcode/deriveddata");
const RE12 = atHome("appdata/local/docker/wsl/(?:data|disk|main)/[^/]+\\.vhdx", "library/containers/com\\.docker\\.docker/data/vms/0/data/docker\\.raw");
const RE13 = atHome("appdata/local/packages/[^/]+/localstate/ext4\\.vhdx", "appdata/local/wsl/[^/]+/ext4\\.vhdx");
const RE14 = atDrive("windows/softwaredistribution/download");
const RE15 = atDrive("windows/winsxs");
const RE16 = atDrive("windows/temp");
const RE17 = atHome("appdata/local/temp");
const RE18 = atDrive(String.raw`\$recycle\.bin`);
const RE19 = atDrive(String.raw`windows\.old`);
const RE20 = atDrive(String.raw`hiberfil\.sys`);
const RE21 = atDrive(String.raw`pagefile\.sys`, String.raw`swapfile\.sys`);
const RE22 = atDrive("windows/minidump", "windows/livekernelreports", "programdata/microsoft/windows/wer");
const RE23 = atHome("appdata/local/crashdumps");
const RE24 = atDrive("windows/serviceprofiles/networkservice/appdata/local/microsoft/windows/deliveryoptimization/cache", "windows/softwaredistribution/deliveryoptimization");
const RE25 = atHome("appdata/local/(?:google/chrome|microsoft/edge|bravesoftware/brave-browser)/user data/[^/]+/(?:cache|code cache)",
        String.raw`\.cache/(?:google-chrome|chromium|microsoft-edge|brave)/[^/]+/(?:cache|code cache)`);
const RE26 = atHome(String.raw`\.cache/huggingface`);
const RE27 = atHome(String.raw`\.ollama/models`);
const RE28 = atHome(String.raw`\.lmstudio/models`, String.raw`\.cache/lm-studio/models`);
const RE29 = atHome(String.raw`\.cache/torch`);

export const CULPRIT_KINDS: readonly CulpritKind[] = [
  // ---- Dev: inside projects ----
  {
    id: "node-modules",
    name: "Node dependencies",
    group: "dev",
    appliesTo: "dir",
    inProject: true,
    match: (i) => NODE_MODULES.has(i.name),
    howToFree: "Delete the node_modules folder. Running `npm install` (or pnpm/yarn install) in the project brings it back.",
    command: removeFolder,
  },
  {
    id: "python-venv",
    name: "Python virtual environment",
    group: "dev",
    appliesTo: "dir",
    inProject: true,
    match: (i) => (i.markers & MARKER.pyvenvCfg) !== 0,
    howToFree:
      "Delete the environment folder. Recreate it with `python -m venv` and reinstall the project's requirements when you need it again.",
    command: removeFolder,
  },
  {
    id: "python-cache",
    name: "Python caches",
    group: "dev",
    appliesTo: "dir",
    inProject: true,
    match: (i) => PY_CACHES.has(i.name),
    howToFree: "Delete the folder. Python and the tools that made it rebuild it on the next run.",
    command: removeFolder,
  },
  {
    id: "rust-target",
    name: "Rust build output",
    group: "dev",
    appliesTo: "dir",
    inProject: true,
    match: (i) => i.name === "target" && (i.parentMarkers & MARKER.cargoToml) !== 0,
    howToFree: "Run `cargo clean` in the project. The next `cargo build` rebuilds it.",
    command: inProject("cargo clean"),
  },
  {
    id: "maven-target",
    name: "Maven build output",
    group: "dev",
    appliesTo: "dir",
    inProject: true,
    match: (i) => i.name === "target" && (i.parentMarkers & MARKER.pomXml) !== 0,
    howToFree: "Run `mvn clean` in the project. The next build rebuilds it.",
    command: inProject("mvn clean"),
  },
  {
    id: "gradle-build",
    name: "Gradle build output",
    group: "dev",
    appliesTo: "dir",
    inProject: true,
    match: (i) => (i.name === "build" || i.name === ".gradle") && (i.parentMarkers & MARKER.gradle) !== 0,
    howToFree: "Run `gradle clean` (or `./gradlew clean`) in the project, or delete the folder. The next build rebuilds it.",
    command: removeFolder,
  },
  {
    id: "dotnet-build",
    name: ".NET build output",
    group: "dev",
    appliesTo: "dir",
    inProject: true,
    match: (i) => (i.name === "bin" || i.name === "obj") && (i.parentMarkers & MARKER.dotnetProject) !== 0,
    howToFree: "Delete the bin and obj folders (`dotnet clean` empties only part of them). The next build rebuilds them.",
    command: removeFolder,
  },
  {
    id: "js-build-cache",
    name: "JavaScript framework build cache",
    group: "dev",
    appliesTo: "dir",
    inProject: true,
    match: (i) =>
      (JS_CACHES.has(i.name) && (i.parentMarkers & MARKER.packageJson) !== 0) ||
      (i.name === ".angular" && (i.parentMarkers & MARKER.angularJson) !== 0),
    howToFree: "Delete the folder. The framework rebuilds it on the next build or dev server start.",
    command: removeFolder,
  },
  {
    id: "dart-build",
    name: "Dart and Flutter build output",
    group: "dev",
    appliesTo: "dir",
    inProject: true,
    match: (i) => (i.name === ".dart_tool" || i.name === "build") && (i.parentMarkers & MARKER.pubspec) !== 0,
    howToFree: "Run `flutter clean` (or `dart pub cache clean` for the shared cache) in the project.",
    command: inProject("flutter clean"),
  },
  {
    id: "composer-vendor",
    name: "PHP dependencies",
    group: "dev",
    appliesTo: "dir",
    inProject: true,
    match: (i) => i.name === "vendor" && (i.parentMarkers & MARKER.composerJson) !== 0,
    howToFree: "Delete the vendor folder. `composer install` in the project brings it back.",
    command: removeFolder,
  },

  // ---- Dev: shared caches in the User's home ----
  {
    id: "npm-cache",
    name: "npm cache",
    group: "dev",
    appliesTo: "dir",
    inProject: false,
    match: (i) => RE0.test(i.lpath),
    howToFree: "Run `npm cache clean --force`. npm downloads packages again when it needs them.",
    command: () => "npm cache clean --force",
  },
  {
    id: "pnpm-store",
    name: "pnpm store",
    group: "dev",
    appliesTo: "dir",
    inProject: false,
    match: (i) => RE1.test(i.lpath),
    howToFree: "Run `pnpm store prune` to remove packages no project uses any more.",
    command: () => "pnpm store prune",
  },
  {
    id: "yarn-cache",
    name: "Yarn cache",
    group: "dev",
    appliesTo: "dir",
    inProject: false,
    match: (i) =>
      RE2.test(i.lpath),
    howToFree: "Run `yarn cache clean`.",
    command: () => "yarn cache clean",
  },
  {
    id: "pip-cache",
    name: "pip cache",
    group: "dev",
    appliesTo: "dir",
    inProject: false,
    match: (i) => RE3.test(i.lpath),
    howToFree: "Run `pip cache purge`.",
    command: () => "pip cache purge",
  },
  {
    id: "uv-cache",
    name: "uv cache",
    group: "dev",
    appliesTo: "dir",
    inProject: false,
    match: (i) => RE4.test(i.lpath),
    howToFree: "Run `uv cache clean` (or `uv cache prune` to keep what is still used).",
    command: () => "uv cache prune",
  },
  {
    id: "conda-pkgs",
    name: "Conda package cache",
    group: "dev",
    appliesTo: "dir",
    inProject: false,
    match: (i) => RE5.test(i.lpath),
    howToFree: "Run `conda clean --all` to remove unused packages and tarballs.",
    command: () => "conda clean --all",
  },
  {
    id: "gradle-cache",
    name: "Gradle cache",
    group: "dev",
    appliesTo: "dir",
    inProject: false,
    match: (i) => RE6.test(i.lpath),
    howToFree: "Stop Gradle (`gradle --stop`), then delete the folder. Gradle downloads what it needs again.",
    command: removeFolder,
  },
  {
    id: "maven-repo",
    name: "Maven repository",
    group: "dev",
    appliesTo: "dir",
    inProject: false,
    match: (i) => RE7.test(i.lpath),
    howToFree: "Delete the folder. Maven downloads what each build needs again.",
    command: removeFolder,
  },
  {
    id: "cargo-registry",
    name: "Cargo registry",
    group: "dev",
    appliesTo: "dir",
    inProject: false,
    match: (i) => RE8.test(i.lpath),
    howToFree: "Delete the folder (or use `cargo cache --autoclean` from cargo-cache). Cargo downloads crates again when needed.",
    command: removeFolder,
  },
  {
    id: "nuget-packages",
    name: "NuGet packages",
    group: "dev",
    appliesTo: "dir",
    inProject: false,
    match: (i) => RE9.test(i.lpath),
    howToFree: "Run `dotnet nuget locals all --clear`.",
    command: () => "dotnet nuget locals all --clear",
  },
  {
    id: "go-cache",
    name: "Go module and build cache",
    group: "dev",
    appliesTo: "dir",
    inProject: false,
    match: (i) => RE10.test(i.lpath),
    howToFree: "Run `go clean -modcache` for downloaded modules and `go clean -cache` for the build cache.",
    command: (c) => (c.path.toLowerCase().replace(/\\/g, "/").endsWith("pkg/mod") ? "go clean -modcache" : "go clean -cache"),
  },
  {
    id: "xcode-derived-data",
    name: "Xcode DerivedData",
    group: "dev",
    appliesTo: "dir",
    inProject: false,
    match: (i) => RE11.test(i.lpath),
    howToFree: "Delete the folder with Xcode closed. Xcode rebuilds what it needs.",
    command: removeFolder,
  },
  {
    id: "docker-disk",
    name: "Docker disk image",
    group: "dev",
    appliesTo: "file",
    inProject: false,
    match: (i) =>
      RE12.test(i.lpath),
    howToFree:
      "Run `docker system prune` to remove unused images, containers and build cache. On Windows the disk image only shrinks after Docker Desktop's Clean up / Reclaim space.",
    command: () => "docker system prune",
  },
  {
    id: "wsl-disk",
    name: "WSL disk image",
    group: "dev",
    appliesTo: "file",
    inProject: false,
    match: (i) => RE13.test(i.lpath),
    howToFree:
      "Free space inside the Linux distro first, then run `wsl --shutdown` and make the disk sparse (`wsl --manage <distro> --set-sparse true`) so Windows gets the space back.",
    command: () => "wsl --shutdown",
  },

  // ---- Windows ----
  {
    id: "windows-update-cache",
    name: "Windows Update downloads",
    group: "windows",
    appliesTo: "dir",
    inProject: false,
    match: (i) => RE14.test(i.lpath),
    howToFree: "Use Disk Cleanup's \"Windows Update Cleanup\" (Clean up system files), or Settings > System > Storage > Temporary files.",
    command: () => "cleanmgr.exe /d C:",
  },
  {
    id: "winsxs",
    name: "Windows component store",
    group: "windows",
    appliesTo: "dir",
    inProject: false,
    match: (i) => RE15.test(i.lpath),
    howToFree:
      "Never delete it by hand. Run the component cleanup as administrator. Much of WinSxS is hard links to files in System32, so it frees less than its size suggests.",
    command: () => "Dism.exe /Online /Cleanup-Image /StartComponentCleanup",
  },
  {
    id: "windows-temp",
    name: "Temporary files",
    group: "windows",
    appliesTo: "dir",
    inProject: false,
    match: (i) => RE16.test(i.lpath) || RE17.test(i.lpath),
    howToFree: "Use Settings > System > Storage > Temporary files, which skips files that are still in use.",
    command: () => "cleanmgr.exe /d C:",
  },
  {
    id: "recycle-bin",
    name: "Recycle Bin",
    group: "windows",
    appliesTo: "dir",
    inProject: false,
    match: (i) => RE18.test(i.lpath),
    howToFree: "Empty the Recycle Bin (right-click it on the desktop). Check nothing in it is still needed first.",
    command: () => "Clear-RecycleBin",
  },
  {
    id: "windows-old",
    name: "Previous Windows installation",
    group: "windows",
    appliesTo: "dir",
    inProject: false,
    match: (i) => RE19.test(i.lpath),
    howToFree:
      "Use Settings > System > Storage > Temporary files > \"Previous Windows installation(s)\". Afterwards you can no longer go back to the earlier Windows version.",
  },
  {
    id: "hibernation-file",
    name: "Hibernation file",
    group: "windows",
    appliesTo: "file",
    inProject: false,
    match: (i) => RE20.test(i.lpath),
    howToFree: "Turning hibernation off removes it, and also turns off Fast Startup. Run as administrator.",
    command: () => "powercfg /hibernate off",
  },
  {
    id: "page-file",
    name: "Page and swap files",
    group: "windows",
    appliesTo: "file",
    inProject: false,
    match: (i) => RE21.test(i.lpath),
    howToFree: "Windows manages these. Change their size only in System > Advanced system settings > Performance > Virtual memory.",
  },
  {
    id: "crash-dumps",
    name: "Crash dumps and error reports",
    group: "windows",
    appliesTo: "dir",
    inProject: false,
    match: (i) =>
      RE22.test(i.lpath) ||
      RE23.test(i.lpath),
    howToFree: "Use Disk Cleanup (Clean up system files) and tick the system error memory dump and error report entries.",
    command: () => "cleanmgr.exe /d C:",
  },
  {
    id: "delivery-optimization",
    name: "Delivery Optimization cache",
    group: "windows",
    appliesTo: "dir",
    inProject: false,
    match: (i) =>
      RE24.test(i.lpath),
    howToFree: "Clear it as administrator, or use Disk Cleanup's \"Delivery Optimization Files\".",
    command: () => "Delete-DeliveryOptimizationCache -Force",
  },

  {
    id: "cloud-placeholders",
    name: "Cloud placeholders (not on disk)",
    group: "windows",
    appliesTo: "dir",
    inProject: false,
    overlay: true,
    match: (i) => (i.cloud ?? 0) > 0 && (SYNC_ROOT.test(i.lpath) || (i.isRoot === true && IN_SYNC_ROOT.test(i.lpath))),
    howToFree:
      "These are online-only files: they are in the cloud and take no space on this disk, so DiskLens leaves them out of Disk usage. To free space, right-click files kept on this device in the synced folder and choose \"Free up space\".",
  },

  // ---- Apps ----
  {
    id: "browser-cache",
    name: "Browser caches",
    group: "apps",
    appliesTo: "dir",
    inProject: false,
    match: (i) =>
      (i.name === "cache" || i.name === "code cache") &&
      RE25.test(i.lpath),
    howToFree: "Clear \"Cached images and files\" in the browser's Delete browsing data. The browser refills it as you browse.",
  },

  // ---- AI ----
  {
    id: "agent-worktrees",
    name: "AI agent worktrees",
    group: "ai",
    appliesTo: "dir",
    inProject: true,
    match: (i) => i.name === "worktrees" && i.parentName === ".claude",
    howToFree:
      "These are git worktrees made by coding agents. List them with `git worktree list` and remove finished ones with `git worktree remove <path>` (check nothing in them is unmerged first).",
    command: inProject("git worktree list"),
  },
  {
    id: "huggingface-cache",
    name: "Hugging Face models and datasets",
    group: "ai",
    appliesTo: "dir",
    inProject: false,
    match: (i) => RE26.test(i.lpath),
    howToFree: "Run `hf cache scan` to see what is there, then remove models you no longer use with `hf cache delete`.",
    command: () => "hf cache scan",
  },
  {
    id: "ollama-models",
    name: "Ollama models",
    group: "ai",
    appliesTo: "dir",
    inProject: false,
    match: (i) => RE27.test(i.lpath),
    howToFree: "Run `ollama list`, then `ollama rm <model>` for models you no longer use.",
    command: () => "ollama list",
  },
  {
    id: "lm-studio-models",
    name: "LM Studio models",
    group: "ai",
    appliesTo: "dir",
    inProject: false,
    match: (i) => RE28.test(i.lpath),
    howToFree: "Delete models you no longer use from LM Studio's My Models tab.",
  },
  {
    id: "torch-cache",
    name: "PyTorch model cache",
    group: "ai",
    appliesTo: "dir",
    inProject: false,
    match: (i) => RE29.test(i.lpath),
    howToFree: "Delete the folder. PyTorch downloads models again when code asks for them.",
    command: removeFolder,
  },
];

export function findKind(id: string): CulpritKind | undefined {
  return CULPRIT_KINDS.find((k) => k.id === id);
}
