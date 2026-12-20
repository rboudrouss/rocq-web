// What the editor takes from vsrocq (headless Chromium, as tests/browser.mjs):
// Rocq's quick fixes (the hover's link, Ctrl+.), the gutter's marks following
// the edits; find and replace (Ctrl+F, Ctrl+H); the occurrences of the word at the cursor; the proofs
// not done marked in the outline; the hypotheses' types on hover; Rocq's
// Printing flags in the goals panel, kept after a reload; folding.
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
const link = page.locator(".cm-quickfix-link button");
await link.waitFor({ timeout: 10000 }).catch(() => {});
check(await link.isVisible(), "the hover's Quick Fix link");
if (await link.isVisible()) {
  await link.click();
  const fix = page.locator(".cm-quickfix li", { hasText: "Nat.add" });
  check(await fix.isVisible(), "the deprecation's fix offered");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(300);
  check((await doc()).includes("Check Nat.add."), `the fix applied: ${JSON.stringify((await doc()).split("\n")[1])}`);
}
await page.evaluate(() => {
  const v = window.rocqView;
  v.dispatch({ changes: { from: v.state.doc.length, insert: "Check plus'.\n" } });
});
await page.waitForSelector(".cm-gutter-problems .cm-problem-warning", { timeout: 60000 }).catch(() => {});
await page.waitForSelector('.status[data-status="Idle"]', { timeout: 60000 });
await page.evaluate(() => {
  const v = window.rocqView;
  const at = v.state.doc.toString().lastIndexOf("plus'");
  v.dispatch({ selection: { anchor: at + 1 } });
  v.focus();
});
await page.keyboard.press("Control+.");
await page.keyboard.press("Enter");
await page.waitForTimeout(300);
check(!(await doc()).includes("Check plus'"), "Ctrl+. then Enter");
await page.evaluate(() => {
  const v = window.rocqView;
  v.dispatch({ changes: { from: v.state.doc.length, insert: "Check plus'.\n" } });
});
await page.waitForSelector(".cm-gutter-problems .cm-problem-warning", { timeout: 60000 }).catch(() => {});
await page.waitForSelector('.status[data-status="Idle"]', { timeout: 60000 });
await page.evaluate(() => {
  const v = window.rocqView;
  const at = v.state.doc.toString().lastIndexOf("Check plus'.");
  v.dispatch({ changes: { from: at, to: at + "Check plus'.".length } });
});
check((await page.locator(".cm-gutter-problems .cm-problem-warning").count()) === 0, "the warning's text deleted: its mark in the gutter too");

await page.evaluate(() => window.rocqView.focus());
await page.keyboard.press("Control+f");
await page.keyboard.type("Nat.add");
await page.waitForTimeout(200);
const count = await page.locator(".cm-find-count").textContent();
const total = (await doc()).split("Nat.add").length - 1;
check(new RegExp(`^[1-9] of ${total}$`).test(count), `Ctrl+F: the matches counted (${count}, ${total} in the text)`);
await page.keyboard.press("Control+h");
await page.keyboard.type("Nat.mul");
await page.keyboard.press("Control+Alt+Enter");
await page.waitForTimeout(200);
check(!(await doc()).includes("Nat.add") && (await doc()).includes("Check Nat.mul."), "Ctrl+H: all replaced");
await page.keyboard.press("Escape");
check(!(await page.locator(".cm-find-widget").isVisible()), "Escape closes it");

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

const proofs = `Lemma done : True.
Proof.
  exact I.
Qed.
Lemma later : True. Proof. Admitted.
Lemma wrong : False. Proof. exact I. Qed.
Lemma open_ : True. Proof. idtac.
`;
const outline = await browser.newPage({ viewport: { width: 1200, height: 800 } });
await outline.addInitScript((t) => {
  localStorage.clear();
  localStorage.setItem("rocq-web:scratch.v", t);
  localStorage.setItem("rocq-web:check", "all");
  localStorage.setItem("rocq-web:panel", JSON.stringify("outline"));
}, proofs);
await outline.goto(url);
await outline.waitForSelector(".proofs-summary", { timeout: 120000 }).catch(() => {});
await outline.waitForSelector(".cm-foldGutter span[title=\"Fold line\"]", { timeout: 30000 }).catch(() => {});
const foldable = await outline.locator(".cm-foldGutter span[title=\"Fold line\"]").count();
check(foldable >= 1, `${foldable} foldable`);
const lines = await outline.locator(".cm-line").count();
await outline.locator(".cm-foldGutter span[title=\"Fold line\"]").first().click();
await outline.waitForTimeout(300);
check((await outline.locator(".cm-foldPlaceholder").count()) === 1 && (await outline.locator(".cm-line").count()) < lines, "a fold");
const marks = Object.fromEntries(
  await outline.locator(".outline li").evaluateAll((ls) => ls.map((l) => [l.textContent.split(" ").filter(Boolean)[1], l.querySelector(".proof-mark")?.textContent.trim() ?? null])),
);
check(
  marks.done === null && marks.later === "admitted" && marks.wrong === "error" && marks.open_ === "unfinished",
  `the proofs marked: ${JSON.stringify(marks)}`,
);
check((await outline.locator(".proofs-summary").textContent().catch(() => "")).includes("1 admitted"), "the summary");

const lemma = `Lemma l (n m : nat) (H : n = m) : n + 0 = m.
Proof.
  rewrite H.
  symmetry. apply plus_n_O.
Qed.
`;
const hyps = await browser.newPage({ viewport: { width: 1200, height: 800 } });
await hyps.addInitScript((t) => {
  if (sessionStorage.getItem("loaded")) return;
  sessionStorage.setItem("loaded", "1");
  localStorage.clear();
  localStorage.setItem("rocq-web:scratch.v", t);
  localStorage.setItem("rocq-web:check", "all");
}, lemma);
await hyps.goto(url);
await hyps.waitForSelector('.status[data-status="Idle"]', { timeout: 120000 });
await hyps.locator(".cm-line").nth(2).click();
await hyps.keyboard.press("End");
await hyps.waitForSelector('[data-testid="goals"] .hyp', { timeout: 30000 });
await hyps.waitForTimeout(1000);
const hoverAt = async (word, nth = 0) => {
  const xy = await hyps.evaluate(
    ([w, k]) => {
      const v = window.rocqView;
      const t = v.state.doc.toString();
      let at = -1;
      for (let i = 0; i <= k; i++) at = t.indexOf(w, at + 1);
      const c = v.coordsAtPos(at + 1);
      return { x: c.left + 1, y: (c.top + c.bottom) / 2 };
    },
    [word, nth],
  );
  await hyps.mouse.move(0, 0);
  await hyps.mouse.move(xy.x, xy.y);
  await hyps.waitForTimeout(1500);
  return (await hyps.locator(".cm-tooltip-hover").textContent().catch(() => "")) ?? "";
};
const h = await hoverAt("H.");
check(h.includes("H : n = m"), `H's type on hover: ${JSON.stringify(h)}`);
const add = await hoverAt("plus_n_O");
check(add.includes("n = n + 0"), `a global still vsrocq's: ${JSON.stringify(add.slice(0, 60))}`);

const concl = () => hyps.locator('[data-testid="goals"] .concl').first().textContent();
check((await concl()).includes("m + 0 = m"), `with notations: ${JSON.stringify(await concl())}`);
await hyps.locator(".printing-toggle").click();
const notations = hyps.locator('[data-testid="printing"] li', { hasText: "Printing Notations" });
await notations.waitFor({ timeout: 10000 }).catch(() => {});
check(await notations.locator("input").isChecked().catch(() => false), "Printing Notations listed, set");
await notations.locator("input").uncheck().catch(() => {});
await hyps.waitForFunction(() => !document.querySelector('[data-testid="goals"] .concl')?.textContent.includes("+"), null, { timeout: 15000 }).catch(() => {});
check(/eq .*Nat.add/.test(await concl()), `without notations: ${JSON.stringify(await concl())}`);
await hyps.reload();
await hyps.waitForSelector('.status[data-status="Idle"]', { timeout: 120000 });
await hyps.locator(".cm-line").nth(2).click();
await hyps.keyboard.press("End");
await hyps.waitForSelector('[data-testid="goals"] .concl', { timeout: 30000 });
await hyps.waitForTimeout(1000);
check(/eq .*Nat.add/.test(await concl()), `kept after a reload: ${JSON.stringify(await concl())}`);
await hyps.locator(".printing-toggle").click();
await hyps.locator('[data-testid="printing"] .reset').click();
await hyps.waitForFunction(() => document.querySelector('[data-testid="goals"] .concl')?.textContent.includes("+"), null, { timeout: 15000 }).catch(() => {});
check((await concl()).includes("m + 0 = m"), `reset: ${JSON.stringify(await concl())}`);

await browser.close();
console.log(failed ? `${failed} failed` : "0 failed");
process.exit(failed ? 1 : 0);
