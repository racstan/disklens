// The Dashboard's calls to its own server (src/dashboard/server.ts). Types come from the server side so the
// two can't drift apart.
import type { ScansResult } from "../operations.ts";
import type { ChildrenResult, CulpritsResult, GrowthResult, OverviewWithoutRoot } from "../queries.ts";
import type { Config } from "../config.ts";
import type { QuickRescanStatus } from "../changelog/setting.ts";

export type { ChildrenResult, CulpritsResult, GrowthResult, OverviewWithoutRoot, ScansResult, Config };
export type { TreeRow, Drive, CulpritItem, CulpritKindSummary, GrowthEntry } from "../queries.ts";
export type { ScanJob } from "../operations.ts";

export interface Info {
  app: string;
  version: string;
  platform: string;
  sizeLabel: string;
}

export interface Settings {
  config: Config;
  dataDir: string;
  savedSize: number;
  quickRescans: QuickRescanStatus;
  /** Set when turning quick Rescans on or off didn't fully work. */
  error?: string;
}

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    if (code) this.code = code;
  }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(path, init);
  let body: unknown;
  try {
    body = await r.json();
  } catch {
    throw new ApiError(r.status, `The Dashboard server answered ${r.status}.`);
  }
  if (!r.ok) {
    const e = body as { error?: string; code?: string };
    throw new ApiError(r.status, e.error ?? `Error ${r.status}`, e.code);
  }
  return body as T;
}

const get = <T>(path: string) => call<T>(path);
const post = <T>(path: string, body: unknown) =>
  call<T>(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const q = (p: string) => encodeURIComponent(p);

export const api = {
  info: () => get<Info>("/api/info"),
  overview: () => get<OverviewWithoutRoot>("/api/overview"),
  children: (path: string) => get<ChildrenResult>(`/api/children?path=${q(path)}`),
  culprits: (root: string) => get<CulpritsResult>(`/api/culprits?root=${q(root)}`),
  growth: (root: string) => get<GrowthResult>(`/api/growth?root=${q(root)}`),
  scans: () => get<ScansResult>("/api/scans"),
  settings: () => get<Settings>("/api/settings"),
  saveSettings: (changes: Partial<Config>) => post<Settings>("/api/settings", changes),
  quickRescans: (change: { on: boolean; admin?: "prompt" | "task"; growJournal?: boolean }) => post<Settings>("/api/quick-rescans", change),
  deleteSaved: () => post<{ savedSize: number }>("/api/snapshots/delete-saved", {}),
  forget: (root: string) => post<{ root: string; forgotten: boolean; savedSize: number }>("/api/snapshots/forget", { root }),
  scan: (path: string) => post<ScansResult>("/api/scan", { path }),
  reveal: (path: string) => post<{ opened: string }>("/api/reveal", { path }),
};
