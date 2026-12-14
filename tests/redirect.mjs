// Redirect (headless Chromium, as tests/browser.mjs): what Rocq prints during
// the command goes to its file, as with coqc, nested Redirects to the
// innermost one, its warnings to the problems too, a link to the file in the
// goals panel and in the queries, and the file follows an edit undone.
//   node tests/redirect.mjs [URL]
import { launch } from "./launch.mjs";

const url = process.argv[2] ?? process.env.ROCQ_WEB_URL ?? "http://localhost:5173/";

const text = `#[deprecated(since="1", note="old")] Definition old := 0.
Definition x := 1.
Redirect "x-output" Print x.
Redirect "warn-output" Check old.
Redirect "outer-output" Redirect "inner-output" Check nat.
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
const read = (name) =>
  page.evaluate(async (n) => new TextDecoder().decode(await window.rocq.readFile(`/workspace/${n}`)).trim(), name).catch(() => "");
const until = async (f, ms = 30000) => {
  for (const end = Date.now() + ms; Date.now() < end; await page.waitForTimeout(250)) if (await f()) return true;
  return false;
};
const tab = (name) => page.locator(".tabs nav button", { hasText: name }).click();
const one = /x\s*=\s*1\s*:\s*nat/;

check(await until(async () => one.test(await read("x-output.out"))), `x-output.out: ${JSON.stringify(await read("x-output.out"))}`);
const warned = await read("warn-output.out");
check(/deprecated/.test(warned) && /old\s*:\s*nat/.test(warned), `warn-output.out: ${JSON.stringify(warned)}`);
const inner = await read("inner-output.out");
const outer = await read("outer-output.out");
check(/nat\s*:\s*Set/.test(inner) && !/nat\s*:\s*Set/.test(outer), `nested: inner ${JSON.stringify(inner)}, outer ${JSON.stringify(outer)}`);

await tab("Problems");
const problems = await page.locator(".problems li").allTextContents();
check(problems.some((p) => /line 4:.*deprecated/.test(p)), `the warning in the problems: ${JSON.stringify(problems)}`);
check(!problems.some((p) => /Output directory/.test(p)), "no warning for the output directory");

await page.locator(".cm-line").nth(2).click();
await page.keyboard.press("End");
const goals = page.locator('[data-testid="goals"]');
check(await until(() => goals.locator(".output-link").count()), `goals: ${JSON.stringify(await goals.textContent())}`);
check(!one.test(await goals.textContent()), "the output not in the goals panel");
await goals.locator(".output-link button").click();
const shown = page.locator(".editor-wrap.library");
check(
  (await shown.locator(".library-bar").textContent()).includes("x-output.out") && one.test(await shown.locator(".cm-content").textContent()),
  `the file shown: ${JSON.stringify(await shown.textContent())}`,
);
await shown.locator(".library-bar button").click();

await page.locator(".cm-line").last().click();
await tab("Query");
await page.fill(".query input", 'Redirect "query-output" Print x.');
await page.press(".query input", "Enter");
const result = page.locator(".query .result").first();
check(await until(() => result.locator(".output-link").count()), `query: ${JSON.stringify(await result.textContent())}`);
check(one.test(await read("query-output.out")), `query-output.out: ${JSON.stringify(await read("query-output.out"))}`);

await page.locator(".cm-line").nth(1).click();
await page.keyboard.press("End");
await page.keyboard.press("ArrowLeft");
await page.keyboard.press("Shift+ArrowLeft");
await page.keyboard.type("2");
check(await until(async () => /x\s*=\s*2/.test(await read("x-output.out"))), `x := 2: ${JSON.stringify(await read("x-output.out"))}`);
await page.keyboard.press("Control+z");
check(await until(async () => one.test(await read("x-output.out"))), `undone: ${JSON.stringify(await read("x-output.out"))}`);

await browser.close();
console.log(`${failed} failed`);
process.exit(failed ? 1 : 0);
