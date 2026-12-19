/*
 * The mix page: a Better Deezer mix shown exactly like Deezer's playlist page,
 * as our skin draws it, inside Deezer's own shell (rail, top bar and player
 * stay; the page scrolls with the document like Deezer's pages).
 *
 * Same blocks, same hooks: the header is a [data-bd="page-header"] card with a
 * [data-bd-role="page-cover"] and a [data-bd-role="page-title"]; the list is a
 * [data-bd-role="track-grid"] of [data-bd-role="track-row"] rows carrying
 * Deezer's own test ids (title, artist, album, duration, popularity,
 * select_button, Heart / More icons). So the skin's rules style both pages, and
 * what Deezer's own CSS adds on its page (sizes, columns, menus) is matched in
 * 70-reco.css from measurements of the live page (test/record-native-metrics.mjs
 * → test/fixtures/native-playlist.json, compared by the smoke test).
 *
 *  - Header: cover, title, "With A, B and C", "50 tracks • 2 h 54 minutes".
 *  - Actions: big Play (pause / resume when this mix plays), "⋯" (shuffle,
 *    refresh, add all to the queue or a playlist, why this mix), the "Hide
 *    explicit tracks" chip (filters the rows and what plays), the search field.
 *  - Rows: cover with a play button on hover (the equalizer on the playing row),
 *    title + E, heart, "⋯", artist and album links, duration, popularity, a
 *    checkbox. Double-click or Enter plays the mix from a row. Headers sort
 *    (ascending, descending, original order) like Deezer's. A selection shows
 *    "⋯" in the header with the bulk actions.
 *  - Track menu, in Deezer's menu look: mix from this track / artist; play next,
 *    add to queue, add to / remove from favorites, add to a playlist, share,
 *    go to album / artist; more / less like this, remove from the mix, why.
 *
 * Navigation: opening pushes a history entry with the same URL and Deezer's own
 * state fields plus { bdMix }, so Deezer's router (path routing on the website,
 * hash routing in the Windows app) never navigates. Back closes the page,
 * Forward reopens it, Escape closes it; a route change (a native link) closes it.
 * Deezer's content node is hidden by an attribute, never moved.
 *
 * Writes (only on a trusted click, BD.recoLog.gwWrite): the heart and "Add to
 * favorites" (song.addFavorites / song.removeFavorites) and "Add to a playlist"
 * (playlist.addSongs), Deezer's own calls. Nothing else changes the account.
 */
BD.recoPage = {
  state: null, // { key, kind, seed, label, tracks, path, scroll, filter, sort, selected }
  favs: null, // Set of favorite track ids (this page load)

  t: (...a) => BD.t(...a),

  /** Line icons (24 grid) in the weight of Deezer's own. */
  ICONS: {
    play: ["M8 5.8v12.4c0 .8.9 1.3 1.6.9l9.8-6.2c.6-.4.6-1.4 0-1.8L9.6 4.9C8.9 4.5 8 5 8 5.8z"],
    pause: ["M8 5h2.6v14H8z", "M13.4 5H16v14h-2.6z"],
    more: ["M5.5 12h.01", "M12 12h.01", "M18.5 12h.01"],
    heart: ["M12 19.5s-7.5-4.6-7.5-10.1A4.2 4.2 0 0 1 12 7a4.2 4.2 0 0 1 7.5 2.4c0 5.5-7.5 10.1-7.5 10.1z"],
    clock: ["M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17z", "M12 7.5V12l3 2"],
    search: ["M10.8 4a6.8 6.8 0 1 0 0 13.6 6.8 6.8 0 0 0 0-13.6z", "M20 20l-4.4-4.4"],
    chevronTop: ["M6 15l6-6 6 6"],
    chevronRight: ["M9.5 6l6 6-6 6"],
    chevronLeft: ["M14.5 6l-6 6 6 6"],
    check: ["M6 12.5l4 4 8-9"],
    playNext: ["M4 6h10", "M4 11h7", "M4 16h7", "M15 11.5v7l5-3.5z"],
    queue: ["M4 6h12", "M4 11h12", "M4 16h7", "M17 14v6", "M14 17h6"],
    playlistAdd: ["M9 17.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0z", "M9 17.5V5l8-1.5", "M18 12v7", "M14.5 15.5h7"],
    note: ["M10 17.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0z", "M10 17.5V5.5l8-1.5v11", "M18 15a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0z"],
    share: ["M14 5l6 6-6 6", "M20 11H11a6 6 0 0 0-6 6v1.5"],
    album: ["M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17z", "M12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z"],
    artist: ["M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8z", "M4.5 20a7.5 7.5 0 0 1 15 0"],
    plus: ["M12 5v14", "M5 12h14"],
    minus: ["M5 12h14"],
    remove: ["M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17z", "M8.5 12h7"],
    why: ["M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17z", "M9.8 9.6a2.3 2.3 0 1 1 3.4 2c-.8.4-1.2 1-1.2 1.8v.3", "M12 16.6h.01"],
    shuffle: ["M4 7h3c2 0 3.2 1 4.3 2.8l1.4 2.4C13.8 14 15 15 17 15h3", "M17.5 12.5L20 15l-2.5 2.5", "M4 15h3c1.2 0 2-.3 2.7-.9", "M14 7.9c.7-.6 1.5-.9 2.6-.9H20", "M17.5 4.5L20 7l-2.5 2.5"],
    refresh: ["M19.5 12a7.5 7.5 0 1 1-2.2-5.3", "M19.5 4.5v4h-4"]
  },

  /** An icon; `testid` lets the skin's rules for Deezer's icons apply (HeartOutlinedIcon…). */
  icon(name, testid = "") {
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("class", "bd-mp-icon");
    svg.setAttribute("data-bd-icon", name);
    if (testid) svg.setAttribute("data-testid", testid);
    for (const d of this.ICONS[name] || []) {
      const p = document.createElementNS(NS, "path");
      p.setAttribute("d", d);
      if (d.endsWith("h.01")) p.setAttribute("class", "bd-mp-dot");
      svg.append(p);
    }
    return svg;
  },

  isOpen() {
    return Boolean(this.state && document.getElementById("bd-mixpage"));
  },

  // ---------- open / close, with history ----------
  /**
   * Open the page of a mix. `push` adds a history entry (false when Forward
   * brings it back). The tracks are the prepared ones, else computed now.
   */
  async open({ kind, seed = null, label = "", tracks = null, push = true } = {}) {
    const key = BD.recoMix.keyOf(kind, seed);
    let list = tracks || (BD.recoMix.isReady(kind, seed) ? BD.recoMix.ready.get(key).tracks : null);
    if (!list) {
      BD.recoUI.toast(this.t("Préparation du mix…", "Preparing the mix…"), { ms: 0 });
      const res = await BD.recoMix.prepare(kind, seed);
      BD.q(".bd-reco-toast")?.remove();
      list = res?.tracks || null;
    }
    if (!list?.length) {
      if (BD.recoLog.seedState.state === "running") BD.recoUI.toast(this.t("Importation de vos coups de cœur…", "Importing your favorites…"));
      else BD.recoHome.picker();
      return false;
    }
    const scroll = this.isOpen() ? this.state.scroll : scrollY;
    this.state = { key, kind, seed, label: label || this.t(...(BD.recoUI.kinds[kind] || BD.recoUI.kinds.foryou)), tracks: list.slice(), path: BD.path(), scroll, filter: "", sort: null, selected: new Set() };
    // One entry per stay on the page: a mix opened from the page replaces it.
    if (push) history[history.state?.bdMix ? "replaceState" : "pushState"]({ ...(history.state || {}), bdMix: { kind, seed, label: this.state.label } }, "", location.href);
    this.render();
    BD.recoMix.remember(list); // so "Why this track?" works for every row
    this.loadFavorites();
    this.fillCovers();
    return true;
  },

  /** Close the page; `back` also leaves our history entry (Escape). */
  close({ back = false } = {}) {
    if (!this.state) return;
    const scroll = this.state.scroll;
    this.state = null;
    this.closeMenu();
    document.getElementById("bd-mixpage")?.remove();
    BD.qa("[data-bd-mixpage-hidden]").forEach((el) => el.removeAttribute("data-bd-mixpage-hidden"));
    // Leave our history entry in place, without its mix: going back with
    // history.back() could land on another mix entry (one per mix opened) and
    // reopen a page right after the user left it.
    if (back && history.state?.bdMix) {
      const { bdMix, ...rest } = history.state;
      history.replaceState(rest, "", location.href);
    }
    scrollTo(0, scroll || 0);
  },

  /** Back / Forward: our entry opens the page, any other closes it. */
  onPop(e) {
    const mix = e.state?.bdMix;
    if (mix && !this.isOpen()) this.open({ ...mix, push: false });
    else if (!mix && this.isOpen()) this.close();
  },

  /** Capture click on any link outside the page (rail, top bar…): leave the page. */
  onNavClick(e) {
    if (!this.isOpen() || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    const a = e.target.closest?.("a[href]");
    if (!a || a.closest("#bd-mixpage, #bd-mp-menu") || (a.target && a.target !== "_self")) return;
    let url;
    try {
      url = new URL(a.href, location.href);
    } catch {
      return;
    }
    if (url.origin !== location.origin) return;
    const same = BD.path(url.href) === this.state.path;
    this.close({ back: same });
    if (same) e.preventDefault(); // Deezer would do nothing anyway: we show its page again
  },

  /** Called on every DOM update: a route change (a native link) closes the page. */
  update() {
    if (this.state && BD.path() !== this.state.path) this.close();
    if (!this.state) return;
    if (!document.getElementById("bd-mixpage")) this.render(); // Deezer re-rendered
    else {
      const page = BD.anchors.page();
      if (page && !page.hasAttribute("data-bd-mixpage-hidden")) page.setAttribute("data-bd-mixpage-hidden", "");
    }
  },

  /** "/fr" (Deezer's language prefix of the current route), or "". */
  lang() {
    const m = BD.path().match(/^\/([a-z]{2}(?:-[a-z]{2})?)(?=\/|$)/i);
    return m ? `/${m[1]}` : "";
  },

  /** In-app navigation to a Deezer page (works with path routing and hash routing). */
  go(route) {
    const path = `${this.lang()}${route}`;
    this.close();
    if (BD.routePrefix() === "#") location.hash = path;
    else {
      history.pushState({}, "", path);
      dispatchEvent(new PopStateEvent("popstate", { state: {} }));
    }
  },

  link(route, text, testid) {
    const a = BD.h("a", { href: `${BD.routePrefix()}${this.lang()}${route}`, "data-testid": testid || null }, text);
    a.addEventListener("click", (e) => {
      if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      this.go(route);
    });
    return a;
  },

  // ---------- data ----------
  /** "07:09", like Deezer's duration column. */
  fmt(sec) {
    sec = Math.max(0, Math.round(sec || 0));
    return `${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}`;
  },

  total(tracks) {
    const sec = tracks.reduce((s, t) => s + (t.duration || 0), 0);
    const h = Math.floor(sec / 3600);
    const m = Math.round((sec % 3600) / 60);
    return h ? this.t("{h} h {m} minutes", "{h} h {m} minutes", { h, m }) : this.t("{m} minutes", "{m} minutes", { m });
  },

  hideExplicit: () => BD.settings.get("pages:hideExplicit", false) === true,

  SORTS: {
    title: (t) => t.title,
    artist: (t) => t.artist,
    album: (t) => t.album || "",
    duration: (t) => t.duration || 0,
    pop: (t) => t.rank || 0
  },

  /** The rows as shown: explicit filter, search, then the header sort. What plays follows this order. */
  visible() {
    const s = this.state;
    const q = BD.recoMix.norm(s.filter);
    const hide = this.hideExplicit();
    const list = s.tracks.map((t, i) => ({ t, i })).filter(({ t }) => (!hide || !t.explicit) && (!q || BD.recoMix.norm(`${t.title} ${t.artist} ${t.album}`).includes(q)));
    if (s.sort) {
      const key = this.SORTS[s.sort.key];
      const dir = s.sort.dir === "desc" ? -1 : 1;
      const coll = new Intl.Collator(BD.locale?.() || undefined, { sensitivity: "base", numeric: true });
      list.sort((a, b) => {
        const x = key(a.t);
        const y = key(b.t);
        return (typeof x === "number" ? x - y : coll.compare(x, y)) * dir || a.i - b.i;
      });
    }
    return list;
  },

  /** Favorite ids: Deezer's read-only list when logged in, else what the log knows. */
  async loadFavorites() {
    if (!this.favs) {
      this.favs = new Set();
      try {
        const sess = await BD.recoLog.user();
        if (sess) {
          const r = await BD.recoLog.gw("song.getFavoriteIds", { start: 0, nb: 10000 }, sess.token);
          for (const x of r?.data || []) this.favs.add(String(x.SNG_ID ?? x));
        } else {
          for (const t of (await BD.recoUI.profile()).tracks.values()) if (t.liked) this.favs.add(t.id);
        }
      } catch {
        for (const t of (await BD.recoUI.profile()).tracks.values()) if (t.liked) this.favs.add(t.id);
      }
    }
    BD.qa("#bd-mixpage .bd-mp-heart").forEach((b) => this.paintHeart(b, this.favs.has(b.dataset.id)));
  },

  paintHeart(btn, on) {
    if (btn.getAttribute("aria-pressed") === String(on) && btn.firstChild) return;
    btn.setAttribute("aria-pressed", String(on));
    btn.setAttribute("aria-label", on ? this.t("Retirer des Coups de cœur", "Remove from Favorites") : this.t("Ajouter aux Coups de cœur", "Add to Favorites"));
    btn.replaceChildren(this.icon("heart", on ? "HeartFilledIcon" : "HeartOutlinedIcon"));
  },

  /**
   * Add or remove favorites: a write, only from a trusted click, with Deezer's
   * own calls. Optimistic: the hearts change at once and go back on a failure.
   */
  async setFavorite(ids, on, event) {
    ids = ids.map(String);
    const hearts = () => BD.qa("#bd-mixpage .bd-mp-heart").filter((b) => ids.includes(b.dataset.id));
    hearts().forEach((b) => this.paintHeart(b, on));
    try {
      await BD.recoLog.gwWrite(on ? "song.addFavorites" : "song.removeFavorites", { IDS: ids, CTXT: { id: ids[0], t: "track_page" } }, event);
      for (const id of ids) on ? this.favs?.add(id) : this.favs?.delete(id);
      return true;
    } catch (err) {
      hearts().forEach((b) => this.paintHeart(b, !on));
      BD.recoUI.toast(err.logout ? this.t("Connectez-vous à Deezer pour ajouter des coups de cœur.", "Log in to Deezer to add favorites.") : this.t("Coup de cœur non enregistré, réessayez.", "Favorite not saved, try again."));
      return false;
    }
  },

  /** The user's own playlists (public API, logged in): [{ id, title }]. */
  async myPlaylists() {
    const sess = await BD.recoLog.user();
    if (!sess) throw Object.assign(new Error("logged out"), { logout: true });
    const r = await BD.net.json(`https://api.deezer.com/user/${sess.id}/playlists?limit=100`, { ttl: 5 * 60000, fresh: true });
    return (r?.data || []).filter((p) => String(p.creator?.id) === sess.id && !p.is_loved_track).map((p) => ({ id: String(p.id), title: String(p.title || "") }));
  },

  /** Add tracks to one of the user's playlists: Deezer's own playlist.addSongs, on a trusted click. */
  async addToPlaylist(ids, playlist, event) {
    try {
      await BD.recoLog.gwWrite("playlist.addSongs", { playlist_id: playlist.id, songs: ids.map((id) => [String(id), 0]), offset: -1, ctxt: { id: String(ids[0]), t: "track_page" } }, event);
      BD.recoUI.toast(this.t("Ajouté à {name}", "Added to {name}", { name: playlist.title }));
    } catch (err) {
      BD.recoUI.toast(err.logout ? this.t("Connectez-vous à Deezer pour ajouter à une playlist.", "Log in to Deezer to add to a playlist.") : this.t("Pas ajouté à la playlist, réessayez.", "Not added to the playlist, try again."));
    }
  },

  async share(t) {
    const url = `https://www.deezer.com/track/${t.id}`;
    try {
      await navigator.clipboard.writeText(url);
      BD.recoUI.toast(this.t("Lien copié", "Link copied"));
    } catch {
      BD.recoUI.toast(url, { ms: 8000 });
    }
  },

  /** Rows whose source had no album art: ask the public API once (cached). */
  async fillCovers() {
    const s = this.state;
    for (const t of s.tracks.filter((x) => !/^[0-9a-f]{32}$/.test(x.cover || "")).slice(0, 40)) {
      const info = await BD.recoSources.deezer.trackInfo(t.id).catch(() => null);
      if (this.state !== s) return;
      if (!info?.cover) continue;
      t.cover = info.cover;
      if (!t.albumId && info.albumId) Object.assign(t, { albumId: info.albumId, album: info.album });
      const box = BD.q(`#bd-mixpage .bd-mp-row[data-id="${t.id}"] [data-testid="cover"]`);
      if (box) box.replaceChildren(this.thumbImg(t));
    }
  },

  thumbImg(t) {
    const md5 = /^[0-9a-f]{32}$/.test(t.cover || "") ? t.cover : "";
    return md5 ? BD.h("img", { src: `https://cdn-images.dzcdn.net/images/cover/${md5}/80x80-000000-80-0-0.jpg`, alt: "", loading: "lazy", decoding: "async" }) : BD.h("span", { class: "bd-mp-thumb-gen" }, BD.mixMark({ size: 16 }));
  },

  // ---------- playback ----------
  /** Play the shown list from row `n` (shuffled from the top with `shuffle`). */
  async playFrom(n, shuffle = false) {
    const s = this.state;
    let tracks = this.visible().map((x) => x.t);
    if (!tracks.length) return;
    if (shuffle) {
      for (let i = tracks.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [tracks[i], tracks[j]] = [tracks[j], tracks[i]];
      }
      n = 0;
    }
    const res = await BD.recoMix.start(s.kind, s.seed, { tracks, label: s.label, index: n, all: true });
    if (!res.ok && res.reason === "player") BD.recoUI.showList(tracks, s.label);
    this.highlight();
  },

  /** Is this mix the one playing? { playing } when it is, else null. */
  async mine() {
    const now = BD.recoMix.nowPlaying(await BD.dz.state().catch(() => null));
    return now && now.key === this.state?.key ? now : null;
  },

  /** Big play: pause / resume when this mix plays (Deezer's own button), else play it. */
  async playAll() {
    if (await this.mine()) BD.anchors.playButton()?.click();
    else await this.playFrom(0);
    setTimeout(() => this.highlight(), 300);
  },

  /** A row's cover button: pause / resume its track when it is the one playing, else play from it. */
  async playRow(id) {
    const st = await BD.dz.state().catch(() => null);
    if (st?.song?.id === id && (await this.mine())) BD.anchors.playButton()?.click();
    else await this.playFrom(this.visible().findIndex((x) => x.t.id === id));
    setTimeout(() => this.highlight(), 300);
  },

  async refresh() {
    const s = this.state;
    BD.recoMix.ready.delete(s.key);
    BD.recoUI.toast(this.t("Nouveau mix en préparation…", "Making a fresh mix…"), { ms: 0 });
    const res = await BD.recoMix.prepare(s.kind, s.seed);
    BD.q(".bd-reco-toast")?.remove();
    if (res?.tracks?.length && this.state === s) {
      s.tracks = res.tracks.slice();
      s.selected.clear();
      BD.recoMix.remember(s.tracks);
      this.render();
      this.loadFavorites();
      this.fillCovers();
    }
  },

  /** The playing row (Deezer's highlight and an equalizer) and the big Play's icon. Every 2 s and after a play. */
  async highlight() {
    if (!this.isOpen()) return;
    const st = await BD.dz.state().catch(() => null);
    const mine = BD.recoMix.nowPlaying(st)?.key === this.state.key;
    const id = st?.song?.id;
    for (const r of BD.qa("#bd-mixpage .bd-mp-row")) {
      const on = r.dataset.id === id;
      BD.mark(r, String(on), "data-bd-playing");
      const val = on ? (st.playing ? "playing" : "paused") : "";
      if ((r.dataset.bdState || "") !== val) val ? (r.dataset.bdState = val) : delete r.dataset.bdState;
    }
    const play = BD.q("#bd-mixpage .bd-mp-play");
    const want = mine && st?.playing ? "pause" : "play";
    if (play && play.dataset.icon !== want) {
      play.dataset.icon = want;
      play.setAttribute("aria-label", want === "pause" ? this.t("Pause", "Pause") : this.t("Écouter", "Play"));
      play.replaceChildren(this.icon(want));
    }
  },

  // ---------- render ----------
  render() {
    const s = this.state;
    if (!s) return;
    const anchor = BD.anchors.page();
    if (!anchor) return;
    document.getElementById("bd-mixpage")?.remove();
    const artists = [...new Map(s.tracks.filter((t) => t.artistId).map((t) => [t.artistId, t.artist])).entries()].slice(0, 3);
    const cover = BD.mixCover({ kind: s.kind, mood: s.seed?.mood || "", title: s.label, eyebrow: "Better Deezer Mix", seed: `${s.key}|${new Date().toISOString().slice(0, 10)}`, avatars: s.kind === "cluster" ? (s.seed?.artists || []).slice(0, 3).map((a) => ({ id: a.id, name: a.name })) : [] });
    const len = s.label.length;
    // "With A, B and C": the names link to the artists, like the creator link of a playlist.
    const names = artists.map(([id, name]) => this.link(`/artist/${id}`, name));
    const withLine = [];
    names.forEach((a, i) => {
      if (i) withLine.push(i === names.length - 1 ? ` ${this.t("et", "and")} ` : ", ");
      withLine.push(a);
    });
    const search = BD.h("input", { type: "search", role: "searchbox", class: "bd-mp-search", placeholder: this.t("Rechercher parmi les titres", "Search within tracks"), "aria-label": this.t("Rechercher parmi les titres", "Search within tracks") });
    search.value = s.filter;
    search.addEventListener("input", () => {
      s.filter = search.value;
      this.renderRows();
    });
    const explicit = BD.h("button", { type: "button", class: "bd-chip bd-explicit-toggle", "aria-pressed": String(this.hideExplicit()) }, this.t("Masquer les titres explicites", "Hide explicit tracks"));
    explicit.addEventListener("click", () => {
      const on = !this.hideExplicit();
      BD.settings.set("pages:hideExplicit", on);
      explicit.setAttribute("aria-pressed", String(on));
      this.renderRows();
    });
    const more = BD.h("button", { type: "button", class: "bd-mp-tool", "aria-label": this.t("Afficher le menu", "Show menu"), "aria-haspopup": "menu" }, this.icon("more", "MoreHorizontalIcon"));
    more.addEventListener("click", () => this.openMenu(more, this.pageMenu()));
    const page = BD.h(
      "section",
      { id: "bd-mixpage", class: "bd-mixpage", "data-bd-own": "", "aria-label": s.label },
      BD.h(
        "div",
        { class: "bd-mp-holder" },
        BD.h(
          "div",
          { class: "bd-mp-head", "data-bd": "page-header" },
          BD.h("div", { class: "bd-mp-coverbox" }, BD.h("div", { class: "bd-mp-cover", role: "group", "data-bd-role": "page-cover", "data-bd-round": "false" }, cover)),
          BD.h(
            "div",
            { class: "bd-mp-meta" },
            BD.h("h1", { class: "bd-mp-title", "data-bd-role": "page-title", "data-bd-len": len > 40 ? "xl" : len > 22 ? "l" : "m" }, s.label),
            BD.h("div", { class: "bd-mp-sub", "data-testid": "masthead-subtitle" }, BD.h("span", {}, `${this.t("Avec", "With")} `, ...withLine)),
            BD.h("ul", { class: "bd-mp-metalist" }, BD.h("li", {}, BD.h("p", {}, this.t("{n} titres", "{n} tracks", { n: s.tracks.length }))), BD.h("li", {}, BD.h("p", {}, this.total(s.tracks))))
          )
        ),
        BD.h(
          "div",
          { class: "bd-mp-actions" },
          BD.h(
            "div",
            { class: "bd-mp-toolbar", role: "group", "data-orientation": "horizontal" },
            BD.h("button", { type: "button", class: "bd-mp-play", "data-icon": "play", "aria-label": this.t("Écouter", "Play"), onclick: () => this.playAll() }, this.icon("play")),
            more
          ),
          explicit,
          BD.h("label", { class: "bd-mp-searchbox" }, this.icon("search"), search)
        ),
        BD.h(
          "div",
          { class: "bd-mp-grid", role: "grid", "data-bd-role": "track-grid", "aria-rowcount": String(s.tracks.length), "aria-label": s.label },
          this.headRow(),
          BD.h("div", { class: "bd-mp-rows", role: "rowgroup" })
        )
      )
    );
    // Same place as Deezer's content column (its margins clear the rail and the top bar).
    const cs = getComputedStyle(anchor);
    page.style.marginInlineStart = cs.marginLeft;
    page.style.marginInlineEnd = cs.marginRight;
    page.style.paddingTop = cs.paddingTop;
    anchor.after(page);
    anchor.setAttribute("data-bd-mixpage-hidden", ""); // Deezer's content stays in place, only hidden
    scrollTo(0, 0);
    this.renderRows();
  },

  /** The column headers: sortable like Deezer's, the select-all box and, with a selection, the bulk "⋯". */
  headRow() {
    const s = this.state;
    const col = (key, cls, label, aria) => {
      const sorted = s.sort?.key === key ? s.sort.dir : "";
      const btn = BD.h("button", { type: "button", "aria-label": aria || null }, label, BD.h("span", { class: "bd-mp-sorticon", "data-dir": sorted || null }, this.icon("chevronTop", "ChevronTopIcon")));
      btn.addEventListener("click", () => {
        // ascending → descending → original order, like Deezer's headers
        s.sort = !sorted ? { key, dir: "asc" } : sorted === "asc" ? { key, dir: "desc" } : null;
        this.refreshHead();
        this.renderRows();
      });
      return BD.h("div", { class: `bd-mp-col ${cls}`, role: "columnheader", "aria-sort": sorted ? (sorted === "asc" ? "ascending" : "descending") : "none" }, btn);
    };
    const n = s.selected.size;
    const all = this.visible();
    const box = BD.h("input", { type: "checkbox", class: "bd-mp-checkinput", "aria-label": this.t("Tout sélectionner", "Select all") });
    box.checked = n > 0 && n >= all.length;
    box.indeterminate = n > 0 && n < all.length;
    box.addEventListener("change", () => {
      if (box.checked && !box.indeterminate) all.forEach(({ t }) => s.selected.add(t.id));
      else s.selected.clear();
      this.refreshSelection();
    });
    const bulk = n ? BD.h("button", { type: "button", class: "bd-mp-bulk", "aria-label": this.t("Actions sur la sélection", "Actions on the selection"), "aria-haspopup": "menu" }, this.icon("more", "MoreHorizontalIcon")) : null;
    bulk?.addEventListener("click", () => this.openMenu(bulk, this.bulkMenu()));
    return BD.h(
      "div",
      { class: "bd-mp-headrow", role: "rowgroup" },
      col("title", "bd-mp-c-title", this.t("Titre", "Track")),
      col("artist", "bd-mp-c-artist", this.t("Artiste", "Artist")),
      col("album", "bd-mp-c-album", this.t("Album", "Album")),
      col("duration", "bd-mp-c-dur", this.icon("clock"), this.t("Durée", "Duration")),
      col("pop", "bd-mp-c-pop", BD.h("span", {}, this.t("Pop.", "Pop."))),
      BD.h("div", { class: "bd-mp-col bd-mp-c-check", role: "columnheader" }, bulk, BD.h("label", { class: "bd-mp-check", "data-testid": "select_button", "aria-checked": n ? (box.indeterminate ? "mixed" : "true") : "false" }, box, BD.h("span", { "aria-hidden": "true" }, this.icon(box.indeterminate ? "minus" : "check"))))
    );
  },

  refreshHead() {
    BD.q("#bd-mixpage .bd-mp-headrow")?.replaceWith(this.headRow());
  },

  refreshSelection() {
    const sel = this.state.selected;
    for (const r of BD.qa("#bd-mixpage .bd-mp-row")) {
      const on = sel.has(r.dataset.id);
      r.setAttribute("aria-selected", String(on));
      const input = BD.q(".bd-mp-checkinput", r);
      if (input) input.checked = on;
      BD.q("[data-testid=select_button]", r)?.setAttribute("aria-checked", String(on));
    }
    this.refreshHead();
  },

  renderRows() {
    const box = BD.q("#bd-mixpage .bd-mp-rows");
    if (!box) return;
    const rows = this.visible();
    box.replaceChildren(...rows.map(({ t }, n) => this.row(t, n)));
    if (!rows.length) box.append(BD.h("p", { class: "bd-mp-empty" }, this.t("Aucun titre ne correspond.", "No track matches.")));
    BD.q("#bd-mixpage .bd-mp-grid")?.setAttribute("aria-rowcount", String(rows.length));
    if (this.favs) this.loadFavorites();
    this.refreshHead();
    this.highlight();
  },

  row(t, n) {
    const s = this.state;
    const heart = BD.h("button", { type: "button", class: "bd-mp-heart", "data-id": t.id });
    this.paintHeart(heart, Boolean(this.favs?.has(t.id)));
    heart.addEventListener("click", (e) => this.setFavorite([t.id], heart.getAttribute("aria-pressed") !== "true", e));
    const more = BD.h("button", { type: "button", class: "bd-mp-more", "aria-label": this.t("Afficher le menu", "Show menu"), "aria-haspopup": "menu" }, this.icon("more", "MoreHorizontalIcon"));
    more.addEventListener("click", () => this.openMenu(more, this.trackMenu(t)));
    // Deezer's rank runs from about 10 000 (niche) to 1 000 000 (hits): log scale over that range.
    const pop = Math.round(Math.max(0.05, Math.min(1, (Math.log10(Math.max(1, t.rank || 0)) - 4) / 2)) * 100);
    const checkbox = BD.h("input", { type: "checkbox", class: "bd-mp-checkinput", "aria-label": this.t("Sélectionner {name}", "Select {name}", { name: t.title }) });
    checkbox.checked = s.selected.has(t.id);
    checkbox.addEventListener("change", () => {
      checkbox.checked ? s.selected.add(t.id) : s.selected.delete(t.id);
      this.refreshSelection();
    });
    const row = BD.h(
      "div",
      { class: "bd-mp-row", role: "row", "data-bd-role": "track-row", "data-bd-playing": "false", "data-id": t.id, "data-explicit": t.explicit ? "true" : null, tabindex: "0", "aria-rowindex": String(n + 1), "aria-selected": String(s.selected.has(t.id)) },
      BD.h(
        "div",
        { class: "bd-mp-rowin" },
        BD.h(
          "div",
          { class: "bd-mp-cell bd-mp-c-title", role: "gridcell" },
          BD.h(
            "div",
            { class: "bd-mp-thumbbox" },
            BD.h("div", { class: "bd-mp-thumb", role: "group", "data-testid": "cover" }, this.thumbImg(t)),
            BD.h(
              "div",
              { class: "bd-mp-thumbplay" },
              BD.h("button", { type: "button", "aria-label": this.t("Écouter {name} par {artist}", "Play {name} by {artist}", { name: t.title, artist: t.artist }), onclick: () => this.playRow(t.id) }, this.icon("play"), this.icon("pause"), BD.h("span", { class: "bd-eq", "aria-hidden": "true" }, BD.h("i"), BD.h("i"), BD.h("i")))
            )
          ),
          BD.h("div", { class: "bd-mp-titlebox" }, BD.h("h2", { class: "bd-mp-name", "data-testid": "title" }, t.title), t.explicit ? BD.h("span", { class: "bd-mp-explicit", "data-testid": "ExplicitIcon", title: this.t("Explicite", "Explicit") }, "E") : null),
          BD.h("div", { class: "bd-mp-rowactions" }, heart, more)
        ),
        BD.h("div", { class: "bd-mp-cell bd-mp-c-artist", role: "gridcell" }, BD.h("div", {}, t.artistId ? this.link(`/artist/${t.artistId}`, t.artist, "artist") : BD.h("span", { "data-testid": "artist" }, t.artist))),
        BD.h("div", { class: "bd-mp-cell bd-mp-c-album", role: "gridcell" }, BD.h("div", {}, t.albumId && t.album ? this.link(`/album/${t.albumId}`, t.album, "album") : BD.h("span", { "data-testid": "album" }, t.album || ""))),
        BD.h("div", { class: "bd-mp-cell bd-mp-c-dur", role: "gridcell" }, BD.h("span", { "data-testid": "duration" }, this.fmt(t.duration))),
        BD.h("div", { class: "bd-mp-cell bd-mp-c-pop", role: "gridcell" }, BD.h("div", { "data-testid": "popularity", "data-bd-pop": String(pop), style: `--bd-pop: ${pop}%`, "aria-label": this.t("Popularité : {n} / 10", "Popularity: {n} / 10", { n: Math.round(pop / 10) }) })),
        BD.h("div", { class: "bd-mp-cell bd-mp-c-check", role: "gridcell" }, BD.h("label", { class: "bd-mp-check", "data-testid": "select_button", "aria-checked": String(s.selected.has(t.id)) }, checkbox, BD.h("span", { "aria-hidden": "true" }, this.icon("check"))))
      )
    );
    row.addEventListener("dblclick", (e) => !e.target.closest("a, button, label") && this.playRow(t.id));
    row.addEventListener("keydown", (e) => e.key === "Enter" && e.target === row && this.playRow(t.id));
    return row;
  },

  // ---------- menus, in the look of Deezer's track menu ----------
  item(icon, fr, en, fn, extra = {}) {
    return { icon, label: this.t(fr, en), fn, ...extra };
  },

  /** The track menu. Writes (favorites, playlist) run inside the click, so the write guard sees it. */
  trackMenu(t) {
    const fav = Boolean(this.favs?.has(t.id));
    const song = { id: t.id, title: t.title, artistId: t.artistId, artist: t.artist };
    return [
      [this.item("mix", "Mix depuis ce titre", "Mix from this track", () => BD.recoUI.start("track", song)), t.artistId ? this.item("mix", "Mix depuis l'artiste", "Mix from this artist", () => BD.recoUI.start("artist", { id: t.artistId, name: t.artist })) : null],
      [
        this.item("playNext", "Écouter juste après", "Play next", () => this.queue([t.id], true)),
        this.item("queue", "Ajouter à la file d'attente", "Add to queue", () => this.queue([t.id])),
        fav ? this.item("heart", "Retirer de mes favoris", "Remove from favorites", (e) => this.setFavorite([t.id], false, e)) : this.item("heart", "Ajouter à mes favoris", "Add to favorites", (e) => this.setFavorite([t.id], true, e)),
        this.item("playlistAdd", "Ajouter à une playlist...", "Add to playlist...", null, { sub: () => this.playlistMenu([t.id]) }),
        this.item("share", "Partager", "Share", () => this.share(t)),
        t.albumId ? this.item("album", "Aller à l'album", "Go to album", () => this.go(`/album/${t.albumId}`)) : null,
        t.artistId ? this.item("artist", "Aller à l'artiste", "Go to artist", () => this.go(`/artist/${t.artistId}`)) : null
      ],
      [
        this.item("plus", "Plus comme ça", "More like this", async () => {
          const added = await BD.recoMix.moreLikeThis(song);
          BD.recoUI.toast(added.length ? this.t("{n} titres proches arrivent juste après.", "{n} close tracks coming right up.", { n: added.length }) : this.t("Rien de proche à ajouter pour l'instant.", "Nothing close to add right now."));
        }),
        this.item("minus", "Moins comme ça", "Less like this", () => {
          BD.settings.set("reco:less", { ...BD.settings.get("reco:less", {}), [t.artistId]: Date.now() + 30 * 86400000 });
          this.state.tracks = this.state.tracks.filter((x) => x.artistId !== t.artistId);
          this.renderRows();
          BD.recoUI.toast(this.t("Moins de {name} : plus dans vos mix pendant 30 jours.", "Less {name}: out of your mixes for 30 days.", { name: t.artist }));
        }),
        this.item("remove", "Retirer du mix", "Remove from the mix", () => this.removeTracks([t.id])),
        this.item("why", "Pourquoi ce titre ?", "Why this track?", async () => BD.recoUI.toast(BD.recoMix.explain(t.id, await BD.recoUI.profile()) || this.t("Choisi pour ce mix.", "Picked for this mix."), { ms: 6000 }))
      ]
    ];
  },

  bulkMenu() {
    const ids = () => this.visible().filter(({ t }) => this.state.selected.has(t.id)).map(({ t }) => t.id);
    return [
      [
        this.item("playNext", "Écouter juste après", "Play next", () => this.queue(ids(), true)),
        this.item("queue", "Ajouter à la file d'attente", "Add to queue", () => this.queue(ids())),
        this.item("heart", "Ajouter à mes favoris", "Add to favorites", (e) => this.setFavorite(ids(), true, e)),
        this.item("playlistAdd", "Ajouter à une playlist...", "Add to playlist...", null, { sub: () => this.playlistMenu(ids()) })
      ],
      [this.item("remove", "Retirer du mix", "Remove from the mix", () => this.removeTracks(ids()))]
    ];
  },

  pageMenu() {
    const ids = () => this.visible().map(({ t }) => t.id);
    return [
      [
        this.item("shuffle", "Lecture aléatoire", "Shuffle play", () => this.playFrom(0, true)),
        this.item("refresh", "Renouveler le mix", "Refresh mix", () => this.refresh())
      ],
      [
        this.item("queue", "Ajouter à la file d'attente", "Add to queue", () => this.queue(ids())),
        this.item("playlistAdd", "Ajouter à une playlist...", "Add to playlist...", null, { sub: () => this.playlistMenu(ids()) })
      ],
      [this.item("why", "Pourquoi ce mix ?", "Why this mix?", async () => BD.recoUI.toast(this.whyMix(await BD.recoUI.profile().catch(() => null)), { ms: 9000 }))]
    ];
  },

  /** The "Add to playlist" panel: the user's playlists, each adds on its click. */
  async playlistMenu(ids) {
    try {
      const list = await this.myPlaylists();
      if (!list.length) return [[{ icon: "note", label: this.t("Aucune playlist à vous", "No playlist of yours"), disabled: true }]];
      return [list.map((p) => ({ icon: "note", label: p.title, fn: (e) => this.addToPlaylist(ids, p, e) }))];
    } catch (err) {
      return [[{ icon: "note", label: err.logout ? this.t("Connectez-vous à Deezer pour vos playlists", "Log in to Deezer for your playlists") : this.t("Playlists indisponibles", "Playlists unavailable"), disabled: true }]];
    }
  },

  async queue(ids, next = false) {
    if (!ids.length) return;
    const ok = next ? await BD.dz.next(ids) : await BD.dz.queue(ids);
    BD.recoUI.toast(ok ? (next ? this.t("Écouté juste après", "Plays next") : this.t("Ajouté à la file d'attente", "Added to the queue")) : this.t("Le lecteur de Deezer n'a pas répondu.", "Deezer's player did not answer."));
  },

  removeTracks(ids) {
    const set = new Set(ids);
    this.state.tracks = this.state.tracks.filter((x) => !set.has(x.id));
    ids.forEach((id) => this.state.selected.delete(id));
    this.renderRows();
  },

  closeMenu() {
    document.getElementById("bd-mp-menu")?.remove();
    document.removeEventListener("pointerdown", this.offMenu, true);
    document.removeEventListener("keydown", this.keyMenu, true);
  },

  /** A menu in Deezer's look (groups with separators, 24 px icons, panels with "Back"). */
  openMenu(anchor, groups, back = null, align = "right") {
    this.closeMenu();
    const menu = BD.h("div", { id: "bd-mp-menu", class: "bd-mp-menu", role: "menu", "data-bd-own": "" });
    const build = (groupsNow, prev) => {
      const parts = [];
      if (prev) {
        const b = BD.h("button", { type: "button", class: "bd-mp-menu-item bd-mp-menu-back", role: "menuitem" }, this.icon("chevronLeft"), BD.h("span", {}, this.t("Retour", "Back")));
        b.addEventListener("click", () => build(prev, null));
        parts.push(b, BD.h("hr", { class: "bd-mp-menu-sep" }));
      }
      groupsNow.map((g) => g.filter(Boolean)).filter((g) => g.length).forEach((g, i) => {
        if (i) parts.push(BD.h("hr", { class: "bd-mp-menu-sep" }));
        for (const it of g) {
          const b = BD.h("button", { type: "button", class: "bd-mp-menu-item", role: "menuitem", disabled: it.disabled ? "" : null }, it.icon === "mix" ? BD.mixMark({ size: 24, className: "bd-mixmark bd-mp-icon" }) : this.icon(it.icon), BD.h("span", {}, it.label), it.sub ? this.icon("chevronRight") : null);
          b.addEventListener("click", async (e) => {
            if (it.sub) {
              const sub = await it.sub();
              return build(sub, groupsNow);
            }
            this.closeMenu();
            await it.fn?.(e);
          });
          parts.push(b);
        }
      });
      menu.replaceChildren(...parts);
      this.placeMenu(menu, anchor, align);
      BD.q(".bd-mp-menu-item:not([disabled])", menu)?.focus();
    };
    document.body.append(menu);
    build(groups, back);
    this.offMenu = (e) => !menu.contains(e.target) && !anchor.contains(e.target) && this.closeMenu();
    this.keyMenu = (e) => {
      const items = BD.qa(".bd-mp-menu-item:not([disabled])", menu);
      const i = items.indexOf(document.activeElement);
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        this.closeMenu();
        anchor.focus();
      } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
      }
    };
    document.addEventListener("pointerdown", this.offMenu, true);
    document.addEventListener("keydown", this.keyMenu, true);
  },

  /** Under the button, right edges aligned (or left ones); above it when it would run under the player. */
  placeMenu(menu, anchor, align = "right") {
    const r = anchor.getBoundingClientRect();
    const w = menu.offsetWidth;
    const h = menu.offsetHeight;
    const bottomLimit = innerHeight - 96;
    const top = r.bottom + 4 + h > bottomLimit ? Math.max(8, r.top - 4 - h) : r.bottom + 4;
    menu.style.top = `${Math.round(top)}px`;
    menu.style.left = `${Math.round(Math.min(innerWidth - w - 8, Math.max(8, align === "left" ? r.left : r.right - w)))}px`;
  },

  /** Where the tracks come from, in plain words. */
  whyMix(known = null) {
    const s = this.state;
    const by = {};
    for (const t of s.tracks) by[t.generator] = (by[t.generator] || 0) + 1;
    const words = {
      g1: ["{n} titres d'artistes proches de ceux que vous aimez", "{n} tracks by artists close to the ones you love"],
      g2: ["{n} d'un cercle plus large, pour découvrir", "{n} from a wider circle, to discover"],
      g3: ["{n} des radios d'artistes de Deezer", "{n} from Deezer's artist radios"],
      g4: ["{n} des mix de Deezer inspirés de vos titres récents", "{n} from Deezer's mixes inspired by your recent tracks"],
      g5: ["{n} de vos styles du moment", "{n} from your styles of the moment"],
      g6: ["{n} titres aimés que vous n'écoutiez plus", "{n} loved tracks you stopped playing"],
      g7: ["{n} nouveautés de vos artistes", "{n} new releases by your artists"],
      fav: ["{n} de vos favoris", "{n} of your favorites"],
      flow: ["{n} de votre Flow", "{n} from your Flow"],
      pl: ["{n} de vos playlists", "{n} from your playlists"],
      mood: ["{n} des radios d'ambiance de Deezer, triés selon vos goûts", "{n} from Deezer's mood radios, sorted to your taste"],
      seed: ["{n} de l'artiste de départ", "{n} by the artist it started from"]
    };
    const parts = Object.entries(by)
      .sort((a, b) => b[1] - a[1])
      .map(([g, n]) => (words[g] ? this.t(words[g][0], words[g][1], { n }) : null))
      .filter(Boolean);
    const fresh = known ? s.tracks.filter((t) => !BD.recoEngine.isKnown(known, t.artistId)).length : null;
    let text = parts.length ? this.t("Ce mix réunit {list}.", "This mix brings together {list}.", { list: BD.recoMix.list(parts) }) : "";
    if (fresh !== null) text += ` ${this.t("{n} titres viennent d'artistes que vous n'avez jamais écoutés.", "{n} tracks are by artists you have never played.", { n: fresh })}`;
    return `${text} ${this.t("Tout est calculé sur cet appareil, d'après ce que vous écoutez, passez et aimez.", "Everything is worked out on this device, from what you play, skip and like.")}`.trim();
  }
};
