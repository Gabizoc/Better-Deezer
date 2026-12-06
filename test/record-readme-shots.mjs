// Takes the README screenshots on the real deezer.com, logged out, with the
// current build injected: docs/screenshots/<lang>/*.png.
//
//   npm run build && node test/record-readme-shots.mjs [en|fr ...]
//
// The listening log is seeded from test/fixtures/reco/log.json (real artists,
// no account), shifted to end now, so the home sections and mixes have
// something to work from. Nothing is played and nothing is written to Deezer.
// Needs network access to www.deezer.com and api.deezer.com.
import { createRequire } from "node:module";
import { readFileSync, mkdirSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const payload = readFileSync(join(root, "dist/better-deezer.user.js"), "utf8");
const log = JSON.parse(readFileSync(join(root, "test/fixtures/reco/log.json"), "utf8"));
const langs = process.argv.slice(2).length ? process.argv.slice(2) : ["en", "fr"];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch({
  args: process.env.HTTPS_PROXY ? [`--proxy-server=${process.env.HTTPS_PROXY}`] : []
});

async function session(lang, theme) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, locale: lang === "fr" ? "fr-FR" : "en-GB", colorScheme: theme, ignoreHTTPSErrors: true });
  // Settings first, before anything of ours runs.
  await ctx.addInitScript(
    ({ lang, theme }) => {
      if (location.hostname !== "www.deezer.com") return;
      const set = (k, v) => localStorage.setItem(`bd:${k}`, JSON.stringify(v));
      set("welcome", true);
      set("badge", false);
      set("lang", lang);
      set("theme", theme);
    },
    { lang, theme }
  );
  // Seed the log on a page without Better Deezer, so its first read finds it.
  const seed = await ctx.newPage();
  await seed.goto(`https://www.deezer.com/${lang}/`, { waitUntil: "domcontentloaded" });
  await seed.evaluate(async (records) => {
    const end = records.reduce((m, r) => Math.max(m, r.startedAt), 0);
    const shift = Date.now() - 3600e3 - end;
    await new Promise((resolve, reject) => {
      const req = indexedDB.open("better-deezer-reco", 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        db.createObjectStore("log", { autoIncrement: true });
        db.createObjectStore("cache", { keyPath: "key" });
        db.createObjectStore("kv");
      };
      req.onsuccess = () => {
        const tx = req.result.transaction("log", "readwrite");
        for (const r of records) tx.objectStore("log").add({ ...r, startedAt: r.startedAt + shift });
        tx.oncomplete = () => (req.result.close(), resolve());
        tx.onerror = () => reject(tx.error);
      };
      req.onerror = () => reject(req.error);
    });
  }, log);
  await seed.close();
  await ctx.addInitScript(payload);
  const page = await ctx.newPage();
  return { ctx, page };
}

async function dismissCookies(page) {
  for (const sel of ["#gdpr-btn-accept-all", "#gdpr-btn-refuse-all", 'button:has-text("Accept")', 'button:has-text("Accepter")']) {
    const b = page.locator(sel).first();
    if (await b.isVisible().catch(() => false)) return b.click().catch(() => {});
  }
}

async function open(page, url) {
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => window.__betterDeezer?.reco, null, { timeout: 45000 });
  await sleep(2500);
  await dismissCookies(page);
  await sleep(2500);
}

/** Opens a mix as a page, the way Back / Forward do: through its history entry. */
async function mixPage(page, mix) {
  await page.evaluate((mix) => {
    history.pushState({ bdMix: mix }, "", location.href);
    history.pushState({}, "", location.href);
    history.back();
  }, mix);
  await page.waitForSelector('#bd-mixpage [data-bd-role="track-row"]', { timeout: 60000 });
  await page.waitForFunction(() => [...document.querySelectorAll("#bd-mixpage img")].slice(0, 12).every((i) => i.complete), null, { timeout: 15000 }).catch(() => {});
  await sleep(2500);
}

async function shot(page, lang, name, opts = {}) {
  const dir = join(root, "docs/screenshots", lang);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${name}.png`);
  const { skipMouse, ...rest } = opts;
  if (!skipMouse) await page.mouse.move(1430, 890);
  await sleep(400);
  await page.screenshot({ path: file, ...rest });
  console.log(`  ${lang}/${name}.png  ${Math.round(statSync(file).size / 1024)} KB`);
}

const ARTIST = { id: "27", name: "Daft Punk" };
const mix = { kind: "artist", seed: ARTIST, label: ARTIST.name };

for (const lang of langs) {
  console.log(lang);
  for (const theme of ["dark", "light"]) {
    const { ctx, page } = await session(lang, theme);
    await open(page, `https://www.deezer.com/${lang}/artist/${ARTIST.id}`);
    if (theme === "dark") {
      // The artist page: the Mix button next to Deezer's, and a track menu.
      await page.waitForSelector(".bd-mix-artist-btn", { timeout: 20000 }).catch(() => console.log("  (no artist button)"));
      await shot(page, lang, "artist-mix");
    }
    await mixPage(page, mix);
    await shot(page, lang, `mixpage-${theme}`);
    if (theme === "dark") {
      const row = page.locator('#bd-mixpage [data-bd-role="track-row"]').nth(1);
      await row.hover();
      await row.locator("button").last().click();
      await page.waitForSelector("#bd-mp-menu", { state: "visible", timeout: 5000 }).catch(() => console.log("  (no row menu)"));
      await sleep(800);
      await shot(page, lang, "mixpage-menu", { skipMouse: true });
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
      await sleep(800);
      // Settings › Recommendations.
      await page.evaluate(() => localStorage.setItem("bd:settings:tab", JSON.stringify("reco")));
      await page.keyboard.press("Control+Comma");
      await sleep(2000);
      await shot(page, lang, "settings-reco");
    }
    await ctx.close();
  }
}
await browser.close();
