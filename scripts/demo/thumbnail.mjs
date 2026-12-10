// Renders thumbnail.html to assets/demo/thumbnail.png (1280x720 at 2x). Needs Playwright, like record.mjs:
//   node thumbnail.mjs <path to thumbnail.html> <out png>
import { chromium } from "playwright";
import { pathToFileURL } from "node:url";

const [html, out = "thumbnail.png"] = process.argv.slice(2);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2 });
await page.goto(pathToFileURL(html).href);
await page.waitForLoadState("networkidle");
await page.screenshot({ path: out });
await browser.close();
