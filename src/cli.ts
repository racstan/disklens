#!/usr/bin/env node
// The disklens command. `disklens mcp` runs the MCP server on stdio; everything else is in commands/.
// Exit codes: 0 ok, 1 error, 2 bad usage.
import { createRequire } from "node:module";
import { GduNotFoundError, gduVersion } from "./gdu/binary.js";

const require = createRequire(import.meta.url);
const { version } = require("../package.json") as { version: string };

const args = process.argv.slice(2);

// node:sqlite still prints an ExperimentalWarning on Node 22 and 24; it is noise for DiskLens's users.
const emitWarning = process.emitWarning.bind(process);
process.emitWarning = ((warning: string | Error, ...rest: unknown[]) => {
  const text = typeof warning === "string" ? warning : warning.message;
  if (/SQLite is an experimental feature/.test(text)) return;
  (emitWarning as (...a: unknown[]) => void)(warning, ...rest);
}) as typeof process.emitWarning;

async function main(): Promise<number | undefined> {
  const [cmd] = args;
  if (cmd === "--version" || cmd === "-v") {
    console.log(`disklens ${version}`);
    try {
      console.log(`gdu: ${gduVersion().split(/\r?\n/)[0]}`);
    } catch (error) {
      if (!(error instanceof GduNotFoundError)) throw error;
      console.error(error.message);
      return 1;
    }
    return 0;
  }
  if (cmd === "mcp") {
    const { serveStdio } = await import("./mcp/server.js");
    await serveStdio();
    return undefined; // runs until stdin closes
  }
  const { runCommand } = await import("./commands/index.js");
  return runCommand(args);
}

const code = await main();
if (code !== undefined) process.exitCode = code;
