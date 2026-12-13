import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ConfigError, DEFAULT_CONFIG, dataDir, loadConfig, normalizeConfig, saveConfig } from "../src/config.ts";
import { tempDir } from "./helpers.ts";

describe("config", () => {
  it("defaults: Keep Snapshots on, Disk usage, 1 MB index minimum, 90-day stale age, nothing ignored, quick Rescans off", () => {
    expect(loadConfig(tempDir())).toEqual({
      keepSnapshots: true,
      sizeType: "disk",
      indexMinFileSize: 1024 * 1024,
      staleAgeDays: 90,
      ignoredFolders: [],
      quickRescans: false,
      quickRescansAdmin: "prompt",
    });
  });

  it("checks the quick Rescan settings", () => {
    expect(normalizeConfig({ quickRescans: true, quickRescansAdmin: "task" })).toMatchObject({ quickRescans: true, quickRescansAdmin: "task" });
    expect(() => normalizeConfig({ quickRescans: "yes" })).toThrow(ConfigError);
    expect(() => normalizeConfig({ quickRescansAdmin: "service" })).toThrow(ConfigError);
  });

  it("saves changes and reads them back, keeping the rest", () => {
    const dir = tempDir();
    saveConfig({ keepSnapshots: false, ignoredFolders: ["C:\\Huge"] }, dir);
    saveConfig({ staleAgeDays: 30 }, dir);
    expect(loadConfig(dir)).toEqual({ ...DEFAULT_CONFIG, keepSnapshots: false, ignoredFolders: ["C:\\Huge"], staleAgeDays: 30 });
  });

  it("refuses bad values with a plain message", () => {
    expect(() => normalizeConfig({ sizeType: "blocks" })).toThrow(ConfigError);
    expect(() => normalizeConfig({ staleAgeDays: 0 })).toThrow(/above 0/);
    expect(() => normalizeConfig({ indexMinFileSize: 1.5 })).toThrow(/whole number/);
    expect(() => normalizeConfig({ ignoredFolders: "C:\\" })).toThrow(/list/);
    const dir = tempDir();
    writeFileSync(join(dir, "config.json"), "{ nope");
    expect(() => loadConfig(dir)).toThrow(/isn't valid JSON/);
  });

  it("keeps data in %LOCALAPPDATA%\\disklens on Windows and ~/.local/share/disklens elsewhere", () => {
    expect(dataDir({ LOCALAPPDATA: "C:\\Users\\ana\\AppData\\Local" }, "win32")).toBe(join("C:\\Users\\ana\\AppData\\Local", "disklens"));
    expect(dataDir({ XDG_DATA_HOME: "/x" }, "linux")).toBe(join("/x", "disklens"));
    expect(dataDir({}, "darwin")).toMatch(/[\\/]\.local[\\/]share[\\/]disklens$/);
    expect(dataDir({ DISKLENS_DATA_DIR: "/tmp/d" }, "win32")).toBe("/tmp/d");
  });
});
