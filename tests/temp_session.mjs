// Temporary sessions (headless Chromium, as tests/browser.mjs): every link
// opens one, ?temp too. A link's files (an archive served with CORS, a
// #share= file) in memory, the user's own neither shown nor changed, the
// URL kept, told by the header's badge; the page left without a question
// until a file is changed, then asked; its ways out, under the badge: Keep a
// copy (in the user's workspace, beside a folder of the same name in
// name_2, the change in, the page loaded again without the link, told; a
// library of ?lib kept as one), Download, Back to my files (asked once
// after a change); another link pasted in the address bar opened, its
// file as shared.v when its name is not a file's (../); ?temp
// alone, a blank session; the Share dialog without a choice of session.
//   node tests/temp_session.mjs [URL]
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { launch } from "./launch.mjs";

const url = process.argv[2] ?? process.env.ROCQ_WEB_URL ?? "http://localhost:5173/";
const repo = "tchajed/coq-record-update@v0.3.7";
const browser = await launch();
let failed = 0;
const check = (ok, what) => { console.log(`${ok ? "ok  " : "FAIL"} ${what}`); if (!ok) failed++; };

const dir = mkdtempSync(join(tmpdir(), "temp-session-"));
mkdirSync(join(dir, "course"));
writeFileSync(join(dir, "course/A.v"), "Definition a := 1.\n");
writeFileSync(join(dir, "course/B.v"), "From course Require Import A.\nLemma b : a = 1. Proof. reflexivity. Qed.\n");
execFileSync("zip", ["-qr", "course.zip", "course"], { cwd: dir });
const zip = readFileSync(join(dir, "course.zip"));
const server = createServer((_, res) => {
  res.writeHead(200, { "Access-Control-Allow-Origin": "*", "Content-Type": "application/zip" });
  res.end(zip);
}).listen(0);
const archive = `http://localhost:${server.address().port}/course.zip`;

const dialogs = [];
async function fresh(seed = {}) {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true })).newPage();
  await page.addInitScript((seed) => {
    if (sessionStorage.getItem("started")) return;
    sessionStorage.setItem("started", "1");
    localStorage.clear();
    localStorage.setItem("rocq-web:check", "all");
    for (const [k, v] of Object.entries(seed)) localStorage.setItem(`rocq-web:${k}`, v);
  }, seed);
  page.setDefaultNavigationTimeout(120000);
  page.on("pageerror", (e) => console.log(`[pageerror] ${e.message}`));
  page.on("dialog", (d) => { dialogs.push(d.type()); d.accept(); });
  return page;
}
const stored = (page) =>
  page.evaluate(() => Object.keys(localStorage).filter((k) => /^rocq-web:.+\.v$/.test(k)).map((k) => k.slice(9)).sort());
const shownFiles = (page) => page.locator(".files").textContent();
const editorHas = (page, text) =>
  page.waitForFunction((t) => document.querySelector(".cm-content")?.textContent.includes(t), text, { timeout: 120000 });
const badge = (page) => page.locator("header .temporary-badge");
const action = (page, name) => page.locator(".temporary-actions button", { hasText: name });
const deflate = (text) => execFileSync("python3", ["-c", "import sys,zlib,base64;c=zlib.compressobj(9,zlib.DEFLATED,-15);d=c.compress(sys.stdin.buffer.read())+c.flush();print(base64.urlsafe_b64encode(d).decode().rstrip('='))"], { input: text }).toString().trim();

const mine = { "course/Mine.v": "Definition mine := 0.\n" };
let page = await fresh(mine);
await page.goto(`${url}?open=${encodeURIComponent(archive)}&file=B.v`);
await editorHas(page, "Lemma b");
check(JSON.stringify(await stored(page)) === JSON.stringify(["course/Mine.v"]), `a link without ?temp: the user's files unchanged: ${await stored(page)}`);
const panel = await shownFiles(page);
check(panel.includes("B.v") && !panel.includes("Mine.v") && !panel.includes("scratch.v"), `the session's files shown, not the user's: ${panel}`);
check(new URL(page.url()).searchParams.get("open") === archive && new URL(page.url()).searchParams.get("file") === "B.v", "the URL kept");
check((await badge(page).count()) === 1 && (await page.locator(".shared", { hasText: "Temporary session" }).count()) === 0, "told in the header, not by a banner");
await badge(page).click();
check(await page.getByText("Opened from a link. Nothing is saved in this browser").isVisible(), "what it means, once clicked");
check((await page.locator(".temporary-actions button").allTextContents()).join("|").includes("Download as course.zip"), "Download: the folder as a zip");
await badge(page).click();
await page.waitForSelector('.status[data-status="Idle"]', { timeout: 180000 });
check((await page.locator(".problems li").count()) === 0, "B.v checks (A.v in memory)");

// left without a question, then changed: asked
dialogs.length = 0;
await page.reload();
await editorHas(page, "Lemma b");
check(dialogs.length === 0 && (await badge(page).count()) === 1, "reloaded: nothing asked, the link's files again");
await page.locator(".cm-content").click();
await page.keyboard.press("Control+End");
await page.keyboard.type("\nDefinition mine2 := 2.\n");
await page.waitForTimeout(800);
await page.reload();
await editorHas(page, "Lemma b");
check(dialogs.includes("beforeunload"), `changed: asked before leaving (${dialogs})`);

// kept
await page.locator(".cm-content").click();
await page.keyboard.press("Control+End");
await page.keyboard.type("\nDefinition kept := 3.\n");
dialogs.length = 0;
await badge(page).click();
await Promise.all([page.waitForURL((u) => !u.searchParams.has("open"), { timeout: 30000 }), action(page, "Keep a copy").click()]);
await page.waitForSelector(".shared", { timeout: 30000 });
check(
  JSON.stringify(await stored(page)) === JSON.stringify(["course/Mine.v", "course_2/A.v", "course_2/B.v"]),
  `kept in course_2/, beside the user's course/: ${await stored(page)}`,
);
check(dialogs.length === 0, "kept: nothing asked");
const after = await page.evaluate(() => ({
  b: localStorage.getItem("rocq-web:course_2/B.v"),
  active: localStorage.getItem("rocq-web:active"),
}));
check(after.b.includes("Definition kept := 3."), "the change kept");
check(after.active === "course_2/B.v", `opened: ${JSON.stringify(after)}`);
const rows = await page.locator(".files li.dir.workspace").allTextContents();
check(rows.some((t) => t.startsWith("course_2/")), `course_2/ a workspace: ${rows}`);
const u = new URL(page.url());
check(!u.search && !u.hash, `the page without the link: ${page.url()}`);
const told = await page.locator(".shared").allTextContents();
check(told.some((t) => t.includes("Kept 2 files") && t.includes("course_2/")) && (await badge(page).count()) === 0, `told: ${told}`);
await page.close();

// a file of #share=: in memory, alone, downloaded; Back to my files
page = await fresh(mine);
const snippet = "Lemma snippet : 1 = 1.\nProof. reflexivity. Qed.\n";
await page.goto(`${url}#share=Snippet.v:${deflate(snippet)}`);
await editorHas(page, "Lemma snippet");
check(JSON.stringify(await stored(page)) === JSON.stringify(["course/Mine.v"]), "#share=: the user's files unchanged");
const shared = await shownFiles(page);
check(shared.includes("Snippet.v") && !shared.includes("scratch.v") && !shared.includes("Mine.v"), `the link's file alone: ${shared}`);
check(new URL(page.url()).hash.startsWith("#share=Snippet.v:"), "the URL kept");
await badge(page).click();
const [download] = await Promise.all([page.waitForEvent("download"), action(page, "Download Snippet.v").click()]);
check(download.suggestedFilename() === "Snippet.v", `downloaded: ${download.suggestedFilename()}`);
check(JSON.stringify(await stored(page)) === JSON.stringify(["course/Mine.v"]), "downloaded: nothing kept");

// another link pasted in the address bar: opened
await page.evaluate((h) => { location.hash = h; }, `share=Other.v:${deflate("Definition other := 0.\n")}`);
await editorHas(page, "Definition other");
check((await shownFiles(page)).includes("Other.v") && !(await shownFiles(page)).includes("Snippet.v"), "another link's # pasted: its file opened");

// a name that is not a file's (../): the file as shared.v
await page.evaluate((h) => { location.hash = h; }, `share=${encodeURIComponent("../../plugins/x.v")}:${deflate("Definition odd := 0.\n")}`);
await editorHas(page, "Definition odd");
const odd = await shownFiles(page);
check(odd.includes("shared.v") && !odd.includes("Other.v"), `a link's name not a file's: shared.v (${odd})`);

// Back to my files: changed, asked once (not again before unloading)
await page.locator(".cm-content").click();
await page.keyboard.press("Control+End");
await page.keyboard.type("\nDefinition lost := 4.\n");
dialogs.length = 0;
await badge(page).click();
await Promise.all([page.waitForURL((u) => !u.hash, { timeout: 30000 }), action(page, "Back to my files").click()]);
await editorHas(page, "Definition mine");
check(JSON.stringify(dialogs) === JSON.stringify(["confirm"]) && (await badge(page).count()) === 0, `back to the user's files, asked once: ${dialogs}`);
check(JSON.stringify(await stored(page)) === JSON.stringify(["course/Mine.v"]), "nothing kept");
await page.close();

// a library, kept as one
page = await fresh();
await page.goto(`${url}?lib=${encodeURIComponent(repo)}`);
await page.waitForSelector(".library-entry", { timeout: 120000 });
check((await stored(page)).length === 0, "a library in memory");
check(new URL(page.url()).searchParams.get("lib") === repo, "its URL kept");
await badge(page).click();
await Promise.all([
  page.waitForURL((u) => !u.searchParams.has("lib"), { timeout: 30000 }),
  action(page, "Keep a copy").click(),
]);
await page.waitForSelector(".library-entry", { timeout: 60000 });
const libs = await page.evaluate(() => JSON.parse(localStorage.getItem("rocq-web:libraries") ?? "[]"));
check(libs.length === 1 && libs[0].folder === "coq-record-update" && libs[0].source === repo, `kept as a library: ${JSON.stringify(libs)}`);
check((await stored(page)).includes("coq-record-update/src/RecordSet.v"), "its files");
await page.close();

// ?temp alone: a blank session
page = await fresh(mine);
await page.goto(`${url}?temp`);
await editorHas(page, "Rocq in the browser");
await badge(page).click();
check(await page.getByText("Nothing is saved in this browser").isVisible(), "?temp: a temporary session");
check(!(await page.getByText("Opened from a link").isVisible()), "?temp: not from a link");
await page.close();

// the Share dialog: no choice of session
page = await fresh();
await page.goto(url);
await page.locator("header button", { hasText: "Share" }).click();
const dialog = page.locator(".share-dialog");
await dialog.waitFor();
await page.waitForTimeout(800);
const link = await dialog.locator('[aria-label="The link"]').inputValue();
check((await dialog.locator("label", { hasText: "Temporary session" }).count()) === 0, "no Temporary session box");
check(!new URL(link).searchParams.has("temp") && new URL(link).hash.startsWith("#share="), `the link: ${link.slice(0, 80)}`);
await page.close();

await browser.close();
server.close();
if (failed) {
  console.log(`${failed} failed`);
  process.exit(1);
}
console.log("all passed");
