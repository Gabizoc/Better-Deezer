// New versions (src/features/updates.js): the card, its button for each way of
// installing Better Deezer, and Settings › About. GitHub is faked.
//   npm run build && node test/updates.mjs
import { createRequire } from "node:module";
import { readFileSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const { chromium } = createRequire(import.meta.url)("playwright");
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = process.env.BD_SHOTS || join(root, "test/.out");
mkdirSync(out, { recursive: true });
const read = (p) => readFileSync(join(root, p), "utf8");
const fixture = read("test/fixture.html");
const version = JSON.parse(read("package.json")).version;

let failed = 0;
const check = (name, ok, detail = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail && !ok ? `  (${detail})` : ""}`);
};

const browser = await chromium.launch();
const files = ["SHA256SUMS.txt", "better-deezer.user.js", "better-deezer-windows.zip"].map((name) => ({ name }));
const HOST = "window.__betterDeezerHost = { update() { (window.__asked = (window.__asked || 0) + 1); } };";

/** A page with Better Deezer started, and a fake GitHub. `before`: script run before it. */
async function open({ before = "", target = "desktop", release = { tag_name: "v99.0.0", assets: files }, status = 200, settings = {} } = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "fr-FR" });
  const calls = [];
  await context.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith("https://www.deezer.com/fr/")) return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: fixture });
    if (url.startsWith("https://api.github.com/")) {
      calls.push(route.request());
      return route.fulfill({ status, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(release) });
    }
    return route.abort();
  });
  const page = await context.newPage();
  await page.clock.install();
  const stored = { welcome: true, "drop:intro": true, badge: false, ...settings };
  await page.addInitScript((s) => {
    for (const [k, v] of Object.entries(s)) if (localStorage.getItem(`bd:${k}`) === null) localStorage.setItem(`bd:${k}`, JSON.stringify(v));
  }, stored);
  if (before) await page.addInitScript({ content: before });
  await page.addInitScript({ content: read(target === "extension" ? "dist/extension/better-deezer.js" : "dist/better-deezer.user.js") });
  if (target === "extension") await page.addInitScript((css) => document.addEventListener("DOMContentLoaded", () => document.head.append(Object.assign(document.createElement("style"), { textContent: css }))), read("dist/extension/better-deezer.css"));
  const start = async () => {
    await page.goto("https://www.deezer.com/fr/");
    await page.waitForFunction(() => document.documentElement.dataset.bd === "on");
    await page.clock.runFor(5500);
    await page.waitForTimeout(300);
  };
  await start();
  const card = page.locator("#bd-update");
  return { page, card, calls, start, close: () => context.close(), has: async () => (await card.count()) === 1 };
}

// ---------- Windows app ----------
{
  const t = await open({ before: HOST });
  check("a newer release shows the card", await t.has());
  check("the card names both versions", /99\.0\.0/.test(await t.card.innerText()) && (await t.card.innerText()).includes(version));
  const headers = t.calls[0]?.headers() || {};
  check("one plain request to GitHub, without cookie or version", t.calls.length === 1 && !headers.cookie && !JSON.stringify(headers).includes(version));
  await t.page.screenshot({ path: join(out, "update-app-dark.png") });
  await t.page.evaluate(() => window.__betterDeezer.theme("light"));
  await t.page.clock.runFor(1000);
  await t.page.waitForTimeout(600);
  await t.page.screenshot({ path: join(out, "update-app-light.png") });
  const box = await t.card.boundingBox();
  check("the card is inside the window", box.x >= 0 && box.x + box.width <= 1440 && box.y >= 0 && box.y + box.height <= 900, JSON.stringify(box));

  const update = t.card.locator("button", { hasText: "Mettre à jour" });
  await update.click();
  check("Update asks the app once and locks the buttons", (await t.page.evaluate(() => window.__asked)) === 1 && (await t.card.locator("button:disabled").count()) === 2);
  await t.page.evaluate(() => window.dispatchEvent(new CustomEvent("better-deezer-update", { detail: 1 })));
  await t.page.waitForTimeout(100);
  check("a failed update gives the command", (await t.card.locator("code").innerText()) === "better-deezer update" && (await t.card.locator("button:disabled").count()) === 0);
  await t.page.screenshot({ path: join(out, "update-failed-light.png") });

  await t.card.locator("button", { hasText: "Plus tard" }).click();
  await t.page.clock.runFor(300);
  check("Later closes the card", !(await t.has()));
  await t.start();
  check("Later lasts across reloads, and no second request the same day", !(await t.has()) && t.calls.length === 1);
  await t.page.clock.fastForward(8 * 86400000);
  await t.page.waitForTimeout(300);
  await t.page.clock.runFor(100);
  check("the card is back a week later", await t.has());
  await t.close();
}
{
  const t = await open({ before: HOST });
  await t.card.locator("button", { hasText: "Mettre à jour" }).click();
  const reloaded = t.page.waitForEvent("load");
  await t.page.evaluate(() => window.dispatchEvent(new CustomEvent("better-deezer-update", { detail: 0 })));
  await reloaded;
  check("a finished update reloads the page", true);
  await t.close();
}
{
  const t = await open({ before: HOST });
  await t.card.locator("button", { hasText: "Mettre à jour" }).click();
  await t.page.clock.fastForward(6 * 60000);
  await t.page.waitForTimeout(100);
  check("an update that never answers ends with the command", (await t.card.locator("code").count()) === 1);
  await t.close();
}

// ---------- The other ways to install ----------
{
  const t = await open({ before: 'Object.defineProperty(navigator, "userAgent", { get: () => "Mozilla/5.0 Electron/33.0.0" });' });
  check("app without the new hook: the command, no Update button", (await t.card.locator("code").count()) === 1 && (await t.card.locator("button").count()) === 2);
  await t.page.screenshot({ path: join(out, "update-command-dark.png") });
  await t.close();
}
{
  const t = await open({ before: "window.GM_info = {};" });
  check("userscript: links to the new file", (await t.card.locator("a.bd-btn").getAttribute("href")) === "https://github.com/Gabizoc/Better-Deezer/releases/download/v99.0.0/better-deezer.user.js");
  await t.close();
}
{
  const t = await open({ target: "extension", before: "window.chrome = { runtime: { getManifest: () => ({}), getURL: (p) => p } };" });
  check("extension loaded by hand: links to the zip", (await t.card.locator("a.bd-btn").getAttribute("href"))?.endsWith("/v99.0.0/better-deezer-extension.zip"));
  await t.close();
}
{
  const t = await open({ target: "extension", before: 'window.chrome = { runtime: { getManifest: () => ({ update_url: "https://clients2.google.com/service/update2/crx" }), getURL: (p) => p } };' });
  await t.page.evaluate(() => window.__betterDeezer.settings());
  await t.page.locator('#bd-settings [data-tab="about"]').click();
  check("Chrome Web Store: no card, no request, no switch", !(await t.has()) && t.calls.length === 0 && (await t.page.locator("#bd-settings .bd-settings-body .bd-switch").count()) === 0);
  await t.close();
}

// ---------- Nothing to say ----------
for (const [name, options] of [
  ["same version", { release: { tag_name: `v${version}`, assets: files } }],
  ["older version", { release: { tag_name: "v1.0.0", assets: files } }],
  ["release still uploading", { release: { tag_name: "v99.0.0", assets: [] } }],
  ["Windows zip not uploaded yet", { release: { tag_name: "v99.0.0", assets: files.slice(0, 2) } }],
  ["odd tag", { release: { tag_name: 'v99"><img src=x>', assets: files } }],
  ["GitHub down", { status: 500 }]
]) {
  const t = await open({ before: HOST, ...options });
  check(`${name}: no card`, !(await t.has()) && t.calls.length === 1);
  await t.close();
}
{
  const t = await open({ before: HOST, settings: { "feature:updates": false } });
  check("turned off: no card, no request", !(await t.has()) && t.calls.length === 0);
  await t.close();
}

// ---------- Settings › About ----------
{
  const t = await open({ before: HOST, release: { tag_name: `v${version}`, assets: files } });
  await t.page.evaluate(() => window.__betterDeezer.settings());
  await t.page.locator('#bd-settings [data-tab="about"]').click();
  const body = t.page.locator("#bd-settings .bd-settings-body");
  check("About says it is up to date", /À jour\. Vérifié le/.test(await body.innerText()), await body.innerText());
  await body.locator("button", { hasText: "Vérifier" }).click();
  await t.page.waitForTimeout(200);
  check("Check now asks again", t.calls.length === 2);
  await t.page.screenshot({ path: join(out, "update-about-dark.png") });
  await t.close();
}

await browser.close();
console.log(failed ? `\n${failed} failed` : "\nAll update checks passed");
process.exit(failed ? 1 : 0);
