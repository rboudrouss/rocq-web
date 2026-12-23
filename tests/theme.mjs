// Light or dark (headless Chromium, as tests/browser.mjs): the system's by
// default, the activity bar's button switches the page and the editor, kept after
// a reload.
//   node tests/theme.mjs
import { launch } from "./launch.mjs";

const url = process.env.ROCQ_WEB_URL ?? "http://localhost:5173/";
let failed = 0;
const check = (ok, what) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failed++;
};

const browser = await launch();
const page = await browser.newPage({ colorScheme: "dark" });
await page.addInitScript(() => {
  if (sessionStorage.getItem("started")) return;
  sessionStorage.setItem("started", "1");
  localStorage.clear();
});
page.on("pageerror", (e) => console.log(`[pageerror] ${e.message}`));
const colors = () =>
  page.evaluate(() => [
    document.documentElement.dataset.theme,
    getComputedStyle(document.documentElement).backgroundColor,
    getComputedStyle(document.querySelector(".cm-editor")).backgroundColor,
  ]);
await page.goto(url);
await page.waitForSelector(".cm-editor");
const dark = await colors();
check(dark[0] === "dark", `the system's dark by default: ${dark}`);
await page.locator('.activity button[aria-label="Light mode"]').click();
const light = await colors();
check(light[0] === "light" && light[1] !== dark[1] && light[2] !== dark[2], `the button: light, the editor too: ${light}`);
await page.reload();
await page.waitForSelector(".cm-editor");
check((await colors())[0] === "light", "kept after a reload");
await page.locator('.activity button[aria-label="Dark mode"]').click();
check((await colors()).join() === dark.join(), "and back to dark");
await browser.close();
console.log(`${failed} failed`);
process.exit(failed ? 1 : 0);
