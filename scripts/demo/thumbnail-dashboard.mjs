// The narrow Dashboard shot inside the thumbnail (assets/demo/tree-narrow.png), from the demo Dashboard on port 31847:
//   node thumbnail-dashboard.mjs <out png> 1220 900
import { chromium } from "playwright";
const [out, w, h] = process.argv.slice(2);
const b = await chromium.launch();
const c = await b.newContext({ viewport: { width: +w, height: +h }, deviceScaleFactor: 2 });
await c.addInitScript(() => { localStorage.setItem("disklens.root", JSON.stringify("D:\\")); localStorage.setItem("disklens.theme", "light"); localStorage.setItem("disklens.sidebarCollapsed", "true"); });
const p = await c.newPage();
await p.goto("http://localhost:31847/#/tree"); await p.waitForLoadState("networkidle"); await p.waitForTimeout(800);
const row = (n) => p.locator('[role="row"]', { has: p.locator(".name", { hasText: new RegExp(`^${n}$`) }) }).first();
for (const n of ["Users", "sam", "Code", "ml-notebook", "rust-cli"]) { await row(n).locator("button.chev").click(); await p.waitForTimeout(400); }
await p.mouse.click(5, 300);
await p.screenshot({ path: out }); await b.close();
