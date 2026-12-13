// The CLI's commands. Each one calls the same DiskLens operation as its MCP tool; --json prints that
// result exactly, otherwise it is rendered as text. Scan progress goes to stderr. Read-only throughout.
import { delimiter } from "node:path";
import { parseArgs, type ParseArgsConfig } from "node:util";
import { disableQuickRescans, enableQuickRescans, quickRescanWarning } from "../changelog/setting.js";
import { type Config, ConfigError, DEFAULT_CONFIG, configPath, normalizeConfig, saveConfig } from "../config.js";
import { DiskLens, type ScansResult } from "../operations.js";
import type { ScanProgress } from "../scan.js";
import { count } from "./format.js";
import { renderCulprits, renderGrowth, renderLargest, renderList, renderOverview, renderScans } from "./render.js";

export const USAGE = `disklens: explains where your disk space went. Read-only: it never deletes anything.

Usage: disklens <command> [options]

  overview [root]          the drives and Snapshots; with a Root, its biggest folders and Culprits
  scan <path>              scan a folder or drive into a new Snapshot     [--all-drives]
  scan-status [path]       Scans running now or started by this program
  list <path>              what a folder holds, biggest first              [--depth n] [--limit n]
  culprits                 known space users (node_modules, caches, ...)  [--under path] [--kind id] [--stale] [--limit n]
  largest                  the biggest files (or --folders)                [--under path] [--limit n] [--depth n]
  growth <root>            what grew since the previous Snapshot           [--limit n]
  forget <root>            delete DiskLens's saved Snapshots of a Root     [--all for every Root]
  config get [key]         show the settings
  config set <key> <value> change a setting (keepSnapshots, sizeType, indexMinFileSize, staleAgeDays, ignoredFolders,
                           quickRescans, quickRescansAdmin)                [--grow-journal]
  ui                       open the Dashboard in the browser                [--port n] [--no-open]
  mcp                      run the MCP server on stdio (what an AI tool starts)
  --version, --help

Every command takes --json to print exactly what the MCP tool of the same name returns.`;

export interface Io {
  out(text: string): void;
  err(text: string): void;
  /** stderr is a terminal: progress is redrawn on one line. */
  errIsTTY?: boolean;
}

export const processIo: Io = {
  out: (t) => process.stdout.write(`${t}\n`),
  err: (t) => process.stderr.write(t),
  errIsTTY: process.stderr.isTTY,
};

class UsageError extends Error {}

const json = { json: { type: "boolean" } } as const;

function parse<T extends NonNullable<ParseArgsConfig["options"]>>(args: string[], options: T) {
  try {
    return parseArgs({ args, options: { ...options, ...json }, allowPositionals: true, strict: true });
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : String(error));
  }
}

function int(value: string | undefined, name: string): number | undefined {
  if (value === undefined) return undefined;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) throw new UsageError(`--${name} must be a whole number above 0.`);
  return n;
}

function needPath(positionals: string[], what: string): string {
  if (!positionals[0]) throw new UsageError(`Give the ${what}.`);
  if (positionals.length > 1) throw new UsageError(`Too many arguments: ${positionals.slice(1).join(" ")}`);
  return positionals[0];
}

function print<T>(io: Io, asJson: boolean | undefined, result: T, render: (r: T) => string): void {
  io.out(asJson ? JSON.stringify(result, null, 2) : render(result));
}

/** Draws scan progress on stderr: one redrawn line on a terminal, a line per change of phase otherwise. */
export function progressReporter(io: Io): { onProgress(p: ScanProgress): void; finish(): void } {
  let lastPhase = "";
  let lastRoot = "";
  let drawn = false;
  return {
    onProgress(p) {
      const secs = Math.round(p.elapsedMs / 1000);
      const what =
        p.phase === "scanning"
          ? `scanning... ${secs} s${p.expectedItems ? ` (last time ${count(p.expectedItems)} items)` : ""}`
          : p.phase === "indexing"
            ? `indexing ${count(p.items)}${p.expectedItems ? ` of ~${count(p.expectedItems)}` : ""} items, ${secs} s`
            : `done: ${count(p.items)} items in ${secs} s`;
      const line = `${p.root}: ${what}`;
      if (io.errIsTTY) {
        io.err(`\r\x1b[2K${line}`);
        drawn = true;
        if (p.phase === "done") {
          io.err("\n");
          drawn = false;
        }
      } else if (p.phase !== lastPhase || p.root !== lastRoot) {
        io.err(`${line}\n`);
      }
      lastPhase = p.phase;
      lastRoot = p.root;
    },
    finish() {
      if (drawn) io.err("\n");
      drawn = false;
    },
  };
}

const CONFIG_KEYS = Object.keys(DEFAULT_CONFIG) as Array<keyof Config>;

function configValue(key: keyof Config, raw: string): unknown {
  if (key === "ignoredFolders") {
    if (raw.trim().startsWith("[")) return JSON.parse(raw);
    return raw === "" ? [] : raw.split(delimiter).filter(Boolean);
  }
  if (key === "sizeType" || key === "quickRescansAdmin") return raw;
  if (raw === "true" || raw === "false") return raw === "true";
  const n = Number(raw);
  return raw.trim() !== "" && !Number.isNaN(n) ? n : raw;
}

export async function runCommand(argv: string[], io: Io = processIo, lens = new DiskLens()): Promise<number> {
  const [cmd, ...rest] = argv;
  try {
    switch (cmd) {
      case undefined:
      case "help":
      case "--help":
      case "-h":
        io.out(USAGE);
        return 0;

      case "overview": {
        const { values, positionals } = parse(rest, {});
        if (positionals.length > 1) throw new UsageError(`Too many arguments: ${positionals.slice(1).join(" ")}`);
        print(io, values.json, lens.overview(positionals[0]), renderOverview);
        return 0;
      }

      case "scan": {
        const { values, positionals } = parse(rest, { "all-drives": { type: "boolean" } });
        if (!values["all-drives"] && !positionals[0]) throw new UsageError("Give a folder or drive to scan, or --all-drives.");
        if (values["all-drives"] && positionals.length) throw new UsageError("Give a path or --all-drives, not both.");
        const progress = progressReporter(io);
        const started = lens.startScans({ path: positionals[0], allDrives: values["all-drives"] }, (p) => progress.onProgress(p));
        await started.done;
        progress.finish();
        const result: ScansResult = { scans: started.scans.map((s) => lens.scanStatus(s.root).scans[0]!), ...(started.skipped && { skipped: started.skipped }) };
        print(io, values.json, result, renderScans);
        return result.scans.some((s) => s.status === "failed") ? 1 : 0;
      }

      case "scan-status": {
        const { values, positionals } = parse(rest, {});
        print(io, values.json, lens.scanStatus(positionals[0]), renderScans);
        return 0;
      }

      case "list": {
        const { values, positionals } = parse(rest, { depth: { type: "string" }, limit: { type: "string" } });
        const result = lens.list(needPath(positionals, "folder to list"), { depth: int(values.depth, "depth"), limit: int(values.limit, "limit") });
        print(io, values.json, result, renderList);
        return 0;
      }

      case "culprits": {
        const { values, positionals } = parse(rest, {
          under: { type: "string" },
          kind: { type: "string" },
          stale: { type: "boolean" },
          limit: { type: "string" },
        });
        const under = values.under ?? positionals[0];
        const result = lens.culprits({ under, kind: values.kind, staleOnly: values.stale, limit: int(values.limit, "limit") });
        print(io, values.json, result, renderCulprits);
        return 0;
      }

      case "largest": {
        const { values, positionals } = parse(rest, {
          under: { type: "string" },
          limit: { type: "string" },
          folders: { type: "boolean" },
          depth: { type: "string" },
        });
        const under = values.under ?? positionals[0];
        const result = lens.largest({
          under,
          type: values.folders ? "folders" : "files",
          limit: int(values.limit, "limit"),
          maxDepth: int(values.depth, "depth"),
        });
        print(io, values.json, result, renderLargest);
        return 0;
      }

      case "growth": {
        const { values, positionals } = parse(rest, { limit: { type: "string" } });
        const result = lens.growth(needPath(positionals, "Root to compare"), { limit: int(values.limit, "limit") });
        print(io, values.json, result, renderGrowth);
        return 0;
      }

      case "config": {
        const [action, ...args] = rest;
        const { values, positionals } = parse(args, { "grow-journal": { type: "boolean" } });
        if (action === "get") {
          const config = lens.config();
          const key = positionals[0] as keyof Config | undefined;
          if (key && !CONFIG_KEYS.includes(key)) throw new UsageError(`Unknown setting "${key}". Settings: ${CONFIG_KEYS.join(", ")}.`);
          const result = key ? { [key]: config[key] } : config;
          if (values.json) io.out(JSON.stringify(result, null, 2));
          else {
            for (const [k, v] of Object.entries(result)) io.out(`${k} = ${JSON.stringify(v)}`);
            if (!key) io.out(`(${configPath(lens.dataDir)})`);
          }
          return 0;
        }
        if (action === "set") {
          const [key, value] = positionals as [keyof Config | undefined, string | undefined];
          if (!key || value === undefined || positionals.length > 2) throw new UsageError("Usage: disklens config set <key> <value>");
          if (!CONFIG_KEYS.includes(key)) throw new UsageError(`Unknown setting "${key}". Settings: ${CONFIG_KEYS.join(", ")}.`);
          const parsed = configValue(key, value);
          normalizeConfig({ [key]: parsed }); // a bad value fails here, before any admin prompt
          const current = lens.config();
          if (key === "quickRescans" || (key === "quickRescansAdmin" && current.quickRescans)) {
            // These can change the drives (the change log's size, the scheduled task) behind a UAC prompt.
            const ctx = { dataDir: lens.dataDir, config: current };
            const turningOn = key === "quickRescans" ? parsed === true : true;
            if (turningOn && !current.quickRescans && !values.json) io.err(`${quickRescanWarning()}\n`);
            const result = turningOn
              ? await enableQuickRescans(
                  {
                    ...(key === "quickRescansAdmin" && { admin: parsed as Config["quickRescansAdmin"] }),
                    ...(values["grow-journal"] && { enlargeFor: lens.store.all().map((s) => s.meta.root) }),
                  },
                  ctx,
                )
              : await disableQuickRescans(ctx);
            if (values.json) io.out(JSON.stringify({ [key]: result.config[key], ...(!result.ok && { error: result.error }) }, null, 2));
            else io.out(`${key} = ${JSON.stringify(result.config[key])}${result.ok ? "" : `\n${result.error}`}`);
            return result.ok ? 0 : 1;
          }
          const config = saveConfig({ [key]: parsed } as Partial<Config>, lens.dataDir);
          if (values.json) io.out(JSON.stringify({ [key]: config[key] }, null, 2));
          else io.out(`${key} = ${JSON.stringify(config[key])}`);
          return 0;
        }
        throw new UsageError("Usage: disklens config get [key] | disklens config set <key> <value>");
      }

      case "forget": {
        const { values, positionals } = parse(rest, { all: { type: "boolean" } });
        if (values.all) {
          if (positionals.length > 0) throw new UsageError("Give a Root or --all, not both.");
          const result = lens.forgetAll();
          if (values.json) io.out(JSON.stringify(result, null, 2));
          else io.out("Deleted every Snapshot. DiskLens has no saved Roots now.");
          return 0;
        }
        const result = lens.forget(needPath(positionals, "Root to forget"));
        if (values.json) io.out(JSON.stringify(result, null, 2));
        else io.out(result.forgotten ? `Deleted the Snapshots of ${result.root}.` : `There were no Snapshots of ${result.root}.`);
        return 0;
      }

      case "ui": {
        const { values, positionals } = parse(rest, { port: { type: "string" }, "no-open": { type: "boolean" } });
        if (positionals.length > 0) throw new UsageError(`Too many arguments: ${positionals.join(" ")}`);
        let port: number | undefined;
        if (values.port !== undefined) {
          port = Number(values.port);
          if (!Number.isInteger(port) || port < 0 || port > 65535) throw new UsageError(`--port must be a port number (0 to 65535).`);
        }
        const { runDashboard } = await import("../dashboard/command.js");
        return await runDashboard({ io, lens, port, open: !values["no-open"] });
      }

      default:
        throw new UsageError(`Unknown command "${cmd}".`);
    }
  } catch (error) {
    if (error instanceof UsageError) {
      io.err(`${error.message}\n\n${USAGE}\n`);
      return 2;
    }
    if (error instanceof ConfigError || error instanceof SyntaxError) {
      io.err(`${error.message}\n`);
      return 1;
    }
    io.err(`${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }
}
