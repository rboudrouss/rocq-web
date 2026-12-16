// Checks FILE.v in the app (headless Chromium, as tests/browser.mjs): the
// time until Rocq is idle, and its errors and warnings (the Problems panel).
//   node tests/page.mjs FILE.v [URL]
import { readFileSync } from "node:fs";
import { launch } from "./launch.mjs";

const [file, url = process.env.ROCQ_WEB_URL ?? "http://localhost:5173/"] = process.argv.slice(2);

const browser = await launch();
const page = await browser.newPage();
await page.addInitScript((text) => {
    localStorage.setItem("rocq-web:scratch.v", text);
    localStorage.setItem("rocq-web:check", "all");
    new MutationObserver(() => {
      if (document.querySelector('.status[data-status="Busy"]')) window.rocqWebBusy = true;
    }).observe(document, { subtree: true, childList: true, attributes: true });
  }, readFileSync(file, "utf8"));
page.on("pageerror", (e) => console.log(`[pageerror] ${e.message}`));
const t0 = Date.now();
await page.goto(url);
await page.waitForFunction(() => window.rocqWebBusy, null, { timeout: 60000 });
await page.waitForSelector('.status[data-status="Idle"]', { timeout: 600000 });
console.log(`${file}: checked in ${Date.now() - t0} ms`);
for (const p of await page.locator(".problems li").allTextContents()) console.log(`  ${p.slice(0, 240)}`);
await browser.close();
