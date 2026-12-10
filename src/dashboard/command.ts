// `disklens ui [--port n] [--no-open]`: serves the Dashboard on http://localhost:4848/ (or the next free port
// when another program has 4848) until Ctrl+C and opens it in the browser. A Dashboard already running on that port is reused instead of starting another.
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import type { Io } from "../commands/index.js";
import type { DiskLens } from "../operations.js";
import { DEFAULT_PORT, findRunningDashboard, openInBrowser, PortInUseError, startDashboard } from "./server.js";

const require = createRequire(import.meta.url);
const { version } = require("../../package.json") as { version: string };

export interface RunDashboardOptions {
  io: Io;
  lens: DiskLens;
  port?: number;
  open: boolean;
  /** For tests: settles to stop the server (default: Ctrl+C). */
  until?: Promise<void>;
}

export async function runDashboard({ io, lens, port, open, until }: RunDashboardOptions): Promise<number> {
  // Without --port: 4848, or the next free one of the ten after it when another program has 4848.
  const first = port ?? DEFAULT_PORT;
  const last = port === undefined ? DEFAULT_PORT + 10 : first;
  const uiDir = fileURLToPath(new URL("../ui/", import.meta.url));
  if (first !== 0) {
    for (let p = first; p <= last; p++) {
      const running = await findRunningDashboard(p, 500);
      if (running) {
        io.out(`A DiskLens Dashboard is already running: ${running}`);
        if (open) openInBrowser(running);
        return 0;
      }
    }
  }
  let dashboard: Awaited<ReturnType<typeof startDashboard>> | undefined;
  for (let p = first; !dashboard; p++) {
    try {
      dashboard = await startDashboard({ lens, port: p, uiDir, version });
    } catch (error) {
      if (!(error instanceof PortInUseError) || p >= last) throw error;
    }
  }
  if (dashboard.port !== DEFAULT_PORT && port === undefined) io.out(`Port ${DEFAULT_PORT} is used by another program, so the Dashboard is on ${dashboard.port}.`);
  io.out(`Dashboard: ${dashboard.url}`);
  io.out("Read-only: it never deletes anything. Press Ctrl+C to stop.");
  if (open) openInBrowser(dashboard.url);
  await (until ??
    new Promise<void>((done) => {
      process.once("SIGINT", done);
      process.once("SIGTERM", done);
    }));
  await dashboard.close();
  return 0;
}
