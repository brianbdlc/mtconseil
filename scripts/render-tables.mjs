import fs from "node:fs"; import path from "node:path"; import { chromium } from "@playwright/test";
const docx = fs.readFileSync("scripts/out/tables.docx").toString("base64");
const jszip = fs.readFileSync("node_modules/jszip/dist/jszip.min.js","utf-8");
const lib = fs.readFileSync("node_modules/docx-preview/dist/docx-preview.js","utf-8");
const html=`<!doctype html><meta charset=utf-8><style>body{margin:0;background:#fff}</style><script>${jszip}</script><script>${lib}</script><div id=c></div><script>const b=Uint8Array.from(atob("${docx}"),c=>c.charCodeAt(0));window.__d=0;docx.renderAsync(new Blob([b]),document.getElementById("c"),null,{inWrapper:true}).then(()=>window.__d=1)</script>`;
fs.writeFileSync("scripts/out/rt.html",html);
const br=await chromium.launch(); const pg=await br.newPage({viewport:{width:1000,height:1400},deviceScaleFactor:3});
await pg.goto("file://"+path.resolve("scripts/out/rt.html")); await pg.waitForFunction("window.__d===1",{timeout:30000});
await pg.screenshot({path:"scripts/out/tables.png",fullPage:true}); await br.close(); console.log("tables.png");
