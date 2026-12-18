// Requires modules of each package of the build (its packages.json: the
// first, middle and last modules of each) in the app, one document each,
// through the page's vsrocq client (window.rocq): the goals after the
// Require give its error
// (headless Chromium, as tests/browser.mjs):
//   node tests/packages.mjs [PACKAGE...]   (ROCQ_WEB_BUILD: whose packages)
import { launch } from "./launch.mjs";

const url = process.env.ROCQ_WEB_URL ?? "http://localhost:5173/";
const only = process.argv.slice(2);

const browser = await launch();
const page = await browser.newPage();
await page.addInitScript(() => {
  localStorage.clear();
  localStorage.setItem("rocq-web:scratch.v", "Check nat.\n");
  localStorage.setItem("rocq-web:check", "all");
});
// a new worker for each package: vsrocq keeps what it loaded
const start = async () => {
  await page.goto(url);
  await page.waitForSelector('.status[data-status="Idle"]', { timeout: 120000 });
};
await start();
const build = process.env.ROCQ_WEB_BUILD ?? "full";
const packages = await page.evaluate(async (build) => (await fetch(`rocq/${build}/packages.json`)).json(), build);
let failed = 0;
let n = 0;
// (a module that does not exist fails)
packages.unshift({ name: "(check)", modules: ["No.Such.Module"] });
for (const p of packages) {
  if (only.length && !only.includes(p.name) && p.name !== "(check)") continue;
  if (p.name !== "(check)") await start();
  const m = p.modules;
  for (const mod of new Set([m[0], m[m.length >> 1], m[m.length - 1]])) {
    const t0 = Date.now();
    const r = await page.evaluate(
      async ([mod, n]) => {
        const c = window.rocq, uri = `file:///workspace/T${n}.v`;
        const text = `Require ${mod}.`;
        c.open(uri, text, 1);
        try {
          const timeout = new Promise((ok) => setTimeout(() => ok("timeout"), 300000));
          const g = await Promise.race([c.goals(uri, 1, { line: 0, character: text.length }), timeout]);
          if (g === "timeout") return "not checked after 300 s";
          return g.error ? JSON.stringify(g.error) : null;
        } catch (e) {
          return e.message;
        } finally {
          c.close(uri);
        }
      },
      [mod, n++],
    );
    if (p.name === "(check)") {
      if (!r) throw new Error("Require No.Such.Module. did not fail");
      continue;
    }
    console.log(`${r ? "FAIL" : "ok  "} ${p.name} ${mod} (${Date.now() - t0} ms)${r ? `: ${r.slice(0, 300)}` : ""}`);
    if (r) failed++;
  }
}
console.log(`${failed} failed`);
await browser.close();
process.exit(failed ? 1 : 0);
