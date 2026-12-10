// Renders thumbnail.html to assets/demo/thumbnail.png (1280x720 at 2x). Needs Playwright, like record.mjs:
//   node thumbnail.mjs <path to thumbnail.html> <out png> [youtube]
// "youtube" makes the YouTube version: the button says "2-minute tour" and the PNG is 1280x720 (YouTube's limit is 2 MB).
import { chromium } from "playwright";
import { pathToFileURL } from "node:url";

const [html, out = "thumbnail.png", variant] = process.argv.slice(2);
const youtube = variant === "youtube";
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: youtube ? 1 : 2 });
await page.goto(pathToFileURL(html).href + (youtube ? "?youtube" : ""));
await page.waitForLoadState("networkidle");
await page.screenshot({ path: out });
await browser.close();
