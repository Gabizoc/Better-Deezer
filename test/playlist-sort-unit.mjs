// Playlist sort checks in Node: what a card's text says in each language, the
// order it produces, and how duration and dates are asked of the API. No browser.
//   node test/playlist-sort-unit.mjs        (part of npm test / npm run check)
import { readFileSync } from "node:fs";

const results = [];
const check = (name, ok, detail = "") => {
  results.push(Boolean(ok));
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? `  (${detail})` : ""}`);
};

// ---------- a tiny BD and the few DOM pieces the module touches ----------
const BD = {
  defaultOff: new Set(),
  features: [],
  feature(def) {
    this.features.push(def);
  },
  settings: {
    store: {},
    get(key, fallback) {
      return key in this.store ? this.store[key] : fallback;
    },
    set(key, value) {
      this.store[key] = value;
    }
  },
  t: (fr, en) => en,
  locale: () => "de-DE",
  isEnabled: () => true,
  anchors: {
    playlistCards: () => [],
    isPlaylistCard: (el) => Boolean(el) && el.getAttribute("data-testid") === "playlist_thumbnail"
  },
  schedule() {},
  bars: [],
  qa(sel) {
    return sel === ".bd-sortbar" ? [...this.bars] : [];
  },
  mark(el, value, attr = "data-bd") {
    if (el.getAttribute(attr) !== value) el.setAttribute(attr, value);
  },
  h: (tag, props = {}, ...children) => ({ tag, props, children }),
  route: "/",
  path() {
    return this.route;
  },
  net: { calls: [], json: async () => ({ data: [] }) }
};
// The module walks a card's text nodes: here a card is a list of text nodes.
globalThis.NodeFilter = { SHOW_TEXT: 4 };
globalThis.document = {
  createTreeWalker(root) {
    let i = 0;
    return { nextNode: () => (i < root.texts.length ? { nodeValue: root.texts[i++] } : null) };
  }
};
new Function("BD", readFileSync(new URL("../src/features/playlist-sort.js", import.meta.url), "utf8"))(BD);
const f = BD.features.find((x) => x.id === "playlist-sort");

const style = () => ({
  order: "",
  removeProperty(k) {
    this[k] = "";
  }
});
const node = (testid = null) => ({
  attrs: testid ? { "data-testid": testid } : {},
  style: style(),
  getAttribute(k) {
    return this.attrs[k] ?? null;
  },
  setAttribute(k, v) {
    this.attrs[k] = String(v);
  },
  removeAttribute(k) {
    delete this.attrs[k];
  }
});
// Text nodes as Deezer renders them: textContent joins them with nothing in between.
const card = (title, meta, href = "") => {
  const el = node("playlist_thumbnail");
  el.texts = [title, ...(Array.isArray(meta) ? meta : [meta])];
  Object.defineProperty(el, "textContent", { get: () => el.texts.join("") });
  el.querySelector = (sel) => {
    if (sel.includes("thumbnail-title") || sel === "h2") return { textContent: title };
    if (sel.includes("/playlist/")) return href ? { getAttribute: () => href } : null;
    return null;
  };
  return el;
};
const grid = (...children) => Object.assign(node(), { children });
const titles = (g) =>
  g.children
    .map((c, i) => [Number(c.style.order) || 0, i])
    .sort((a, b) => a[0] - b[0] || a[1] - b[1])
    .map(([, i]) => (g.children[i].texts ? g.children[i].texts[0] : "·"))
    .join(",");
const sortBy = (mode, g) => {
  BD.settings.store["sort:playlists"] = mode;
  f.apply(g);
  return titles(g);
};

// ---------- what the card says ----------
{
  const row = (title, meta) => f.row(card(title, meta));
  const de = row("Weihnachten Hits", "102 Titel · 92.902 Fans");
  check("de: tracks and fans", de.tracks === 102 && de.fans === 92902, `${de.tracks} / ${de.fans}`);
  const en = row("Christmas Hits", "102 tracks - 92,902 fans");
  check("en: tracks and fans", en.tracks === 102 && en.fans === 92902, `${en.tracks} / ${en.fans}`);
  const fr = row("Noël", "102 titres · 92\u00a0902 fans");
  check("fr: no-break space thousands separator", fr.tracks === 102 && fr.fans === 92902, `${fr.tracks} / ${fr.fans}`);
  const fr2 = row("Noël", "102 titres · 92\u202f902 fans");
  check("fr: narrow no-break space (Intl)", fr2.fans === 92902, `${fr2.fans}`);
  const es = row("Navidad", "123 pistas · 4.469 fans");
  check("es: tracks and fans", es.tracks === 123 && es.fans === 4469, `${es.tracks} / ${es.fans}`);
  const pt = row("Natal", "123 músicas · 4.469 fãs");
  check("pt: tracks and fãs", pt.tracks === 123 && pt.fans === 4469, `${pt.tracks} / ${pt.fans}`);
  const one = row("Solo", "1 track · 1 fan");
  check("en: singular", one.tracks === 1 && one.fans === 1, `${one.tracks} / ${one.fans}`);

  // A title or creator ending in digits sits right before the counts in textContent.
  const top = row("Top 50", "102 tracks · 92,902 fans");
  check("title ending in a number: not glued to the track count", top.tracks === 102 && top.fans === 92902, `${top.tracks} / ${top.fans}`);
  const year = row("Weihnachten 2026", "102 Titel · 92.902 Fans");
  check("title ending in a year: not glued to the track count", year.tracks === 102, `${year.tracks}`);
  const creator = row("Chill Mix", ["by user42", "102 tracks · 5 fans"]);
  check("creator name ending in digits: not glued", creator.tracks === 102 && creator.fans === 5, `${creator.tracks} / ${creator.fans}`);
  const split = row("Mix", ["102", " tracks · ", "7", " fans"]);
  check("number and word in separate nodes", split.tracks === 102 && split.fans === 7, `${split.tracks} / ${split.fans}`);
  const sameNode = row("Mix", "Hits 2026 102 Titel · 3 Fans");
  check("year and count in one node: count wins", sameNode.tracks === 102, `${sameNode.tracks}`);
}

// ---------- the parsed data follows the card ----------
{
  const c = card("Mix", "10 tracks · 1 fans");
  check("row: first read", f.row(c).tracks === 10);
  c.texts = ["Mix", "20 tracks · 1 fans"];
  check("row: text changed right after: read again, no stale cache", f.row(c).tracks === 20);
}

// ---------- the order it produces ----------
{
  const g = grid(card("B", "10 tracks · 500 fans"), card("A", "50 tracks · 100 fans"), card("C", "20 tracks · 900 fans"));
  check("fans: most first", sortBy("fans", g) === "C,B,A", titles(g));
  check("tracks: most first", sortBy("tracks", g) === "A,C,B", titles(g));
  check("name: A to Z", sortBy("name", g) === "A,B,C", titles(g));
  check("name: Z to A", sortBy("name-desc", g) === "C,B,A", titles(g));
  sortBy("", g);
  check("Deezer order: no order left", g.children.every((c) => c.style.order === "") && g.getAttribute("data-bd-sorted") === null);
}
{
  const g = grid(card("x", "5 tracks · 7 fans"), card("y", "9 tracks · 7 fans"), card("z", "1 tracks · 7 fans"), card("big", "1 tracks · 9 fans"));
  check("tie: equal fans keep Deezer's order", sortBy("fans", g) === "big,x,y,z", titles(g));
}
{
  const head = node();
  const more = node();
  const g = grid(head, card("B", "1 tracks · 1 fans"), card("A", "1 tracks · 1 fans"), more);
  check("other tiles: the one before the cards stays first, the one after goes last", sortBy("name", g) === "·,A,B,·" && more.style.order === "3", `${titles(g)} more=${more.style.order}`);
  sortBy("", g);
  check("other tiles: Deezer order takes their order back too", g.children.every((c) => c.style.order === ""));
}

// ---------- what only the API knows: duration and dates ----------
const wait = () => new Promise((r) => setTimeout(r, 0));
const reset = (mode, route = "/de/search/weihnachten%20top%2050/playlist") => {
  f.teardown();
  BD.route = route;
  BD.settings.store["sort:playlists"] = mode;
};
const pl = (n, title = String(n)) => card(title, "10 tracks · 1 fans", `/de/playlist/${n}`);
{
  reset("");
  check("route: the search typed", f.query() === "weihnachten top 50", f.query());
  BD.route = "/de/playlist/123";
  check("route: no search outside the search", f.query() === "");
  BD.route = "/de/search/%E0%A4%A/playlist";
  check("route: a broken escape is no search, no crash", f.query() === "");
  check("menu: every sort, on every page", f.MODES.length === 8 && f.MODES.some(([v]) => v === "duration"));
}
{
  reset("updated");
  const urls = [];
  BD.net.json = async (url) => {
    urls.push(url);
    if (url.includes("/search/")) {
      return {
        data: [
          { id: 1, creation_date: "2016-11-17 14:20:33", mod_date: "2026-11-23 17:24:41" },
          { id: 2, creation_date: "2026-09-27 11:31:12", mod_date: "2026-09-27 11:31:13" },
          { id: 3, creation_date: "2020-01-01 00:00:00", mod_date: "2026-12-07 08:00:00" }
        ]
      };
    }
    return { duration: 100, creation_date: "2019-05-05 00:00:00", mod_date: "2025-01-01 00:00:00" };
  };
  const g = grid(pl(1, "one"), pl(2, "two"), pl(9, "nine"), pl(3, "three"));
  f.apply(g);
  await wait();
  check("search: one request with the search typed", urls.length === 1 && urls[0] === "https://api.deezer.com/search/playlist?q=weihnachten%20top%2050&limit=100", urls[0]);
  f.apply(g);
  await wait();
  check("search: a card it left out is asked on its own, with one track", urls.length === 2 && urls[1] === "https://api.deezer.com/playlist/9?limit=1", urls[1]);
  f.apply(g);
  check("updated: newest change first", titles(g) === "three,one,two,nine", titles(g));
  check("created: newest playlist first", sortBy("created", g) === "two,three,nine,one", titles(g));
  f.apply(g);
  await wait();
  check("search: asked once per search", urls.filter((u) => u.includes("/search/")).length === 1);
}
{
  reset("duration", "/de/playlist/77");
  const urls = [];
  const durations = { 1: 7557, 2: 600, 3: 7557, 4: 9000 };
  BD.net.json = async (url) => (urls.push(url), { duration: durations[url.match(/playlist\/(\d+)/)[1]] });
  const g = grid(pl(1, "a"), pl(2, "b"), pl(3, "c"), pl(4, "d"));
  f.apply(g);
  await wait();
  check("duration: no search, one small request per playlist", urls.length === 4 && urls.every((u) => u.endsWith("?limit=1")), `${urls.length} calls`);
  f.apply(g);
  check("duration: longest first, equal ones in Deezer's order", titles(g) === "d,a,c,b", titles(g));
  f.apply(g);
  await wait();
  check("duration: each playlist asked once", urls.length === 4);
}
{
  // A long grid: BATCH playlists at a time, the next batch only once the last one is back.
  reset("duration", "/de/playlist/77");
  const urls = [];
  let release;
  const gate = new Promise((r) => (release = r));
  BD.net.json = async (url) => (urls.push(url), await gate, { duration: Number(url.match(/playlist\/(\d+)/)[1]) });
  const n = f.BATCH * 2 + 3;
  const g = grid(...Array.from({ length: n }, (_, i) => pl(i + 1)));
  f.apply(g);
  f.apply(g);
  f.apply(g);
  await wait();
  check("duration: one batch at a time, never the whole grid", urls.length === f.BATCH && f.loading, `${urls.length} calls`);
  release();
  for (let i = 0; i < 4; i++) {
    await wait();
    f.apply(g);
  }
  await wait();
  check("duration: the next batches follow, each playlist once", urls.length === n && new Set(urls).size === n, `${urls.length} calls`);
  f.apply(g);
  check("duration: the whole grid sorted in the end", titles(g).startsWith(`${n},${n - 1},`), titles(g).slice(0, 12));
}
{
  reset("duration", "/de/search/x/playlist");
  const urls = [];
  BD.net.json = async (url) => (urls.push(url), { duration: 1 });
  f.apply(grid(pl(1), pl(2)));
  await wait();
  check("duration in the search: the search is not needed", urls.length === 2 && !urls.some((u) => u.includes("/search/")));
}
{
  reset("duration", "/de/playlist/77");
  BD.net.json = async (url) => {
    if (url.includes("/2?")) throw new Error("API quota (4)");
    if (url.includes("/3?")) return null; // not found
    return { duration: 50 };
  };
  const g = grid(pl(3, "gone"), pl(2, "failed"), pl(1, "ok"));
  f.apply(g);
  await wait();
  f.apply(g);
  check("errors: no crash, those cards after the others in Deezer's order", titles(g) === "ok,gone,failed", titles(g));
}
{
  reset("updated");
  BD.net.json = async () => {
    throw new Error("offline");
  };
  const g = grid(pl(1, "a"), pl(2, "b"));
  f.apply(g);
  await wait();
  f.apply(g);
  await wait();
  f.apply(g);
  check("search failed: the cards are asked one by one, Deezer's order meanwhile", titles(g) === "a,b" && !f.searching);
}
{
  reset("updated");
  const urls = [];
  BD.net.json = async (url) => {
    urls.push(url);
    return url.includes("index=100")
      ? { data: [{ id: 2, mod_date: "2026-01-02 00:00:00" }], next: "https://evil.example/search?index=200" }
      : { data: [{ id: 1, mod_date: "2026-01-01 00:00:00" }], next: "https://api.deezer.com/search/playlist?q=x&index=100" };
  };
  f.apply(grid(pl(1), pl(2)));
  await wait();
  check("search pages: follows next on api.deezer.com only", urls.length === 2 && f.info.size === 2, `${urls.length} calls`);
}
{
  reset("updated");
  let release;
  BD.net.json = () => new Promise((r) => (release = r));
  f.apply(grid(pl(1), pl(2)));
  await wait();
  f.teardown();
  release({ data: [{ id: 1, mod_date: "2026-01-01 00:00:00" }] });
  await wait();
  check("answer after teardown: dropped", f.info.size === 0 && !f.searching && f.asked.size === 0);
}
{
  reset("");
  let called = 0;
  BD.net.json = async () => (called++, {});
  for (const mode of ["", "name", "fans", "tracks"]) sortBy(mode, grid(pl(1), pl(2)));
  await wait();
  check("privacy: no request unless a duration or date sort is picked", called === 0);
}
{
  const bar = (next) => ({ nextElementSibling: next, removed: false, remove() { this.removed = true; } });
  const keep = bar(grid(card("a", ""), card("b", "")));
  const lone = bar(grid(card("a", "")));
  const gone = bar(null);
  BD.bars = [keep, lone, gone];
  f.sweep();
  check("sweep: keeps a bar above a grid, drops one above a single card or nothing", !keep.removed && lone.removed && gone.removed);
  BD.bars = [];
}

const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} playlist sort checks passed.`);
process.exit(failed ? 1 : 0);
