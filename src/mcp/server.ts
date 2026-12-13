// The MCP server: the same seven operations as the CLI, as tools. Each answer is the operation's
// result as JSON (what `disklens <command> --json` prints), and carries the age of its Snapshot.
// Read-only: no tool deletes or changes anything on disk except DiskLens's own Snapshots.
import { createRequire } from "node:module";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import * as z from "zod";
import { DiskLens } from "../operations.js";

const require = createRequire(import.meta.url);
export const VERSION: string = (require("../../package.json") as { version: string }).version;

type ToolResult = { content: Array<{ type: "text"; text: string }>; isError?: boolean };

function answer(run: () => unknown): ToolResult {
  try {
    return { content: [{ type: "text", text: JSON.stringify(run()) }] };
  } catch (error) {
    return { isError: true, content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }] };
  }
}

const readOnly = { readOnlyHint: true, destructiveHint: false, openWorldHint: false } as const;
const SIZES = "Sizes are bytes; every answer says how old its Snapshot is.";

export function createServer(lens: DiskLens = new DiskLens({ adminPrompts: false })): McpServer {
  const server = new McpServer(
    { name: "disklens", version: VERSION },
    {
      instructions:
        "DiskLens explains where disk space went. It is read-only and never deletes anything. Start with overview and no root: " +
        "it lists the drives (with their kind: local, removable or network) with free space and the Snapshots on hand. Then overview, culprits or growth on a Root. If a Root has " +
        "no Snapshot, or an old one, call scan and poll scan_status (a drive can take minutes). Suggest what the User could remove; " +
        "never delete anything yourself without the User asking.",
    },
  );

  server.registerTool(
    "overview",
    {
      description:
        `Start here, with no root: lists the drives (size, used, free) and every Snapshot with its age. With a root (a scanned folder or drive, or a folder inside one): its size, biggest entries and Culprits by kind. ${SIZES}`,
      inputSchema: { root: z.string().optional().describe("A scanned folder or drive, or a folder inside one. Leave out first.") },
      annotations: readOnly,
    },
    async ({ root }) => answer(() => lens.overview(root)),
  );

  server.registerTool(
    "scan",
    {
      description:
        "Starts a Scan of a folder or drive (or all drives) and returns at once; poll scan_status until it is done. A drive takes a minute or more. Network drives (kind \"network\" in overview) are slow, read another computer, and are skipped by all_drives; scan one only by naming it. Answers keep coming from the previous Snapshot meanwhile.",
      inputSchema: {
        path: z.string().optional().describe("Folder or drive to scan, such as C:\\ or /home/ana."),
        all_drives: z.boolean().optional().describe("Scan every local and removable drive, one after another. Network drives are skipped."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ path, all_drives }) =>
      answer(() => {
        const { scans } = lens.startScans({ path, allDrives: all_drives });
        return { scans };
      }),
  );

  server.registerTool(
    "scan_status",
    {
      description:
        "The Scans started here or running in another DiskLens program: status, phase, items read, time, and the Snapshot age. With quick Rescans on (a setting the User turns on), a finished Scan says whether it updated only what the drive's change log listed, or why it was a full Scan.",
      inputSchema: { path: z.string().optional().describe("Only this Root.") },
      annotations: readOnly,
    },
    async ({ path }) => answer(() => lens.scanStatus(path)),
  );

  server.registerTool(
    "list",
    {
      description: `What a folder holds, biggest first: sub-folders, indexed files and the smaller files as one line, with Culprit marks. ${SIZES}`,
      inputSchema: {
        path: z.string().describe("A folder inside a scanned Root."),
        depth: z.number().int().min(1).max(4).optional().describe("Levels to expand (default 1)."),
        limit: z.number().int().min(1).max(500).optional().describe("Entries per folder (default 50; 10 below the first level)."),
      },
      annotations: readOnly,
    },
    async ({ path, depth, limit }) => answer(() => lens.list(path, { depth, limit })),
  );

  server.registerTool(
    "culprits",
    {
      description:
        `Known reasons for using space (node_modules, build output, caches, VM disks...) added up per kind, the biggest ones, whether each is Stale (its project unchanged for the stale age), and how to free them. Without under: one answer per scanned Root. ${SIZES}`,
      inputSchema: {
        under: z.string().optional().describe("Only under this folder."),
        kind: z.string().optional().describe("Only this Culprit kind id, such as node-modules."),
        stale_only: z.boolean().optional().describe("Only Stale ones: the likeliest safe to remove."),
        limit: z.number().int().min(1).max(1000).optional().describe("Items listed (default 100)."),
      },
      annotations: readOnly,
    },
    async ({ under, kind, stale_only, limit }) => answer(() => lens.culprits({ under, kind, staleOnly: stale_only, limit })),
  );

  server.registerTool(
    "largest",
    {
      description: `The biggest files (or folders) anywhere under a path. Files below the index size (1 MB by default) aren't indexed. Without under: one answer per scanned Root. ${SIZES}`,
      inputSchema: {
        under: z.string().optional().describe("Only under this folder."),
        type: z.enum(["files", "folders"]).optional().describe("Default files."),
        limit: z.number().int().min(1).max(500).optional().describe("Default 20."),
        max_depth: z.number().int().min(1).max(20).optional().describe("Folders: levels below the path to look (default 3)."),
      },
      annotations: readOnly,
    },
    async ({ under, type, limit, max_depth }) => answer(() => lens.largest({ under, type, limit, maxDepth: max_depth })),
  );

  server.registerTool(
    "growth",
    {
      description: `How much a folder and its sub-folders grew or shrank between the latest Snapshot of its Root and the one before. Needs two Scans. ${SIZES}`,
      inputSchema: {
        path: z.string().describe("A scanned Root or a folder inside it."),
        limit: z.number().int().min(1).max(500).optional().describe("Sub-folders listed (default 20)."),
      },
      annotations: readOnly,
    },
    async ({ path, limit }) => answer(() => lens.growth(path, { limit })),
  );

  return server;
}

/** Runs the server on stdin/stdout until the client closes it. */
export async function serveStdio(lens: DiskLens = new DiskLens({ adminPrompts: false })): Promise<void> {
  const server = createServer(lens);
  await server.connect(new StdioServerTransport());
}
