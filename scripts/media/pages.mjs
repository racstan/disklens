// Builds the HTML pages of the video chapters (intro, problem, cli, mcp, how, outro) into
// build/media/pages/, from the real output that capture.mjs saved. Run capture.mjs first.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const root = resolve(import.meta.dirname, "..", "..");
const cap = (f) => readFileSync(join(root, "build", "media", "captured", f), "utf8");
const pages = join(root, "build", "media", "pages");
mkdirSync(pages, { recursive: true });
const logo = pathToFileURL(join(root, "assets", "logo-light.png")).href;
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const GB = (b) => (b / 1024 ** 3 >= 100 ? (b / 1024 ** 3).toFixed(0) : (b / 1024 ** 3).toFixed(1)) + " GB";

const CSS = `
:root{--bg:#fbf7ea;--ink:#14191d;--teal:#0f766e;--teal2:#2dd4bf;--soft:#d5f5ef;--muted:#5b6670;--warn:#b45309;
 --font:"Segoe UI",system-ui,sans-serif;--mono:"Cascadia Code",Consolas,monospace}
*{box-sizing:border-box;margin:0}
html,body{width:1600px;height:900px;overflow:hidden}
body{background:var(--bg);font-family:var(--font);color:var(--ink);position:relative}
.grid{position:absolute;inset:0;background-image:radial-gradient(#14191d14 1px,transparent 1px);background-size:26px 26px}
.center{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center}
.pill{font-family:var(--mono);background:var(--ink);color:#f2f5f7;padding:16px 28px;border-radius:12px;box-shadow:6px 6px 0 var(--teal);font-size:34px}
.pill span{color:var(--teal2)}
.box{border:2.5px solid var(--ink);border-radius:16px;box-shadow:8px 8px 0 var(--ink);background:#fff}
.fade{opacity:0;animation:in .7s forwards}
@keyframes in{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:none}}
em{font-style:normal;color:var(--teal);font-weight:700}
`;
const wrap = (title, body, extraCss = "", script = "") =>
  `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${title}</title><style>${CSS}${extraCss}</style></head><body><div class="grid"></div>${body}<script>${script}</script></body></html>`;
const put = (name, html) => writeFileSync(join(pages, name + ".html"), html);

// 1. Intro
put("intro", wrap("intro", `
<div class="center">
  <img class="fade" style="width:210px;animation-delay:.2s" src="${logo}">
  <h1 class="fade" style="font-size:132px;font-weight:800;letter-spacing:-3px;margin-top:10px;animation-delay:.8s">DiskLens</h1>
  <p class="fade" style="font-size:44px;color:var(--muted);margin:18px 0 52px;animation-delay:1.6s">Where did my disk space go? <b style="color:var(--ink)">For you and your AI agents.</b></p>
  <div class="pill fade" style="animation-delay:2.6s"><span>$</span> npm i -g disklens</div>
</div>`));

// 2. The problem: a nearly full drive, and what tree-size tools show.
put("problem", wrap("problem", `
<div class="center" style="padding:0 160px">
  <h1 class="fade" style="font-size:84px;font-weight:800;letter-spacing:-2px;animation-delay:.3s">A 500 GB drive with 74 GB free.</h1>
  <div class="box fade" style="width:1100px;height:70px;margin:44px 0;position:relative;overflow:hidden;animation-delay:1.1s">
    <div style="position:absolute;left:0;top:0;bottom:0;width:85%;background:repeating-linear-gradient(90deg,var(--teal) 0 120px,var(--teal2) 120px 240px)"></div>
    <div style="position:absolute;right:0;top:0;bottom:0;width:15%;display:grid;place-items:center;font-weight:700;font-size:22px">free</div>
  </div>
  <p class="fade" style="font-size:52px;line-height:1.35;animation-delay:2.4s">Tree-size tools show <em>what</em> is big,<br>not <em>why</em> it is there.</p>
  <p class="fade" style="font-size:40px;color:var(--muted);margin-top:26px;animation-delay:4.2s">Is it a Docker disk, a cache, an old project?</p>
</div>`));

// 3. CLI: types each command, then prints its real output.
const lines = (f) => cap(f).replace(/\r/g, "").trimEnd().split("\n");
function trimCulprits(l) {
  const out = [];
  const kinds = l.findIndex((x) => x.startsWith("Kind "));
  const biggest = l.findIndex((x) => x.startsWith("Biggest"));
  const how = l.findIndex((x) => x.startsWith("How to free"));
  out.push(...l.slice(0, kinds + 2 + 6), "  ...", "", ...l.slice(biggest, how), l[how], l[how + 1].slice(0, 128) + (l[how + 1].length > 128 ? "..." : ""), "  ...");
  return out;
}
function trimOverview(l) {
  // The demo drive is D:; leave out the unrelated drives of the recording machine (C:, network).
  return l.filter((x) => !/^(C|Y|Z):\\/.test(x) && !x.startsWith("Y:") && !x.startsWith("Z:"));
}
const screens = [
  { cmd: "disklens overview", out: trimOverview(lines("cli-overview.txt")), hold: 5000 },
  { cmd: "disklens culprits --under D:\\ --limit 5", out: trimCulprits(lines("cli-culprits.txt")), hold: 7500 },
  { cmd: "disklens growth D:\\Users\\sam", out: lines("cli-growth.txt"), hold: 6500 },
];
const colour = (s) =>
  esc(s)
    .replace(/^(Culprits under .*|D:\\Users\\sam: .*)$/, '<b class="h">$1</b>')
    .replace(/^(Biggest .*|How to free .*)$/, '<b class="h">$1</b>')
    .replace(/^(\s*)(\+[\d.]+ [KMGT]?B)/, '$1<span class="w">$2</span>')
    .replace(/^(-{3,}[ -]*)$/, '<span class="dim">$1</span>')
    .replace(/(0 B)(\s+)(\S*)$/, "$1$2$3");
put("cli", wrap("cli", `
<div class="term" id="t"><div class="bar"><i></i><i></i><i></i><span>disklens</span></div><pre id="p"></pre></div>`,
`.term{position:absolute;left:60px;right:60px;top:50px;bottom:50px;background:#0b0f12;color:#e6edf0;border:2.5px solid var(--ink);border-radius:16px;box-shadow:8px 8px 0 var(--teal);overflow:hidden}
.bar{height:44px;background:#1a2228;display:flex;align-items:center;gap:9px;padding:0 18px;color:#7c8a94;font-size:16px}
.bar i{width:13px;height:13px;border-radius:50%;background:#2dd4bf55}.bar span{margin-left:14px}
pre{font-family:var(--mono);font-size:17px;line-height:1.42;padding:14px 26px;white-space:pre}
.p{color:#2dd4bf}.dim{color:#4b5a64}.w{color:#fbbf24}.h{color:#f2f5f7}.cur{display:inline-block;width:11px;height:22px;background:#2dd4bf;vertical-align:-4px;animation:b 1s steps(1) infinite}
@keyframes b{50%{opacity:0}}`,
`const S=${JSON.stringify(screens.map((s) => ({ cmd: s.cmd, out: s.out.map(colour), hold: s.hold })))};
const p=document.getElementById('p');const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{await sleep(500);
for(const s of S){p.innerHTML='';let done='';
 for(const ch of s.cmd){done+=ch;p.innerHTML='<span class="p">$</span> '+done.replace(/&/g,'&amp;').replace(/</g,'&lt;')+'<span class="cur"></span>';await sleep(48);}
 await sleep(450);const head='<span class="p">$</span> '+done.replace(/&/g,'&amp;').replace(/</g,'&lt;')+'\\n';
 let acc='';for(const l of s.out){acc+=l+'\\n';p.innerHTML=head+acc;await sleep(55);}
 await sleep(s.hold);}
document.title='done';})();`));

// 4. MCP: a chat with real tool results.
const mc = JSON.parse(cap("mcp-culprits.json"));
const mg = JSON.parse(cap("mcp-growth.json"));
const k = (x) => ({ id: x.id, name: x.name, count: x.count, size: x.size, staleSize: x.staleSize });
const culpArgs = '{ "under": "D:\\\\", "limit": 3 }';
const culpRes = JSON.stringify({ snapshot: mc.snapshot.age, path: mc.path, size: mc.size, kinds: mc.kinds.slice(0, 3).map(k) }, null, 1).replace(/\n\s*/g, " ") + "  ... " + (mc.kinds.length - 3) + " more kinds";
const growArgs = '{ "path": "D:\\\\Users\\\\sam", "limit": 3 }';
const growRes = JSON.stringify({ path: mg.path, before: mg.before, after: mg.after, change: mg.change, entries: mg.entries.map((e) => ({ name: e.name, change: e.change, status: e.status })) }).replace(/,"/g, ', "');
const top = mc.kinds.slice(0, 3);
const answer =
  `Your drive is full of things that can be rebuilt. The biggest known space users on D: are the <b>${top[0].name.toLowerCase()} (${GB(top[0].size)})</b>, the ${top[1].name} (${GB(top[1].size)}) and the ${top[2].name.toLowerCase()} (${GB(top[2].size)}), ${GB(mc.size)} of Culprits in all.<br>` +
  `Since the last Snapshot, D:\\Users\\sam grew by <b>${GB(mg.change)}</b>: ${mg.entries.map((e) => `${e.name} +${GB(e.change)}`).join(", ")}.<br>` +
  `A good first step is <code>docker system prune</code>. DiskLens only reads, so nothing has been deleted.`;
put("mcp", wrap("mcp", `
<div class="chat box" id="chat"><div class="hd"><b>AI agent</b><span>connected to disklens (MCP)</span></div><div id="msgs"></div></div>
<div class="cfg box" id="cfg">
  <div class="ct">Add DiskLens to your agent</div>
  <div class="cl">Claude Code</div><pre>claude mcp add disklens -- npx -y disklens mcp</pre>
  <div class="cl">Other clients (Claude Desktop, Cursor, VS Code)</div>
  <pre>{
  "mcpServers": {
    "disklens": {
      "command": "npx",
      "args": ["-y", "disklens", "mcp"]
    }
  }
}</pre>
  <div class="cl">Tools: ${JSON.parse(cap("mcp-tools.json")).join(" · ")}</div>
</div>`,
`.chat{position:absolute;left:50px;top:40px;width:1020px;height:820px;overflow:hidden;transition:width .6s}
.chat.wide{width:1500px}
.hd{height:56px;background:var(--teal);color:#fff;display:flex;align-items:center;gap:18px;padding:0 24px;font-size:22px}
.hd span{opacity:.85;font-size:17px}
#msgs{padding:18px 26px;font-size:21px;line-height:1.4}
.m{padding:11px 18px;border-radius:16px;margin-bottom:12px;opacity:0;animation:in .5s forwards}
.you{background:var(--soft);margin-left:240px;border:1.5px solid #0f766e55}
.agent{background:#f3efe2;margin-right:60px}.agent b{color:var(--warn)}code{font-family:var(--mono);background:#14191d12;padding:1px 7px;border-radius:6px}
.tool{border:2px solid var(--ink);border-radius:12px;background:#0b0f12;color:#e6edf0;font-family:var(--mono);font-size:14.5px;margin-bottom:12px;padding:10px 14px;opacity:0;animation:in .5s forwards;line-height:1.45;word-break:break-word}
.tool b{color:var(--teal2)}.tool .r{color:#9db0ba;display:block;margin-top:7px}
.cfg{position:absolute;left:1100px;top:40px;width:455px;height:820px;padding:24px;opacity:0;transition:opacity .6s}
.cfg.on{opacity:1}.ct{font-size:28px;font-weight:800;margin-bottom:16px}.cl{font-size:17px;color:var(--muted);margin:16px 0 6px}
.cfg pre{font-family:var(--mono);font-size:15.5px;background:var(--ink);color:#f2f5f7;padding:14px 16px;border-radius:10px;box-shadow:4px 4px 0 var(--teal);white-space:pre-wrap}`,
`const sleep=ms=>new Promise(r=>setTimeout(r,ms));const msgs=document.getElementById('msgs');
function add(cls,html){const d=document.createElement('div');d.className=cls;d.innerHTML=html;msgs.appendChild(d);return d;}
async function type(el,text,ms){let s='';for(const ch of text){s+=ch;el.textContent=s;await sleep(ms);}}
(async()=>{await sleep(600);
const u=add('m you','');await type(u,'Why is my drive almost full, and what changed this week?',42);
await sleep(900);
add('tool','<b>▶ culprits</b> ${esc(culpArgs).replace(/\\/g, "\\\\")}<span class="r">${esc(culpRes).replace(/\\/g, "\\\\").replace(/'/g, "\\'")}</span>');
await sleep(4200);
add('tool','<b>▶ growth</b> ${esc(growArgs).replace(/\\/g, "\\\\")}<span class="r">${esc(growRes).replace(/\\/g, "\\\\").replace(/'/g, "\\'")}</span>');
await sleep(3800);
const a=add('m agent','${answer.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}');
await sleep(9500);document.getElementById('cfg').classList.add('on');
document.getElementById('chat').style.width='1020px';await sleep(8000);document.title='done';})();`));

// 6. How it works
put("how", wrap("how", `
<div class="center">
  <h1 class="fade" style="font-size:64px;font-weight:800;margin-bottom:60px;animation-delay:.2s">How it works</h1>
  <div class="flow">
    <div class="box n fade" style="animation-delay:.8s"><b>gdu</b><small>scans the drive</small></div><i class="fade" style="animation-delay:1.4s">→</i>
    <div class="box n fade" style="animation-delay:1.6s"><b>Snapshot</b><small>JSON + SQLite index</small></div><i class="fade" style="animation-delay:2.4s">→</i>
    <div class="box n fade" style="animation-delay:2.6s"><b>Culprit rules</b><small>Docker, caches, node_modules...</small></div><i class="fade" style="animation-delay:3.4s">→</i>
    <div class="outs">
      <div class="box o fade" style="animation-delay:3.6s">CLI</div><div class="box o fade" style="animation-delay:4.0s">MCP server</div><div class="box o fade" style="animation-delay:4.4s">Dashboard</div>
    </div>
  </div>
  <div class="pill fade" style="margin-top:70px;font-family:var(--font);font-size:36px;animation-delay:5.6s">Read-only. It never deletes anything.</div>
</div>`,
`.flow{display:flex;align-items:center;gap:22px}.n{width:300px;padding:28px 18px;font-size:40px}.n small{display:block;font-size:20px;color:var(--muted);margin-top:8px}
.flow i{font-style:normal;font-size:56px;color:var(--teal)}.outs{display:flex;flex-direction:column;gap:16px}.o{width:250px;padding:12px;font-size:32px;font-weight:700;background:var(--soft)}`));

// 7. Outro
put("outro", wrap("outro", `
<div class="center">
  <img class="fade" style="width:150px;animation-delay:.2s" src="${logo}">
  <h1 class="fade" style="font-size:96px;font-weight:800;letter-spacing:-2px;animation-delay:.6s">DiskLens</h1>
  <div class="pill fade" style="margin:36px 0 30px;animation-delay:1.2s"><span>$</span> npm i -g disklens</div>
  <p class="fade" style="font-size:44px;animation-delay:1.9s"><em>github.com/racstan/disklens</em></p>
  <p class="fade" style="font-size:28px;color:var(--muted);margin-top:18px;animation-delay:2.6s">PolyForm Noncommercial 1.0.0</p>
</div>`));
console.log("pages written to", pages);
