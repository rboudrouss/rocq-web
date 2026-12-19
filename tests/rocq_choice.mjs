// The Rocq of the header's version menu: stable by default, latest once
// chosen (the page starts again with the latest build, the Packages panel
// greys out the packages it lacks), kept after a reload, and back to stable.
//   node tests/rocq_choice.mjs
import { launch } from "./launch.mjs";

const url = process.env.ROCQ_WEB_URL ?? "http://localhost:5173/";
let failed = 0;
const check = (ok, what) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failed++;
};

const browser = await launch();
const page = await browser.newPage();
await page.addInitScript(() => {
  if (sessionStorage.getItem("started")) return;
  sessionStorage.setItem("started", "1");
  localStorage.clear();
});
page.on("pageerror", (e) => console.log(`[pageerror] ${e.message}`));
const workers = [];
page.on("worker", (w) => workers.push(new URL(w.url()).searchParams.get("build")));

const ready = () => page.waitForSelector('.status[data-status="Idle"]', { timeout: 180000 });
const show = async (panel, selector) => {
  if (!(await page.locator(selector).isVisible())) await page.locator(`nav.activity button[aria-label="${panel}"]`).click();
};
const packages = () => show("Packages and libraries", ".packages");
const rocq = async () => {
  await show("About rocq-web", ".about");
  return page.locator(".about dt:text-is('Rocq') + dd").innerText();
};
const choice = page.locator("header select.rocq-choice");

await page.goto(url);
await ready();
check(workers.at(-1) === "full", `stable by default: the full build (${workers.join(", ")})`);
const stable = await rocq();
const options = await choice.locator("option").allInnerTexts();
check(options.length === 2 && (await choice.inputValue()) === "stable", `two Rocqs, stable chosen: ${options.join(" | ")}`);

await Promise.all([page.waitForEvent("load"), choice.selectOption("latest")]);
await ready();
check(workers.at(-1) === "latest", `latest chosen: the latest build (${workers.join(", ")})`);
const latest = await rocq();
check(latest !== stable && latest.includes("latest"), `About: ${stable} then ${latest}`);
await packages();
const available = await page.locator(".packages details:not(.unavailable)").count();
const unavailable = await page.locator(".packages details.unavailable").count();
check((await choice.inputValue()) === "latest" && available > 0, "the menu shows latest, the panel its packages");
check(unavailable > 0, `the packages it lacks greyed out (${unavailable})`);

await page.reload();
await ready();
check(workers.at(-1) === "latest", "kept after a reload");

await Promise.all([page.waitForEvent("load"), choice.selectOption("stable")]);
await ready();
check(workers.at(-1) === "full" && (await rocq()) === stable, "and back to stable");

await browser.close();
console.log(`${failed} failed`);
process.exit(failed ? 1 : 0);
