// The examples (app/public/examples), each opened by its link
// (?example=ID, a temporary session: not in the workspace) and checked
// without problems, the Examples panel (an example apart from the files,
// kept) and a tutorial of the Rocq Platform docs, and the page embedded
// (?embed): its
// files not in the workspace either (headless Chromium, as tests/browser.mjs).
//   node tests/examples.mjs [ID...]
import { join } from "node:path";
import { launch } from "./launch.mjs";

const url = process.env.ROCQ_WEB_URL ?? "http://localhost:5173/";
const only = process.argv.slice(2);

const browser = await launch();
let failed = 0;
const check = (ok, what) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failed++;
};
const idle = async (page) => {
  await page.waitForFunction(() => document.querySelector(".log")?.textContent.includes("server ready"), null, { timeout: 120000 });
  await page.waitForTimeout(800);
  await page.waitForSelector('.status[data-status="Idle"]', { timeout: 600000 });
};
const problems = (page) => page.locator(".problems li").allTextContents();
const errors = (page) => page.locator(".problems li:has(.sev-1)").allTextContents();

const page = await browser.newPage();
page.on("pageerror", (e) => console.log(`[pageerror] ${e.message}`));
// (checked as they change: their problems all known)
await page.addInitScript(() => localStorage.setItem("rocq-web:check", "all"));
await page.goto(url);
const list = await page.evaluate(async () => (await fetch("examples/index.json")).json());
const stored = () => page.evaluate(() => Object.keys(localStorage).filter((k) => /^rocq-web:.+\.v$/.test(k)).sort().join());
const before = await stored();
for (const e of list) {
  if (only.length && !only.includes(e.id)) continue;
  for (const f of e.files) {
    const t0 = Date.now();
    await page.goto(`${url}?example=${e.id}&file=${f}`);
    await idle(page);
    const active = await page.locator("header .file").textContent();
    const pb = await problems(page);
    check(active === `${e.id}/${f}` && pb.length === 0, `${active} (${Date.now() - t0} ms) ${pb.join(" | ").slice(0, 300)}`);
    if (e.id === "Extraction") check((await page.locator(".produced").textContent()).includes("sort.ml"), "sort.ml written");
  }
}
check((await stored()) === before, "?example: the workspace unchanged");

await page.goto(url);
await idle(page);
await page.locator('nav.activity button[aria-label="Examples"]').click();
await page.waitForSelector(".examples li");
check((await page.locator(".examples ul").first().locator("li").count()) === list.length, "the panel lists the examples");

// Opened from the panel apart from the user's files, kept by the bar's
// button or by an edit, dropped by another example or a reload
const showExamples = async () => {
  if (!(await page.locator(".examples").isVisible())) await page.locator('nav.activity button[aria-label="Examples"]').click();
};
const openFromPanel = async (title) => {
  await showExamples();
  await page.locator(".examples li", { hasText: title }).first().click();
  await page.waitForSelector('.status:not([data-status="Idle"])', { timeout: 15000 }).catch(() => {});
  await idle(page);
};
const saved = (path) => page.evaluate((p) => localStorage.getItem(`rocq-web:${p}`), path);
const file = () => page.locator("header .file").textContent();
const bar = () => page.locator(".example-bar").isVisible();
await openFromPanel("Lists");
check((await file()) === "Lists/Lists.v" && (await bar()) && (await saved("Lists/Lists.v")) === null, "opened apart from the files");
check((await problems(page)).length === 0, "the example apart checked");
await openFromPanel("Several files");
await page.locator('nav.activity button[aria-label="Files"]').click();
await page.locator(".files button.name", { hasText: "Proofs.v" }).click();
await page.waitForSelector('.status:not([data-status="Idle"])', { timeout: 15000 }).catch(() => {});
await idle(page);
check((await problems(page)).length === 0, "Modules/Proofs.v apart requires Modules/Defs.v apart");
check(!(await page.locator(".files button.name", { hasText: "Lists.v" }).count()), "the previous example apart dropped");
await page.locator(".example-bar button").click();
check(!(await bar()) && (await saved("Modules/Defs.v")) !== null && (await saved("Modules/Proofs.v")) !== null, "Add to files keeps it");
await openFromPanel("Several files");
check((await file()) === "Modules/Defs.v" && !(await bar()), "an example kept opened among the files");
await openFromPanel("First proofs");
await page.locator(".cm-content").click();
await page.keyboard.press("Control+End");
await page.keyboard.type("\n(* mine *)");
await page.waitForTimeout(1000);
check(!(await bar()) && (await saved("Basics/Basics.v"))?.endsWith("(* mine *)"), "an edit keeps it");

// a tutorial of the Rocq Platform docs, at their last commit
await showExamples();
const docs = page.locator(".examples ul").nth(1).locator("li");
await docs.first().waitFor({ timeout: 60000 });
check((await docs.count()) > 10, `the panel lists the Rocq Platform docs (${await docs.count()})`);
await openFromPanel("Intro Patterns");
const tutorial = await page.locator("header .file").textContent();
// (with warnings in a Rocq newer than the docs)
check(tutorial.endsWith("/tutorial_intro_patterns.v") && (await errors(page)).length === 0, `${tutorial} checked`);
const rendered = async (c) => (await page.locator(`.cm-content .${c}`).count()) > 0;
check((await rendered("cm-doc-h1")) && (await rendered("cm-doc-h3")), "its coqdoc comments rendered");
const title = () => page.locator(".cm-line").first().textContent();
await page.evaluate(() => window.rocqView.dispatch({ selection: { anchor: window.rocqView.state.doc.length } }));
check((await rendered("cm-doc-block")) && !(await title()).includes("(**"), `its comments in blocks, their marks hidden: ${await title()}`);
await page.evaluate(() => window.rocqView.dispatch({ selection: { anchor: 1 } }));
check((await title()).startsWith("(** *"), `the marks of the comment with the cursor shown: ${await title()}`);
await page.reload();
await idle(page);
check(!(await page.locator(".files button.name", { hasText: "tutorial_intro_patterns.v" }).count()), "an example apart gone after a reload");

// embedded
const keys = await page.evaluate(() => Object.keys(localStorage).length);
await page.goto(`${url}?embed&example=Basics`);
await idle(page);
check(!(await page.locator("aside.left").isVisible()), "embedded: no files' panel");
check((await problems(page)).length === 0, "embedded: Basics checked");
check((await page.evaluate(() => Object.keys(localStorage).length)) === keys, "embedded: the workspace unchanged");
if (process.env.SCREENSHOT) await page.screenshot({ path: process.env.SCREENSHOT });

await browser.close();
console.log(`${failed} failed`);
process.exit(failed ? 1 : 0);
