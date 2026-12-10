// Captures the REAL output the video shows: the CLI's text and the MCP server's tool results.
// Needs a built DiskLens (npm run build) and the demo drive (scripts/demo/README.md), with
// DISKLENS_DATA_DIR and DISKLENS_GDU_PATH set. Writes build/media/captured/*. Fails if the
// Windows user name appears anywhere in the captured text.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { userInfo } from "node:os";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const root = resolve(import.meta.dirname, "..", "..");
const out = join(root, "build", "media", "captured");
mkdirSync(out, { recursive: true });
const cli = join(root, "dist", "cli.js");
const run = (...args) => execFileSync("node", [cli, ...args], { encoding: "utf8", env: process.env });

writeFileSync(join(out, "cli-overview.txt"), run("overview"));
writeFileSync(join(out, "cli-culprits.txt"), run("culprits", "--under", "D:\\", "--limit", "5"));
writeFileSync(join(out, "cli-growth.txt"), run("growth", "D:\\Users\\sam"));

const client = new Client({ name: "demo-agent", version: "1.0.0" });
await client.connect(new StdioClientTransport({ command: "node", args: [cli, "mcp"], env: process.env }));
const tools = (await client.listTools()).tools.map((t) => t.name);
const call = async (name, args) => JSON.parse((await client.callTool({ name, arguments: args })).content[0].text);
writeFileSync(join(out, "mcp-tools.json"), JSON.stringify(tools, null, 2));
writeFileSync(join(out, "mcp-culprits.json"), JSON.stringify(await call("culprits", { under: "D:\\", limit: 3 }), null, 2));
writeFileSync(join(out, "mcp-growth.json"), JSON.stringify(await call("growth", { path: "D:\\Users\\sam", limit: 3 }), null, 2));
await client.close();

const user = userInfo().username.toLowerCase();
for (const f of readdirSync(out)) {
  if (readFileSync(join(out, f), "utf8").toLowerCase().includes(user)) throw new Error(`${f} contains the user name`);
}
console.log("captured:", readdirSync(out).join(", "));
