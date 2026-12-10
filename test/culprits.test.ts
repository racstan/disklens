// Each built-in rule against a folder it must match and look-alikes it must not (risk r3: never
// call a folder in use a Culprit just because of its name).
import { describe, expect, it } from "vitest";
import { CULPRIT_KINDS, MARKER, type MatchItem, markerBit } from "../src/culprits/kinds.ts";

function item(path: string, extra: Partial<MatchItem> = {}): MatchItem {
  const lpath = path.toLowerCase().replace(/\\/g, "/");
  const parts = lpath.split("/");
  return { name: parts.at(-1)!, lpath, markers: 0, parentMarkers: 0, parentName: parts.at(-2) ?? "", ...extra };
}

function kindOf(i: MatchItem): string | undefined {
  return CULPRIT_KINDS.find((k) => k.match(i))?.id;
}

describe("Culprit rules", () => {
  it.each([
    ["node-modules", item("C:\\Code\\app\\node_modules")],
    ["python-venv", item("/home/ana/proj/.venv", { markers: MARKER.pyvenvCfg })],
    ["python-venv", item("/home/ana/proj/env-anything", { markers: MARKER.pyvenvCfg })],
    ["python-cache", item("/home/ana/proj/__pycache__")],
    ["rust-target", item("/home/ana/crate/target", { parentMarkers: MARKER.cargoToml })],
    ["maven-target", item("/home/ana/svc/target", { parentMarkers: MARKER.pomXml })],
    ["gradle-build", item("C:\\Code\\android\\app\\build", { parentMarkers: MARKER.gradle })],
    ["dotnet-build", item("C:\\Code\\api\\obj", { parentMarkers: MARKER.dotnetProject })],
    ["js-build-cache", item("C:\\Code\\site\\.next", { parentMarkers: MARKER.packageJson })],
    ["composer-vendor", item("/var/www/app/vendor", { parentMarkers: MARKER.composerJson })],
    ["npm-cache", item("C:\\Users\\ana\\AppData\\Local\\npm-cache")],
    ["npm-cache", item("/home/ana/.npm")],
    ["pip-cache", item("/Users/ana/Library/Caches/pip")],
    ["gradle-cache", item("C:\\Users\\ana\\.gradle\\caches")],
    ["go-cache", item("/home/ana/go/pkg/mod")],
    ["wsl-disk", item("C:\\Users\\ana\\AppData\\Local\\Packages\\CanonicalGroupLimited.Ubuntu_79rhkp1fndgsc\\LocalState\\ext4.vhdx")],
    ["docker-disk", item("C:\\Users\\ana\\AppData\\Local\\Docker\\wsl\\disk\\docker_data.vhdx")],
    ["windows-update-cache", item("C:\\Windows\\SoftwareDistribution\\Download")],
    ["winsxs", item("C:\\Windows\\WinSxS")],
    ["windows-temp", item("C:\\Users\\ana\\AppData\\Local\\Temp")],
    ["recycle-bin", item("D:\\$Recycle.Bin")],
    ["hibernation-file", item("C:\\hiberfil.sys")],
    ["browser-cache", item("C:\\Users\\ana\\AppData\\Local\\Google\\Chrome\\User Data\\Default\\Cache")],
    ["agent-worktrees", item("C:\\Code\\repo\\.claude\\worktrees")],
    ["huggingface-cache", item("/home/ana/.cache/huggingface")],
    ["ollama-models", item("C:\\Users\\ana\\.ollama\\models")],
    ["cloud-placeholders", item("C:\\Users\\ana\\OneDrive", { cloud: 10 })],
    ["cloud-placeholders", item("C:\\Users\\ana\\OneDrive - Contoso", { cloud: 10 })],
    ["cloud-placeholders", item("C:\\Users\\ana\\OneDrive\\Documents", { cloud: 10, isRoot: true })],
  ])("%s matches %o", (kind, i) => {
    expect(kindOf(i)).toBe(kind);
  });

  it.each([
    ["a target folder with no build file beside it", item("/home/ana/practice/target")],
    ["a build folder outside a Gradle project", item("C:\\Code\\docs\\build")],
    ["bin outside a .NET project", item("/usr/local/bin")],
    ["a vendor folder without composer.json (Go vendors are committed)", item("/home/ana/goproj/vendor")],
    ["a folder named .venv without pyvenv.cfg", item("/home/ana/proj/.venv")],
    ["a .next folder outside a JS project", item("/home/ana/.next")],
    ["Temp outside AppData\\Local", item("C:\\Users\\ana\\Documents\\Temp")],
    ["a pip folder that isn't the cache", item("/home/ana/pip")],
    ["an npm-cache folder outside a home", item("D:\\backup\\npm-cache")],
    ["any other worktrees folder", item("C:\\Code\\repo\\worktrees")],
    ["a OneDrive folder with no online-only files", item("C:\\Users\\ana\\OneDrive", { cloud: 0 })],
    ["a vhdx somewhere else", item("D:\\VMs\\ext4.vhdx")],
  ])("doesn't match %s", (_why, i) => {
    expect(kindOf(i)).toBeUndefined();
  });

  it("every kind has a unique id, a name and a way to free it", () => {
    const ids = CULPRIT_KINDS.map((k) => k.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const k of CULPRIT_KINDS) {
      expect(k.name.length).toBeGreaterThan(3);
      expect(k.howToFree.length).toBeGreaterThan(10);
    }
  });

  it("quotes paths in commands for the platform's shell", () => {
    const nm = CULPRIT_KINDS.find((k) => k.id === "node-modules")!;
    expect(nm.command!({ path: "C:\\Ana's\\node_modules", platform: "win32" })).toBe(
      "Remove-Item -Recurse -Force -LiteralPath 'C:\\Ana''s\\node_modules'",
    );
    expect(nm.command!({ path: "/home/ana's/node_modules", platform: "linux" })).toBe("rm -rf '/home/ana'\\''s/node_modules'");
  });

  it("recognises marker files", () => {
    expect(markerBit("Package.json")).toBe(MARKER.packageJson);
    expect(markerBit("Api.csproj")).toBe(MARKER.dotnetProject);
    expect(markerBit("readme.md")).toBe(0);
  });
});
