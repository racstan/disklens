#!/usr/bin/env node
// The disklens command. For now it only reports its own version and the bundled gdu's.
import { createRequire } from "node:module";
import { GduNotFoundError, gduVersion } from "./gdu/binary.js";

const require = createRequire(import.meta.url);
const { version } = require("../package.json") as { version: string };

const args = process.argv.slice(2);

if (args.includes("--version") || args.includes("-v")) {
  console.log(`disklens ${version}`);
  try {
    console.log(`gdu: ${gduVersion().split(/\r?\n/)[0]}`);
  } catch (error) {
    if (!(error instanceof GduNotFoundError)) throw error;
    console.error(error.message);
    process.exitCode = 1;
  }
} else {
  console.log(`disklens ${version}\nUsage: disklens --version`);
}
