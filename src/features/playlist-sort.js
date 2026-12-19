/*
 * Playlist sort: Deezer lays the playlist cards of its search results out in its
 * own order and offers no way to sort them. This module puts a small "Sort"
 * select above every grid of playlist cards: name, fans, track count, duration,
 * newest first and recently updated.
 *
 * The cards never move in the DOM (they belong to React): each one gets a CSS
 * `order`, like the home sections in pages.js. The order is re-applied after a
 * re-render and only where it changed, so it cannot loop. Anything else in the
 * grid after the first card (a "more" tile...) goes after the sorted cards.
 * The sort is visual only: keyboard and screen reader order stay Deezer's.
 *
 * The cards show no duration and no date: those three sorts ask Deezer's public
 * API. In the search results, the same search once more (`/search/playlist?q=`,
 * up to SEARCH_PAGES pages of 100): each result carries creation_date and
 * mod_date, the date a playlist page shows as "Updated". For what that leaves
 * out (a card it did not return, the duration, a grid outside the search), each
 * playlist on its own (`/playlist/<id>?limit=1`, about 3 KB: duration and both
 * dates, one track), BATCH at a time: the next batch leaves when the last one is
 * back, so a long grid never floods the api.deezer.com queue the mixes share.
 * Those requests are made only while one of the three sorts is selected, carry
 * no cookie and no user id (only the search you typed, or playlist ids), go
 * through BD.net's rate limit and are cached. A card without the value keeps
 * Deezer's order after the others.
 */
BD.defaultOff.add("playlist-sort");

BD.feature({
  id: "playlist-sort",
  module: true,
  live: true,
  glyph: "M4 7h9M4 12h6M4 17h3M17 5v14m0 0 3.5-3.5M17 19l-3.5-3.5",
  label: ["Tri des playlists", "Sort playlists"],
  description: [
    "Un menu de tri au-dessus des grilles de playlists (résultats de recherche…) : nom, fans, nombre de titres, durée, les plus récentes et mises à jour récemment. Les cartes n'affichent ni durée ni date : pour ces trois tris, Better Deezer les demande à l'API publique de Deezer (votre recherche ou les identifiants des playlists), seulement tant que l'un d'eux est choisi.",
    "A sort menu above playlist grids (search results…): name, fans, track count, duration, newest and recently updated. The cards show no duration or date: for those three sorts Better Deezer asks Deezer's public API (the search you typed, or the playlists' ids), only while one of them is selected."
  ],

  /** value, French, English. Empty value = Deezer's own order. */
  MODES: [
    ["", "Ordre Deezer", "Deezer order"],
    ["name", "Nom A–Z", "Name A–Z"],
    ["name-desc", "Nom Z–A", "Name Z–A"],
    ["fans", "Fans (les plus suivies)", "Fans (most first)"],
    ["tracks", "Titres (les plus fournies)", "Tracks (most first)"],
    ["duration", "Durée (les plus longues)", "Duration (longest first)"],
    ["created", "Les plus récentes", "Newest first"],
    ["updated", "Mises à jour récemment", "Recently updated"]
  ],
  /** Sorts on what only the API knows, and the field of `info` each one needs. */
  API_MODES: { duration: "duration", created: "created", updated: "mod" },

  /**
   * "102 tracks · 92,902 fans" (en) / "102 Titel · 92.902 Fans" (de) / "102 titres · 92 902 fans" (fr).
   * A number is digits, or groups of three after a thousands separator; never the tail of a longer
   * number ("Hits 2026" right before "102 Titel" must not read as 2026102 or 26102). `(?:^|\D)`
   * rather than a lookbehind: older Safari cannot parse one, and the whole bundle would fail.
   */
  FANS: /(?:^|\D)(\d{1,3}(?:[.,\u00a0\u202f ]\d{3})+|\d+)\s*(?:fans?|fãs)\b/i,
  TRACKS:
    /(?:^|\D)(\d{1,3}(?:[.,\u00a0\u202f ]\d{3})+|\d+)\s*(?:tracks?|Titel|titres?|pistas|títulos|canciones|brani|canzoni|nummers|faixas|músicas|canções)\b/i,

  /** Charts change every day: an hour old is fine, a day is not. */
  SEARCH_TTL: 3600000,
  /** One playlist's details: a duration or a date a few hours old still sorts right. */
  PLAYLIST_TTL: 6 * 3600000,
  /** At most this many result pages (100 playlists each) per search. */
  SEARCH_PAGES: 3,
  /** At most this many playlists asked at once; the rest waits for the next update. */
  BATCH: 12,

  /** Per-card parsed data, keyed by the card's text and link: recomputed only when they change. */
  rows: new WeakMap(),
  /** Playlist id -> { created, mod } (epoch ms, from the search) plus duration (s, from the playlist). */
  info: new Map(),
  /** "q:<search>" and "id:<playlist>" already asked: once per page load, also when it failed. */
  asked: new Set(),
  /** A search request is on its way: the per-playlist requests wait for what it brings. */
  searching: false,
  /** A batch of playlists is on its way: the next one waits for it. */
  loading: false,
  /** Bumped by teardown: an answer that arrives after it is dropped. */
  gen: 0,

  update() {
    this.sweep();
    const cards = BD.anchors.playlistCards();
    if (!cards.length) return;
    for (const grid of this.grids(cards)) {
      this.bar(grid);
      this.apply(grid);
    }
  },

  /** The search typed, from the route ("/de/search/top%2050/playlist"), or "" outside the search. */
  query() {
    const m = BD.path().match(/\/search\/([^/?#]+)/);
    if (!m) return "";
    try {
      return decodeURIComponent(m[1]).trim();
    } catch {
      return "";
    }
  },

  mode() {
    const value = BD.settings.get("sort:playlists", "");
    return this.MODES.some(([v]) => v === value) ? value : "";
  },

  isCard(el) {
    return BD.anchors.isPlaylistCard(el);
  },

  cards(grid) {
    return [...grid.children].filter((el) => this.isCard(el));
  },

  /** Every container that lays out several playlist cards. */
  grids(cards) {
    const seen = new Set();
    const out = [];
    for (const card of cards) {
      const grid = card.parentElement;
      if (!grid || seen.has(grid)) continue;
      seen.add(grid);
      if (this.cards(grid).length >= 2) out.push(grid);
    }
    return out;
  },

  /** The bar belongs right above a grid of two cards or more: drop one whose grid is gone (React replaced it). */
  sweep() {
    for (const bar of BD.qa(".bd-sortbar")) {
      const next = bar.nextElementSibling;
      if (!next || this.cards(next).length < 2) bar.remove();
    }
  },

  bar(grid) {
    const prev = grid.previousElementSibling;
    const bar = prev && prev.classList.contains("bd-sortbar") ? prev : this.buildBar(grid);
    const select = bar.querySelector("select");
    if (select && select.value !== this.mode()) select.value = this.mode();
    return bar;
  },

  option([value, fr, en]) {
    return BD.h("option", { value }, BD.t(fr, en));
  },

  buildBar(grid) {
    const select = BD.h(
      "select",
      {
        class: "bd-input bd-select bd-sort-select",
        "aria-label": BD.t("Trier les playlists", "Sort playlists"),
        onchange: () => BD.settings.set("sort:playlists", select.value)
      },
      this.MODES.map((mode) => this.option(mode))
    );
    select.value = this.mode();
    // A <label> around both: the visible "Sort:" names the select and a click on it opens it.
    const bar = BD.h(
      "div",
      { class: "bd-sortbar", "data-bd-own": "" },
      BD.h("label", { class: "bd-sort-label" }, BD.h("span", {}, BD.t("Trier :", "Sort:")), select)
    );
    grid.before(bar);
    return bar;
  },

  /** Take back every `order` this module set in a grid. */
  reset(grid) {
    for (const el of grid.children) if (el.style.order) el.style.removeProperty("order");
    grid.removeAttribute("data-bd-sorted");
  },

  apply(grid) {
    const mode = this.mode();
    const kids = [...grid.children];
    const cards = kids.filter((el) => this.isCard(el));
    if (!mode || cards.length < 2) {
      if (grid.getAttribute("data-bd-sorted") !== null) this.reset(grid);
      return;
    }
    const rows = cards.map((el) => this.row(el));
    if (mode in this.API_MODES) this.fetchFor(mode, rows);
    const order = rows
      .map((_, i) => i)
      .sort((a, b) => this.compare(rows[a], rows[b], mode) || a - b);
    // Cards 1..n; what comes before the first card stays first (order 0), the rest goes last.
    order.forEach((src, rank) => {
      const value = String(rank + 1);
      if (cards[src].style.order !== value) cards[src].style.order = value;
    });
    const first = kids.indexOf(cards[0]);
    const tail = String(cards.length + 1);
    kids.forEach((el, i) => {
      if (i > first && !this.isCard(el) && el.style.order !== tail) el.style.order = tail;
    });
    BD.mark(grid, mode, "data-bd-sorted");
  },

  compare(a, b, mode) {
    switch (mode) {
      case "name":
        return this.collator().compare(a.title, b.title);
      case "name-desc":
        return this.collator().compare(b.title, a.title);
      case "fans":
        return b.fans - a.fans;
      case "tracks":
        return b.tracks - a.tracks;
      case "duration":
        return b.duration - a.duration;
      case "created":
        return b.created - a.created;
      case "updated":
        return b.updated - a.updated;
      default:
        return 0;
    }
  },

  collator() {
    if (!this._collator) this._collator = new Intl.Collator(BD.locale(), { numeric: true, sensitivity: "base" });
    return this._collator;
  },

  row(el) {
    const text = el.textContent || "";
    const href = el.querySelector('a[href*="/playlist/"]')?.getAttribute("href") || "";
    const hit = this.rows.get(el);
    if (hit && hit.text === text && hit.href === href) return hit.data;
    const id = (href.match(/\/playlist\/(\d+)/) || [])[1] || "";
    const info = this.info.get(id);
    const lines = this.lines(el);
    const data = {
      id,
      title: (el.querySelector('[data-testid="thumbnail-title"]')?.textContent || el.querySelector("h2")?.textContent || "").trim(),
      fans: this.number(lines, this.FANS),
      tracks: this.number(lines, this.TRACKS),
      duration: info?.duration || 0,
      created: info?.created || 0,
      updated: info?.mod || 0
    };
    this.rows.set(el, { text, href, data });
    return data;
  },

  /** The card's text nodes, one per line: textContent glues "Top 50" and "102 tracks" into "Top 50102 tracks". */
  lines(el) {
    const out = [];
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node; node = walk.nextNode()) out.push(node.nodeValue);
    return out.join("\n");
  },

  number(text, re) {
    const m = text.match(re);
    return m ? Number(String(m[1]).replace(/\D/g, "")) || 0 : 0;
  },

  /** "2026-11-23 17:24:41" (the API's format) -> epoch ms, 0 when missing. */
  time(value) {
    const t = Date.parse(String(value || "").replace(" ", "T"));
    return Number.isFinite(t) ? t : 0;
  },

  /**
   * Ask the API for what `mode` sorts on and the cards do not show: the search first (up to
   * SEARCH_PAGES requests of 100 playlists with their dates), then each playlist still
   * missing it.
   */
  fetchFor(mode, rows) {
    const query = this.query();
    if (mode !== "duration" && query && !this.asked.has(`q:${query}`)) return this.loadSearch(query);
    if (this.searching || this.loading) return;
    const field = this.API_MODES[mode];
    const ids = rows.map((r) => r.id).filter((id) => id && !this.asked.has(`id:${id}`) && this.info.get(id)?.[field] === undefined);
    if (ids.length) this.loadPlaylists([...new Set(ids)].slice(0, this.BATCH));
  },

  /** The dates of a search's playlists: the same search, asked of the public API. */
  async loadSearch(query) {
    this.asked.add(`q:${query}`);
    this.searching = true;
    const gen = this.gen;
    const found = [];
    try {
      let url = `https://api.deezer.com/search/playlist?q=${encodeURIComponent(query)}&limit=100`;
      for (let page = 0; url && page < this.SEARCH_PAGES; page++) {
        const data = await BD.net.json(url, { ttl: this.SEARCH_TTL });
        for (const p of data?.data || []) found.push(p);
        url = typeof data?.next === "string" && data.next.startsWith("https://api.deezer.com/") ? data.next : "";
      }
    } catch {
      // Keep what the pages before the error gave; the rest is asked playlist by playlist.
    }
    if (gen !== this.gen) return; // switched off meanwhile: teardown already reset the state
    this.searching = false;
    for (const p of found) this.learn(p.id, { created: this.time(p.creation_date), mod: this.time(p.mod_date) });
    this.changed();
  },

  /** Each playlist's duration and dates (`?limit=1`: the playlist with one track, about 3 KB). */
  async loadPlaylists(ids) {
    for (const id of ids) this.asked.add(`id:${id}`);
    this.loading = true;
    const gen = this.gen;
    const answers = await Promise.allSettled(
      ids.map((id) => BD.net.json(`https://api.deezer.com/playlist/${encodeURIComponent(id)}?limit=1`, { ttl: this.PLAYLIST_TTL }))
    );
    if (gen !== this.gen) return;
    this.loading = false;
    answers.forEach((a, i) => {
      const p = a.status === "fulfilled" ? a.value : null;
      // Not found or failed: zeros, so the card sorts after the others and is not asked again.
      this.learn(ids[i], {
        duration: Number(p?.duration) || 0,
        created: this.time(p?.creation_date),
        mod: this.time(p?.mod_date)
      });
    });
    this.changed();
  },

  /** Merge what the API says of a playlist; a date the search already gave is kept. */
  learn(id, values) {
    const key = String(id);
    const known = this.info.get(key) || {};
    const next = { ...known };
    for (const [k, v] of Object.entries(values)) if (!next[k] || v) next[k] = v;
    this.info.set(key, next);
  },

  /** New values: parse the cards again and sort on the next frame. */
  changed() {
    this.rows = new WeakMap();
    BD.schedule?.();
  },

  teardown() {
    this.gen++;
    for (const bar of BD.qa(".bd-sortbar")) bar.remove();
    for (const grid of BD.qa("[data-bd-sorted]")) this.reset(grid);
    for (const card of BD.anchors.playlistCards()) if (card.style.order) card.style.removeProperty("order");
    this.rows = new WeakMap();
    this.info = new Map();
    this.asked = new Set();
    this.searching = false;
    this.loading = false;
    this._collator = null;
  }
});
