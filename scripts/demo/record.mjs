// Records the README screenshots and the demo walkthrough from a running Dashboard that holds
// Snapshots of the made-up demo drive (see make-demo-tree.ps1 and docs in scripts/demo/README.md).
//
//   node scripts/demo/record.mjs <dashboard url> <out dir> [shots|video|all]
//
// Needs Playwright (npm i playwright) where Node can find it; it isn't a project dependency.
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const [url = "http://localhost:31847/", out = "assets/demo", what = "all"] = process.argv.slice(2);
const ROOT = "D:\\";
const size = { width: 1440, height: 900 };
mkdirSync(out, { recursive: true });

const browser = await chromium.launch();

async function open(theme, video) {
  const context = await browser.newContext({
    viewport: size,
    deviceScaleFactor: video ? 1 : 2,
    colorScheme: theme,
    ...(video ? { recordVideo: { dir: join(out, "raw"), size } } : {}),
  });
  await context.addInitScript(
    ([root, theme]) => {
      localStorage.setItem("disklens.root", JSON.stringify(root));
      localStorage.setItem("disklens.theme", theme);
      localStorage.setItem("disklens.sidebarCollapsed", "false");
    },
    [ROOT, theme],
  );
  const page = await context.newPage();
  return { context, page };
}

const row = (page, name) => page.locator('[role="row"]', { has: page.locator(".name", { hasText: new RegExp(`^${name}$`) }) }).first();

async function expand(page, name) {
  await row(page, name).locator("button.chev").click();
  await page.waitForTimeout(500);
}

async function view(page, id) {
  await page.locator(`nav.nav a[href="#/${id}"]`).click();
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(700);
}

async function openGrowth(page, names) {
  for (const name of names) {
    await page.locator(".table.growth .t-path .link-btn", { hasText: new RegExp(`^${name}$`) }).click();
    await page.waitForTimeout(700);
  }
}

async function shots(theme) {
  const { context, page } = await open(theme, false);
  await page.goto(url + "#/tree");
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(800);
  for (const name of ["Users", "sam", "Code", "rust-cli", "ml-notebook"]) await expand(page, name);
  await page.screenshot({ path: join(out, `tree-${theme}.png`) });
  for (const id of ["culprits", "growth", "settings"]) {
    await view(page, id);
    if (id === "growth") await openGrowth(page, ["Users", "sam"]);
    await page.screenshot({ path: join(out, `${id}-${theme}.png`) });
  }
  await context.close();
}

async function video() {
  const { context, page } = await open("light", true);
  const pause = (ms) => page.waitForTimeout(ms);
  await page.goto(url + "#/tree");
  await page.waitForLoadState("networkidle");
  await pause(1500);
  for (const name of ["Users", "sam", "AppData", "Local", "Docker"]) {
    await expand(page, name);
    await pause(500);
  }
  await pause(1200);
  await expand(page, "Code");
  await pause(1800);
  await view(page, "culprits");
  await pause(2500);
  await page.mouse.move(1000, 600);
  await page.mouse.wheel(0, 600);
  await pause(2000);
  await page.mouse.wheel(0, -600);
  await pause(600);
  await view(page, "growth");
  await pause(1500);
  await openGrowth(page, ["Users"]);
  await pause(1000);
  await openGrowth(page, ["sam"]);
  await pause(1500);
  await openGrowth(page, ["AppData"]);
  await pause(2000);
  await page.locator('[role="radiogroup"][aria-label="Theme"] button[aria-label="dark"]').click();
  await pause(1500);
  await view(page, "culprits");
  await pause(1800);
  await view(page, "settings");
  await pause(1800);
  await context.close();
  const path = await page.video().path();
  console.log("video:", path);
}

if (what === "shots" || what === "all") {
  await shots("light");
  await shots("dark");
}
if (what === "video" || what === "all") await video();
await browser.close();
