// What the editor takes from vsrocq (headless Chromium, as tests/browser.mjs):
// Rocq's quick fixes; the occurrences of the word at the cursor.
//   node tests/editor_features.mjs
import { launch } from "./launch.mjs";

const url = process.env.ROCQ_WEB_URL ?? "http://localhost:5173/";

const text = `#[deprecated(use=Nat.add)] Definition plus' := Nat.add.
Check plus'.
`;
const browser = await launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
await page.addInitScript((t) => {
  localStorage.clear();
  localStorage.setItem("rocq-web:scratch.v", t);
  localStorage.setItem("rocq-web:check", "all");
}, text);
page.on("pageerror", (e) => console.log(`[pageerror] ${e.message}`));
await page.goto(url);
await page.waitForFunction(() => document.querySelector(".log")?.textContent.includes("server ready"), null, { timeout: 120000 });
await page.waitForSelector('.status[data-status="Idle"]', { timeout: 120000 });
let failed = 0;
const check = (ok, what) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failed++;
};
const doc = () => page.evaluate(() => window.rocqView.state.doc.toString());

await page.waitForSelector(".cm-lintRange-warning", { timeout: 60000 });
await page.waitForSelector('.status[data-status="Idle"]', { timeout: 60000 });
await page.waitForTimeout(1000);
await page.locator(".cm-lintRange-warning").first().hover();
const fix = page.locator(".cm-diagnosticAction", { hasText: "Nat.add" });
await fix.waitFor({ timeout: 10000 }).catch(() => {});
check(await fix.isVisible(), "the deprecation's fix offered");
if (await fix.isVisible()) {
  await fix.click();
  await page.waitForTimeout(300);
  check((await doc()).includes("Check Nat.add."), `the fix applied: ${JSON.stringify((await doc()).split("\n")[1])}`);
}

// (plus and plus' are other words)
await page.evaluate(() => {
  const v = window.rocqView;
  v.dispatch({ changes: { from: v.state.doc.length, insert: "Definition plus := 0.\nCheck plus.\n" } });
  const at = v.state.doc.toString().lastIndexOf("plus.");
  v.dispatch({ selection: { anchor: at + 1 } });
});
await page.waitForTimeout(300);
const marked = await page.locator(".cm-selectionMatch").allTextContents();
check(marked.length === 2 && marked.every((w) => w === "plus"), `the occurrences of plus: ${JSON.stringify(marked)}`);

await browser.close();
console.log(failed ? `${failed} failed` : "0 failed");
process.exit(failed ? 1 : 0);
