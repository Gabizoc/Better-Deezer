// Records the computed styles of Deezer's native playlist page, as skinned by
// Better Deezer, into test/fixtures/native-playlist.json. The smoke test compares
// the mix page (reco-page.js) against these numbers, so "looks like the native
// page" is checked, not eyeballed.
//
//   npm run build && node test/record-native-metrics.mjs
//
// Needs network access to www.deezer.com (logged out is enough: a public
// editorial playlist). Run it again when Deezer or the skin changes the page.
import { createRequire } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const payload = readFileSync(join(root, "dist/better-deezer.user.js"), "utf8");
const URL_ = "https://www.deezer.com/fr/playlist/908622995";

/** Runs in the page: the metrics of the native page, normalized (sizes, not positions). */
function measure() {
  const cs = (el) => getComputedStyle(el);
  const rect = (el) => el.getBoundingClientRect();
  const q = (s, r = document) => r.querySelector(s);
  const px = (v) => Math.round(parseFloat(v) * 100) / 100;
  const font = (el) => ({ size: px(cs(el).fontSize), weight: cs(el).fontWeight, line: px(cs(el).lineHeight), color: cs(el).color });
  const head = q('[data-bd="page-header"]');
  const holder = head.parentElement;
  const cover = q('[data-bd-role="page-cover"]');
  const title = q('[data-bd-role="page-title"]');
  const sub = q('[data-testid="masthead-subtitle"]');
  const meta = sub.nextElementSibling;
  const tb = q('[data-testid="toolbar"]');
  const play = q('[data-testid="playlist-play_small-button"]');
  const tool = q('[data-testid="toolbar"] button[aria-haspopup="dialog"]');
  const search = q('input[role="searchbox"]');
  const grid = q('[data-bd-role="track-grid"]');
  const hdr = q('[role="rowgroup"]', grid);
  const row = q('[data-bd-role="track-row"][aria-rowindex="2"]');
  const g = rect(grid);
  const content = g.width - px(cs(row.firstElementChild).paddingLeft) - px(cs(row.firstElementChild).paddingRight);
  const cols = [...hdr.querySelectorAll('[role="columnheader"]')].map((c) => ({ label: c.textContent.trim() || "", x: px(rect(c).left - g.left), w: px(rect(c).width), ml: px(cs(c).marginLeft) }));
  const thumb = q('[data-testid="cover"]', row);
  const heart = q('button[aria-label*="Coups de cœur"]', row);
  const check = q('[data-testid="select_button"]', row);
  return {
    viewport: innerWidth,
    header: { radius: px(cs(head).borderTopLeftRadius), padding: [cs(head).paddingTop, cs(head).paddingRight, cs(head).paddingBottom, cs(head).paddingLeft].map(px), gap: px(cs(head).gap), align: cs(head).alignItems, holderPadding: [px(cs(holder).paddingLeft), px(cs(holder).paddingRight)], holderMarginTop: px(cs(holder).marginTop) },
    cover: { w: px(rect(cover).width), radius: px(cs(cover).borderTopLeftRadius), shadow: cs(cover).boxShadow },
    title: { ...font(title), letter: px(cs(title).letterSpacing), family: cs(title).fontFamily, mt: px(cs(title).marginTop), mb: px(cs(title).marginBottom) },
    subtitle: { ...font(sub), gap: px(cs(sub).gap), link: font(q("a", sub.querySelector("span") || sub)) },
    meta: { mt: px(cs(meta).marginTop), item: font(q("p", meta)), sep: getComputedStyle(meta.children[1], "::before").content, sepMargin: getComputedStyle(meta.children[1], "::before").margin },
    toolbar: { mt: px(cs(tb.parentElement).marginTop), mb: px(cs(tb.parentElement).marginBottom), h: px(rect(tb).height), gap: px(cs(tb).gap) },
    play: { w: px(rect(play).width), radius: px(cs(play).borderTopLeftRadius), bg: cs(play).backgroundColor, icon: px(rect(q("svg", play)).width) },
    tool: { w: px(rect(tool).width), radius: px(cs(tool).borderTopLeftRadius), bg: cs(tool).backgroundColor, color: cs(tool).color, icon: px(rect(q("svg", tool)).width) },
    search: { w: px(rect(search).width), h: px(rect(search).height), padLeft: px(cs(search).paddingLeft), size: px(cs(search).fontSize), weight: cs(search).fontWeight, bg: cs(search).backgroundColor, radius: px(cs(search).borderTopLeftRadius), icon: px(rect(q("svg", search.closest('[data-group="true"]'))).width), iconX: px(rect(q("svg", search.closest('[data-group="true"]'))).left - rect(search).left) },
    headRow: { h: px(rect(hdr).height), padding: px(cs(hdr).paddingLeft), border: `${cs(hdr).borderBottomWidth} ${cs(hdr).borderBottomStyle} ${cs(hdr).borderBottomColor}`, label: font(q("button", hdr)) },
    columns: { content: px(content), list: cols },
    row: { h: px(rect(row).height), radius: px(cs(row).borderTopLeftRadius), padX: px(cs(row.firstElementChild).paddingLeft), title: font(q('[data-testid="title"]', row)), artist: font(q('[data-testid="artist"]', row)), duration: font(q('[data-testid="duration"]', row)) },
    thumb: { w: px(rect(thumb).width), radius: px(cs(thumb).borderTopLeftRadius) },
    heart: { w: px(rect(heart).width), icon: px(rect(q("svg", heart)).width), opacity: cs(heart).opacity },
    check: { w: px(rect(check).width), radius: px(cs(q("span", check)).borderTopLeftRadius), border: cs(q("span", check)).borderTopWidth, opacity: cs(check).opacity }
  };
}

function measureHover() {
  const row = document.querySelector('[data-bd-role="track-row"][aria-rowindex="3"]');
  const btn = row.querySelector('[data-testid="cover"]').nextElementSibling.querySelector("button");
  const r = btn.getBoundingClientRect();
  return { rowBg: getComputedStyle(row).backgroundColor, thumbPlay: { w: Math.round(r.width), bg: getComputedStyle(btn).backgroundColor, radius: parseFloat(getComputedStyle(btn).borderTopLeftRadius) }, heartOpacity: getComputedStyle(row.querySelector('button[aria-label*="Coups de cœur"]')).opacity };
}

function measureMenu() {
  const m = [...document.querySelectorAll('[data-testid="context-menu-content"]')].find((x) => x.offsetHeight > 20);
  const cs = getComputedStyle(m);
  const items = [...m.querySelectorAll("button, a")].filter((b) => b.offsetHeight && b.querySelector("svg") && !b.closest(".bd-mix-menu"));
  const it = items[0];
  const ic = it.querySelector("svg");
  const sep = [...m.querySelectorAll('hr, [role="separator"]')].find((s) => !s.closest(".bd-mix-menu"));
  return {
    w: Math.round(m.getBoundingClientRect().width), padding: parseFloat(cs.paddingTop), radius: parseFloat(cs.borderTopLeftRadius), bg: cs.backgroundColor, border: `${cs.borderTopWidth} ${cs.borderTopColor}`, shadow: cs.boxShadow,
    item: { h: Math.round(it.getBoundingClientRect().height), padLeft: parseFloat(getComputedStyle(it).paddingLeft), size: parseFloat(getComputedStyle(it).fontSize), weight: getComputedStyle(it).fontWeight, gap: parseFloat(getComputedStyle(it).gap), radius: parseFloat(getComputedStyle(it).borderTopLeftRadius), color: getComputedStyle(it).color, icon: Math.round(ic.getBoundingClientRect().width) },
    sep: sep ? { h: Math.round(sep.getBoundingClientRect().height), margin: getComputedStyle(sep).marginTop, color: getComputedStyle(sep).backgroundColor !== "rgba(0, 0, 0, 0)" ? getComputedStyle(sep).backgroundColor : getComputedStyle(sep).borderTopColor } : null,
    labels: items.map((b) => b.textContent.trim())
  };
}

function measurePlaying() {
  const r = document.querySelector('[data-bd-role="track-row"][data-bd-playing="true"]');
  return r ? { bg: getComputedStyle(r).backgroundColor, title: getComputedStyle(r.querySelector('[data-testid="title"]')).color, artist: getComputedStyle(r.querySelector('[data-testid="artist"]')).color, thumbPlay: getComputedStyle(r.querySelector('[data-testid="cover"]').nextElementSibling).opacity } : null;
}

const browser = await chromium.launch({ proxy: process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY } : undefined });
const out = { url: URL_, recorded: new Date().toISOString().slice(0, 10) };
for (const theme of ["dark", "light"]) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript({ content: payload });
  const page = await ctx.newPage();
  await page.goto(URL_, { waitUntil: "load", timeout: 60000 });
  await page.waitForSelector('[data-bd-role="track-row"][aria-rowindex="3"]', { timeout: 30000 });
  await page.waitForTimeout(3000);
  await page.locator("#gdpr-btn-accept-all").click({ timeout: 3000 }).catch(() => {});
  await page.locator("#bd-welcome button", { hasText: /Plus tard|Later/ }).click({ timeout: 3000 }).catch(() => {}); // our welcome card
  await page.evaluate((t) => __betterDeezer.theme(t), theme);
  await page.mouse.move(5, 5);
  await page.waitForTimeout(800);
  const m = await page.evaluate(measure);
  m.playing = await page.evaluate(measurePlaying);
  // A small capture for the smoke test's side-by-side (test/.out/mixpage-vs-native-*.png).
  await page.screenshot({ path: join(root, `test/fixtures/native-playlist-${theme}.jpg`), type: "jpeg", quality: 60 });
  const r3 = page.locator('[data-bd-role="track-row"][aria-rowindex="3"]');
  await r3.hover();
  await page.waitForTimeout(400);
  m.hover = await page.evaluate(measureHover);
  await r3.locator('button[aria-haspopup="dialog"]').click();
  await page.waitForTimeout(1200);
  m.menu = await page.evaluate(measureMenu);
  out[theme] = m;
  await ctx.close();
}
await browser.close();
writeFileSync(join(root, "test/fixtures/native-playlist.json"), `${JSON.stringify(out, null, 1)}\n`);
console.log("recorded test/fixtures/native-playlist.json", JSON.stringify(out.dark).length, "bytes per theme");
