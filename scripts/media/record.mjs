// Records every chapter of the video as a 1600x900 Playwright video (the app drives itself: no real
// mouse, keyboard or screen capture). Output: build/media/raw/<chapter>.webm plus <chapter>.json
// with `trim`, the seconds of blank lead-in make_video.py cuts off.
//
//   node scripts/media/record.mjs [dashboard url] [chapter ...]
//
// Needs Playwright. Set PLAYWRIGHT_DIR to a folder that has it installed (npm i playwright; npx
// playwright install chromium) when it isn't a dependency here. Run capture.mjs and pages.mjs first.
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync, renameSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const root = resolve(import.meta.dirname, "..", "..");
const { chromium } = createRequire(join(resolve(process.env.PLAYWRIGHT_DIR ?? root), "x.js"))("playwright");
const args = process.argv.slice(2);
const dashUrl = args[0]?.startsWith("http") ? args.shift() : "http://localhost:31848/";
const chapters = args;
const raw = join(root, "build", "media", "raw");
const pages = join(root, "build", "media", "pages");
mkdirSync(raw, { recursive: true });
const size = { width: 1600, height: 900 };
const ROOT = "D:\\";
const browser = await chromium.launch();

async function start(name, theme = "light", prep) {
  const context = await browser.newContext({ viewport: size, deviceScaleFactor: 1, colorScheme: theme, recordVideo: { dir: raw, size } });
  if (prep) await context.addInitScript(prep.fn, prep.arg);
  const t0 = Date.now();
  const page = await context.newPage();
  return { context, page, t0 };
}
async function finish(name, { context, page, t0 }, readyAt) {
  const video = page.video();
  await context.close();
  const file = await video.path();
  renameSync(file, join(raw, name + ".webm"));
  writeFileSync(join(raw, name + ".json"), JSON.stringify({ trim: Math.max(0, (readyAt - t0) / 1000 - 0.15) }));
  console.log("recorded", name);
}

async function card(name, ms, waitDone) {
  const r = await start(name);
  await r.page.goto(pathToFileURL(join(pages, name + ".html")).href);
  const ready = Date.now();
  if (waitDone) await r.page.waitForFunction(() => document.title === "done", null, { timeout: 120000 });
  await r.page.waitForTimeout(waitDone ? 1200 : ms);
  await finish(name, r, ready);
}

const row = (page, n) => page.locator('[role="row"]', { has: page.locator(".name", { hasText: new RegExp(`^${n}$`) }) }).first();
async function expand(page, n) { await row(page, n).locator("button.chev").click(); await page.waitForTimeout(600); }
async function view(page, id) {
  await page.locator(`nav.nav a[href="#/${id}"]`).click();
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(700);
}
async function openGrowth(page, n) {
  await page.locator(".table.growth .t-path .link-btn", { hasText: new RegExp(`^${n}$`) }).click();
  await page.waitForTimeout(800);
}

async function dashboard() {
  const r = await start("dashboard", "light", {
    fn: ([root]) => {
      localStorage.setItem("disklens.root", JSON.stringify(root));
      localStorage.setItem("disklens.theme", "light");
      localStorage.setItem("disklens.sidebarCollapsed", "false");
    },
    arg: [ROOT],
  });
  const { page } = r;
  const pause = (ms) => page.waitForTimeout(ms);
  await page.goto(dashUrl + "#/tree");
  await page.waitForLoadState("networkidle");
  await pause(600);
  const ready = Date.now();
  await pause(2200);
  for (const n of ["Users", "sam", "AppData", "Local", "Docker"]) { await expand(page, n); await pause(900); }
  await pause(2500);
  await expand(page, "Code"); await pause(3000);
  await view(page, "culprits"); await pause(4000);
  await page.mouse.move(1000, 600);
  for (let i = 0; i < 3; i++) { await page.mouse.wheel(0, 300); await pause(700); }
  await pause(1800);
  await page.mouse.wheel(0, -900); await pause(1200);
  await view(page, "growth"); await pause(2500);
  for (const n of ["Users", "sam", "AppData"]) { await openGrowth(page, n); await pause(2200); }
  await pause(1500);
  await page.locator('[role="radiogroup"][aria-label="Theme"] button[aria-label="dark"]').click();
  await pause(2500);
  await view(page, "culprits"); await pause(2500);
  await view(page, "settings"); await pause(3500);
  await finish("dashboard", r, ready);
}

const all = { intro: () => card("intro", 6500), problem: () => card("problem", 8000), cli: () => card("cli", 0, true),
  mcp: () => card("mcp", 0, true), dashboard, how: () => card("how", 10000), outro: () => card("outro", 6500) };
for (const c of chapters.length ? chapters : Object.keys(all)) await all[c]();
await browser.close();
