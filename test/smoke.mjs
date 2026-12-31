// Smoke test: load dist/better-deezer.user.js into Chromium on test/fixture.html,
// served at https://www.deezer.com/fr/ so the payload's host guard passes.
//   npm run build && npm test
// Uses the Playwright found on the machine (not a project dependency: the build stays dependency-free).
// Screenshots go to test/.out/ (git-ignored).
import { createRequire } from "node:module";
import { readFileSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
let chromium;
try {
  ({ chromium } = require("playwright"));
} catch {
  console.error("Playwright not found. Install it globally (npm i -g playwright) to run the smoke test.");
  process.exit(2);
}

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = process.env.BD_SHOTS || join(root, "test/.out");
mkdirSync(out, { recursive: true });
const fixture = readFileSync(join(root, "test/fixture.html"), "utf8");
const payload = readFileSync(join(root, "dist/better-deezer.user.js"), "utf8");

const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok: Boolean(ok) });
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? `  (${detail})` : ""}`);
};

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
await context.route("https://www.deezer.com/**", (route) =>
  route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: fixture })
);
// Same path as the desktop launcher: injected at document start, before the DOM exists.
await context.addInitScript({ content: payload });

let googleFontRequests = 0;
await context.route(/fonts\.(googleapis|gstatic)\.com/, (route) => {
  googleFontRequests++;
  route.abort();
});
// Community theme registry (raw.githubusercontent.com): serve the repository's own index.
const registry = readFileSync(join(root, "themes/index.json"), "utf8");
await context.route("https://raw.githubusercontent.com/**", (route) =>
  route.fulfill({ status: 200, contentType: "application/json", body: registry, headers: { "access-control-allow-origin": "*" } })
);
// LRCLIB (lyrics): a fixed synced answer for the fixture's track.
await context.route("https://lrclib.net/**", (route) =>
  route.fulfill({
    status: 200,
    contentType: "application/json",
    headers: { "access-control-allow-origin": "*" },
    body: JSON.stringify({ trackName: "One More Time", artistName: "Daft Punk", duration: 320, instrumental: false, syncedLyrics: "[00:00.50] One more time\n[01:05.00] We're gonna celebrate\n[01:10.00] Oh yeah, all right\n[01:15.00] Don't stop the dancing\n[01:20.00] \n[02:00.00] One more time" })
  })
);
// Deezer's own lyrics (auth.deezer.com token + pipe.deezer.com GraphQL). `deezerLyrics`
// is null until the word-by-word test sets it, so the first runs fall back to LRCLIB.
let deezerLyrics = null;
const cors = { "access-control-allow-origin": "https://www.deezer.com", "access-control-allow-credentials": "true", "access-control-allow-headers": "authorization, content-type, accept", "access-control-allow-methods": "POST, OPTIONS" };
await context.route("https://auth.deezer.com/**", (route) =>
  route.request().method() === "OPTIONS" ? route.fulfill({ status: 204, headers: cors }) : route.fulfill({ status: 200, contentType: "application/json", headers: cors, body: JSON.stringify({ jwt: "test-jwt" }) })
);
await context.route("https://pipe.deezer.com/**", (route) => {
  if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
  const auth = route.request().headers().authorization;
  return route.fulfill({ status: 200, contentType: "application/json", headers: cors, body: JSON.stringify({ data: { track: { id: "3135556", lyrics: auth === "Bearer test-jwt" ? deezerLyrics : null } } }) });
});
// api.deezer.com (recommendations): recorded answers (test/fixtures/reco/deezer.json);
// unknown URLs get Deezer's "no data" error. MetaBrainz hosts are counted: they must stay at 0.
const recoFixtures = JSON.parse(readFileSync(join(root, "test/fixtures/reco/deezer.json"), "utf8"));
const recoLog = JSON.parse(readFileSync(join(root, "test/fixtures/reco/log.json"), "utf8"));
const deezerApiCalls = [];
let rowSearch = false; // the scheduled drop's track menu: Deezer's search finds the row's track
await context.route("https://api.deezer.com/**", (route) => {
  const url = route.request().url();
  deezerApiCalls.push(url);
  // Artist photos: one color per artist, readable from deezer.com like Deezer's CDN (CORS).
  if (/\/image(\?|$)/.test(url)) {
    const id = Number((url.match(/artist\/(\d+)/) || [])[1] || 0);
    const colors = ["#c0392b", "#2e86c1", "#28b463", "#d4ac0d", "#8e44ad", "#e67e22", "#16a085"];
    return route.fulfill({ status: 200, contentType: "image/svg+xml", headers: { "access-control-allow-origin": "https://www.deezer.com" }, body: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4"><rect width="4" height="4" fill="${colors[id % colors.length]}"/></svg>` });
  }
  // Playlist sort: the duration of the fixture's playlist cards (8801-8804), one track each.
  const sortPl = url.match(/\/playlist\/(880\d)\?limit=1$/);
  if (sortPl) return route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "https://www.deezer.com" }, body: JSON.stringify({ id: Number(sortPl[1]), duration: { 8801: 3600, 8802: 600, 8803: 9000, 8804: 1200 }[sortPl[1]], creation_date: "2024-01-01 00:00:00", mod_date: "2026-01-01 00:00:00" }) });
  // The logged-in test user's playlists (one of theirs, one they only follow).
  if (/\/user\/4242\/playlists/.test(url)) return route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "https://www.deezer.com" }, body: JSON.stringify({ data: [{ id: 9001, title: "Ma playlist", creator: { id: 4242 } }, { id: 9002, title: "Suivie", creator: { id: 7 } }] }) });
  if (rowSearch && /\/search\?q=.*Digital/.test(url)) return route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "https://www.deezer.com" }, body: JSON.stringify({ data: [{ id: 3135557, title: "Digital Love", duration: 301, artist: { id: 27, name: "Daft Punk" } }] }) });
  const body = url in recoFixtures ? recoFixtures[url] : { error: { type: "DataException", message: "no data", code: 800 } };
  route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "https://www.deezer.com" }, body: JSON.stringify(body) });
});
// gw-light.php (Deezer's page API): logged-out getUserData and a synthetic track mix. Every method asked is recorded, to check the allowlist.
const gwCalls = [];
// A logged-in user for the favorites import test (0 = logged out); favorite_song.getList can be slowed down.
const gw = { user: 0, favDelay: 0, failWrites: false };
await context.route("https://www.deezer.com/ajax/gw-light.php**", async (route) => {
  const method = new URL(route.request().url()).searchParams.get("method");
  gwCalls.push(method);
  if (method === "favorite_song.getList" && gw.favDelay) await new Promise((r) => setTimeout(r, gw.favDelay));
  if (gw.failWrites && /addFavorites|removeFavorites|addSongs/.test(method)) return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ error: { DATA_ERROR: "test failure" }, results: {} }) });
  const favs = recoLog.filter((r, i, all) => all.findIndex((x) => x.trackId === r.trackId) === i).slice(0, 40);
  const results =
    method === "deezer.getUserData"
      ? { USER: { USER_ID: gw.user }, checkForm: "test-check-form" }
      : method === "favorite_song.getList"
        ? { data: favs.map((r, i) => ({ SNG_ID: r.trackId, SNG_TITLE: r.title, ART_ID: r.artistId, ART_NAME: r.artist, ALB_ID: r.albumId, DURATION: String(r.duration), RANK_SNG: String(r.rank), EXPLICIT_LYRICS: r.explicit ? "1" : "0", DATE_ADD: i % 2 ? Math.floor(r.startedAt / 1000) : new Date(r.startedAt).toISOString().replace("T", " ").slice(0, 19) })), total: favs.length }
      : method === "song.getFavoriteIds"
        ? { data: favs.slice(0, 10).map((r) => ({ SNG_ID: r.trackId })), total: 10 }
      : method === "song.addFavorites" || method === "song.removeFavorites"
        ? true
      : method === "song.getSearchTrackMix"
        ? { data: Array.from({ length: 20 }, (_, i) => ({ SNG_ID: String(880001 + i), SNG_TITLE: `Neighbour song ${i}`, ART_ID: String(77001 + (i % 10)), ART_NAME: `Neighbour ${i % 10}`, DURATION: "200", RANK_SNG: "500000", EXPLICIT_LYRICS: "0" })) }
        : {};
  route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ error: [], results }) });
});
const metabrainzCalls = [];
await context.route(/(musicbrainz\.org|listenbrainz\.org)/, (route) => {
  metabrainzCalls.push(route.request().url());
  route.abort();
});
// api.github.com (new version check, test/updates.mjs): nothing newer here.
await context.route("https://api.github.com/**", (route) =>
  route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ tag_name: "v0.0.1", assets: [{ name: "SHA256SUMS.txt" }, { name: "better-deezer.user.js" }, { name: "better-deezer-windows.zip" }] }) })
);
const page = await context.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));

const open = async (setup) => {
  await page.goto("https://www.deezer.com/fr/");
  if (setup) {
    await page.evaluate(setup);
    await page.reload();
  }
  await page.waitForFunction(() => window.__betterDeezer && document.documentElement.dataset.bd === "on");
  await page.waitForTimeout(150);
};
const $eval = (fn, arg) => page.evaluate(fn, arg);
const shot = (name) => page.screenshot({ path: join(out, `${name}.png`) });

// ---------- Boot ----------
await open(() => localStorage.clear());
await page.waitForSelector("#bd-welcome", { timeout: 4000 }).catch(() => {});
check("first run shows the welcome card", await $eval(() => !!document.getElementById("bd-welcome")));
await shot("welcome");
const primary = page.locator("#bd-welcome .bd-btn").last();
await primary.hover();
await page.waitForTimeout(200);
check("welcome primary button keeps a light background on hover", (await primary.evaluate((b) => getComputedStyle(b).backgroundColor)) !== "rgb(28, 26, 31)" && !(await $eval(() => document.getElementById("bd-welcome").hasAttribute("data-bd"))), await primary.evaluate((b) => getComputedStyle(b).backgroundColor));
await page.locator("#bd-welcome button", { hasText: "Plus tard" }).click();
await page.waitForTimeout(300);
await $eval(() => localStorage.setItem("bd:drop:intro", "true")); // its card is checked with the scheduled drop
check("welcome card is shown only once", await (async () => { await page.reload(); await page.waitForTimeout(2200); return $eval(() => !document.getElementById("bd-welcome")); })());
check("boots once (no double injection)", (await $eval(() => document.querySelectorAll("#bd-style").length)) === 1);
const health = await $eval(() => window.__betterDeezer.health());
const visibleAnchors = ["topbar", "page", "searchField", "searchContainer", "volumeButton", "rail", "dock", "playButton", "progressInput", "likeButton"];
const missing = visibleAnchors.filter((k) => !health[k]);
check("anchors resolve on the fixture", missing.length === 0, missing.join(", "));

// ---------- 1. Themes ----------
check("dark theme by default", (await $eval(() => document.documentElement.dataset.bdTheme)) === "dark");
const tempoBg = () => $eval(() => getComputedStyle(document.body).getPropertyValue("--tempo-colors-background-neutral-primary-default").trim());
const bodyBg = () => $eval(() => getComputedStyle(document.body).backgroundColor);
check("Tempo tokens bridged to --bd-* (dark)", (await bodyBg()) === "rgb(11, 10, 12)", await bodyBg());
await shot("1-dark");
await $eval(() => window.__betterDeezer.theme("light"));
check("light theme applies live", (await bodyBg()) === "rgb(245, 243, 240)", await bodyBg());
await shot("1-light");
await page.emulateMedia({ colorScheme: "dark" });
await $eval(() => window.__betterDeezer.theme("system"));
check("system follows prefers-color-scheme: dark", (await $eval(() => document.documentElement.dataset.bdTheme)) === "dark");
await page.emulateMedia({ colorScheme: "light" });
await page.waitForTimeout(50);
check("system follows prefers-color-scheme: light", (await $eval(() => document.documentElement.dataset.bdTheme)) === "light");
await $eval(() => window.__betterDeezer.theme("dark"));
void tempoBg;

// ---- more checks are appended per feature below ----
// ---------- 2. Volume ----------
const vol = () => $eval(() => ({ volume: __fake.volume, mutes: __fake.mutes, open: document.querySelector(".bd-volume")?.dataset.open }));
check("volume slider inserted before Deezer's button", await $eval(() => document.querySelector(".bd-volume")?.nextElementSibling?.dataset.testid?.startsWith("volume_button")));
await page.click('[data-testid^="volume_button"]');
let v = await vol();
check("click on icon opens the slider (no native mute)", v.open === "true" && v.mutes === 0, JSON.stringify(v));
check("accent ring on the icon", (await $eval(() => getComputedStyle(document.querySelector('[data-testid^="volume_button"]')).boxShadow)).includes("inset"));
await page.waitForTimeout(300);
await shot("2-volume-open");
const box = await page.locator('[data-testid^="volume_button"]').boundingBox();
await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
await page.mouse.wheel(0, -100);
await page.waitForTimeout(400);
v = await vol();
check("wheel up on the icon raises Deezer's volume", Math.abs(v.volume - 0.55) < 0.011, JSON.stringify(v));
const sbox = await page.locator(".bd-volume input").boundingBox();
await page.mouse.move(sbox.x + sbox.width / 2, sbox.y + sbox.height / 2);
await page.mouse.wheel(0, 100);
await page.mouse.wheel(0, 100);
await page.waitForTimeout(400);
v = await vol();
check("wheel down on the slider lowers it", Math.abs(v.volume - 0.45) < 0.011, JSON.stringify(v));
await page.mouse.click(sbox.x + sbox.width * 0.9, sbox.y + sbox.height / 2);
await page.waitForTimeout(400);
v = await vol();
check("dragging/clicking the slider sets the volume", v.volume > 0.8, JSON.stringify(v));
check("Deezer's hover popup is hidden", await $eval(() => { const m = document.querySelector('[data-testid="volume_menu"]'); return !m || getComputedStyle(m.closest('[data-bd="volume-native"]') || m).opacity === "0"; }));
check("bubble shows the percentage while adjusting", (await $eval(() => document.querySelector(".bd-volume-bubble").textContent)).endsWith("%"));
await page.click('[data-testid^="volume_button"]');
check("re-click while open = Deezer's mute", (await vol()).mutes === 1 && (await vol()).open === "true");
await page.click('[data-testid^="volume_button"]');
await page.keyboard.press("Escape");
check("Escape folds it back", (await vol()).open === "false");
await page.click('[data-testid^="volume_button"]', { modifiers: ["Alt"] });
check("Alt+click keeps Deezer's mute", (await vol()).mutes === 3);
await page.click('[data-testid^="volume_button"]', { modifiers: ["Alt"] });

// ---------- 3. Rail ----------
const railBox = () => $eval(() => {
  const r = document.querySelector('[data-bd="rail"]');
  const b = r.getBoundingClientRect();
  const links = [...r.querySelectorAll("a, button")].filter((a) => a.getBoundingClientRect().width).map((a) => { const x = a.getBoundingClientRect(); return x.left + x.width / 2; });
  return { collapsed: r.dataset.bdCollapsed, top: b.top, bottom: b.bottom, cx: b.left + b.width / 2, links, height: b.height };
});
await page.waitForTimeout(400);
let rb = await railBox();
const areaMid = (900 - 80 - 12) / 2;
check("collapsed rail is detected", rb.collapsed === "true");
check("collapsed rail is centered vertically", Math.abs((rb.top + rb.bottom) / 2 - areaMid) < 8 && rb.height < 600, `mid ${((rb.top + rb.bottom) / 2).toFixed(0)} vs ${areaMid}, h ${rb.height.toFixed(0)}`);
check("collapsed rail entries are centered horizontally", rb.links.every((x) => Math.abs(x - rb.cx) < 2), rb.links.map((x) => x.toFixed(0)).join(","));
check("active page marked in the rail", (await $eval(() => document.querySelector('[data-bd="rail"] [data-bd-active="true"]')?.getAttribute("href"))) === "/fr/");
// Desktop app: deezer.com/fr/ routed on the hash (#/fr/...), so every link shares the path /fr/.
await $eval(() => {
  history.replaceState(null, "", "/fr/#/fr/");
  document.querySelectorAll('[data-bd="rail"] a[href^="/fr"]').forEach((a) => a.setAttribute("href", "#" + a.getAttribute("href")));
  document.body.append(document.createElement("i")); // wake the observer
});
await page.waitForTimeout(300);
const hashActive = await $eval(() => [...document.querySelectorAll('[data-bd="rail"] [data-bd-active="true"]')].map((a) => a.getAttribute("href")));
check("hash routing (desktop app): only Home is active in the rail", hashActive.length === 1 && hashActive[0] === "#/fr/", JSON.stringify(hashActive));
await $eval(() => {
  document.querySelectorAll('[data-bd="rail"] a[href^="#/"]').forEach((a) => a.setAttribute("href", a.getAttribute("href").slice(1)));
  history.replaceState(null, "", "/fr/");
  document.body.append(document.createElement("i"));
});
await page.waitForTimeout(300);
// Deezer hides its carousels' scrollbars with `scrollbar-width: none` on a generated class: ours must not override it.
check("Deezer's hidden scrollbars stay hidden", await $eval(() => {
  const st = document.createElement("style");
  st.textContent = ".fake-carousel { scrollbar-width: none; overflow-x: scroll; }";
  const el = document.createElement("div");
  el.className = "fake-carousel";
  document.head.append(st);
  document.body.append(el);
  const ok = getComputedStyle(el).scrollbarWidth === "none";
  el.remove();
  st.remove();
  return ok;
}));
check("no css-xxxx class in our stylesheet", !(await $eval(() => /\.css-[a-z0-9]/i.test(document.getElementById("bd-style").textContent))));
const hoverLink = page.locator('[data-bd="rail"] a[href="/fr/channels/explore/explore-tab"]');
await hoverLink.hover();
await page.waitForTimeout(250);
check("rail hover paints surface-2", (await hoverLink.evaluate((a) => getComputedStyle(a).backgroundColor)) === "rgb(28, 26, 31)");
await shot("3-rail-collapsed");
await $eval(() => __expandSidebar(true));
await page.waitForTimeout(500);
rb = await railBox();
check("expanded rail is centered vertically like the collapsed one", rb.collapsed === "false" && Math.abs((rb.top + rb.bottom) / 2 - areaMid) < 8, `mid ${((rb.top + rb.bottom) / 2).toFixed(0)} vs ${areaMid}, top ${rb.top.toFixed(0)}, h ${rb.height.toFixed(0)}`);
// A scrollbar in the rail would push every entry off center.
check("no scrollbar takes room in the expanded rail", await $eval(() => [document.querySelector('[data-bd="rail"]'), ...document.querySelectorAll('[data-bd="rail"] *')]
  .filter((e) => /auto|scroll/.test(getComputedStyle(e).overflowY))
  .every((e) => e.offsetWidth - e.clientWidth - (parseFloat(getComputedStyle(e).borderLeftWidth) || 0) - (parseFloat(getComputedStyle(e).borderRightWidth) || 0) <= 0)));
await shot("3-rail-expanded");
// A long library (84 pinned entries): only the scrolling block shrinks, the nav block above it keeps its size.
{
  const blocks = () => $eval(() => {
    const rail = document.querySelector('[data-bd="rail"]');
    const pins = rail.querySelector(".css-pins");
    const nav = [...rail.children].find((c) => c !== pins && c.querySelector("a"));
    const n = nav.getBoundingClientRect(), p = pins.getBoundingClientRect();
    return { nav: Math.round(n.height), navBottom: n.bottom, pinsTop: p.top, role: pins.getAttribute("data-bd-role") };
  });
  const before = await blocks();
  await $eval(() => {
    const pins = document.querySelector('[data-bd="rail"] .css-pins');
    for (let i = 0; i < 84; i++) pins.insertAdjacentHTML("beforeend", `<a href="/fr/playlist/${9100 + i}" data-test-long>Playlist ${i}</a>`);
  });
  await page.waitForTimeout(1200);
  await $eval(() => document.body.append(Object.assign(document.createElement("i"), { id: "rail-poke" }))); // one more update after the 1 s scan throttle
  await page.waitForTimeout(300);
  const after = await blocks();
  check("expanded rail, long library: the nav block keeps its height, the library scrolls below it", after.role === "rail-scroll" && after.nav === before.nav && after.pinsTop >= after.navBottom - 1, `${before.nav} -> ${after.nav}px, role ${after.role}`);
  await $eval(() => (document.querySelectorAll("[data-test-long], #rail-poke").forEach((el) => el.remove())));
  check("the page is no stacking context of its own (a page menu can go over the rail)", await $eval(() => getComputedStyle(document.querySelector('[data-bd="page"]')).viewTransitionName === "none"));
}
await $eval(() => __expandSidebar(false));
// Visible entries in visual order (CSS order may differ from the DOM order).
const navShown = () => $eval(() => [...document.querySelectorAll('[data-bd="rail"] [data-bd-nav]')].filter((a) => a.getBoundingClientRect().width).sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top).map((a) => a.dataset.bdNav).join(","));
check("rail shows only Home and Explore by default (Library entries hidden)", (await navShown()) === "home,channels/explore", await navShown());
check("the pinned Favourite tracks item is not a nav entry", await $eval(() => !document.getElementById("pinned-loved").hasAttribute("data-bd-nav") && document.getElementById("pinned-loved").getBoundingClientRect().width > 0));
check("an all-hidden Library block hides its title too", await $eval(() => document.querySelector(".css-lib").getAttribute("data-bd-nav-hidden") === "true"));

// ---------- 4. Player bar ----------
const css = (sel, prop) => $eval(([s, p]) => { const el = document.querySelector(s); return el ? getComputedStyle(el)[p] : null; }, [sel, prop]);
check("dock floats with rounded corners", (await css('[data-bd="dock"]', "borderRadius")) === "22px" && (await css('[data-bd="dock"]', "bottom")) === "12px");
check("play button is a round accent disc", (await css('[data-bd-role="play"]', "backgroundColor")) === "rgb(162, 56, 255)" && (await css('[data-bd-role="play"]', "borderRadius")) !== "0px", await css('[data-bd-role="play"]', "backgroundColor"));
await page.click('[data-bd-role="like"]');
await page.waitForTimeout(100);
check("liked heart is filled accent", (await css('[data-bd-role="like"] svg', "fill")) === "rgb(162, 56, 255)", await css('[data-bd-role="like"] svg', "fill"));
check("progress fill is accent", (await css('[data-bd-role="progress-fill"]', "backgroundColor")) === "rgb(162, 56, 255)");
const order = await $eval(() => ["time-elapsed", "progress", "time-remaining"].map((r) => document.querySelector(`[data-bd-slot="${r}"]`)?.getBoundingClientRect().left ?? -1));
check("times on each side of the bar", order[0] >= 0 && order[0] < order[1] && order[1] < order[2], order.join(" < "));
const pbox = await page.locator('[data-bd-slot="progress"]').boundingBox();
await page.mouse.move(pbox.x + pbox.width / 2, pbox.y + pbox.height / 2);
const seekBefore = await $eval(() => Number(document.querySelector('[data-testid="progress_bar"]').value));
await page.mouse.wheel(0, -100);
await page.waitForTimeout(100);
const seekAfter = await $eval(() => Number(document.querySelector('[data-testid="progress_bar"]').value));
check("wheel over the seek bar does not seek", seekAfter === seekBefore, `${seekBefore} -> ${seekAfter}`);
const cbox = await page.locator('[data-bd="dock"] [data-testid="item_cover"]').boundingBox();
await page.mouse.move(cbox.x + cbox.width / 2, cbox.y + cbox.height / 2);
await page.mouse.wheel(0, -100);
await page.waitForTimeout(100);
const seekCover = await $eval(() => Number(document.querySelector('[data-testid="progress_bar"]').value));
check("wheel over the dock cover seeks +5 s", seekCover - seekAfter === 5, `${seekAfter} -> ${seekCover}`);
await shot("4-dock");
await $eval(() => window.__betterDeezer.theme("light"));
await shot("4-dock-light");
await $eval(() => window.__betterDeezer.theme("dark"));

// ---------- 5. Overlays ----------
await page.click('[data-testid="search_field"]');
check("search pill gets a 2px accent border on focus", /inset.*0px 0px 0px 2px|0px 0px 0px 2px.*inset/.test(await css('[data-bd="search-field-group"]', "boxShadow")));
await $eval(() => __openRecentSearches());
await page.waitForTimeout(200);
const rs = await $eval(() => {
  const pop = document.querySelector('[data-bd="search-popover"]').getBoundingClientRect();
  const box = document.querySelector('[data-bd="search-popover"] > *').getBoundingClientRect();
  const heart = document.querySelector('[data-bd="search-popover"] .fav').getBoundingClientRect();
  const clear = document.querySelector('[data-testid="recent_search_clear_button"]').getBoundingClientRect();
  const title = getComputedStyle(document.querySelector('[data-testid="artist_title"]')).paddingLeft;
  return { pop: Math.round(pop.width), box: Math.round(box.width), heartGap: Math.round(pop.right - heart.right), clearGap: Math.round(pop.right - clear.right), title };
});
check("recent searches fill the widened popover (no fixed 450px box)", rs.pop > 500 && rs.box >= rs.pop - 2, JSON.stringify(rs));
check("hearts and 'Clear all' sit on the right edge", rs.heartGap < 40 && rs.clearGap < 40, JSON.stringify(rs));
check("result titles get room for the first letter (no clipped B / T)", rs.title === "2px", rs.title);
await page.screenshot({ path: join(out, "search-recent.png"), clip: await page.locator('[data-bd="search-popover"]').boundingBox() });
await $eval(() => document.querySelector(".chakra-popover__popper")?.remove());
check("Ctrl K hint shown while the field is empty", (await css('[data-bd="search-field-group"] .bd-kbd', "display")) !== "none");
await page.fill('[data-testid="search_field"]', "daft");
check("Ctrl K hint hidden once something is typed (clear button's spot)", (await css('[data-bd="search-field-group"] .bd-kbd', "display")) === "none");
await page.fill('[data-testid="search_field"]', "");
// Tooltips: all off by default
const queueBox = await page.locator('[data-bd="dock"] [data-testid="queue_list_button"]').boundingBox();
await page.mouse.move(queueBox.x + queueBox.width / 2, queueBox.y + queueBox.height / 2);
await page.waitForTimeout(100);
await $eval(() => { const t = document.createElement("div"); t.setAttribute("role", "tooltip"); t.id = "native-tip"; t.textContent = "File d'attente"; document.body.append(t); });
await page.waitForTimeout(150);
check("tooltips are all off by default (ours and Deezer's)", await $eval(() => !document.querySelector(".bd-tooltip") && getComputedStyle(document.getElementById("native-tip")).display === "none"));
await $eval(() => document.getElementById("native-tip").remove());
// Previous / next keep their hover card by default (Deezer's track preview, opened through aria-describedby).
await $eval(() => { const t = document.createElement("div"); t.setAttribute("role", "tooltip"); t.id = "prev-preview"; t.textContent = "So Easy - Olivia Dean"; document.body.append(t); document.querySelector('[data-testid="previous_track_button"]').setAttribute("aria-describedby", "prev-preview"); });
await page.waitForTimeout(150);
check("previous / next track preview shown by default (the only tooltip kept)", (await $eval(() => document.getElementById("prev-preview").dataset.bd)) === "track-preview" && (await css("#prev-preview", "display")) !== "none");
await $eval(() => __betterDeezer.disable("track-previews"));
await page.waitForTimeout(150);
check("and can be turned off", (await css("#prev-preview", "display")) === "none");
await $eval(() => { __betterDeezer.enable("track-previews"); document.getElementById("prev-preview").remove(); document.querySelector('[data-testid="previous_track_button"]').removeAttribute("aria-describedby"); });
await page.mouse.move(700, 300);
await $eval(() => { __betterDeezer.enable("tooltips"); __betterDeezer.enable("native-tips"); });
await page.waitForTimeout(100);
// Tooltip: moving from a button onto its icon keeps the same tooltip (no flicker)
const prevBox = await page.locator('[data-bd="dock"] [data-testid="previous_track_button"]').boundingBox();
await page.mouse.move(prevBox.x + prevBox.width / 2, prevBox.y + prevBox.height / 2);
await page.waitForTimeout(100);
check("previous / next get no tooltip of ours (Deezer shows the track there)", await $eval(() => !document.querySelector(".bd-tooltip")));
const prev = page.locator('[data-bd="dock"] [data-testid="queue_list_button"]');
const pb = await prev.boundingBox();
await page.mouse.move(pb.x + pb.width / 2, pb.y + 3);
await page.waitForTimeout(100);
const tip1 = await $eval(() => { const t = document.querySelector(".bd-tooltip"); if (t) t.dataset.n = "1"; return !!t; });
await page.mouse.move(pb.x + pb.width / 2, pb.y + pb.height / 2);
await page.waitForTimeout(100);
const tip2 = await $eval(() => [...document.querySelectorAll(".bd-tooltip")].map((t) => t.dataset.n || "new").join(","));
check("dock tooltip stays put when moving onto the icon", tip1 && tip2 === "1", `${tip1} ${tip2}`);
await $eval(() => { const t = document.createElement("div"); t.setAttribute("role", "tooltip"); t.id = "native-tip"; t.textContent = "File d'attente"; document.body.append(t); });
await page.waitForTimeout(150);
check("Deezer's own tooltip is hidden while ours is shown (no double tooltip)", (await css("#native-tip", "display")) === "none");
await page.mouse.move(700, 300);
await page.waitForTimeout(100);
check("dock tooltip hides when the pointer leaves", await $eval(() => !document.querySelector(".bd-tooltip")));
check("Deezer's tooltip shows normally otherwise, styled like ours", (await css("#native-tip", "display")) !== "none" && (await css("#native-tip", "borderRadius")) !== "0px");
await $eval(() => document.getElementById("native-tip").remove());
await $eval(() => { __betterDeezer.disable("tooltips"); __betterDeezer.disable("native-tips"); });
await page.click('[data-testid="topbar-profile"]');
await page.waitForTimeout(150);
check("profile menu tagged and rounded 22", (await css('[data-bd="account-menu"]', "borderRadius")) === "22px");
check("theme switch + settings entry injected in the profile menu", await $eval(() => !!document.querySelector('.bd-account .bd-seg[data-value="light"]') && !!document.querySelector(".bd-account-link")));
await page.click('.bd-account .bd-seg[data-value="light"]');
check("theme switch in the profile menu works", (await $eval(() => document.documentElement.dataset.bdTheme)) === "light");
await shot("5-account-light");
await page.click('.bd-account .bd-seg[data-value="dark"]');
await shot("5-account-dark");
await $eval(() => document.querySelector(".chakra-popover__popper")?.remove());
await $eval(() => __openModal());
await page.waitForTimeout(400);
check("modal: r=22 surface-1", (await css('[data-bd="modal"]', "borderRadius")) === "22px" && (await css('[data-bd="modal"]', "backgroundColor")) === "rgb(20, 19, 22)");
check("modal scrim: #050405 at 80%", (await css('[data-bd="scrim"]', "backgroundColor")) === "rgba(5, 4, 5, 0.8)");
check("modal primary button is solid text color", (await css('[data-bd="modal"] [data-bd-role="primary"]', "backgroundColor")) === "rgb(244, 242, 246)", JSON.stringify(await $eval(() => [...document.querySelectorAll("[data-bd=modal] button")].map((b) => b.dataset.testid + ":" + b.dataset.bdRole + ":" + getComputedStyle(b).backgroundColor))));
await shot("5-modal");
await $eval(() => document.querySelector(".chakra-portal")?.remove());
await $eval(() => __toast());
await page.waitForTimeout(150);
check("toast is a light pill", (await css('[data-bd="toast"] > *', "backgroundColor")) === "rgb(244, 242, 246)");
await $eval(() => __openNotifications());
await page.waitForTimeout(150);
check("notifications panel tagged", (await css('[data-bd="notifications"]', "borderRadius")) === "22px");
await page.click('.bd-notif-filters [data-value="social"]');
check("notification filter hides releases", (await css('[data-bd="notifications"] li[data-bd-kind="release"]', "display")) === "none");
await page.click('.bd-notif-filters [data-value="all"]');
const chip = page.locator('.bd-notif-filters [data-value="release"]');
await chip.hover();
await page.waitForTimeout(200);
check("notification chips keep readable text on hover", (await chip.evaluate((b) => getComputedStyle(b).color)) === "rgb(244, 242, 246)", await chip.evaluate((b) => getComputedStyle(b).color));
await page.locator('[data-bd="notifications"] li').first().hover();
await page.waitForTimeout(250);
const nplay = await $eval(() => { const b = document.querySelector('[data-bd="notifications"] .action-item-tempo-btn'); const r = b.getBoundingClientRect(); const f = b.closest("figure").getBoundingClientRect(); return { w: r.width, op: getComputedStyle(b).opacity, dx: Math.abs(r.left + r.width / 2 - (f.left + f.width / 2)), dy: Math.abs(r.top + r.height / 2 - (f.top + f.height / 2)) }; });
check("notification play button: 36px, centered on the cover, shown on hover", nplay.w === 36 && nplay.op === "1" && nplay.dx < 1 && nplay.dy < 1, JSON.stringify(nplay));
await shot("5-notifications");
await $eval(() => document.querySelectorAll(".chakra-popover__popper, #chakra-toast-manager-bottom li").forEach((e) => e.remove()));

// ---------- 6. Settings panel ----------
await page.keyboard.press("Control+Comma");
await page.waitForTimeout(300);
check("Ctrl+, opens the settings panel", await $eval(() => !!document.querySelector("#bd-settings [role=dialog]")));
await shot("6-settings-appearance");
const tabStyle = await $eval(() => { const s = getComputedStyle(document.querySelector('#bd-settings [aria-selected="true"]')); return s.backgroundColor + " | " + s.boxShadow; });
check("selected settings tab: soft accent, no side bar", tabStyle.startsWith("rgba(162, 56, 255, 0.16)") && tabStyle.endsWith("none"), tabStyle);
check("settings panel is not restyled as a Deezer modal", await $eval(() => !document.querySelector("#bd-settings [data-bd]")));
const recoTab = () => $eval(() => document.querySelector('#bd-settings [data-tab="reco"]').textContent);
const frenchReco = await recoTab();
await page.click('#bd-settings [data-tab="appearance"]');
await page.selectOption("#bd-settings .bd-select", "de");
check("language picker translates the panel live", (await recoTab()) === "Empfehlungen" && (await $eval(() => document.getElementById("bd-settings-title").textContent)) === "Better-Deezer-Einstellungen", await recoTab());
await page.selectOption("#bd-settings .bd-select", "auto");
check("Auto follows Deezer's language again", (await recoTab()) === frenchReco && frenchReco === "Recommandations", await recoTab());
const fontVar = () => $eval(() => document.documentElement.style.getPropertyValue("--bd-font-ui"));
check("typeface picker lists 6 pairs, default selected", (await $eval(() => [...document.querySelectorAll("#bd-settings .bd-font-card")].map((c) => c.dataset.font + (c.getAttribute("aria-checked") === "true" ? "*" : "")).join())) === "grotesk*,classic,manrope,sora,outfit,jakarta");
await page.click('#bd-settings .bd-font-card[data-font="sora"]');
await page.waitForTimeout(900);
check("picking Sora + DM Sans applies it live", (await fontVar()).startsWith('"DM Sans"') && (await $eval(() => getComputedStyle(document.body).fontFamily)).startsWith('"DM Sans"'), await fontVar());
await page.click('#bd-settings .bd-font-card[data-font="grotesk"]');
await page.waitForTimeout(900);
check("back to the default typeface leaves the theme's fonts", (await fontVar()) === "", await fontVar());
await page.click('#bd-settings [data-tab="themes"]');
check("built-in theme descriptions are translated, also after a language change", (await $eval(() => document.querySelector("#bd-settings .bd-theme-card p")?.textContent || "")).startsWith("Par défaut"));
await page.click('#bd-settings .bd-seg[data-value="light"]');
check("theme from the settings panel", (await $eval(() => document.documentElement.dataset.bdTheme)) === "light");
await shot("6-settings-light");
await page.click('#bd-settings .bd-seg[data-value="dark"]');
await page.click('#bd-settings [data-tab="reco"]');
await page.fill("#bd-settings .bd-input", "Aérodynamic");
await page.keyboard.press("Enter");
await page.waitForTimeout(200);
check("'Don't recommend' hides matching rows (accent-insensitive)", (await css('[data-bd-role="track-row"]:nth-of-type(2)', "display")) === "none");
await shot("6-settings-reco");
await page.click('#bd-settings .bd-taglist .bd-icon-btn');
await page.waitForTimeout(200);
check("removing the entry shows it again", (await css('[data-bd-role="track-row"]:nth-of-type(2)', "display")) !== "none");
await page.click('#bd-settings [data-tab="shortcuts"]');
await shot("6-settings-shortcuts");
await page.click('#bd-settings [data-tab="playback"]');
await page.click('#bd-settings [data-tab="about"]');
await shot("6-settings-about");
await page.click('#bd-settings [data-tab="sidebar"]');
await page.waitForTimeout(300);
const navRows = await $eval(() => [...document.querySelectorAll("#bd-settings .bd-nav-row")].map((r) => r.querySelector(".bd-nav-label").textContent + (r.querySelector(".bd-nav-icon svg") ? "+icon" : "")));
check("sidebar tab lists the rail's real entries with their icons, in two groups", navRows.length === 7 && navRows.every((r) => r.endsWith("+icon")) && (await $eval(() => document.querySelectorAll("#bd-settings .bd-nav-group").length)) === 2, navRows.join(" | "));
check("the Library group is titled from Deezer's own heading", (await $eval(() => document.querySelectorAll("#bd-settings .bd-nav-group h4")[1].textContent)) === "Bibliothèque");
await shot("6-settings-sidebar");
await page.locator("#bd-settings .bd-nav-row", { hasText: "Albums" }).locator("input").click();
await page.waitForTimeout(150);
check("sidebar switch shows the Albums entry live", (await navShown()) === "home,channels/explore,library/albums", await navShown());
check("the Library block shows again", await $eval(() => document.querySelector(".css-lib").getAttribute("data-bd-nav-hidden") === "false"));
await page.locator('#bd-settings .bd-nav-row[data-key="channels/explore"]').focus();
await page.keyboard.press("Alt+ArrowUp");
await page.waitForTimeout(150);
check("Alt+↑ moves Explore above Home, live in the rail", (await navShown()) === "channels/explore,home,library/albums", await navShown());
const hbox = await page.locator('#bd-settings .bd-nav-row[data-key=""] .bd-nav-handle').boundingBox();
const ebox = await page.locator('#bd-settings .bd-nav-row[data-key="channels/explore"]').boundingBox();
await page.mouse.move(hbox.x + hbox.width / 2, hbox.y + hbox.height / 2);
await page.mouse.down();
await page.mouse.move(ebox.x + 40, ebox.y + 4, { steps: 6 });
await page.mouse.up();
await page.waitForTimeout(200);
check("dragging Home back on top restores the order", (await navShown()) === "home,channels/explore,library/albums", await navShown());
await page.locator("#bd-settings button", { hasText: "Rétablir par défaut" }).click();
await page.waitForTimeout(200);
check("reset: Library entries hidden again, Deezer's order", (await navShown()) === "home,channels/explore", await navShown());
await page.keyboard.press("Escape");
await page.waitForTimeout(300);
check("Escape closes the panel", await $eval(() => !document.getElementById("bd-settings")));
await page.click('[data-testid="topbar-profile"]');
await page.waitForTimeout(100);
await page.click(".bd-account-link");
await page.waitForTimeout(300);
check("profile menu entry opens the panel", await $eval(() => !!document.getElementById("bd-settings")));
await page.keyboard.press("Escape");
await $eval(() => document.querySelector(".chakra-popover__popper")?.remove());

// ---------- 8. Fonts (vendored, no network) ----------
const fonts = await $eval(async () => {
  await document.fonts.ready;
  await Promise.all([...document.fonts].map((f) => f.load().catch(() => null)));
  return [...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family.replace(/"/g, ""));
});
check("Space Grotesk + Inter loaded from the payload", fonts.includes("Space Grotesk") && fonts.includes("Inter"), [...new Set(fonts)].join(", "));
check("no request to Google Fonts", !googleFontRequests, String(googleFontRequests));

// ---------- Top bar: search centered on the window, Home on its left ----------
for (const width of [1440, 1100]) {
  await page.setViewportSize({ width, height: 900 });
  await page.waitForTimeout(500);
  const t = await $eval(() => {
    const s = document.querySelector('[data-bd="search-slot"]').getBoundingClientRect();
    const h = document.querySelector(".bd-home").getBoundingClientRect();
    return { mid: s.left + s.width / 2, w: s.width, gap: s.left - h.right, homeTop: h.top + h.height / 2, searchTop: s.top + s.height / 2 };
  });
  check(`search centered on the window at ${width}px`, Math.abs(t.mid - width / 2) < 2, JSON.stringify(t));
  check(`Home button sits left of the search at ${width}px`, t.gap >= 4 && t.gap <= 12 && Math.abs(t.homeTop - t.searchTop) < 2);
}
await page.setViewportSize({ width: 1440, height: 900 });
// Windows app: Deezer's top bar is a window drag region, which swallows hover and clicks.
const region = await $eval(() => {
  const bar = document.querySelector('[data-bd="topbar"]');
  bar.style.setProperty("-webkit-app-region", "drag");
  const v = getComputedStyle(document.querySelector(".bd-home")).getPropertyValue("-webkit-app-region") || getComputedStyle(document.querySelector(".bd-home")).getPropertyValue("app-region");
  bar.style.removeProperty("-webkit-app-region");
  return v;
});
check("Home button opts out of the Windows app's drag region (no-drag)", region === "no-drag", region);
await shot("topbar");

// ---------- Themes ----------
await page.keyboard.press("Control+Comma");
await page.waitForTimeout(300);
await page.click('#bd-settings [data-tab="themes"]');
await page.waitForTimeout(500);
check("themes tab lists the built-in themes", (await $eval(() => document.querySelectorAll("#bd-settings .bd-theme-card").length)) >= 8);
check("Marketplace loaded the registry online", (await $eval(() => document.querySelector("#bd-settings").textContent)).includes("à jour"));
await shot("themes-tab");
await page.locator("#bd-settings .bd-theme-card", { hasText: "Nocturne" }).first().locator("button", { hasText: "Appliquer" }).click();
await page.waitForTimeout(200);
check("applying Nocturne changes the ground", (await bodyBg()) === "rgb(10, 13, 20)", await bodyBg());
await page.locator("#bd-settings .bd-theme-card", { hasText: "Aurora" }).first().locator("button", { hasText: "Installer" }).click();
await page.waitForTimeout(200);
check("installing Aurora (dark only) applies it and forces dark", (await bodyBg()) === "rgb(7, 16, 18)" && (await $eval(() => document.documentElement.dataset.bdTheme)) === "dark");
await shot("themes-aurora");
const bad = await $eval(() => window.__betterDeezer.themes.install({ id: "evil", name: "Evil", css: "body{background:url(https://evil.example/t.gif)}" }));
check("a theme with url() in its CSS is rejected", bad.ok === false && bad.errors.join(" ").includes("url()"), bad.errors?.join(" "));
await page.locator("#bd-settings button", { hasText: "Créer un thème" }).click();
await page.waitForTimeout(300);
check("theme editor opens with 13 color pickers", (await $eval(() => document.querySelectorAll("#bd-settings .bd-color input[type=color]").length)) === 13);
await page.locator("#bd-settings .bd-color", { hasText: "Fond" }).locator("input").evaluate((el) => { el.value = "#202040"; el.dispatchEvent(new Event("input", { bubbles: true })); });
check("editor previews live", (await bodyBg()) === "rgb(32, 32, 64)", await bodyBg());
await shot("themes-editor");
await page.locator("#bd-settings button", { hasText: "Enregistrer et appliquer" }).click();
await page.waitForTimeout(200);
check("saved theme is active after reload", await (async () => { await page.reload(); await page.waitForFunction(() => window.__betterDeezer); return (await bodyBg()) === "rgb(32, 32, 64)"; })());
await $eval(() => localStorage.setItem("bd:themes:active", '"graphite"'));
await page.reload();
await page.waitForFunction(() => window.__betterDeezer);

// ---------- Now playing view + synced lyrics ----------
check("now playing button added to the player bar", await $eval(() => !!document.querySelector('[data-bd="dock"] .bd-np-btn')));
await page.keyboard.press("f");
await page.waitForTimeout(800);
check("F opens the now playing view", await $eval(() => !!document.getElementById("bd-np")));
const np = await $eval(() => ({ title: document.querySelector(".bd-np-title")?.textContent, lines: document.querySelectorAll(".bd-np-lines li").length, current: document.querySelector('.bd-np-lines li[data-state="current"]')?.textContent }));
check("synced lyrics loaded and the current line follows the seek bar (1:12)", np.lines === 6 && np.current === "Oh yeah, all right", JSON.stringify(np));
await shot("nowplaying");
const rhythm = await $eval(() => ({ p: Number(document.querySelector('.bd-np-lines li[data-state="current"]').style.getPropertyValue("--p")), dots: document.querySelectorAll('.bd-np-lines li[data-break="true"] .bd-np-dots i').length }));
check("current line fills with the rhythm (--p) and breaks show three dots", rhythm.p > 0 && rhythm.p <= 1 && rhythm.dots === 3, JSON.stringify(rhythm));
const nbar = await page.locator(".bd-np-bar").boundingBox();
await page.mouse.move(nbar.x + nbar.width * 0.25, nbar.y + nbar.height / 2);
await page.mouse.down();
await page.mouse.move(nbar.x + nbar.width * 0.5, nbar.y + nbar.height / 2, { steps: 4 });
const midDrag = await $eval(() => Number(document.querySelector('[data-testid="progress_bar"]').value));
await page.mouse.up();
await page.waitForTimeout(100);
const afterDrag = await $eval(() => Number(document.querySelector('[data-testid="progress_bar"]').value));
check("dragging the Now playing bar previews, then seeks Deezer on release", midDrag !== 160 && Math.abs(afterDrag - 160) <= 2, `${midDrag} -> ${afterDrag}`);
await page.locator(".bd-np-lines li", { hasText: "One more time" }).last().click();
await page.waitForTimeout(150);
check("clicking a lyric line seeks there", Math.abs((await $eval(() => Number(document.querySelector('[data-testid="progress_bar"]').value))) - 120) <= 1);
const npLayout = () => $eval(() => {
  const l = document.querySelector(".bd-np-left").getBoundingClientRect();
  return { state: document.getElementById("bd-np").dataset.lyrics, offCenter: Math.round(Math.abs(l.left + l.width / 2 - document.documentElement.clientWidth / 2)), right: getComputedStyle(document.querySelector(".bd-np-right")).display };
});
const withLyrics = await npLayout();
check("with lyrics, cover on the left and lyrics on the right", withLyrics.state === "shown" && withLyrics.right !== "none" && withLyrics.offCenter > 100, JSON.stringify(withLyrics));
await $eval(() => (document.getElementById("bd-np").dataset.lyrics = "none"));
await page.waitForTimeout(600);
const noLyrics = await npLayout();
check("without lyrics, cover and controls are centered", noLyrics.right === "none" && noLyrics.offCenter <= 2, JSON.stringify(noLyrics));
await page.keyboard.press("Escape");
await page.waitForTimeout(300);
check("Escape closes the view", await $eval(() => !document.getElementById("bd-np")));
// Deezer word-by-word lyrics: words light up on their own timing.
deezerLyrics = {
  id: "1",
  synchronizedWordByWordLines: [
    { start: 60000, end: 63000, words: [{ start: 60000, end: 60800, word: "One " }, { start: 60800, end: 61500, word: "more " }, { start: 61500, end: 63000, word: "time" }] },
    { start: 70000, end: 74000, words: [{ start: 70000, end: 71000, word: "We're" }, { start: 71000, end: 72500, word: "gonna" }, { start: 72500, end: 74000, word: "celebrate" }] },
    { start: 90000, end: 92000, words: [{ start: 90000, end: 92000, word: "Yeah" }] }
  ],
  synchronizedLines: []
};
// Switching the lyrics source in the settings clears the cached LRCLIB answer.
await page.keyboard.press("Control+Comma");
await page.waitForTimeout(300);
await page.click('#bd-settings [data-tab="playback"]');
await page.click('#bd-settings .bd-seg[data-value="lrclib"]');
await page.click('#bd-settings .bd-seg[data-value="deezer"]');
await page.keyboard.press("Escape");
await page.waitForTimeout(300);
await page.keyboard.press("f");
await page.waitForTimeout(800);
await $eval(() => { const i = document.querySelector('[data-testid="progress_bar"]'); i.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); i.value = "72"; i.dispatchEvent(new Event("input", { bubbles: true })); i.dispatchEvent(new MouseEvent("mouseup", { bubbles: true })); });
await page.waitForTimeout(400);
const wbw = await $eval(() => {
  const cur = document.querySelector('.bd-np-lines li[data-state="current"]');
  return {
    source: document.querySelector(".bd-np-lyrics").dataset.source,
    text: cur?.textContent,
    w: [...(cur?.querySelectorAll(".bd-np-w") || [])].map((w) => Number(w.style.getPropertyValue("--w")).toFixed(2)),
    breaks: document.querySelectorAll('.bd-np-lines li[data-break="true"]').length
  };
});
check("Deezer word-by-word lyrics: words keep their spaces", wbw.source === "deezer-words" && wbw.text === "We're gonna celebrate", JSON.stringify(wbw));
check("each word fills on its own timing (sung / singing / not yet)", wbw.w[0] === "1.00" && Number(wbw.w[1]) > 0.5 && Number(wbw.w[1]) < 1 && wbw.w[2] === "0.00", wbw.w.join(" "));
check("intro and long pauses between Deezer lines become breaks", wbw.breaks === 3, String(wbw.breaks));
await shot("nowplaying-words");
await page.keyboard.press("Escape");
await page.waitForTimeout(300);

// ---------- Modules ----------
check("hide promos: upgrade banner hidden", (await css('[data-testid="conversionBanner"]', "display")) === "none");
await $eval(() => window.__betterDeezer.settings());
await page.waitForTimeout(300);
await page.locator("#bd-settings [data-tab=modules]").click();
check("Modules tab lists the modules", (await $eval(() => document.querySelectorAll("#bd-settings .bd-module").length)) >= 6);
await shot("modules");
await page.locator("#bd-settings .bd-chip-btn", { hasText: "15 min" }).click();
await page.waitForTimeout(1100);
const badge = await $eval(() => document.querySelector('[data-bd="dock"] .bd-sleep-badge')?.textContent || "");
check("sleep timer shows a countdown badge in the player bar", /^1[45]:\d\d$/.test(badge), badge);
const promoSwitch = page.locator("#bd-settings .bd-module", { hasText: "bannières" }).locator("input");
await promoSwitch.click();
await page.waitForTimeout(150);
check("turning hide promos off shows the banner again (live)", (await css('[data-testid="conversionBanner"]', "display")) !== "none");
await promoSwitch.click();
await page.waitForTimeout(150);
check("turning it back on hides it again", (await css('[data-testid="conversionBanner"]', "display")) === "none");
await page.locator("#bd-settings .bd-module", { hasText: "compact" }).locator("input").click();
await page.waitForTimeout(150);
check("compact mode applies live", (await $eval(() => document.documentElement.dataset.bdCompact)) === "true");
await page.locator("#bd-settings .bd-module", { hasText: "compact" }).locator("input").click();
await page.keyboard.press("Escape");
await page.waitForTimeout(250);
await page.locator(".bd-sleep-badge").click();
check("clicking the badge cancels the sleep timer", await $eval(() => !document.querySelector(".bd-sleep-badge")));

// Scheduled drop: button, panel, drop by ear, editable time.
await $eval(() => { localStorage.removeItem("bd:drop:intro"); localStorage.setItem("bd:drop:time", '"00:00"'); });
await page.reload();
await page.waitForFunction(() => window.__betterDeezer && document.querySelector(".bd-drop-btn"));
await $eval(() => { __player.playing = true; __player.seek(72); setInterval(() => __player.playing && (__player.pos += 0.1), 100); });
await page.waitForSelector("#bd-drop-intro", { timeout: 5000 }).catch(() => {});
check("scheduled drop is on by default and introduces itself", await $eval(() => !!document.getElementById("bd-drop-intro")));
await shot("drop-intro");
await page.locator("#bd-drop-intro .bd-btn").last().click();
check("the card opens the panel and does not come back", await $eval(() => !!document.getElementById("bd-drop") && localStorage.getItem("bd:drop:intro") === "true"));
await page.locator('#bd-drop [data-drop="mark"]').click();
await page.waitForFunction(() => /^1:1\d\.\d$/.test(document.querySelector(".bd-drop-at")?.value));
await page.locator("#bd-drop .bd-drop-go").click();
const armedAt = () => $eval(() => new Date(JSON.parse(localStorage.getItem("bd:drop:armed")).at).toTimeString().slice(0, 8));
check("scheduled drop: set by ear, then scheduled at midnight", (await armedAt()) === "00:00:00");
await page.locator("#bd-drop .bd-drop-time input").first().click();
await page.keyboard.type("053010", { delay: 60 }); // goes from field to field, never interrupted
await page.waitForTimeout(1100);
check("scheduled drop: the time stays editable once scheduled", (await armedAt()) === "05:30:10");
await $eval(() => { const m = JSON.parse(localStorage.getItem("bd:drop:marks")); m["42"] = 12.5; localStorage.setItem("bd:drop:marks", JSON.stringify(m)); });
await page.reload();
await page.waitForSelector(".bd-drop-btn");
await page.locator(".bd-drop-btn").click();
await page.waitForSelector('#bd-drop [data-list="kept"]');
await page.locator('#bd-drop [data-list="kept"]').click();
await shot("drop-list");
check("scheduled drop: a drop set by ear is still there after a reload, and can be picked again", await $eval(async () => {
  const rows = document.querySelectorAll("#bd-drop .bd-drop-list li").length;
  document.querySelector('#bd-drop .bd-drop-list li[data-id="3135556"] .bd-drop-item').click();
  await new Promise((r) => setTimeout(r, 200));
  const m = JSON.parse(localStorage.getItem("bd:drop:marks"));
  return rows === 1 && /^1:1\d\.\d$/.test(document.querySelector(".bd-drop-at").value) && m["3135556"].title === "One More Time";
}));
await page.locator("#bd-drop .bd-drop-at").fill("1:20,5");
await page.keyboard.press("Enter");
const typed = await $eval(() => JSON.parse(localStorage.getItem("bd:drop:armed")).drop);
await page.locator("#bd-drop .bd-drop-slider input").focus();
for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowRight");
const slid = await $eval(() => ({ drop: JSON.parse(localStorage.getItem("bd:drop:armed")).drop, focus: document.activeElement.type }));
check("scheduled drop: the drop can be typed, or moved with the slider, while scheduled", typed === 80.5 && Math.abs(slid.drop - 80.8) < 0.01 && slid.focus === "range", JSON.stringify({ typed, slid }));
await page.locator('#bd-drop [data-list="kept"]').click();
await page.locator("#bd-drop .bd-drop-remove").click();
check("scheduled drop: a saved drop can be deleted from the list", await $eval(() => !JSON.parse(localStorage.getItem("bd:drop:marks"))["3135556"] && !document.querySelector('#bd-drop [data-list="kept"]')));
check("scheduled drop: the schedule survives a reload", (await armedAt()) === "05:30:10");
await shot("drop-dark");
await $eval(() => __betterDeezer.theme("light"));
await page.waitForTimeout(200);
await shot("drop-light");
await $eval(() => __betterDeezer.theme("system"));
await page.locator("#bd-drop .bd-drop-go").click();
check("scheduled drop: cancel", await $eval(() => localStorage.getItem("bd:drop:armed") === "null"));
await $eval(() => { for (const k of ["bd:drop:time", "bd:drop:armed", "bd:drop:marks"]) localStorage.removeItem(k); });

// Countdown alone (no track, no drop): the view opens by itself, counts, celebrates, then steps back.
await $eval(() => { __betterDeezer.theme("dark"); localStorage.setItem("bd:drop:armed", JSON.stringify({ drop: null, at: Date.now() + 19000 })); });
await page.reload();
await page.waitForSelector('#bd-np[data-count="open"]');
check("countdown: Now playing opens by itself for the last minute", true);
await page.waitForTimeout(900);
await shot("count-open");
check("countdown: corner countdown is shown in the bottom right while the view stays visible", await $eval(() => {
  const corner = document.querySelector(".bd-count-corner");
  const bg = document.querySelector(".bd-np-bg");
  return !!corner && getComputedStyle(corner).opacity === "1" && document.querySelectorAll(".bd-count-digit").length >= 4 && getComputedStyle(document.querySelector(".bd-np-grid")).opacity === "1" && Number(getComputedStyle(bg).opacity) > 0;
}));
await page.waitForSelector('#bd-np[data-count="last"]');
await page.waitForTimeout(900);
await shot("count-last");
await page.waitForSelector('#bd-np[data-count="finale"]', { timeout: 12000 });
await page.waitForTimeout(1300);
await shot("count-finale");
check("countdown: finale with confetti and blurred cover background, schedule over", await $eval(() => document.querySelector(".bd-count-main").textContent.length > 3 && document.querySelector(".bd-count-confetti").width > 300 && Number(getComputedStyle(document.querySelector(".bd-np-bg")).opacity) >= 0.45 && localStorage.getItem("bd:drop:armed") === "null"));
await page.waitForSelector("#bd-np:not([data-count])", { timeout: 16000 });
await $eval(() => __betterDeezer.theme("system"));
check("countdown: the view comes back afterwards", (await css(".bd-np-grid", "pointerEvents")) !== "none");
await page.keyboard.press("Escape");
await page.waitForTimeout(300);

// Home order: Discovery puts "Nouveautés" first, Deezer's order otherwise.
const homeOrder = () => $eval(() => [...document.querySelectorAll('[data-testid="section-renderer"]:not([data-bd-own])')].sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top).map((el) => el.textContent));
check("home keeps Deezer's order by default", (await homeOrder())[0] === "Vos mix");
await $eval(() => localStorage.setItem("bd:home:order", '"discovery"'));
await page.reload();
await page.waitForFunction(() => window.__betterDeezer);
await page.waitForTimeout(300);
check("Discovery priority moves new releases first", (await homeOrder())[0] === "Nouveautés pour vous", (await homeOrder()).join(" / "));
await $eval(() => localStorage.removeItem("bd:home:order"));

// Playlist sort (module, off by default): a menu above a grid of playlist cards, CSS order only.
{
  await $eval(() => {
    const card = (id, title, meta) =>
      `<div role="group" data-testid="playlist_thumbnail"><h2 title="${title}"><a data-testid="thumbnail-title" href="/fr/playlist/${id}">${title}</a></h2><p>${meta}</p></div>`;
    const section = document.createElement("section");
    section.id = "sort-fixture";
    section.innerHTML = `<div data-tempocontainer="true" style="display:grid;grid-template-columns:repeat(4,160px);gap:12px">${[
      card(8801, "Rock Essentials", "100 titres - 1 414 659 fans"),
      card(8802, "90s Rock", "50 titres - 414 475 fans"),
      card(8803, "2026 Rock", "150 titres - 719 fans"),
      card(8804, "Années 80", "80 titres - 76 496 fans")
    ].join("")}</div>`;
    document.querySelector("#page_content").append(section);
  });
  await page.waitForTimeout(200);
  const visual = () =>
    $eval(() =>
      [...document.querySelectorAll('#sort-fixture [data-testid="playlist_thumbnail"]')]
        .map((el) => [el.getBoundingClientRect(), el.querySelector("h2").getAttribute("title")])
        .sort(([a], [b]) => a.top - b.top || a.left - b.left)
        .map(([, t]) => t)
        .join(" / ")
    );
  check("playlist sort: off by default, no menu", await $eval(() => !document.querySelector(".bd-sortbar")));
  await $eval(() => window.__betterDeezer.settings());
  await page.waitForTimeout(300);
  await page.locator("#bd-settings [data-tab=modules]").click();
  await page.locator("#bd-settings .bd-module", { hasText: "Tri des playlists" }).locator("input").click();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  const bar = await $eval(() => {
    const bar = document.querySelector(".bd-sortbar");
    const select = bar?.querySelector("label select");
    return { above: bar?.nextElementSibling?.matches("[data-tempocontainer]"), name: select?.getAttribute("aria-label"), options: select?.options.length, label: bar?.querySelector("label")?.textContent.trim() };
  });
  check("playlist sort: on live, a labelled menu right above the grid", bar.above && bar.name === "Trier les playlists" && bar.options === 8 && bar.label.startsWith("Trier :"), JSON.stringify(bar));
  const callsBefore = deezerApiCalls.length;
  await page.selectOption(".bd-sortbar select", "name");
  await page.waitForTimeout(200);
  check("playlist sort: name, A to Z (numbers in order)", (await visual()) === "90s Rock / 2026 Rock / Années 80 / Rock Essentials", await visual());
  await page.selectOption(".bd-sortbar select", "fans");
  await page.waitForTimeout(200);
  check("playlist sort: fans, most first (no-break thousands)", (await visual()) === "Rock Essentials / 90s Rock / Années 80 / 2026 Rock", await visual());
  await page.selectOption(".bd-sortbar select", "tracks");
  await page.waitForTimeout(200);
  check("playlist sort: tracks, most first", (await visual()) === "2026 Rock / Rock Essentials / Années 80 / 90s Rock", await visual());
  check("playlist sort: no request for what the cards show", deezerApiCalls.length === callsBefore);
  await page.selectOption(".bd-sortbar select", "duration");
  await page.waitForFunction(() => document.querySelector('#sort-fixture [href$="/8803"]').closest("[data-testid]").style.order === "1", null, { timeout: 5000 }).catch(() => {});
  const sortCalls = deezerApiCalls.slice(callsBefore);
  check("playlist sort: duration from the public API, one small request per card", (await visual()) === "2026 Rock / Rock Essentials / Années 80 / 90s Rock" && sortCalls.length === 4 && sortCalls.every((u) => /^https:\/\/api\.deezer\.com\/playlist\/880\d\?limit=1$/.test(u)), `${await visual()} | ${sortCalls.join(" ")}`);
  await shot("playlist-sort");
  await page.selectOption(".bd-sortbar select", "");
  await page.waitForTimeout(200);
  check("playlist sort: Deezer order takes every order back", (await visual()) === "Rock Essentials / 90s Rock / 2026 Rock / Années 80" && (await $eval(() => [...document.querySelectorAll("#sort-fixture [data-testid]")].every((el) => !el.style.order))));
  await page.selectOption(".bd-sortbar select", "name");
  await page.waitForTimeout(200);
  await $eval(() => window.__betterDeezer.settings());
  await page.waitForTimeout(300);
  await page.locator("#bd-settings [data-tab=modules]").click();
  await page.locator("#bd-settings .bd-module", { hasText: "Tri des playlists" }).locator("input").click();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  check("playlist sort: switched off, no menu and no order left", await $eval(() => !document.querySelector(".bd-sortbar") && [...document.querySelectorAll("#sort-fixture [data-testid], #sort-fixture [data-tempocontainer]")].every((el) => !el.style.order && !el.hasAttribute("data-bd-sorted"))));
  await $eval(() => (document.querySelector("#sort-fixture").remove(), localStorage.removeItem("bd:sort:playlists")));
}

// ---------- Recommendations: player adapter and listening log ----------
{
  const P = (fn, arg) => page.evaluate(fn, arg);
  const wait = (ms) => page.waitForTimeout(ms);
  await P(() => {
    for (const id of ["801", "802", "803", "804"]) __fakeCatalog[id] = { SNG_ID: id, SNG_TITLE: "Song " + id, ART_ID: "5" + id, ART_NAME: "Band " + id, ALB_ID: "7", DURATION: "10", EXPLICIT_LYRICS: "0", RANK_SNG: "1000" };
  });
  const state = await P(() => __betterDeezer.reco.player());
  check("player adapter reads the playing track (public fields only)", state?.song?.id === "3135556" && state.song.artist === "Daft Punk" && !JSON.stringify(state).includes("secret"), JSON.stringify(state?.song));
  await P(() => __player.set(["801", "802", "803"]));
  await wait(1300);
  await P(() => __player.seek(2));
  await wait(1200);
  await P(() => __player.next()); // skipped at 2 s
  await wait(1200);
  for (const pos of [3, 6, 9]) {
    await P((p) => __player.seek(p), pos);
    await wait(1100);
    if (pos === 6) await page.click('[data-testid^="add_to_favorite_button"]');
  }
  await P(() => __player.next()); // heard to the end, liked
  await wait(1300);
  await P(() => __player.set(["804"], { ID: "9", TYPE: "album_page" })); // something else started
  await wait(1300);
  const recs = await P(() => __betterDeezer.reco.log(0));
  const by = (id) => recs.filter((r) => r.trackId === id).pop();
  const [a, b, c] = ["801", "802", "803"].map(by);
  check("log: skipped track recorded as skip", a?.endReason === "skip" && a.listened >= 1 && a.listened <= 4 && a.artist === "Band 801" && a.source === "playlist_page", JSON.stringify(a));
  check("log: track heard to the end recorded as complete, with the like", b?.endReason === "complete" && b.liked === true && b.fav === false, JSON.stringify(b));
  check("log: interrupted by a new album recorded as stop", c?.endReason === "stop", JSON.stringify(c));
  check("log: context of the play (hour, weekday, timestamp)", Number.isInteger(a?.hour) && Number.isInteger(a?.weekday) && a.startedAt > Date.now() - 120000);
  await page.click('[data-testid^="add_to_favorite_button"]'); // unlike, back to the fixture's state

  // play() and queue() through the adapter: the calls Deezer's player gets.
  const played = await P(async () => {
    __player.calls.length = 0;
    const ok = await __betterDeezer.reco.play(["801", "802", "803"], 1);
    const queued = await __betterDeezer.reco.queue(["804"]);
    return { ok, queued, calls: __player.calls, cur: dzPlayer.getCurrentSong().SNG_ID, ids: dzPlayer.getTrackList().map((t) => t.SNG_ID) };
  });
  const [pc, qc] = played.calls;
  check("adapter play(): dzPlayer.play with type track, ids, index and a track context", played.ok && pc?.type === "track" && pc.id.join() === "801,802,803" && pc.index === 1 && pc.context?.TYPE === "track_page" && played.cur === "802", JSON.stringify(pc));
  check("adapter queue(): appended at the end (addQueue + insertIndex)", played.queued && qc?.addQueue === true && qc.insertIndex === 3 && played.ids.join() === "801,802,803,804", JSON.stringify(played.ids));
  check("adapter refuses non-numeric ids", (await P(() => __betterDeezer.reco.play(["12a"]))) === false);

  // Extension path: the same commands through extension/page-bridge.js.
  await P(() => localStorage.setItem("bd:dz:bridge", "1"));
  await page.addScriptTag({ path: join(root, "extension/page-bridge.js") });
  const viaBridge = await P(() => __betterDeezer.reco.player());
  check("bridge answers the state command", viaBridge?.song?.id === "802" && viaBridge.count === 4 && viaBridge.upcoming.join() === "803,804" && !JSON.stringify(viaBridge).includes("secret"), JSON.stringify(viaBridge)?.slice(0, 160));
  const bridged = await P(async () => {
    __player.calls.length = 0;
    return { ok: await __betterDeezer.reco.queue(["801"]), call: __player.calls[0] };
  });
  check("bridge forwards queue()", bridged.ok && bridged.call?.addQueue === true && bridged.call.id.join() === "801");
  const nexted = await P(async () => {
    __player.calls.length = 0;
    return { ok: await __betterDeezer.reco.next(["803"]), call: __player.calls[0] };
  });
  check("bridge forwards next() (right after the playing track)", nexted.ok && nexted.call?.addQueue === true && nexted.call.insertIndex === undefined && nexted.call.id.join() === "803", JSON.stringify(nexted.call));
  await P(() => localStorage.removeItem("bd:dz:bridge"));
}

// ---------- Better Deezer Mix ----------
{
  const P = (fn, arg) => page.evaluate(fn, arg);
  const wait = (ms) => page.waitForTimeout(ms);
  await P(() => __betterDeezer.reco.erase());
  await page.goto("https://www.deezer.com/fr/");
  await page.waitForFunction(() => window.__betterDeezer && document.querySelector('.bd-home-sec[data-bd-sec="foryou"]'), null, { timeout: 5000 }).catch(() => {});
  const order = await P(() => {
    const secs = [...document.querySelectorAll(".bd-home-sec")];
    const natives = [...document.querySelectorAll('[data-testid="section-renderer"]:not([data-bd-own])')];
    const first = secs[0];
    return {
      card: !!document.querySelector(".bd-mix-card, .bd-mix-home, .bd-mix-filters"),
      ids: secs.map((s) => s.dataset.bdSec),
      afterFirstNative: first?.previousElementSibling === natives[0],
      chained: secs.every((s, i) => !i || s.previousElementSibling === secs[i - 1]),
      title: first?.querySelector('[data-testid="section_title"]')?.textContent,
      mark: !!first?.querySelector('[data-testid="section_title"] .bd-sec-mark svg[data-bd-mixmark]'),
      greetingBeforeNative: natives[0]?.previousElementSibling?.className === "bd-greeting"
    };
  });
  check("home: no Mix banner, no chip-filtered carousel", !order.card, JSON.stringify(order));
  check("home: our sections come right after Deezer's first section (greeting stays before it)", order.afterFirstNative && order.chained && order.greetingBeforeNative && order.ids.join() === "foryou,daily,moods", JSON.stringify(order));
  check("home: “Pour toi” is a Deezer section title with the quiet Mix mark before it", order.title === "Pour toi" && order.mark, JSON.stringify(order));
  const native = await P(() => {
    const st = (el) => { const c = getComputedStyle(el); return { size: c.fontSize, weight: c.fontWeight, family: c.fontFamily, color: c.color, left: Math.round(el.getBoundingClientRect().left) }; };
    const n = document.querySelector('[data-testid="section-renderer"]:not([data-bd-own]) [data-testid="section_title"]');
    const o = document.querySelector('.bd-home-sec [data-testid="section_title"]');
    return { n: st(n), o: st(o), role: o.dataset.bdRole };
  });
  check("home: our section titles are styled exactly like Deezer's (same font, size, color, left edge)", native.role === "section-title" && ["size", "weight", "family", "color", "left"].every((k) => native.n[k] === native.o[k]), JSON.stringify(native));
  check("home: no ListenBrainz question on a first visit", await P(() => !document.querySelector(".bd-mix-optin")));
  const greeting = await P(() => (window.__g = document.querySelector(".bd-greeting"), window.__s = document.querySelector(".bd-home-sec"), true));
  await wait(600);
  check("home: greeting and sections stay put (no re-render loop)", greeting && (await P(() => document.querySelector(".bd-greeting") === window.__g && document.querySelector(".bd-home-sec") === window.__s)));
  await shot("reco-card");

  // Cold start: nothing in the log -> tap 3 artists (Deezer's chart) or search, in "Pour toi".
  const forYouPlay = async () => {
    await page.locator('.bd-home-sec .bd-tile[data-key="foryou"]').hover();
    await page.locator('.bd-home-sec .bd-tile[data-key="foryou"] .bd-tile-play').click();
  };
  await forYouPlay();
  await page.waitForSelector(".bd-mix-picker:not([hidden]) .bd-avatar", { timeout: 6000 }).catch(() => {});
  const avatars = await P(() => ({ names: [...document.querySelectorAll(".bd-mix-picker .bd-avatar")].map((a) => a.textContent), bigInput: !!document.querySelector(".bd-mix-picker input.bd-input") }));
  check("cold start: tappable avatars of Deezer's chart artists", avatars.names.length >= 6 && !avatars.bigInput, avatars.names.slice(0, 4).join(", "));
  await page.locator(".bd-mix-picker .bd-avatar").first().click();
  const pick1 = await P(() => ({ count: document.querySelector(".bd-picker-count").textContent, disabled: document.querySelector(".bd-picker-go").disabled, pressed: document.querySelector(".bd-avatar[aria-pressed=true]") !== null }));
  check("cold start: a tap picks (1/3), Start waits for 3", pick1.count === "1/3 choisis" && pick1.disabled && pick1.pressed, JSON.stringify(pick1));
  await page.fill(".bd-picker-search", "daft");
  await page.waitForFunction(() => [...document.querySelectorAll(".bd-avatar")].some((a) => /Daft Punk/.test(a.textContent)), null, { timeout: 4000 }).catch(() => {});
  check("cold start: search shows artists as avatars too", await P(() => [...document.querySelectorAll(".bd-avatar")].some((a) => /Daft Punk/.test(a.textContent))));
  await page.locator(".bd-mix-picker").scrollIntoViewIfNeeded();
  await shot("reco-cold");

  // A real history (fixture log), then For you.
  await P((log) => __betterDeezer.reco.import({ app: "better-deezer", kind: "recommendations", version: 1, log }), recoLog);
  await P(() => (__player.calls.length = 0, __betterDeezer.reco.resetStats()));
  await forYouPlay();
  const nowSub = () => document.querySelector(".bd-home-sec .bd-tile[data-now] .bd-tile-sub")?.textContent || "";
  await page.waitForFunction((f) => __player.calls.length > 0 && __player.list.length >= 20 && /En lecture/.test(new Function(`return (${f})()`)()), nowSub.toString(), { timeout: 8000 }).catch(() => {});
  const mix = await P(() => ({ call: __player.calls[0], list: __player.list.map((t) => t.SNG_ID), stats: __betterDeezer.reco.stats(), status: document.querySelector(".bd-home-sec .bd-tile[data-now] .bd-tile-sub")?.textContent || "", key: document.querySelector(".bd-home-sec .bd-tile[data-now]")?.dataset.key, toast: document.querySelector(".bd-reco-toast")?.textContent || "" }));
  check("For you: plays a batch of 20 through dzPlayer.play", mix.call?.type === "track" && mix.call.id.length === 20 && mix.list.length === 20, `${mix.call?.id?.length} ids`);
  check("For you: built from Deezer's API with fewer than 40 requests", mix.stats.lastMix?.requests > 0 && mix.stats.lastMix.requests < 40 && mix.stats.lastMix.tracks === 50, JSON.stringify(mix.stats.lastMix));
  check("For you: the playing tile says it (no toast): “En lecture · 1/20” under its title", mix.key === "foryou" && mix.status === "En lecture · 1/20" && !mix.toast, JSON.stringify({ key: mix.key, status: mix.status, toast: mix.toast }));
  check("For you: its tile shows the equalizer while it plays", await P(() => getComputedStyle(document.querySelector('.bd-home-sec .bd-tile[data-key="foryou"] .bd-eq')).display === "flex"));
  const artists = await P(() => __player.list.map((t) => t.ART_ID));
  check("For you: never the same artist twice in a row", artists.every((a, i) => i === 0 || a !== artists[i - 1]));

  // Feedback from the player bar: Less / More next to the heart, "Why this track?" on the title, shortcuts.
  await page.waitForSelector(".bd-dock-reco", { timeout: 5000 }).catch(() => {});
  const dock = await P(() => ({ afterHeart: document.querySelector(".bd-dock-reco")?.previousElementSibling?.dataset.testid?.startsWith("add_to_favorite_button"), buttons: [...document.querySelectorAll(".bd-dock-reco-btn")].map((b) => b.getAttribute("aria-label")), title: document.querySelector('[data-testid="item_title"]')?.getAttribute("title") || "" }));
  check("player bar: Less / More like this next to the heart for a mix track", dock.afterHeart && dock.buttons.join("|") === "Moins comme ça|Plus comme ça", JSON.stringify(dock));
  check("player bar: “Why this track?” as the title's tooltip", /^Pourquoi ce titre \? .{10,}/.test(dock.title), dock.title.slice(0, 100));
  await shot("reco-dock");
  await P(() => (__player.calls.length = 0));
  await page.keyboard.press("Shift+Equal");
  await page.waitForFunction(() => __player.calls.some((c) => c.addQueue && c.insertIndex === undefined), null, { timeout: 6000 }).catch(() => {});
  check("Shift + + : more like this (5 tracks right after)", await P(() => __player.calls.find((c) => c.addQueue && c.insertIndex === undefined)?.id.length === 5));
  const before = await P(() => __betterDeezer.reco.player());
  await page.keyboard.press("Shift+Minus");
  await page.waitForTimeout(300);
  check("Shift + − : less like this (the artist leaves the mixes)", await P((a) => (JSON.parse(localStorage.getItem("bd:reco:less") || "{}")[a] || 0) > Date.now(), before.song.artistId));
  await P(() => localStorage.removeItem("bd:reco:less"));
  await P(() => (__player.list.splice(1, 5), true)); // drop the 5 neighbours: the next checks count the queue

  // The log tags our tracks, and the next batch comes when 3 are left.
  await wait(1200);
  await P(() => __player.next());
  await wait(1300);
  const tagged = await P(async () => (await __betterDeezer.reco.log(1))[0]);
  check("log: a track of the mix is tagged bd-mix:<generator> with its features", /^bd-mix:(g1|g3|g6|g7|fav)$/.test(tagged?.source || "") && tagged.f && "novelty" in tagged.f, tagged?.source);
  await wait(300);
  const learning = await P(() => __betterDeezer.reco.learning());
  const gen = tagged?.source?.slice(7);
  const counts = Object.values(learning?.bandit?.[gen] || {})[0];
  check("learning: the skip updates the generator's bandit counts and one regression step", counts?.[1] >= 1 && learning.model?.n >= 1, JSON.stringify({ gen, counts, n: learning.model?.n }));
  await P(() => (__player.calls.length = 0, (__player.index = 17)));
  await page.waitForFunction(() => __player.calls.some((c) => c.addQueue) && __player.list.length > 20, null, { timeout: 6000 }).catch(() => {});
  const ext = await P(() => ({ call: __player.calls.find((c) => c.addQueue), n: __player.list.length, ids: __player.list.map((t) => t.SNG_ID) }));
  check("next batch: 20 more tracks appended when 3 are left", ext.call?.id.length === 20 && ext.call.insertIndex === 20 && ext.n === 40 && new Set(ext.ids).size === 40, `${ext.call?.id?.length} ids, ${ext.n} in queue`);

  // Now playing view: no Mix block any more; Deezer's heart next to Next.
  await page.keyboard.press("f");
  await page.waitForSelector("#bd-np .bd-np-like", { timeout: 5000 }).catch(() => {});
  await wait(500); // the view's opening animation
  check("Now playing: no “Why this track?” nor Less / More like this in the view", await P(() => !document.querySelector("#bd-np .bd-np-why, #bd-np .bd-np-reco, #bd-np .bd-np-less, #bd-np .bd-np-more, #bd-np .bd-np-addpl")));
  check("Now playing: a heart right after Next", await P(() => { const b = document.querySelector("#bd-np .bd-np-controls .bd-np-like"); return !!b && b.previousElementSibling?.dataset.proxy === "next_track_button" && b.getAttribute("aria-pressed") === "false" && b.getAttribute("aria-label") === "Ajouter aux coups de cœur"; }));
  await page.click("#bd-np .bd-np-like");
  await page.waitForFunction(() => document.querySelector("#bd-np .bd-np-like")?.getAttribute("aria-pressed") === "true", null, { timeout: 3000 }).catch(() => {});
  await wait(600); // color transitions
  const npLike = await P(() => ({ deezer: document.querySelector('[data-testid^="add_to_favorite_button_"]')?.dataset.testid, pressed: document.querySelector("#bd-np .bd-np-like").getAttribute("aria-pressed"), filled: document.querySelector("#bd-np .bd-np-like svg").dataset.fill, color: getComputedStyle(document.querySelector("#bd-np .bd-np-like")).color, accent: (() => { const t = document.createElement("span"); t.style.color = "var(--bd-accent-text)"; document.getElementById("bd-np").append(t); const c = getComputedStyle(t).color; t.remove(); return c; })() }));
  check("Now playing: the heart presses Deezer's own heart, then shows it filled in the accent", npLike.deezer === "add_to_favorite_button_on" && npLike.pressed === "true" && npLike.filled === "true" && npLike.color === npLike.accent, JSON.stringify(npLike));
  await shot("np-like");
  await page.click("#bd-np .bd-np-like");
  await page.waitForFunction(() => document.querySelector("#bd-np .bd-np-like")?.getAttribute("aria-pressed") === "false", null, { timeout: 3000 }).catch(() => {});
  check("Now playing: a second click takes the heart back", await P(() => document.querySelector('[data-testid^="add_to_favorite_button_"]')?.dataset.testid === "add_to_favorite_button_off" && document.querySelector("#bd-np .bd-np-like").getAttribute("aria-pressed") === "false"));
  await page.keyboard.press("Escape");
  // "More like this" / "Less like this" from the player's buttons.
  await P(() => (__player.calls.length = 0));
  const curIndex = await P(() => __player.index);
  await page.click('.bd-dock-reco-btn[data-reco="more"]');
  await page.waitForFunction(() => __player.calls.some((c) => c.addQueue && c.insertIndex === undefined) && /titres proches/.test(document.querySelector(".bd-reco-toast")?.textContent || ""), null, { timeout: 8000 }).catch(() => {});
  const more = await P((i) => ({ call: __player.calls.find((c) => c.addQueue), next: __player.list.slice(i + 1, i + 6).map((t) => t.SNG_ID), toast: document.querySelector(".bd-reco-toast")?.textContent || "" }), curIndex);
  check("More like this: 5 neighbours inserted right after the playing track", more.call?.id.length === 5 && more.call.insertIndex === undefined && more.next.join() === more.call.id.join() && /5 titres proches/.test(more.toast), JSON.stringify({ ids: more.call?.id, next: more.next, toast: more.toast }));
  const playing = await P(() => __betterDeezer.reco.player());
  await page.click('.bd-dock-reco-btn[data-reco="less"]');
  await wait(300);
  const less = await P(() => JSON.parse(localStorage.getItem("bd:reco:less") || "{}"));
  check("Less like this: the artist leaves the mixes for 30 days", less[playing.song.artistId] > Date.now() + 29 * 86400000, JSON.stringify(less));
  await P(() => localStorage.removeItem("bd:reco:less"));

  // Track menu: "Better Deezer Mix from this artist".
  await page.click('[aria-controls="popover-content-_r_9_"]');
  await page.waitForSelector("#popover-content-_r_9_ .bd-mix-menu", { timeout: 3000 }).catch(() => {});
  const entries = await P(() => [...document.querySelectorAll("#popover-content-_r_9_ .bd-mix-menu:not(.bd-mix-menu-sep)")].map((e) => e.textContent));
  check("track menu: two short Mix entries on top, then a separator", entries.join("|") === "Mix depuis ce titre|Mix depuis l'artiste" && (await P(() => document.querySelector("#popover-content-_r_9_ .bd-mix-menu-sep")?.previousElementSibling?.classList.contains("bd-drop-menu"))), entries.join(" | "));
  await shot("reco-menu");
  await P(() => (__player.calls.length = 0));
  await page.locator("#popover-content-_r_9_ .bd-mix-menu button").nth(1).click();
  await page.waitForFunction(() => __player.calls.some((c) => !c.addQueue), null, { timeout: 8000 }).catch(() => {});
  const artistOf = new Map(Object.values(recoFixtures).flatMap((r) => (Array.isArray(r?.data) ? r.data : [])).filter((t) => t?.artist?.id && t.type === "track").map((t) => [String(t.id), String(t.artist.id)]));
  const artistMix = await P(() => ({ call: __player.calls.find((c) => !c.addQueue), menu: document.getElementById("popover-content-_r_9_").style.visibility }));
  artistMix.opener = artistOf.get(artistMix.call?.id?.[0]);
  artistMix.why = await P((ids) => ids.map((id) => __betterDeezer.reco.why(id)), artistMix.call?.id || []);
  check("track menu: artist mix plays, opens with Daft Punk, every track tied to Daft Punk, menu closed", artistMix.call?.id.length === 20 && artistMix.opener === "27" && artistMix.why.filter((w) => /Daft Punk/.test(w)).length >= 18 && artistMix.menu === "hidden", JSON.stringify({ n: artistMix.call?.id.length, opener: artistMix.opener, why: artistMix.why[0], menu: artistMix.menu }));

  // An album card's "⋯" menu (home carousels, search results): "Better Deezer Mix from this album".
  await page.click('[aria-controls="popover-content-_r_c_"]');
  await page.waitForSelector("#popover-content-_r_c_ .bd-mix-menu", { timeout: 3000 }).catch(() => {});
  const cardEntry = await P(() => [...document.querySelectorAll("#popover-content-_r_c_ .bd-mix-menu:not(.bd-mix-menu-sep)")].map((e) => e.textContent));
  check("album card menu: one Mix entry", cardEntry.join("|") === "Mix depuis l'album", cardEntry.join(" | "));
  check("Mix mark on the menu entries", await P(() => [...document.querySelectorAll(".bd-mix-menu-btn")].every((b) => b.querySelector("svg[data-bd-mixmark] mask[id^='bd-mixmark-']"))));
  const nativeItem = JSON.parse(readFileSync(join(root, "test/fixtures/native-playlist.json"), "utf8")).dark.menu.item;
  const ourItem = await P(() => { const it = document.querySelector(".bd-mix-menu-btn"); const c = getComputedStyle(it); return { h: Math.round(it.getBoundingClientRect().height), padLeft: parseFloat(c.paddingLeft), size: parseFloat(c.fontSize), weight: c.fontWeight, gap: parseFloat(c.gap), radius: parseFloat(c.borderTopLeftRadius), icon: Math.round(it.querySelector("svg").getBoundingClientRect().width) }; });
  check("our entries in Deezer's track menu look like its own items (40 px, 8 px padding, 16 px text, 24 px icon)", ["h", "padLeft", "size", "weight", "gap", "radius", "icon"].every((k) => String(ourItem[k]) === String(nativeItem[k])), JSON.stringify({ ourItem, nativeItem }));
  // Every label of our menu entries fits on one line in every language, at Deezer's menu width.
  const labels = [["Mix depuis ce titre", "Mix from this track"], ["Mix depuis l'artiste", "Mix from the artist"], ["Mix depuis l'album", "Mix from the album"], ["Mix depuis la playlist", "Mix from the playlist"], ["Planifier le drop", "Schedule the drop"]];
  const tables = Object.fromEntries(["de", "es", "it", "nl", "pt"].map((l) => [l, JSON.parse(readFileSync(join(root, `src/i18n/${l}.json`), "utf8"))]));
  const all = labels.flatMap(([fr, en]) => [fr, en, ...Object.values(tables).map((t) => t[en] || en)]);
  const wrapped = await P((all) => {
    const menu = document.createElement("section");
    menu.setAttribute("data-testid", "context-menu-content");
    menu.className = "css-pop";
    menu.style.cssText = "position: fixed; top: 0; left: 0; width: 300px; visibility: hidden; padding: 0";
    const ul = document.createElement("ul");
    menu.append(ul);
    document.body.append(menu);
    const bad = [];
    for (const text of all) {
      ul.innerHTML = `<li class="bd-mix-menu"><button class="bd-mix-menu-btn"><svg width="20" height="20"></svg><span class="bd-mix-menu-label">${text}</span></button></li>`;
      const btn = ul.querySelector("button");
      const label = ul.querySelector("span");
      if (btn.scrollWidth > btn.clientWidth + 1 || label.getClientRects().length !== 1 || btn.getBoundingClientRect().height > 41) bad.push(text);
    }
    menu.remove();
    return bad;
  }, all);
  check("menu labels: one line in all 7 languages (no wrap, no overflow)", wrapped.length === 0, wrapped.join(" | "));
  // Scheduled drop, same menus: the panel lists the album's tracks; a row gives its own track.
  const dropMenu = async (id) => {
    await page.click(`[aria-controls="${id}"]`);
    await page.waitForSelector(`#${id} .bd-drop-menu button`, { timeout: 3000 }).catch(() => {});
    const order = await P((id) => [...document.querySelectorAll(`#${id} li`)].slice(0, 4).map((li) => (li.getAttribute("role") === "separator" ? "-" : li.textContent)).join("|"), id);
    await page.locator(`#${id} .bd-drop-menu button`).click();
    await page.waitForSelector("#bd-drop .bd-drop-track strong", { timeout: 9000 }).catch(() => {});
    await page.waitForTimeout(700);
    await page.locator('#bd-drop [data-list="choices"]').click({ timeout: 500 }).catch(() => {});
    const r = await P(() => ({ list: document.querySelectorAll("#bd-drop .bd-drop-list li").length, title: document.querySelector("#bd-drop strong")?.textContent, listen: !!document.querySelector('#bd-drop [data-drop="listen"]'), note: document.querySelector("#bd-drop .bd-drop-status")?.textContent }));
    await shot(`drop-menu-${id.slice(-2, -1)}`);
    await page.keyboard.press("Escape");
    return { order, ...r };
  };
  await page.keyboard.press("Escape");
  const dropAlbum = await dropMenu("popover-content-_r_c_");
  check("album menu: Schedule the drop, under the Mix entry, lists the album's tracks", dropAlbum.order.startsWith("Mix depuis l'album|Planifier le drop|-|") && dropAlbum.list > 5 && dropAlbum.listen, JSON.stringify(dropAlbum));
  // The search made earlier for this row is cached: forget it.
  await page.reload();
  await P(() => new Promise((r) => { const q = indexedDB.open("better-deezer-reco"); q.onsuccess = () => { const t = q.result.transaction("cache", "readwrite"); t.objectStore("cache").clear(); t.oncomplete = () => (q.result.close(), r()); }; }));
  rowSearch = true;
  const dropRow = await dropMenu("popover-content-_r_9_");
  check("track menu: Schedule the drop picks that track", /Planifier le drop\|-/.test(dropRow.order) && dropRow.title === "Digital Love" && !dropRow.list, JSON.stringify(dropRow));
  rowSearch = false;
  await page.click('[aria-controls="popover-content-_r_c_"]');
  await page.waitForSelector("#popover-content-_r_c_ .bd-mix-menu button");
  await P(() => (__player.calls.length = 0));
  await page.locator("#popover-content-_r_c_ .bd-mix-menu button").click();
  await page.waitForFunction(() => __player.calls.some((c) => !c.addQueue) && /Discovery/.test(document.querySelector(".bd-reco-toast")?.textContent || ""), null, { timeout: 8000 }).catch(() => {});
  const albumMix = await P(() => ({ n: __player.calls.find((c) => !c.addQueue)?.id.length, toast: document.querySelector(".bd-reco-toast")?.textContent }));
  check("album card menu: plays a mix named after the album (no tile for it: a toast says so)", albumMix.n === 20 && /Mix « Discovery » lancé/.test(albumMix.toast || ""), JSON.stringify(albumMix));

  // Artist page: a Better Deezer Mix button next to Deezer's own actions.
  await page.goto("https://www.deezer.com/fr/artist/27");
  await page.waitForSelector(".bd-mix-artist button", { timeout: 5000 }).catch(() => {});
  check("Mix mark on the artist page button", await P(() => !!document.querySelector(".bd-mix-artist svg[data-bd-mixmark]")));
  check("artist page: Mix button added to Deezer's action group", await P(() => document.querySelector('[data-testid="artist-play-button"]')?.closest("ul").querySelector(".bd-mix-artist[data-artist='27']") !== null));
  check("artist page: no Mix sections outside the home", await P(() => !document.querySelector(".bd-home-sec")));

  // The ListenBrainz question: only after 3 mixes, one compact line.
  await P(() => localStorage.setItem("bd:reco:mixesStarted", "3"));
  await page.goto("https://www.deezer.com/fr/");
  await page.waitForSelector(".bd-mix-optin", { timeout: 5000 }).catch(() => {});
  const optin = await P(() => { const el = document.querySelector(".bd-mix-optin"); return el ? { h: Math.round(el.getBoundingClientRect().height), text: el.textContent } : null; });
  check("ListenBrainz question after 3 mixes: one compact line with Turn on / No thanks / Learn more", optin && optin.h <= 48 && /Activer/.test(optin.text) && /Non merci/.test(optin.text) && /En savoir plus/.test(optin.text), JSON.stringify(optin));
  await page.locator(".bd-home-sec").first().scrollIntoViewIfNeeded();
  await shot("reco-optin");
  await page.click(".bd-mix-optin-close");
  check("ListenBrainz question: dismissed for good, ListenBrainz stays off", await P(() => !document.querySelector(".bd-mix-optin") && localStorage.getItem("bd:reco:lbAsked") === "true" && localStorage.getItem("bd:reco:listenbrainz") !== "true"));

  // The carousel: every mix prepared in idle time, one row with filter chips.
  await page.goto("https://www.deezer.com/fr/");
  await page.evaluate(() => (window.__plays = 0, document.addEventListener("click", (e) => e.target.closest?.('[data-testid^="play_button_"]') && window.__plays++, true)));
  await page.waitForFunction(() => document.querySelectorAll('.bd-carousel .bd-tile[data-ready="true"]').length >= 13, null, { timeout: 25000 }).catch(() => {});
  const tiles = await P(() => [...document.querySelectorAll(".bd-carousel .bd-tile")].map((t) => ({ cat: t.dataset.cat, ready: t.dataset.ready, title: t.querySelector(".bd-tile-title").textContent, imgs: t.querySelectorAll(".bd-tile-cover img").length, gen: !!t.querySelector(".bd-gen-cover") })));
  const cats = tiles.reduce((m, t) => ((m[t.cat] = (m[t.cat] || 0) + 1), m), {});
  check("carousel: For you ×3, 3+ daily mixes, the week, 5 moods, all prepared ahead", cats.foryou === 3 && cats.daily >= 3 && cats.weekly === 1 && cats.mood === 5 && tiles.every((t) => t.ready === "true"), JSON.stringify({ cats, notReady: tiles.filter((t) => t.ready !== "true").map((t) => t.title) }));
  const covers = await P(() =>
    [...document.querySelectorAll(".bd-carousel .bd-tile")].map((t) => {
      const c = t.querySelector(".bd-cover");
      const svg = c?.querySelector("svg.bd-cover-art");
      return {
        cat: t.dataset.cat,
        title: (c?.querySelector(".bd-cover-title")?.textContent || "").replace(/\u00AD/g, ""),
        icon: c?.querySelector(".bd-cover-icon svg")?.dataset.bdIcon || "",
        iconColor: c?.querySelector(".bd-cover-icon") ? getComputedStyle(c.querySelector(".bd-cover-icon")).color : "",
        accentColor: getComputedStyle(document.documentElement).getPropertyValue("--bd-accent").trim(),
        titlePx: c ? Math.round(parseFloat(getComputedStyle(c.querySelector(".bd-cover-title")).fontSize) * 10) / 10 : 0,
        svgImages: svg ? svg.querySelectorAll("image").length : -1,
        otherImgs: c ? [...c.querySelectorAll("img")].filter((i) => !i.classList.contains("bd-cover-avatar")).length : -1,
        avatars: c ? c.querySelectorAll(".bd-cover-avatar, .bd-cover-initial").length : 0,
        mark: !!c?.querySelector("[data-bd-mixmark]"),
        accents: c ? c.querySelectorAll(".bd-cover-accent").length : 0,
        inlineColors: svg ? [...svg.querySelectorAll("*")].some((n) => /#|rgb/i.test(n.getAttribute("fill") || "") || /#|rgb/i.test(n.getAttribute("stroke") || "")) : true,
        // At most 2 line boxes, every one inside the cover: never cut, never overflowing.
        clipped: (() => {
          const tt = c?.querySelector(".bd-cover-title");
          if (!tt?.firstChild) return true;
          const range = document.createRange();
          range.selectNodeContents(tt);
          const rects = [...range.getClientRects()].filter((r) => r.width > 0);
          const box = c.getBoundingClientRect();
          const tops = new Set(rects.map((r) => Math.round(r.top)));
          return tops.size > 2 || rects.some((r) => r.right > box.right - 2 || r.left < box.left || r.bottom > box.bottom);
        })()
      };
    })
  );
  check("covers: every tile has a generated cover with the Mix mark and its name", covers.length === tiles.length && covers.every((c) => c.svgImages === 0 && c.mark && c.title.length > 1 && !c.clipped), JSON.stringify(covers.filter((c) => !(c.svgImages === 0 && c.mark && !c.clipped)).map((c) => [c.title, c.svgImages, c.mark, c.clipped])));
  check("covers: no image but the daily mixes' artist photos; one accent (none on photo covers); colors from tokens only", covers.every((c) => c.otherImgs === 0 && c.accents === (c.cat === "daily" ? 0 : 1) && !c.inlineColors) && covers.filter((c) => c.cat === "daily").every((c) => c.avatars >= 1 && c.avatars <= 3) && covers.filter((c) => c.cat !== "daily").every((c) => c.avatars === 0), JSON.stringify(covers.map((c) => [c.title, c.otherImgs, c.accents, c.avatars, c.inlineColors])));
  // Daily mixes: the artists' photos are the picture, and each cover takes its lead artist's color.
  await page.waitForFunction(() => [...document.querySelectorAll('.bd-tile[data-cat="daily"] .bd-cover')].every((c) => c.hasAttribute("data-tint")), null, { timeout: 6000 }).catch(() => {});
  const photos = await P(() => {
    const lum = (css) => {
      const m = css.match(/color\(srgb ([\d.]+) ([\d.]+) ([\d.]+)/) || css.match(/rgba?\((\d+), (\d+), (\d+)/);
      const v = m.slice(1, 4).map(Number).map((x) => (css.startsWith("color(") ? x : x / 255));
      const [r, g, b] = v.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    return [...document.querySelectorAll('.bd-tile[data-cat="daily"] .bd-cover')].map((c) => {
      const side = c.getBoundingClientRect().width;
      const sizes = [...c.querySelectorAll(".bd-cover-photo")].map((p) => Math.round((p.getBoundingClientRect().width / side) * 100));
      const bg = getComputedStyle(c.querySelector(".bd-cover-bg")).fill;
      const fg = getComputedStyle(c.querySelector(".bd-cover-title")).color;
      const [l1, l2] = [lum(bg), lum(fg)].sort((a, b) => b - a);
      const title = c.querySelector(".bd-cover-title").getBoundingClientRect();
      const overlaps = [...c.querySelectorAll(".bd-cover-photo")].some((p) => { const r = p.getBoundingClientRect(); return r.bottom > c.querySelector(".bd-cover-text").getBoundingClientRect().top + 1; });
      return { sizes, tint: c.style.getPropertyValue("--bd-cover-tint"), bg, contrast: Math.round(((l1 + 0.05) / (l2 + 0.05)) * 10) / 10, overlaps, inFront: c.querySelector(".bd-cover-photos").lastElementChild.classList.contains("bd-cover-photo-1") };
    });
  });
  check("daily covers: the artists' photos are large (lead ≥ 38 %, others ≥ 30 % of the side), lead in front, clear of the text", photos.length >= 3 && photos.every((p) => p.sizes[p.sizes.length - 1] >= 38 && p.sizes.slice(0, -1).every((x) => x >= 30) && p.inFront && !p.overlaps), JSON.stringify(photos.map((p) => [p.sizes, p.inFront, p.overlaps])));
  check("daily covers: each takes its lead artist's color (two mixes, two tints)", photos.every((p) => p.tint) && new Set(photos.map((p) => p.bg)).size >= 2, JSON.stringify(photos.map((p) => [p.tint, p.bg])));
  check("daily covers: the title stays readable on the tint (contrast ≥ 4.5:1)", photos.every((p) => p.contrast >= 4.5), JSON.stringify(photos.map((p) => p.contrast)));
  await page.locator('.bd-home-sec[data-bd-sec="daily"]').scrollIntoViewIfNeeded();
  await shot("reco-daily-dark");
  await P(() => __betterDeezer.theme("light"));
  await page.waitForTimeout(150);
  check("daily covers: still readable in the light theme (contrast ≥ 4.5:1)", await P(() => [...document.querySelectorAll('.bd-tile[data-cat="daily"] .bd-cover')].every((c) => { const rgb = (s) => (s.match(/[\d.]+/g) || []).slice(0, 3).map(Number); const isSrgb = (s) => s.startsWith("color("); const L = (s) => rgb(s).map((x) => (isSrgb(s) ? x : x / 255)).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)).reduce((a, x, i) => a + x * [0.2126, 0.7152, 0.0722][i], 0); const a = L(getComputedStyle(c.querySelector(".bd-cover-bg")).fill), b = L(getComputedStyle(c.querySelector(".bd-cover-title")).color); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) >= 4.5; })));
  await shot("reco-daily-light");
  await P(() => __betterDeezer.theme("dark"));
  check("covers: titles in the cover (Mix du jour 1, Découvertes, Chill…)", covers.some((c) => c.title === "Mix du jour 1") && covers.some((c) => c.title === "Découvertes") && covers.some((c) => c.title === "Chill"), covers.map((c) => c.title).join(", "));
  const moodIcons = covers.filter((c) => c.cat === "mood").map((c) => [c.title, c.icon]);
  check("mood covers: each shows its own icon (Chill leaf, Concentration target, Énergie bolt, Fête popper, Nuit moon)", JSON.stringify(moodIcons) === JSON.stringify([["Chill", "chill"], ["Concentration", "focus"], ["Énergie", "energy"], ["Fête", "party"], ["Nuit", "night"]]), JSON.stringify(moodIcons));
  const kindIcons = Object.fromEntries(covers.filter((c) => c.cat === "foryou" || c.cat === "weekly").map((c) => [c.title, c.icon]));
  check("For you, Découverte, Redécouverte and the week have their own icon; daily mixes keep the mark", kindIcons["Pour toi"] === "foryou" && kindIcons["Découverte"] === "discovery" && kindIcons["Redécouverte"] === "rediscover" && kindIcons["Découvertes"] === "weekly" && covers.filter((c) => c.cat === "daily").every((c) => !c.icon && c.mark), JSON.stringify(kindIcons));
  check("covers with an icon: the icon is the accent (accent color), the arcs stay neutral", covers.filter((c) => c.icon).every((c) => c.accents === 1 && c.iconColor !== "" && c.iconColor !== "rgba(0, 0, 0, 0)"), JSON.stringify(covers.filter((c) => c.icon).map((c) => [c.title, c.accents, c.iconColor])));
  const sizes = [...new Set(covers.map((c) => c.titlePx))];
  check("one title size across the row (Concentration breaks instead of shrinking)", sizes.length === 1 && covers.every((c) => !c.clipped), JSON.stringify(sizes));
  await page.locator('.bd-home-sec[data-bd-sec="moods"]').scrollIntoViewIfNeeded();
  await shot("reco-moods-dark");
  await P(() => __betterDeezer.theme("light"));
  await page.waitForTimeout(150);
  await shot("reco-moods-light");
  await P(() => __betterDeezer.theme("dark"));
  const crossing = await P(() =>
    [...document.querySelectorAll('.bd-carousel .bd-tile:not([data-cat="mood"]) .bd-cover')].flatMap((c) =>
      [...c.querySelectorAll("circle.bd-cover-arc")]
        .map((k) => [+k.getAttribute("cx"), +k.getAttribute("cy"), +k.getAttribute("r")])
        .filter(([x, y, r]) => Math.hypot(Math.max(6 - x, 0, x - 86), Math.max(44 - y, 0, y - 96)) < r)
        .map(() => c.querySelector(".bd-cover-title").textContent)
    )
  );
  check("covers: no arc runs through the text area (eyebrow, title, avatars)", crossing.length === 0, crossing.join(", "));
  const fill = () => P(() => getComputedStyle(document.querySelector(".bd-cover-bg")).fill);
  const darkFill = await fill();
  await page.locator('.bd-home-sec[data-bd-sec="foryou"]').scrollIntoViewIfNeeded();
  await shot("reco-covers-dark");
  await P(() => __betterDeezer.theme("light"));
  await page.waitForTimeout(150);
  const lightFill = await fill();
  await shot("reco-covers-light");
  check("covers follow the theme live (dark → light)", darkFill !== lightFill && darkFill === (await P(() => "rgb(28, 26, 31)")) && lightFill === "rgb(236, 233, 229)", `${darkFill} → ${lightFill}`);
  await P(() => __betterDeezer.theme("dark"));
  await P(async () => { const r = await fetch("https://raw.githubusercontent.com/Gabizoc/Better-Deezer/main/themes/index.json").then((x) => x.json()); __betterDeezer.themes.install(r.themes.find((t) => t.id === "aurora") || r.themes[0]); __betterDeezer.themes.activate((r.themes.find((t) => t.id === "aurora") || r.themes[0]).id); });
  await page.waitForTimeout(200);
  const auroraFill = await fill();
  await shot("reco-covers-community");
  check("covers follow a community theme too", auroraFill !== darkFill, `${darkFill} → ${auroraFill}`);
  await P(() => __betterDeezer.themes.activate("graphite"));
  await page.waitForTimeout(100);
  const resumeTile = await P(() => { const t = document.querySelector('.bd-home-sec[data-bd-sec="foryou"] .bd-tile'); return t ? { cat: t.dataset.cat, title: t.querySelector(".bd-tile-title").textContent, sub: t.querySelector(".bd-tile-sub").textContent } : null; });
  check("after a reload: a “Resume your mix” tile at the start of “Pour toi”", resumeTile?.cat === "resume" && resumeTile.title === "Discovery" && resumeTile.sub === "Reprendre votre mix", JSON.stringify(resumeTile));
  await page.locator('.bd-home-sec[data-bd-sec="foryou"]').scrollIntoViewIfNeeded();
  await shot("reco-home");
  await page.screenshot({ path: join(out, "reco-sections-dark.png"), fullPage: true });
  await P(() => __betterDeezer.theme("light"));
  await page.waitForTimeout(150);
  await page.screenshot({ path: join(out, "reco-sections-light.png"), fullPage: true });
  await P(() => __betterDeezer.theme("dark"));
  await P(() => (__player.calls.length = 0));
  await page.locator('.bd-home-sec .bd-tile[data-cat="resume"]').hover();
  await page.locator('.bd-home-sec .bd-tile[data-cat="resume"] .bd-tile-play').click();
  await page.waitForFunction(() => __player.calls.some((c) => !c.addQueue) && /En lecture/.test(document.querySelector('.bd-home-sec .bd-tile[data-now] .bd-tile-sub')?.textContent || ""), null, { timeout: 6000 }).catch(() => {});
  const resumed = await P(async () => ({ ids: __player.calls.find((c) => !c.addQueue)?.id || [], key: document.querySelector(".bd-home-sec .bd-tile[data-now]")?.dataset.key, resumeTile: !!document.querySelector('.bd-home-sec .bd-tile[data-cat="resume"]'), tiles: [...document.querySelectorAll(".bd-home-sec .bd-tile")].map((t) => `${t.dataset.key}:${t.dataset.now || ""}`).join(" "), player: await __betterDeezer.reco.player() }));
  check("Resume your mix: plays on from the track it was on, then the tile goes", resumed.ids.length >= 10 && !resumed.resumeTile, JSON.stringify({ n: resumed.ids.length, key: resumed.key, tile: resumed.resumeTile, tiles: resumed.tiles, song: resumed.player?.song?.id, ctx: resumed.player?.context }));
  // Sections: each holds its own kind of mix.
  const bySec = await P(() => Object.fromEntries([...document.querySelectorAll(".bd-home-sec")].map((s) => [s.dataset.bdSec, [...s.querySelectorAll(".bd-tile")].map((t) => t.dataset.cat)])));
  check("sections: “Pour toi” (For you ×3 + the week), “Tes mix du jour” (daily), “Selon l'ambiance” (5 moods)", bySec.foryou.join() === "foryou,foryou,foryou,weekly" && bySec.daily.length >= 3 && bySec.daily.every((c) => c === "daily") && bySec.moods.length === 5 && bySec.moods.every((c) => c === "mood"), JSON.stringify(bySec));
  // The round button on a ready tile plays at once (no computing).
  await page.locator('.bd-home-sec[data-bd-sec="moods"] .bd-tile').first().hover();
  await P(() => (__player.calls.length = 0, (window.__t0 = performance.now())));
  await page.locator('.bd-home-sec[data-bd-sec="moods"] .bd-tile .bd-tile-play').first().click();
  await page.waitForFunction(() => __player.calls.some((c) => !c.addQueue), null, { timeout: 6000 }).catch(() => {});
  const instant = await P(() => ({ ms: Math.round(performance.now() - window.__t0), n: __player.calls.find((c) => !c.addQueue)?.id.length, kind: __betterDeezer.reco.stats().lastMix?.kind, page: !!document.getElementById("bd-mixpage") }));
  check("a ready tile's play button plays in one click, without computing or opening the page", instant.n === 20 && instant.ms < 300 && !instant.page, JSON.stringify(instant));
  await page.waitForFunction(() => document.querySelector('.bd-carousel .bd-tile[data-now="playing"]'), null, { timeout: 4000 }).catch(() => {});
  const nowTile = await P(() => { const t = document.querySelector('.bd-carousel .bd-tile[data-now="playing"]'); return t ? { title: t.querySelector(".bd-tile-title").textContent, eq: getComputedStyle(t.querySelector(".bd-eq")).display } : null; });
  check("the playing tile shows an equalizer", nowTile && nowTile.eq === "flex" && nowTile.title === "Chill", JSON.stringify(nowTile));
  await page.locator('.bd-carousel .bd-tile[data-now]').hover();
  await page.locator('.bd-carousel .bd-tile[data-now] .bd-tile-play').click();
  await page.waitForTimeout(200);
  check("the playing tile's play button toggles pause / resume (Deezer's play button)", (await P(() => window.__plays)) === 1);
  // Keyboard: Space plays the focused tile (Enter opens it).
  await P(() => (__player.calls.length = 0));
  await page.locator('.bd-carousel .bd-tile[data-cat="weekly"] .bd-tile-btn').focus();
  check("weekly discoveries: “New” until played", await P(() => document.querySelector('.bd-carousel .bd-tile[data-cat="weekly"] .bd-tile-badge')?.textContent === "Nouveau"));
  await page.keyboard.press("Space");
  await page.waitForFunction(() => __player.calls.some((c) => !c.addQueue) && /En lecture · 1/.test(document.querySelector('.bd-home-sec .bd-tile[data-cat="weekly"] .bd-tile-sub')?.textContent || ""), null, { timeout: 6000 }).catch(() => {});
  const wk = await P(() => ({ n: __player.calls.find((c) => !c.addQueue)?.id.length, badge: !!document.querySelector('.bd-carousel .bd-tile[data-cat="weekly"] .bd-tile-badge'), status: document.querySelector('.bd-home-sec .bd-tile[data-cat="weekly"] .bd-tile-sub').textContent, page: !!document.getElementById("bd-mixpage") }));
  check("Space on a focused tile plays it; the weekly badge goes; “En lecture · 1/20” under it", wk.n === 20 && !wk.badge && !wk.page && wk.status === "En lecture · 1/20", JSON.stringify(wk));

  // ---------- The mix page: Deezer's playlist page, as our skin draws it ----------
  // Native reference: test/fixtures/native-playlist.json (test/record-native-metrics.mjs, live page).
  const nativeRef = JSON.parse(readFileSync(join(root, "test/fixtures/native-playlist.json"), "utf8"));
  /** Same measures as the recorder, on the mix page. */
  const measureMix = () => {
    const cs = (el) => getComputedStyle(el);
    const rect = (el) => el.getBoundingClientRect();
    const q = (s, r = document) => r.querySelector(s);
    const px = (v) => Math.round(parseFloat(v) * 100) / 100;
    const font = (el) => ({ size: px(cs(el).fontSize), weight: cs(el).fontWeight, line: px(cs(el).lineHeight), color: cs(el).color });
    const root = q("#bd-mixpage");
    const head = q('[data-bd="page-header"]', root);
    const holder = head.parentElement;
    const cover = q('[data-bd-role="page-cover"]', root);
    const title = q('[data-bd-role="page-title"]', root);
    const sub = q('[data-testid="masthead-subtitle"]', root);
    const meta = sub.nextElementSibling;
    const tb = q(".bd-mp-toolbar", root);
    const play = q(".bd-mp-play", root);
    const tool = q(".bd-mp-tool", root);
    const search = q(".bd-mp-search", root);
    const grid = q('[data-bd-role="track-grid"]', root);
    const hdr = q(".bd-mp-headrow", grid);
    const row = grid.querySelectorAll('[data-bd-role="track-row"]')[1];
    const g = rect(grid);
    const content = g.width - px(cs(row.firstElementChild).paddingLeft) - px(cs(row.firstElementChild).paddingRight);
    const cols = [...hdr.querySelectorAll('[role="columnheader"]')].map((c) => ({ label: c.textContent.trim(), x: px(rect(c).left - g.left), w: px(rect(c).width), ml: px(cs(c).marginLeft) }));
    const thumb = q('[data-testid="cover"]', row);
    const heart = q(".bd-mp-heart", row);
    const check = q('[data-testid="select_button"]', row);
    return {
      header: { radius: px(cs(head).borderTopLeftRadius), padding: [cs(head).paddingTop, cs(head).paddingRight, cs(head).paddingBottom, cs(head).paddingLeft].map(px), gap: px(cs(head).gap), holderPadding: [px(cs(holder).paddingLeft), px(cs(holder).paddingRight)], holderMarginTop: px(cs(holder).marginTop) },
      cover: { w: px(rect(cover).width), radius: px(cs(cover).borderTopLeftRadius), shadow: cs(cover).boxShadow },
      title: { ...font(title), letter: px(cs(title).letterSpacing), family: cs(title).fontFamily, mt: px(cs(title).marginTop), mb: px(cs(title).marginBottom) },
      subtitle: { ...font(sub), gap: px(cs(sub).gap), link: font(q("a", sub)) },
      meta: { mt: px(cs(meta).marginTop), item: font(q("p", meta)), sep: getComputedStyle(meta.children[1], "::before").content, sepMargin: getComputedStyle(meta.children[1], "::before").margin },
      toolbar: { mt: px(cs(tb.parentElement).marginTop), mb: px(cs(tb.parentElement).marginBottom), h: px(rect(tb).height), gap: px(cs(tb).gap) },
      play: { w: px(rect(play).width), radius: px(cs(play).borderTopLeftRadius), bg: cs(play).backgroundColor, icon: px(rect(q("svg", play)).width) },
      tool: { w: px(rect(tool).width), radius: px(cs(tool).borderTopLeftRadius), bg: cs(tool).backgroundColor, color: cs(tool).color, icon: px(rect(q("svg", tool)).width) },
      search: { w: px(rect(search).width), h: px(rect(search).height), padLeft: px(cs(search).paddingLeft), size: px(cs(search).fontSize), weight: cs(search).fontWeight, bg: cs(search).backgroundColor, radius: px(cs(search).borderTopLeftRadius), icon: px(rect(q(".bd-mp-searchbox > svg", root)).width), iconX: px(rect(q(".bd-mp-searchbox > svg", root)).left - rect(search).left) },
      headRow: { h: px(rect(hdr).height), padding: px(cs(hdr).paddingLeft), border: `${cs(hdr).borderBottomWidth} ${cs(hdr).borderBottomStyle} ${cs(hdr).borderBottomColor}`, label: font(q("button", hdr)) },
      columns: { content: px(content), list: cols },
      row: { h: px(rect(row).height), radius: px(cs(row).borderTopLeftRadius), padX: px(cs(row.firstElementChild).paddingLeft), title: font(q('[data-testid="title"]', row)), artist: font(q('[data-testid="artist"]', row)), duration: font(q('[data-testid="duration"]', row)) },
      thumb: { w: px(rect(thumb).width), radius: px(cs(thumb).borderTopLeftRadius) },
      heart: { w: px(rect(heart).width), icon: px(rect(q("svg", heart)).width), opacity: cs(heart).opacity },
      check: { w: px(rect(check).width), radius: px(cs(q("span", check)).borderTopLeftRadius), border: cs(q("span", check)).borderTopWidth, opacity: cs(check).opacity }
    };
  };
  /** Differences between our measures and the native ones for `keys` (0.5 px tolerance on numbers). */
  const diff = (ours, native, keys) => {
    const out = [];
    const walk = (a, b, path) => {
      if (typeof b === "number") return Math.abs((a ?? NaN) - b) > 0.5 && out.push(`${path}: ${a} ≠ ${b}`);
      if (b && typeof b === "object" && !Array.isArray(b)) return Object.keys(b).forEach((k) => walk(a?.[k], b[k], `${path}.${k}`));
      if (Array.isArray(b)) return b.forEach((v, i) => walk(a?.[i], v, `${path}[${i}]`));
      if (b !== null && a !== b) out.push(`${path}: ${a} ≠ ${b}`);
    };
    for (const k of keys) walk(ours[k], native[k], k);
    return out;
  };
  const histBefore = await P(() => history.length);
  await page.locator('.bd-carousel .bd-tile[data-key="foryou"] .bd-tile-btn').focus();
  await page.keyboard.press("Enter");
  await page.waitForSelector('#bd-mixpage [data-bd-role="track-row"]', { timeout: 6000 }).catch(() => {});
  await page.mouse.move(5, 300);
  const mp = await P(() => {
    const el = document.getElementById("bd-mixpage");
    if (!el) return null;
    return {
      title: el.querySelector('[data-bd-role="page-title"]').textContent,
      cover: !!el.querySelector('[data-bd-role="page-cover"] .bd-cover svg'),
      withLine: el.querySelector('[data-testid="masthead-subtitle"]').textContent,
      withLinks: el.querySelectorAll('[data-testid="masthead-subtitle"] a').length,
      meta: [...el.querySelectorAll(".bd-mp-metalist p")].map((p) => p.textContent),
      noClose: !el.querySelector(".bd-mp-close, .bd-mp-eyebrow, .bd-mp-foot"),
      rows: el.querySelectorAll('[data-bd-role="track-row"]').length,
      heads: [...el.querySelectorAll('.bd-mp-headrow [role="columnheader"]')].map((h) => h.textContent.trim() || h.querySelector("[aria-label]")?.getAttribute("aria-label") || ""),
      deezerHidden: getComputedStyle(document.getElementById("page_content")).display === "none",
      rail: getComputedStyle(document.querySelector(".css-side")).display !== "none",
      toolbar: [...el.querySelectorAll(".bd-mp-toolbar button")].map((b) => b.getAttribute("aria-label")),
      chip: el.querySelector(".bd-mp-actions .bd-chip.bd-explicit-toggle")?.textContent,
      search: el.querySelector(".bd-mp-search")?.placeholder,
      artistLink: el.querySelector('.bd-mp-c-artist a[data-testid="artist"]')?.getAttribute("href"),
      albumLink: el.querySelector('.bd-mp-c-album a[data-testid="album"]')?.getAttribute("href"),
      noNumbers: !el.querySelector(".bd-mp-num"),
      state: history.state?.bdMix?.kind,
      hist: history.length,
      url: location.href
    };
  });
  check("mix page: opens on Enter in Deezer's content area (rail kept, Deezer's page hidden)", mp && mp.deezerHidden && mp.rail, JSON.stringify(mp && { hidden: mp.deezerHidden, rail: mp.rail }));
  check("mix page: native header: cover, title, “Avec …” (links) and “N titres • duration”; no close button, no kicker, no footer", mp && mp.cover && mp.title === "Pour toi" && /^Avec .+/.test(mp.withLine) && mp.withLinks >= 1 && /^\d+ titres$/.test(mp.meta[0]) && /^(\d+ h )?\d+ minutes$/.test(mp.meta[1]) && mp.noClose, JSON.stringify(mp && [mp.title, mp.withLine, mp.meta, mp.noClose]));
  check("mix page: native action bar: Play, “⋯”, the filled explicit pill, the search field", mp && mp.toolbar.join("|") === "Écouter|Afficher le menu" && mp.chip === "Masquer les titres explicites" && mp.search === "Rechercher parmi les titres", JSON.stringify(mp && [mp.toolbar, mp.chip, mp.search]));
  check("mix page: native columns, no number column (Titre, Artiste, Album, duration, Pop., checkbox)", mp && mp.rows >= 20 && mp.noNumbers && mp.heads.join("|") === "Titre|Artiste|Album|Durée|Pop.|Tout sélectionner", JSON.stringify(mp && [mp.rows, mp.heads]));
  check("mix page: a history entry with the same URL (Deezer's router untouched)", mp && mp.state === "foryou" && mp.hist === histBefore + 1 && mp.url === "https://www.deezer.com/fr/", JSON.stringify(mp && [mp.state, mp.hist, histBefore, mp.url]));
  check("mix page: artist and album names link to Deezer's own pages", mp && /^\/fr\/artist\/\d+$/.test(mp.artistLink || "") && /^\/fr\/album\/\d+$/.test(mp.albumLink || ""), `${mp?.artistLink} ${mp?.albumLink}`);
  // Same computed styles as the native page (dark, then light).
  for (const theme of ["dark", "light"]) {
    await P((t) => __betterDeezer.theme(t), theme);
    await page.mouse.move(5, 300);
    await page.waitForTimeout(200);
    const ours = await P(measureMix);
    // align-items: Deezer reports "flow-end", our card "flex-end": both put the text at the bottom.
    const ref = { ...nativeRef[theme], header: { ...nativeRef[theme].header, align: null } };
    const blocks = { header: ["header", "cover", "title", "subtitle", "meta"], "action bar": ["toolbar", "play", "tool"], search: ["search"], "column headers": ["headRow"], rows: ["row", "thumb", "heart", "check"] };
    for (const [name, keys] of Object.entries(blocks)) {
      const d = diff(ours, ref, keys);
      check(`mix page = native playlist page (${theme}): ${name}`, d.length === 0, d.slice(0, 6).join(" | "));
    }
    // Columns: Deezer's rules at our width (artist and album 15 % of the row, 40 px columns, 32 px apart).
    const c = ours.columns;
    const byLabel = (l) => c.list.find((x) => x.label === l);
    const colOk = byLabel("Titre").x === 8 && Math.abs(byLabel("Artiste").w - 0.15 * c.content) <= 0.6 && Math.abs(byLabel("Album").w - 0.15 * c.content) <= 0.6 && c.list.slice(1).every((x) => x.ml === 32) && c.list.slice(3).every((x) => x.w === 40) && nativeRef[theme].columns.list.slice(1).every((x) => x.ml === 32);
    check(`mix page = native playlist page (${theme}): column positions follow Deezer's rules`, colOk, JSON.stringify(c.list.map((x) => [x.label, x.x, x.w, x.ml])));
    await shot(`reco-mixpage-${theme}`);
    // Side by side with the native page as recorded (test/fixtures/native-playlist-<theme>.jpg).
    const mine = (await page.screenshot()).toString("base64");
    const native = readFileSync(join(root, `test/fixtures/native-playlist-${theme}.jpg`)).toString("base64");
    const sbs = await context.newPage();
    await sbs.setViewportSize({ width: 1440, height: 500 });
    await sbs.setContent(`<body style="margin:0;background:#111;color:#eee;font:600 14px system-ui;display:flex;gap:8px;padding:8px"><figure style="margin:0;flex:1"><figcaption>Mix page (fixture)</figcaption><img style="width:100%" src="data:image/png;base64,${mine}"></figure><figure style="margin:0;flex:1"><figcaption>Deezer playlist page, skinned (live, recorded)</figcaption><img style="width:100%" src="data:image/jpeg;base64,${native}"></figure></body>`);
    await sbs.screenshot({ path: join(out, `mixpage-vs-native-${theme}.png`), fullPage: true });
    await sbs.close();
  }
  await P(() => __betterDeezer.theme("dark"));
  // Hover: Deezer's row hover, the cover's play button, heart and "⋯" shown.
  await page.locator('#bd-mixpage [data-bd-role="track-row"]').nth(2).hover();
  await page.waitForTimeout(250);
  const hover = await P(() => {
    const row = document.querySelectorAll('#bd-mixpage [data-bd-role="track-row"]')[2];
    const btn = row.querySelector(".bd-mp-thumbplay button");
    const r = btn.getBoundingClientRect();
    return { rowBg: getComputedStyle(row).backgroundColor, thumbPlay: { w: Math.round(r.width), bg: getComputedStyle(btn).backgroundColor, radius: parseFloat(getComputedStyle(btn).borderTopLeftRadius) }, heartOpacity: getComputedStyle(row.querySelector(".bd-mp-heart")).opacity, playVisible: getComputedStyle(row.querySelector(".bd-mp-thumbplay")).opacity };
  });
  const hd = diff(hover, nativeRef.dark.hover, ["rowBg", "thumbPlay", "heartOpacity"]);
  check("mix page = native playlist page: row hover (background, the cover's play button, heart)", hd.length === 0 && hover.playVisible === "1", hd.join(" | "));
  // Play from row 3 (double-click): the whole list from that index, the row lit like Deezer's, with the equalizer.
  await P(() => (__player.calls.length = 0));
  const row3 = await P(() => document.querySelectorAll('#bd-mixpage [data-bd-role="track-row"]')[2].dataset.id);
  await page.locator('#bd-mixpage [data-bd-role="track-row"]').nth(2).locator('[data-testid="duration"]').dblclick();
  await page.waitForFunction((id) => __player.calls.some((c) => !c.addQueue) && document.querySelector(`#bd-mixpage [data-bd-role="track-row"][data-id="${id}"][data-bd-playing="true"]`), row3, { timeout: 6000 }).catch(() => {});
  await page.mouse.move(5, 300);
  await page.waitForFunction((id) => document.querySelector(`#bd-mixpage [data-bd-role="track-row"][data-id="${id}"][data-bd-state="playing"]`), row3, { timeout: 4000 }).catch(() => {});
  await page.waitForTimeout(400); // colors ease in
  const fromRow = await P((id) => {
    const lit = [...document.querySelectorAll('#bd-mixpage [data-bd-role="track-row"][data-bd-playing="true"]')];
    const r = lit[0];
    return { call: __player.calls.find((c) => !c.addQueue), cur: dzPlayer.getCurrentSong()?.SNG_ID, rows: document.querySelectorAll('#bd-mixpage [data-bd-role="track-row"]').length, lit: lit.map((x) => x.dataset.id), id, playing: r && { bg: getComputedStyle(r).backgroundColor, title: getComputedStyle(r.querySelector('[data-testid="title"]')).color, artist: getComputedStyle(r.querySelector('[data-testid="artist"]')).color, thumbPlay: getComputedStyle(r.querySelector(".bd-mp-thumbplay")).opacity, eq: getComputedStyle(r.querySelector(".bd-mp-thumbplay .bd-eq")).display } };
  }, row3);
  check("mix page: double-click on row 3 plays the mix from that row (dzPlayer.play index 2)", fromRow.call?.index === 2 && fromRow.call.id.length === fromRow.rows && fromRow.cur === row3, JSON.stringify({ index: fromRow.call?.index, n: fromRow.call?.id.length, rows: fromRow.rows, cur: fromRow.cur, row3 }));
  const pd = fromRow.playing ? diff(fromRow.playing, nativeRef.dark.playing, ["bg", "title", "artist", "thumbPlay"]) : ["no playing row"];
  check("mix page = native playlist page: the playing row (background, accent title and artist), with the equalizer", fromRow.lit.length === 1 && fromRow.lit[0] === row3 && pd.length === 0 && fromRow.playing.eq === "flex", JSON.stringify({ lit: fromRow.lit, pd, eq: fromRow.playing?.eq }));
  // The cover's play button on the playing row pauses / resumes (Deezer's play button); the big Play too.
  await P(() => (window.__plays = 0));
  await page.locator('#bd-mixpage [data-bd-role="track-row"]').nth(2).hover();
  await page.locator('#bd-mixpage [data-bd-role="track-row"]').nth(2).locator(".bd-mp-thumbplay button").click();
  await page.waitForTimeout(250);
  await page.locator("#bd-mixpage .bd-mp-play").click();
  await page.waitForTimeout(250);
  check("mix page: on the playing mix, the row's play button and the big Play pause / resume (Deezer's own button)", (await P(() => window.__plays)) === 2 && (await P(() => __player.calls.filter((c) => !c.addQueue).length)) === 1);
  // The cover's play button of another row (extension bridge): plays from that row.
  await P(() => localStorage.setItem("bd:dz:bridge", "1"));
  await page.addScriptTag({ path: join(root, "extension/page-bridge.js") });
  await P(() => (__player.calls.length = 0));
  await page.locator('#bd-mixpage [data-bd-role="track-row"]').nth(4).hover();
  await page.locator('#bd-mixpage [data-bd-role="track-row"]').nth(4).locator(".bd-mp-thumbplay button").click();
  await page.waitForFunction(() => __player.calls.some((c) => !c.addQueue), null, { timeout: 6000 }).catch(() => {});
  check("mix page (extension bridge): a row's cover play button plays from that row", (await P(() => __player.calls.find((c) => !c.addQueue)?.index)) === 4);
  await P(() => localStorage.removeItem("bd:dz:bridge"));
  // Enter on a focused row plays it.
  await P(() => (__player.calls.length = 0));
  await page.locator('#bd-mixpage [data-bd-role="track-row"]').nth(6).focus();
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => __player.calls.some((c) => !c.addQueue), null, { timeout: 6000 }).catch(() => {});
  check("mix page: Enter on a focused row plays from it", (await P(() => __player.calls.find((c) => !c.addQueue)?.index)) === 6);
  // "Hide explicit tracks": the rows and what plays.
  const expl = await P(() => ({ total: document.querySelectorAll('#bd-mixpage [data-bd-role="track-row"]').length, explicit: document.querySelectorAll('#bd-mixpage [data-bd-role="track-row"][data-explicit="true"]').length, badge: !!document.querySelector('#bd-mixpage [data-explicit="true"] [data-testid="ExplicitIcon"]') }));
  await page.click("#bd-mixpage .bd-explicit-toggle");
  await P(() => (__player.calls.length = 0));
  await page.locator('#bd-mixpage [data-bd-role="track-row"]').first().locator('[data-testid="duration"]').dblclick();
  await page.waitForFunction(() => __player.calls.some((c) => !c.addQueue), null, { timeout: 6000 }).catch(() => {});
  const hidden = await P(() => ({ rows: document.querySelectorAll('#bd-mixpage [data-bd-role="track-row"]').length, explicitLeft: document.querySelectorAll('#bd-mixpage [data-explicit="true"]').length, queued: __player.calls.find((c) => !c.addQueue)?.id.length, pressed: document.querySelector("#bd-mixpage .bd-explicit-toggle").getAttribute("aria-pressed") }));
  check("mix page: “Hide explicit tracks” takes them out of the rows and of what plays", expl.explicit > 0 && expl.badge && hidden.pressed === "true" && hidden.explicitLeft === 0 && hidden.rows === expl.total - expl.explicit && hidden.queued === hidden.rows, JSON.stringify({ expl, hidden }));
  await page.click("#bd-mixpage .bd-explicit-toggle");
  // Search: rows filter live.
  const firstArtist = await P(() => document.querySelector('#bd-mixpage [data-bd-role="track-row"] [data-testid="artist"]').textContent);
  await page.fill("#bd-mixpage .bd-mp-search", firstArtist);
  const filtered = await P(() => [...document.querySelectorAll('#bd-mixpage [data-bd-role="track-row"]')].map((r) => r.textContent));
  check("mix page: the search field filters the rows as you type", filtered.length >= 1 && filtered.length < mp.rows && filtered.every((t) => t.toLowerCase().includes(firstArtist.toLowerCase())), `${filtered.length}/${mp.rows}`);
  await page.fill("#bd-mixpage .bd-mp-search", "");
  // Sort like Deezer's headers: A→Z, Z→A, then the mix's own order.
  const titles = () => P(() => [...document.querySelectorAll('#bd-mixpage [data-bd-role="track-row"] [data-testid="title"]')].map((t) => t.textContent));
  const original = await titles();
  const coll = new Intl.Collator("fr", { sensitivity: "base", numeric: true });
  await page.locator("#bd-mixpage .bd-mp-headrow button", { hasText: "Titre" }).click();
  const asc = await titles();
  await page.locator("#bd-mixpage .bd-mp-headrow button", { hasText: "Titre" }).click();
  const desc = await titles();
  const ariaDesc = await P(() => document.querySelector("#bd-mixpage .bd-mp-c-title[role=columnheader]").getAttribute("aria-sort"));
  await page.locator("#bd-mixpage .bd-mp-headrow button", { hasText: "Titre" }).click();
  const back = await titles();
  check("mix page: the Title header sorts A→Z, then Z→A, then back to the mix order (like Deezer's)", JSON.stringify(asc) === JSON.stringify([...original].sort(coll.compare)) && JSON.stringify(desc) === JSON.stringify([...original].sort(coll.compare).reverse()) && ariaDesc === "descending" && JSON.stringify(back) === JSON.stringify(original), `${asc.slice(0, 2)} / ${desc.slice(0, 2)} / ${ariaDesc}`);
  await page.locator("#bd-mixpage .bd-mp-headrow button", { hasText: "Durée" }).click().catch(() => page.locator('#bd-mixpage .bd-mp-headrow button[aria-label="Durée"]').click());
  const durs = await P(() => [...document.querySelectorAll('#bd-mixpage [data-testid="duration"]')].map((d) => d.textContent));
  check("mix page: the duration header sorts too", durs.every((d, i) => !i || d >= durs[i - 1]), durs.slice(0, 4).join(","));
  await page.locator('#bd-mixpage .bd-mp-headrow button[aria-label="Durée"]').click();
  await page.locator('#bd-mixpage .bd-mp-headrow button[aria-label="Durée"]').click();
  // Checkboxes: select two rows, the header's "⋯" offers the bulk actions; "Add to queue" queues both.
  for (const n of [1, 3]) {
    await page.locator('#bd-mixpage [data-bd-role="track-row"]').nth(n).hover();
    await page.locator('#bd-mixpage [data-bd-role="track-row"]').nth(n).locator('[data-testid="select_button"]').click();
  }
  const sel = await P(() => ({ ids: [...document.querySelectorAll('#bd-mixpage [data-bd-role="track-row"][aria-selected="true"]')].map((r) => r.dataset.id), bulk: !!document.querySelector("#bd-mixpage .bd-mp-headrow .bd-mp-bulk"), head: document.querySelector('#bd-mixpage .bd-mp-headrow [data-testid="select_button"]').getAttribute("aria-checked") }));
  await page.click("#bd-mixpage .bd-mp-headrow .bd-mp-bulk");
  const bulkLabels = await P(() => [...document.querySelectorAll("#bd-mp-menu .bd-mp-menu-item")].map((b) => b.textContent));
  await P(() => (__player.calls.length = 0));
  await page.locator("#bd-mp-menu .bd-mp-menu-item", { hasText: "Ajouter à la file d'attente" }).click();
  await page.waitForFunction(() => __player.calls.some((c) => c.addQueue), null, { timeout: 6000 }).catch(() => {});
  const bulkCall = await P(() => __player.calls.find((c) => c.addQueue));
  check("mix page: checkboxes select rows; the header “⋯” has the bulk actions; Add to queue queues the selection", sel.ids.length === 2 && sel.bulk && sel.head === "mixed" && ["Écouter juste après", "Ajouter à la file d'attente", "Ajouter à mes favoris", "Ajouter à une playlist...", "Retirer du mix"].every((l) => bulkLabels.includes(l)) && bulkCall?.id.join() === sel.ids.join(), JSON.stringify({ sel, bulkLabels, ids: bulkCall?.id }));
  await page.locator('#bd-mixpage .bd-mp-headrow [data-testid="select_button"]').click(); // clears the selection
  // The track menu: Deezer's menu look and order, every item does its job.
  const openMenu = async (n) => {
    await page.locator('#bd-mixpage [data-bd-role="track-row"]').nth(n).hover();
    await page.locator('#bd-mixpage [data-bd-role="track-row"]').nth(n).locator(".bd-mp-more").click();
    await page.waitForSelector("#bd-mp-menu .bd-mp-menu-item", { timeout: 3000 }).catch(() => {});
  };
  await openMenu(0);
  const menu = await P(() => {
    const m = document.getElementById("bd-mp-menu");
    const cs = getComputedStyle(m);
    const it = m.querySelector(".bd-mp-menu-item");
    const sep = m.querySelector(".bd-mp-menu-sep");
    const groups = [];
    let cur = [];
    for (const el of m.children) {
      if (el.matches(".bd-mp-menu-sep")) (groups.push(cur), (cur = []));
      else cur.push(el.textContent);
    }
    groups.push(cur);
    return {
      groups,
      m: { w: Math.round(m.getBoundingClientRect().width), padding: parseFloat(cs.paddingTop), radius: parseFloat(cs.borderTopLeftRadius), bg: cs.backgroundColor, border: `${cs.borderTopWidth} ${cs.borderTopColor}`, shadow: cs.boxShadow, item: { h: Math.round(it.getBoundingClientRect().height), padLeft: parseFloat(getComputedStyle(it).paddingLeft), size: parseFloat(getComputedStyle(it).fontSize), weight: getComputedStyle(it).fontWeight, gap: parseFloat(getComputedStyle(it).gap), radius: parseFloat(getComputedStyle(it).borderTopLeftRadius), color: getComputedStyle(it).color, icon: Math.round(it.querySelector("svg").getBoundingClientRect().width) } },
      sep: { h: Math.round(sep.getBoundingClientRect().height), margin: getComputedStyle(sep).marginTop }
    };
  });
  const md = diff(menu.m, nativeRef.dark.menu, ["w", "padding", "radius", "bg", "border", "shadow", "item"]);
  check("mix page = native track menu: size, padding, radius, 40 px items, 24 px icons, 16 px text, 1 px separators", md.length === 0 && menu.sep.h === 1 && menu.sep.margin === "4px", md.slice(0, 6).join(" | ") + JSON.stringify(menu.sep));
  check("mix page: track menu groups in order (mix from…; Deezer's own actions; ours)", JSON.stringify(menu.groups) === JSON.stringify([["Mix depuis ce titre", "Mix depuis l'artiste"], ["Écouter juste après", "Ajouter à la file d'attente", "Ajouter à mes favoris", "Ajouter à une playlist...", "Partager", "Aller à l'album", "Aller à l'artiste"], ["Plus comme ça", "Moins comme ça", "Retirer du mix", "Pourquoi ce titre ?"]]), JSON.stringify(menu.groups));
  await page.screenshot({ path: join(out, "reco-mixpage-menu.png") });
  const item = async (n, label) => {
    await openMenu(n);
    await page.locator("#bd-mp-menu .bd-mp-menu-item", { hasText: label }).first().click();
  };
  await P(() => (__player.calls.length = 0));
  await item(0, "Écouter juste après");
  await page.waitForFunction(() => __player.calls.some((c) => c.addQueue), null, { timeout: 6000 }).catch(() => {});
  check("track menu: Play next inserts right after the playing track", await P(() => { const c = __player.calls.find((x) => x.addQueue); return c && c.insertIndex === undefined && c.id.length === 1; }));
  await P(() => (__player.calls.length = 0));
  await item(0, "Ajouter à la file d'attente");
  await page.waitForFunction(() => __player.calls.some((c) => c.addQueue), null, { timeout: 6000 }).catch(() => {});
  check("track menu: Add to queue appends at the end", await P(() => { const c = __player.calls.find((x) => x.addQueue); return c && c.insertIndex !== undefined && c.id.length === 1; }));
  await P(() => { window.__copied = null; Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t) => (window.__copied = t) } }); });
  await item(0, "Partager");
  await page.waitForTimeout(150);
  check("track menu: Share copies the track's link", await P(() => /^https:\/\/www\.deezer\.com\/track\/\d+$/.test(window.__copied || "")));
  await item(0, "Pourquoi ce titre ?");
  await page.waitForTimeout(200);
  check("track menu: Why this track? explains it", await P(() => (document.querySelector(".bd-reco-toast")?.textContent || "").length > 10));
  const rowsBefore = await P(() => document.querySelectorAll('#bd-mixpage [data-bd-role="track-row"]').length);
  const removedId = await P(() => document.querySelector('#bd-mixpage [data-bd-role="track-row"]').dataset.id);
  await item(0, "Retirer du mix");
  check("track menu: Remove from the mix removes the row", await P((a) => !document.querySelector(`#bd-mixpage [data-bd-role="track-row"][data-id="${a.id}"]`) && document.querySelectorAll('#bd-mixpage [data-bd-role="track-row"]').length === a.n - 1, { id: removedId, n: rowsBefore }));
  const lessArtist = await P(() => document.querySelector('#bd-mixpage [data-bd-role="track-row"] [data-testid="artist"]').textContent);
  await item(0, "Moins comme ça");
  check("track menu: Less like this takes the artist out of the page and the mixes", await P((a) => ![...document.querySelectorAll('#bd-mixpage [data-testid="artist"]')].some((x) => x.textContent === a) && Object.values(JSON.parse(localStorage.getItem("bd:reco:less") || "{}")).some((t) => t > Date.now()), lessArtist));
  await P(() => (__player.calls.length = 0));
  await item(0, "Plus comme ça");
  await page.waitForFunction(() => /proches|Rien de proche/.test(document.querySelector(".bd-reco-toast")?.textContent || ""), null, { timeout: 8000 }).catch(() => {});
  check("track menu: More like this answers (close tracks next, or nothing close)", await P(() => /proches|Rien de proche/.test(document.querySelector(".bd-reco-toast")?.textContent || "")));
  // Favorites and playlists: writes only from a real click, logged in, optimistic with a revert on failure.
  const writesBefore = gwCalls.filter((m) => m === "song.addFavorites" || m === "song.removeFavorites").length;
  const synthetic = await P(() => __betterDeezer.reco.gwWrite("song.addFavorites", { IDS: ["3135556"] }, new MouseEvent("click")).then(() => "sent", (e) => e.message));
  check("heart: a write without a trusted click is refused before any request", /user click/.test(synthetic) && gwCalls.filter((m) => m === "song.addFavorites").length === writesBefore, synthetic);
  gw.user = 4242;
  // A row that is not a favorite yet (the log's liked tracks show a full heart).
  const hn = await P(() => [...document.querySelectorAll('#bd-mixpage [data-bd-role="track-row"]')].findIndex((r) => r.querySelector(".bd-mp-heart").getAttribute("aria-pressed") === "false"));
  const heartRow = () => page.locator('#bd-mixpage [data-bd-role="track-row"]').nth(hn);
  await heartRow().hover();
  await P(() => { window.__toasts = []; new MutationObserver(() => { const t = document.querySelector(".bd-reco-toast")?.textContent; if (t && window.__toasts[window.__toasts.length - 1] !== t) window.__toasts.push(t); }).observe(document.body, { childList: true, subtree: true, characterData: true }); });
  await heartRow().locator(".bd-mp-heart").click();
  await page.waitForTimeout(400);
  const heart = await P((n) => { const b = document.querySelectorAll('#bd-mixpage [data-bd-role="track-row"]')[n].querySelector(".bd-mp-heart"); return { toasts: window.__toasts, pressed: b.getAttribute("aria-pressed"), icon: b.querySelector("svg").dataset.testid, color: getComputedStyle(b.querySelector("svg")).color, accent: getComputedStyle(document.documentElement).getPropertyValue("--bd-accent").trim(), visible: getComputedStyle(b).opacity }; }, hn);
  check("heart: a click adds the favorite with Deezer's own call; the heart fills in the accent", heart.pressed === "true" && heart.icon === "HeartFilledIcon" && heart.color === "rgb(162, 56, 255)" && gwCalls.filter((m) => m === "song.addFavorites").length === writesBefore + 1, JSON.stringify(heart));
  gw.failWrites = true;
  await heartRow().hover();
  await heartRow().locator(".bd-mp-heart").click();
  await page.waitForTimeout(500);
  check("heart: when Deezer refuses, the heart goes back and a message says so", await P((n) => document.querySelectorAll('#bd-mixpage [data-bd-role="track-row"]')[n].querySelector(".bd-mp-heart").getAttribute("aria-pressed") === "true" && window.__toasts.some((t) => /non enregistré/.test(t)), hn));
  gw.failWrites = false;
  await openMenu(hn);
  check("track menu: a favorite offers “Retirer de mes favoris”", await P(() => [...document.querySelectorAll("#bd-mp-menu .bd-mp-menu-item")].some((b) => b.textContent === "Retirer de mes favoris")));
  await page.keyboard.press("Escape");
  await item(2, "Ajouter à une playlist...");
  await page.waitForSelector("#bd-mp-menu .bd-mp-menu-back", { timeout: 4000 }).catch(() => {});
  const lists = await P(() => [...document.querySelectorAll("#bd-mp-menu .bd-mp-menu-item")].map((b) => b.textContent));
  await page.locator("#bd-mp-menu .bd-mp-menu-item", { hasText: "Ma playlist" }).click();
  await page.waitForTimeout(400);
  check("track menu: Add to playlist lists your own playlists (Back first) and adds with Deezer's playlist.addSongs", lists.join("|") === "Retour|Ma playlist" && gwCalls.filter((m) => m === "playlist.addSongs").length === 1 && /Ajouté à Ma playlist/.test(await P(() => document.querySelector(".bd-reco-toast")?.textContent || "")), JSON.stringify({ lists, calls: gwCalls.slice(-3) }));
  gw.user = 0;
  // Mix from this track: a new mix starts.
  await P(() => (__player.calls.length = 0));
  await item(3, "Mix depuis ce titre");
  await page.waitForFunction(() => __player.calls.some((c) => !c.addQueue), null, { timeout: 8000 }).catch(() => {});
  check("track menu: Mix from this track starts a mix", await P(() => __player.calls.some((c) => !c.addQueue && c.id.length >= 10)));
  // Back closes, Forward reopens, Escape closes.
  await page.goBack();
  await page.waitForTimeout(200);
  const afterBack = await P(() => ({ page: !!document.getElementById("bd-mixpage"), shown: getComputedStyle(document.getElementById("page_content")).display !== "none", url: location.href }));
  check("mix page: Back closes it and shows Deezer's page again", !afterBack.page && afterBack.shown && afterBack.url === "https://www.deezer.com/fr/", JSON.stringify(afterBack));
  await page.goForward();
  await page.waitForSelector('#bd-mixpage [data-bd-role="track-row"]', { timeout: 4000 }).catch(() => {});
  check("mix page: Forward reopens it", await P(() => !!document.getElementById("bd-mixpage") && document.querySelector('#bd-mixpage [data-bd-role="page-title"]').textContent === "Pour toi"));
  await page.locator("#bd-mixpage .bd-mp-play").focus();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);
  check("mix page: Escape closes it (its history entry stays, without the mix)", await P((n) => !document.getElementById("bd-mixpage") && !history.state?.bdMix && history.length === n + 1, histBefore));
  // The track menu's "Go to artist", and a native link: both leave the page cleanly.
  await page.locator('.bd-carousel .bd-tile[data-key="foryou"] .bd-tile-btn').click();
  await page.waitForSelector('#bd-mixpage [data-bd-role="track-row"]', { timeout: 4000 }).catch(() => {});
  const goArtist = await P(() => document.querySelector('#bd-mixpage [data-bd-role="track-row"] [data-testid="artist"]').getAttribute("href"));
  await item(0, "Aller à l'artiste");
  await page.waitForTimeout(200);
  check("track menu: Go to artist closes the page and opens Deezer's artist page", await P((h) => !document.getElementById("bd-mixpage") && location.pathname === h, goArtist));
  await page.goto("https://www.deezer.com/fr/");
  await page.waitForSelector('.bd-carousel .bd-tile[data-key="foryou"]', { timeout: 8000 }).catch(() => {});
  await page.locator('.bd-carousel .bd-tile[data-key="foryou"] .bd-tile-btn').click();
  await page.waitForSelector('#bd-mixpage .bd-mp-c-artist a', { timeout: 6000 }).catch(() => {});
  const artistHref = await P(() => document.querySelector("#bd-mixpage .bd-mp-c-artist a").getAttribute("href"));
  await page.locator("#bd-mixpage .bd-mp-c-artist a").first().click();
  await page.waitForTimeout(200);
  check("mix page: an artist link closes it and goes to Deezer's artist page", await P((h) => !document.getElementById("bd-mixpage") && location.pathname === h && getComputedStyle(document.getElementById("page_content")).display !== "none", artistHref));
  // Hash routing (the Windows app): same page, same history behaviour.
  await page.goto("https://www.deezer.com/#/fr/");
  await page.waitForSelector('.bd-carousel .bd-tile[data-key="foryou"]', { timeout: 8000 }).catch(() => {});
  await page.locator('.bd-carousel .bd-tile[data-key="foryou"] .bd-tile-btn').click();
  await page.waitForSelector('#bd-mixpage [data-bd-role="track-row"]', { timeout: 8000 }).catch(() => {});
  const hashOpen = await P(() => ({ page: !!document.getElementById("bd-mixpage"), hash: location.hash, link: document.querySelector("#bd-mixpage .bd-mp-c-artist a")?.getAttribute("href") }));
  check("hash routing: the page opens, the URL keeps its hash, links are #/fr/artist/…", hashOpen.page && hashOpen.hash === "#/fr/" && /^#\/fr\/artist\/\d+$/.test(hashOpen.link || ""), JSON.stringify(hashOpen));
  await page.goBack();
  await page.waitForTimeout(200);
  check("hash routing: Back closes it, still on #/fr/", await P(() => !document.getElementById("bd-mixpage") && location.hash === "#/fr/"));
  await page.goForward();
  await page.waitForSelector("#bd-mixpage", { timeout: 4000 }).catch(() => {});
  await page.locator("#bd-mixpage .bd-mp-c-album a").first().click();
  await page.waitForTimeout(200);
  check("hash routing: an album link goes to #/fr/album/… and closes the page", await P(() => !document.getElementById("bd-mixpage") && /^#\/fr\/album\/\d+$/.test(location.hash)));
  // Home buttons (rail and top bar) while a mix opened from the home is shown:
  // same route, so Deezer's router does nothing; the page must still close.
  for (const [base, sel, label] of [
    ["https://www.deezer.com/fr/", '[data-bd="rail"] a[data-bd-nav="home"]', "rail Home"],
    ["https://www.deezer.com/fr/", '[data-bd="topbar"] .bd-home', "top-bar Home"],
    ["https://www.deezer.com/#/fr/", '[data-bd="rail"] a[data-bd-nav="home"]', "hash routing: rail Home"],
    ["https://www.deezer.com/#/fr/", '[data-bd="topbar"] .bd-home', "hash routing: top-bar Home"]
  ]) {
    await page.goto(base);
    await page.waitForSelector('.bd-carousel .bd-tile[data-key="foryou"]', { timeout: 8000 }).catch(() => {});
    if (base.includes("#")) await P(() => document.querySelectorAll('[data-bd="rail"] a[href^="/fr"]').forEach((a) => a.setAttribute("href", "#" + a.getAttribute("href"))));
    // An earlier mix entry right below (a mix visited before, as on a real
    // session): leaving must not land on it and reopen a page.
    await P(() => history.pushState({ bdMix: { kind: "discovery", seed: null, label: "Découverte" } }, "", location.href));
    const hist = await P(() => history.length);
    await page.locator('.bd-carousel .bd-tile[data-key="foryou"] .bd-tile-btn').click();
    await page.waitForSelector('#bd-mixpage [data-bd-role="track-row"]', { timeout: 8000 }).catch(() => {});
    const opened = await P(() => !!document.getElementById("bd-mixpage"));
    await page.locator(sel).first().click();
    await page.waitForTimeout(1200); // the page must not come back
    const after = await P(() => ({ page: !!document.getElementById("bd-mixpage"), shown: getComputedStyle(document.getElementById("page_content")).display !== "none", secs: document.querySelectorAll(".bd-home-sec").length, mix: !!history.state?.bdMix, len: history.length }));
    check(`mix page: ${label} closes it and shows the home again`, opened && !after.page && after.shown && after.secs > 0 && !after.mix, JSON.stringify({ opened, ...after, hist }));
  }
  await page.goto("https://www.deezer.com/fr/");
  await page.waitForSelector('.bd-home-sec[data-bd-sec="foryou"] .bd-tile[data-cat="weekly"]', { timeout: 12000 }).catch(() => {});
  await P(() => (__player.calls.length = 0));
  await page.locator('.bd-carousel .bd-tile[data-cat="weekly"] .bd-tile-btn').focus();
  await page.keyboard.press("Space");
  await page.waitForFunction(() => /En lecture · 1/.test(document.querySelector('.bd-home-sec .bd-tile[data-cat="weekly"] .bd-tile-sub')?.textContent || ""), null, { timeout: 6000 }).catch(() => {});
  // The "⋯" of "Pour toi": the Familiar ↔ Discovery dial and "Stop after this batch".
  await page.click('.bd-home-sec[data-bd-sec="foryou"] .bd-sec-more');
  await page.waitForSelector(".bd-sec-head .bd-mix-pop .bd-pop-stop", { timeout: 3000 }).catch(() => {});
  const pop = await P(async () => { const p = document.querySelector(".bd-sec-head .bd-mix-pop"); const st = await __betterDeezer.reco.player(); return p ? { slider: p.querySelector(".bd-range")?.value, stop: p.querySelector(".bd-pop-stop")?.textContent, inHead: !!p.closest('.bd-home-sec[data-bd-sec="foryou"] .bd-sec-head'), sub: document.querySelector('.bd-home-sec .bd-tile[data-cat="weekly"] .bd-tile-sub')?.textContent, song: st?.song?.id, ctx: st?.context?.id, calls: __player.calls.length } : null; });
  check("“Pour toi” ⋯: the Familiar ↔ Discovery dial and “Stop after this batch” while a mix plays", pop?.inHead && pop.slider === "30" && pop.stop === "Arrêter après ce lot", JSON.stringify(pop));
  await page.screenshot({ path: join(out, "reco-sections-popover.png") });
  await page.click(".bd-sec-head .bd-pop-stop");
  await page.waitForFunction(() => !document.querySelector(".bd-sec-head .bd-mix-pop"), null, { timeout: 3000 }).catch(() => {});
  await page.click('.bd-home-sec[data-bd-sec="foryou"] .bd-sec-more');
  await page.waitForSelector(".bd-sec-head .bd-pop-stop", { timeout: 3000 }).catch(() => {});
  check("“Stop after this batch” is taken (the ⋯ now offers “Keep it going”)", (await P(() => document.querySelector(".bd-sec-head .bd-pop-stop")?.textContent)) === "Continuer sans fin");
  await page.keyboard.press("Escape");
  // Hiding a kind of tile (home settings).
  await P(() => localStorage.setItem("bd:home:dailymixes", "false"));
  await page.reload();
  await page.waitForSelector(".bd-carousel .bd-tile", { timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(500);
  check("home settings: “Tes mix du jour” can be hidden, the other sections stay", await P(() => !document.querySelector('.bd-home-sec[data-bd-sec="daily"]') && !!document.querySelector('.bd-home-sec[data-bd-sec="foryou"]') && !!document.querySelector('.bd-home-sec[data-bd-sec="moods"]')));
  // Settings › Home lists our sections like Deezer's: hidden by title, like any other.
  await P(() => localStorage.setItem("bd:home:hidden", JSON.stringify(["Selon l'ambiance"])));
  await page.reload();
  await page.waitForSelector('.bd-home-sec[data-bd-sec="foryou"]', { timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(400);
  check("Settings › Home: our sections are listed with Deezer's and hide by title", await P(() => __betterDeezer && getComputedStyle(document.querySelector('.bd-home-sec[data-bd-sec="moods"]')).display === "none"));
  await P(() => localStorage.removeItem("bd:home:hidden"));
  await P(() => localStorage.removeItem("bd:home:dailymixes"));
  await page.goto("https://www.deezer.com/fr/artist/27");
  await page.waitForFunction(() => window.__betterDeezer, null, { timeout: 5000 });

  // Settings › Recommendations.
  await P(() => __betterDeezer.settings());
  await page.click('#bd-settings [data-tab="reco"]');
  await wait(200);
  const set = await P(() => {
    const body = document.querySelector("#bd-settings .bd-settings-body");
    const row = (label) => [...body.querySelectorAll(".bd-set-row")].find((r) => r.querySelector(".bd-set-label")?.textContent === label);
    return { labels: [...body.querySelectorAll(".bd-set-label")].map((l) => l.textContent), slider: body.querySelector(".bd-range")?.value, lb: row("ListenBrainz")?.querySelector("input").checked, deezer: row("Deezer")?.querySelector("input").disabled, sections: [...body.querySelectorAll("h3")].map((h) => h.textContent) };
  });
  check("settings: Recommendations tab with the Mix, sources, data and blocklist", set.sections.includes("Better Deezer Mix") && set.sections.includes("Sources") && set.sections.includes("Vos données") && set.sections.includes("Ne plus me recommander"), set.sections.join(" / "));
  check("settings: each home block can be hidden", ["Pour toi, Découverte, Redécouverte", "Tes mix du jour", "Découvertes de la semaine", "Selon l'ambiance"].every((l) => set.labels.includes(l)), set.labels.join(" | "));
  check("settings: slider at 30 %, ListenBrainz off by default, Deezer always on", set.slider === "30" && set.lb === false && set.deezer === true, JSON.stringify(set));
  await page.waitForSelector("#bd-settings .bd-reco-dash", { timeout: 3000 }).catch(() => {});
  const dash = await P(() => [...document.querySelectorAll("#bd-settings .bd-reco-tile")].map((t) => t.textContent));
  check("dashboard: skip rate of the mixes vs Flow, discoveries, likes", dash.length === 4 && /mix/.test(dash[0]) && /Flow/.test(dash[1]), dash.join(" | "));
  const numbers = await P(() => __betterDeezer.reco.dashboard());
  check("dashboard: our mixes are counted apart from the other sources", numbers.families.some((f) => f.family === "bd-mix" && f.skips >= 1) && numbers.families.some((f) => f.family === "album"), JSON.stringify(numbers.families.map((f) => [f.family, f.plays, f.skips])));
  await page.locator("#bd-settings .bd-reco-dash").scrollIntoViewIfNeeded().catch(() => {});
  await shot("reco-dashboard");
  await shot("reco-settings");
  const marks = await P(async () => {
    const out = { reco: !!document.querySelector("#bd-settings .bd-set-mixtitle svg[data-bd-mixmark]") };
    document.querySelector('#bd-settings [data-tab="shortcuts"]').click();
    await new Promise((r) => setTimeout(r, 100));
    out.shortcuts = document.querySelectorAll("#bd-settings .bd-shortcuts svg[data-bd-mixmark]").length === 2;
    document.querySelector('#bd-settings [data-tab="modules"]').click();
    await new Promise((r) => setTimeout(r, 100));
    out.modules = !!document.querySelector("#bd-settings .bd-module-icon svg[data-bd-mixmark]");
    document.querySelector('#bd-settings [data-tab="reco"]').click();
    await new Promise((r) => setTimeout(r, 100));
    const ids = [...document.querySelectorAll("mask[id^='bd-mixmark-']")].map((m) => m.id);
    out.uniqueMasks = ids.length >= 2 && new Set(ids).size === ids.length;
    return out;
  });
  check("Mix mark in Settings › Recommendations, Shortcuts and Modules; mask ids unique", marks.reco && marks.shortcuts && marks.modules && marks.uniqueMasks, JSON.stringify(marks));
  await page.keyboard.press("Escape");

  // gw-light is read-only by construction.
  const refused = await P(() => __betterDeezer.reco.gw("song.addFavorites").then(() => "sent", (e) => e.message));
  check("gw-light: a write method is refused before any request", /not allowed/.test(refused) && gwCalls.filter((m) => m === "song.addFavorites").length === 1 /* the heart click only */, refused);
  check("gw-light: only allowlisted reads, plus the writes of our clicks (heart ×2 incl. the refused one, one playlist add)", gwCalls.every((m) => ["deezer.getUserData", "favorite_song.getList", "song.getSearchTrackMix", "song.getFavoriteIds", "song.addFavorites", "song.removeFavorites", "playlist.addSongs"].includes(m)) && gwCalls.filter((m) => /Favorites$/.test(m)).length === 2 && gwCalls.filter((m) => m === "playlist.addSongs").length === 1, [...new Set(gwCalls)].join(","));
  const tm = await P(async () => {
    const r = await __betterDeezer.reco.mix("track", { id: "3135556", title: "One More Time", artistId: "27", artist: "Daft Punk" });
    const t = r.tracks.find((x) => x.generator === "g4");
    return { n: r.tracks.filter((x) => x.generator === "g4").length, why: t ? (await __betterDeezer.reco.remember([t]), __betterDeezer.reco.why(t.id)) : "" };
  });
  check("track mix: Deezer's own “Mix inspired by this track” feeds it (G4)", tm.n > 0 && gwCalls.includes("song.getSearchTrackMix") && /inspiré par « One More Time »/.test(tm.why), JSON.stringify(tm));

  const exported = await P(() => __betterDeezer.reco.export());
  check("data: export holds the log, the learning and the settings", exported.app === "better-deezer" && exported.log.length >= recoLog.length && "reco:discovery" in exported.settings);
  await P(() => __betterDeezer.reco.erase());
  check("data: erase empties the log", (await P(() => __betterDeezer.reco.log(0))).length === 0);
  check("privacy: no request to MetaBrainz while ListenBrainz is off", metabrainzCalls.length === 0, metabrainzCalls.join(" "));
}

// ---------- Favorites import, logged in (desktop app bug report) ----------
{
  const P = (fn, arg) => page.evaluate(fn, arg);
  gw.user = 4242;
  gw.favDelay = 2500;
  await page.goto("https://www.deezer.com/fr/");
  await page.waitForFunction(() => window.__betterDeezer, null, { timeout: 5000 });
  // A fresh device: no database at all, then the first load.
  await P(() => new Promise((r) => { const q = indexedDB.deleteDatabase("better-deezer-reco"); q.onsuccess = q.onerror = q.onblocked = () => r(); }));
  await page.reload();
  await page.waitForSelector('.bd-home-sec .bd-tile[data-key="foryou"]', { timeout: 6000 }).catch(() => {});
  await page.waitForTimeout(1500); // the import has started, favorite_song.getList is still pending
  await P(() => (__player.calls.length = 0));
  await page.locator('.bd-home-sec .bd-tile[data-key="foryou"]').hover();
  await page.locator('.bd-home-sec .bd-tile[data-key="foryou"] .bd-tile-play').click();
  await page.waitForTimeout(300);
  const during = await P(() => ({ toast: document.querySelector(".bd-reco-toast")?.textContent || "", picker: !!document.querySelector(".bd-mix-picker:not([hidden])"), seed: __betterDeezer.reco.stats().seed }));
  check("logged in: clicking during the import says so, no artist picker", /Importation de vos coups de cœur/.test(during.toast) && !during.picker && during.seed.state === "running", JSON.stringify(during));
  await page.waitForFunction(() => __player.calls.some((c) => !c.addQueue), null, { timeout: 10000 }).catch(() => {});
  const after = await P(async () => ({ seed: __betterDeezer.reco.stats().seed, played: __player.calls.find((c) => !c.addQueue)?.id.length, picker: !!document.querySelector(".bd-mix-picker:not([hidden])"), bad: (await __betterDeezer.reco.log(0)).filter((r) => r.endReason === "seed-like" && !(r.startedAt > 1e12 && Number.isInteger(r.hour))).length }));
  check("logged in: favorites imported (numeric and text dates), then the mix plays", after.seed.state === "done" && after.seed.count === 40 && after.played === 20 && !after.picker && after.bad === 0, JSON.stringify(after));
  // A failed import is not marked done: retried on the next load, and the picker offers a retry.
  await P(() => new Promise((r) => { const q = indexedDB.deleteDatabase("better-deezer-reco"); q.onsuccess = q.onerror = q.onblocked = () => r(); }));
  gw.favDelay = 0;
  const failing = (route) => route.fulfill({ status: 500, body: "oops" });
  await context.route("https://www.deezer.com/ajax/gw-light.php?method=favorite_song.getList**", failing);
  await page.reload();
  await page.waitForFunction(() => ["failed", "done"].includes(__betterDeezer.reco.stats().seed.state), null, { timeout: 8000 }).catch(() => {});
  const failed = await P(() => __betterDeezer.reco.stats().seed);
  check("logged in: a failed import reports its error and is not marked done", failed.state === "failed" && /HTTP 500/.test(failed.error || ""), JSON.stringify(failed));
  await context.unroute("https://www.deezer.com/ajax/gw-light.php?method=favorite_song.getList**", failing);
  for (let i = errors.length - 1; i >= 0; i--) if (/status of 500/.test(errors[i])) errors.splice(i, 1); // the failure we caused
  await page.reload();
  await page.waitForFunction(() => __betterDeezer.reco.stats().seed.state === "done", null, { timeout: 8000 }).catch(() => {});
  check("logged in: the next load retries the import", (await P(() => __betterDeezer.reco.stats().seed)).count === 40);
  gw.user = 0;
}

//@@CHECKS@@

// Marketing pages on www.deezer.com (download, offers...): Better Deezer stays asleep, no warning.
const warnings = [];
page.on("console", (m) => m.type() === "warning" && /Better Deezer/.test(m.text()) && warnings.push(m.text()));
await page.goto("https://www.deezer.com/explore/fr/download/");
await page.waitForTimeout(600);
check("not started on /explore/ pages", await $eval(() => !window.__betterDeezer && !document.documentElement.hasAttribute("data-bd")));
await context.route("https://www.deezer.com/fr/marketing-test", (route) =>
  route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: "<!doctype html><title>Deezer</title><h1>Offres</h1><p>Pas de lecteur ici.</p>" })
);
await page.goto("https://www.deezer.com/fr/marketing-test");
await page.waitForTimeout(4600);
check("asleep on a page without the player, and no 'anchors not found' warning", await $eval(() => !window.__betterDeezer && !document.documentElement.hasAttribute("data-bd")) && warnings.length === 0, warnings.join(" | "));
await page.evaluate(() => {
  const root = document.createElement("div");
  root.className = "naboo";
  root.innerHTML = '<main id="page_content"></main>';
  document.body.append(root);
});
await page.waitForTimeout(400);
check("wakes up when the player appears later (single-page navigation)", await $eval(() => !!window.__betterDeezer && document.documentElement.dataset.bd === "on"));

check("no page errors", errors.length === 0, errors.join(" | "));
await browser.close();

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed. Screenshots: ${out}`);
process.exit(failed.length ? 1 : 0);
