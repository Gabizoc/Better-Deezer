/*
 * Scheduled drop: the chosen moment of a track (its drop) lands at an exact time.
 *
 *  - The target is the playing track, picked in the panel, or any track, album,
 *    playlist or artist through its "⋯" menu (a list then asks which track). Its drop is guessed from
 *    the synced lyrics when it can be, and set by ear otherwise (remembered per track).
 *  - Until then the queue plays on, automixed: tracks are cut short with a fade so
 *    that the last one ends when the target has to start (plan()).
 *  - The target is inserted in the queue 15 s before, started on time, then nudged
 *    until its position matches the clock (hold()).
 *
 * Deezer has one player, so tracks fade out then in: they cannot overlap.
 * Without a drop, the time can still be scheduled: a countdown alone, the music is
 * left as it is. The countdown on screen is features/drop-count.js.
 * Everything goes through BD.dz (core/42-player.js).
 */
BD.feature({
  id: "drop",
  module: true,
  live: true,
  glyph: "M3 12h3l2-4 3 12 3-16 2 8h5",
  label: ["Drop planifié", "Scheduled drop"],
  description: [
    "Le drop d'un titre tombe pile à l'heure choisie, par exemple minuit. D'ici là, les titres de la file s'enchaînent en fondu et sont écourtés si besoin, avec un décompte en plein écran. Bouton dans la barre de lecture.",
    "A track's drop lands exactly at the time you choose, midnight for example. Until then the queue plays on with fades, cut short when needed, with a full screen countdown. Button in the player bar."
  ],

  FADE: 3500, // ms, fade out before a cut
  LEAD: 300, // ms between asking for a track and its first sound
  QUEUE_AT: 15, // s before the start: the target goes in the queue
  MIN_PLAY: 45, // s, a track is not cut shorter than this unless there is no other way

  target: null, // { id, title, artist, duration, drop: s | null, guess: bool }
  armed: null, // { ...target, time, at }
  phase: "idle", // idle | wait | run | hold
  cut: null, // { key, end, at }: when to cut the playing track

  // ---------- pure helpers (test/drop-unit.mjs) ----------

  /**
   * How long each track plays so that the total is `gap` seconds. `tracks` = what is
   * left of the playing track, then the next ones. Uses as few tracks as possible and
   * shares the cut between them. null when the queue is too short: nothing to cut.
   */
  plan(gap, tracks, min = 45) {
    let sum = 0;
    let n = 0;
    while (n < tracks.length && sum < gap) sum += tracks[n++];
    if (sum < gap) return null;
    const used = tracks.slice(0, n);
    const over = sum - gap;
    const spare = used.map((d) => Math.max(0, d - min));
    const total = spare.reduce((a, b) => a + b, 0);
    if (total >= over) return used.map((d, i) => d - (total ? (over * spare[i]) / total : 0));
    return used.map((d) => (d * gap) / sum);
  },

  /** Next time the clock shows "HH:MM" or "HH:MM:SS". */
  nextAt(time, now = Date.now()) {
    const m = /^(\d{2}):(\d{2})(?::(\d{2}))?/.exec(time || "");
    if (!m) return null;
    const d = new Date(now);
    d.setHours(Number(m[1]), Number(m[2]), Number(m[3] || 0), 0);
    if (d.getTime() <= now) d.setDate(d.getDate() + 1);
    return d.getTime();
  },

  /**
   * A guess of the drop from synced lyrics: where the voice stops for 15 s or more
   * in the middle of the track, else the first chorus (two lines that come back).
   */
  guess(lines, duration) {
    if (!duration || !Array.isArray(lines)) return null;
    const inside = (t) => t >= duration * 0.12 && t <= duration * 0.8;
    const sung = lines.filter((l) => l.text && Number.isFinite(l.time));
    for (let i = 0; i + 1 < sung.length; i++) {
      // LRCLIB has no line ends: an empty line marks the pause, else count 4 s of voice.
      const blank = lines.find((l) => !l.text && l.time > sung[i].time && l.time < sung[i + 1].time);
      const end = sung[i].end || blank?.time || sung[i].time + 4;
      if (inside(end) && sung[i + 1].time - end >= 15) return end;
    }
    const words = (i) => sung[i].text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    const pair = (i) => `${words(i)}|${words(i + 1)}`;
    for (let i = 0; i + 1 < sung.length; i++) {
      if (!inside(sung[i].time)) continue;
      for (let j = i + 2; j + 1 < sung.length; j++) if (pair(i) === pair(j)) return sung[i].time;
    }
    return null;
  },

  clock(sec, tenths = false) {
    const t = Math.max(0, tenths ? Math.round(sec * 10) / 10 : Math.floor(sec));
    const h = Math.floor(t / 3600);
    const m = Math.floor((t % 3600) / 60);
    const s = (t % 60).toFixed(tenths ? 1 : 0).padStart(tenths ? 4 : 2, "0");
    return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
  },

  // ---------- life cycle ----------
  setup() {
    const saved = BD.settings.get("drop:armed", null);
    if (saved?.at > Date.now()) {
      this.target = saved.id ? { ...saved } : null;
      this.armed = saved;
      this.phase = "wait";
      BD.dropCount?.set({ at: saved.at, drop: saved.drop != null });
    }
    if (!BD.settings.get("drop:intro", false)) this.introTimer = setTimeout(() => this.intro(), 2500);
    this.timer = setInterval(() => this.step(), 200);
    this.onKey = (e) => e.key === "Escape" && this.panel && this.toggle(false);
    document.addEventListener("keydown", this.onKey);
  },

  teardown() {
    clearInterval(this.timer);
    clearTimeout(this.introTimer);
    document.getElementById("bd-drop-intro")?.remove();
    document.removeEventListener("keydown", this.onKey);
    this.disarm();
    BD.dropCount?.set(null);
    this.toggle(false);
    BD.q(".bd-drop-btn")?.remove();
  },

  update() {
    // After every feature of this pass: the Mix entries (reco.js) go first.
    queueMicrotask(() => this.injectMenus());
    const anchor = BD.q(".bd-np-btn") || BD.q('[data-bd="dock"] [data-testid="queue_list_button"]');
    if (!anchor || BD.q(".bd-drop-btn")) return;
    const button = BD.h(
      "button",
      { type: "button", class: "bd-drop-btn", "aria-label": BD.t("Drop planifié", "Scheduled drop"), "data-bd-tip": BD.t("Drop planifié", "Scheduled drop"), onclick: () => this.toggle(!this.panel) },
      this.icon(),
      BD.h("span", { class: "bd-drop-left" })
    );
    anchor.before(button);
    this.paint();
  },

  icon() {
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(NS, "path");
    path.setAttribute("d", this.glyph);
    svg.append(path);
    return svg;
  },

  // ---------- schedule ----------
  arm() {
    const time = BD.settings.get("drop:time", "00:00");
    const at = this.nextAt(time);
    if (!at) return;
    this.release();
    this.armed = { drop: null, ...this.target, time, at };
    this.phase = "wait";
    this.note = "";
    BD.settings.set("drop:armed", this.armed);
    BD.dropCount?.set({ at, drop: this.armed.drop != null });
    this.sync();
  },

  disarm(note = "") {
    this.release();
    if (this.armed) {
      BD.settings.set("drop:armed", null);
      // Past the time, the finale is on screen: let it end.
      if (Date.now() < this.armed.at) BD.dropCount?.set(null);
    }
    this.armed = null;
    this.phase = "idle";
    this.note = note;
    this.paint();
  },

  /** Stop whatever is under way: running steps see a new `run` and give up; the volume comes back. */
  release() {
    this.run = (this.run || 0) + 1;
    this.cut = null;
    this.busy = false;
    if (this.base != null) BD.dz.volume(this.base);
    this.base = null;
  },

  wait: (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms))),

  /** Volume from its level to `level` × the user's volume. Never touches a muted player. */
  async fade(run, state, from, level, ms) {
    if (state.muted || !(state.volume > 0)) return;
    this.base ??= state.volume;
    const start = Date.now();
    for (;;) {
      if (run !== this.run) return;
      const k = ms > 0 ? Math.min(1, (Date.now() - start) / ms) : 1;
      BD.dz.volume(Math.max(0.01, Math.min(1, this.base * (from + (level - from) * k))));
      if (k === 1) break;
      await this.wait(80);
    }
    if (level === 1) {
      BD.dz.volume(this.base);
      this.base = null;
    }
  },

  /** The scheduled drop cuts tracks: the listening log must not take that for a skip. */
  markCut() {
    if (BD.recoLog) BD.recoLog.cutUntil = Date.now() + 4000;
  },

  async step() {
    BD.dropCount?.tick();
    this.watch();
    if (!this.armed) return;
    this.paintStatus();
    if (this.armed.drop == null) {
      if (Date.now() > this.armed.at) this.disarm();
      return;
    }
    if (this.busy) return;
    this.busy = true;
    const run = this.run;
    try {
      if (this.phase === "wait") await this.lead(run);
      else if (this.phase === "hold") await this.hold(run);
    } catch (err) {
      BD.warn("scheduled drop:", err);
    } finally {
      if (run === this.run) this.busy = false;
    }
  },

  /** Before the target: cut the tracks of the queue on schedule, then start it. */
  async lead(run) {
    const a = this.armed;
    const s = await BD.dz.state();
    if (run !== this.run || !s) return;
    const now = Date.now();
    if (now > a.at) return this.disarm(BD.t("L'heure est passée.", "The time has passed."));
    const startAt = a.at - a.drop * 1000 - this.LEAD;
    const gap = (startAt - now) / 1000;
    if (gap * 1000 <= this.FADE) return this.launch(run, s, startAt);

    if (gap <= this.QUEUE_AT) {
      // The playing track covers what is left: only prepare the target.
      this.cut = null;
      if (s.song && s.upcoming[0] !== a.id) await BD.dz.next([a.id]);
      return;
    }
    if (!s.playing || !s.song) {
      this.cut = null;
      return;
    }
    const left = Math.max(0, (s.duration || s.song.duration) - s.position);
    const key = `${s.index}|${s.song.id}|${s.upcoming.slice(0, 10)}`;
    const end = now + left * 1000;
    if (this.cut?.key !== key || Math.abs(this.cut.end - end) > 2500) {
      const parts = this.plan(gap, [left, ...(s.upcomingSec || []).map((d) => d || 200)], this.MIN_PLAY);
      const cuts = parts && parts.length > 1 && parts[0] < left - 1;
      this.cut = { key, end, at: cuts ? now + parts[0] * 1000 : null };
    }
    if (this.cut.at && now >= this.cut.at - this.FADE) {
      await this.fade(run, s, 1, 0.02, this.cut.at - now);
      if (run !== this.run) return;
      this.markCut();
      await BD.dz.skip();
      await BD.dz.waitFor((x) => x && (x.index !== s.index || x.song?.id !== s.song.id), 3000);
      await this.fade(run, s, 0.02, 1, 1200);
      if (run === this.run) this.cut = null;
    }
  },

  /** Start the target now (or at `startAt`), then let hold() align it. */
  async launch(run, s, startAt) {
    const a = this.armed;
    this.phase = "run";
    if (s.song?.id === a.id && startAt < Date.now() && s.playing) {
      this.phase = "hold"; // already playing it: only move in it
      this.lock = null;
      return;
    }
    const audible = s.playing && s.song;
    if (audible) await this.fade(run, s, 1, 0.02, Math.max(500, startAt - Date.now()));
    else await this.wait(startAt - Date.now());
    if (run !== this.run) return;
    const before = await BD.dz.state();
    if (run !== this.run) return;
    this.markCut();
    let started = false;
    if (audible && before?.upcoming[0] === a.id) {
      await BD.dz.skip();
      started = await BD.dz.waitFor((x) => x?.song?.id === a.id && x.index !== before.index, 2000);
    }
    // No queue, or the skip was refused: play it, with the rest of the queue after it.
    if (!started && run === this.run) started = await BD.dz.play([a.id, ...(before?.upcoming || []).filter((id) => id !== a.id)].slice(0, 200));
    if (run !== this.run) return;
    if (!started) return this.disarm(BD.t("Deezer n'a pas lancé le titre.", "Deezer did not start the track."));
    this.phase = "hold";
    this.lock = null;
    if (audible) await this.fade(run, s, 0.02, 1, 500);
  },

  /** While the target plays: keep its position on the clock, up to the drop. */
  async hold(run) {
    const a = this.armed;
    const left = a.at - Date.now();
    if (left < -1000) return this.disarm(BD.t("Drop à l'heure !", "Drop on time!"));
    const lock = (this.lock ||= { tries: 0, bias: -0.2, next: 0 });
    if (Date.now() < lock.next || left < 1200) {
      return;
    }
    const p = await BD.dz.exactPosition();
    if (run !== this.run) return;
    if (!p) return; // paused or loading: wait, the next pass catches up
    if (p.song?.id !== a.id) return this.disarm(BD.t("Annulé : un autre titre a été lancé.", "Canceled: another track was started."));
    const err = p.position - (a.drop - (a.at - p.at) / 1000);
    this.error = err;
    // A big gap is a pause or a user's seek, not Deezer's own delay: learn from small ones only.
    if (lock.sought && Math.abs(err) < 1.5) lock.bias += err;
    lock.sought = false;
    const tolerance = lock.tries < 3 ? 0.06 : lock.tries < 6 ? 0.12 : 0.3;
    if (Math.abs(err) <= tolerance) {
      lock.next = Date.now() + 2000;
      return;
    }
    const to = a.drop - (a.at - Date.now()) / 1000 - lock.bias;
    if (to < 0) return;
    await BD.dz.seek(to);
    lock.tries++;
    lock.sought = true;
    lock.next = Date.now() + 700;
  },

  // ---------- target ----------
  /** `list`: tracks to choose from (a "⋯" menu), `s` the chosen one; the playing track by default. */
  async pick(s = null, list = []) {
    s ||= await BD.dz.current();
    if (!s) return;
    this.choices = list;
    const kept = this.marks()[s.id];
    const drop = kept?.drop ?? null;
    const target = { id: s.id, title: s.title, artist: s.artist, duration: s.duration, cover: s.cover || kept?.cover || "", drop, guess: false };
    this.target = target;
    this.live = (await BD.dz.current())?.id === s.id;
    this.note = "";
    this.changed();
    if (kept && (!kept.title || (!kept.cover && target.cover))) this.keep(target); // kept by an older version: complete it
    if (drop != null) return;
    const np = BD.features.find((f) => f.id === "nowplaying");
    if (!np) return;
    const track = { id: s.id, title: s.title, artist: s.artist, duration: s.duration, key: `drop:${s.id}` };
    this.guessing = true;
    this.paint();
    const lyrics = await np.lyrics(track).catch(() => null);
    this.guessing = false;
    if (this.target === target && target.drop == null && lyrics?.kind === "synced") {
      target.drop = this.guess(lyrics.lines, s.duration);
      target.guess = target.drop != null;
    }
    this.changed();
  },

  setDrop(sec) {
    const t = this.target;
    if (!t) return;
    t.drop = Math.round(Math.max(0, Math.min((t.duration || 36000) - 1, sec)) * 100) / 100;
    t.guess = false;
    this.keep(t);
    if (this.armed) this.arm();
    else this.sync();
  },

  /** Drops set by ear, kept on this device: { trackId: { drop, title, artist, duration, at } }. */
  marks() {
    const raw = BD.settings.get("drop:marks", null) || {};
    return Object.fromEntries(Object.entries(raw).map(([id, m]) => [id, typeof m === "number" ? { drop: m } : m]).filter(([, m]) => Number.isFinite(m?.drop)));
  },

  keep({ id, drop, title, artist, duration, cover }) {
    BD.settings.set("drop:marks", { ...this.marks(), [id]: { drop, title, artist, duration, cover, at: Date.now() } });
  },

  /** The kept drops, latest first, to schedule one again without looking for its track. */
  kept() {
    return Object.entries(this.marks()).filter(([, m]) => m.title).map(([id, m]) => ({ id, ...m })).sort((a, b) => (b.at || 0) - (a.at || 0));
  },

  forget(id) {
    const marks = this.marks();
    delete marks[id];
    BD.settings.set("drop:marks", marks);
  },

  cover: (md5) =>
    /^[0-9a-f]{32}$/.test(md5 || "")
      ? BD.h("img", { class: "bd-drop-cover", src: `https://cdn-images.dzcdn.net/images/cover/${md5}/80x80-000000-80-0-0.jpg`, alt: "", loading: "lazy" })
      : BD.h("span", { class: "bd-drop-cover", "aria-hidden": "true" }, "♪"),

  /**
   * A button that unfolds a list of tracks in the panel: cover, title, artist, a filter
   * from 8 tracks on; the arrows move in it. `remove` adds a button to take a track out.
   */
  picker(name, text, items, pick, remove) {
    const button = BD.h("button", { type: "button", class: "bd-chip-btn bd-drop-open", "data-list": name, "aria-expanded": "false" }, text(items.length));
    const close = () => {
      this.list?.remove();
      this.list = null;
      BD.qa(".bd-drop-open", this.panel).forEach((el) => el.setAttribute("aria-expanded", "false"));
    };
    const row = (m) => {
      const li = BD.h(
        "li",
        { "data-id": m.id },
        BD.h(
          "button",
          { type: "button", class: "bd-drop-item", "aria-current": m.id === this.target?.id ? "true" : null, onclick: () => (close(), pick(m)) },
          this.cover(m.cover),
          BD.h("span", { class: "bd-drop-track" }, BD.h("strong", {}, m.title), BD.h("span", {}, m.artist)),
          m.drop != null ? BD.h("span", { class: "bd-drop-when" }, this.clock(m.drop, true)) : null
        ),
        remove
          ? BD.h("button", { type: "button", class: "bd-drop-remove", "aria-label": BD.t("Supprimer le drop de {name}", "Delete the drop of {name}", { name: m.title }), onclick: () => {
              remove(m);
              items = items.filter((x) => x !== m);
              li.remove();
              button.textContent = text(items.length);
              if (!items.length) (close(), button.remove());
            } }, "×")
          : null
      );
      return li;
    };
    button.addEventListener("click", () => {
      const open = this.list?.dataset.list === name;
      close();
      if (open) return;
      button.setAttribute("aria-expanded", "true");
      const ul = BD.h("ul", {}, items.map(row));
      const plain = (x) => String(x).toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
      const search = items.length >= 8 ? BD.h("input", { type: "search", class: "bd-drop-search", placeholder: BD.t("Rechercher", "Search"), "aria-label": BD.t("Rechercher", "Search") }) : null;
      search?.addEventListener("input", () => [...ul.children].forEach((li) => (li.hidden = !plain(li.textContent).includes(plain(search.value.trim())))));
      this.list = BD.h("div", { class: "bd-drop-list", "data-list": name }, search, ul);
      this.list.addEventListener("keydown", (e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          close();
          button.focus();
        }
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
        e.preventDefault();
        const rows = BD.qa("li:not([hidden]) .bd-drop-item", ul);
        const at = rows.indexOf(document.activeElement);
        rows[Math.max(0, Math.min(rows.length - 1, at + (e.key === "ArrowDown" ? 1 : -1)))]?.focus();
      });
      button.parentElement.after(this.list);
      (search || BD.q('.bd-drop-item[aria-current="true"]', ul) || BD.q(".bd-drop-item", ul))?.focus({ preventScroll: true });
      const current = BD.q('[aria-current="true"]', ul);
      if (current) ul.scrollTop = current.parentElement.offsetTop - ul.offsetTop - 60;
    });
    return button;
  },

  /** "The drop is now": the position at the click, not when Deezer next reports it. */
  async mark() {
    const at = Date.now();
    const p = await BD.dz.exactPosition();
    if (p && p.song?.id === this.target?.id) this.setDrop(p.position - (p.at - at) / 1000);
  },

  async listen() {
    const s = await BD.dz.state();
    const t = this.target;
    if (!t) return;
    if (s?.song?.id !== t.id) {
      // Right after the playing track, then go to it: the queue stays.
      this.markCut();
      let ok = false;
      if (s?.song && (await BD.dz.next([t.id]))) {
        await BD.dz.skip();
        ok = await BD.dz.waitFor((x) => x?.song?.id === t.id, 2500);
      }
      if (!ok) ok = await BD.dz.play([t.id]);
      if (!ok || this.target !== t) return;
      await BD.dz.waitFor((x) => x?.position > 0, 3000);
    }
    this.live = true;
    this.paint();
    if (t.drop != null) BD.dz.seek(Math.max(0, t.drop - 5));
  },

  /** Is the target playing? Decides which buttons the panel shows. */
  async watch() {
    if (!this.panel || Date.now() < (this.watchAt || 0)) return;
    this.watchAt = Date.now() + 400;
    const s = await BD.dz.state();
    const live = Boolean(s?.song) && s.song.id === this.target?.id;
    BD.q(".bd-drop-slider", this.panel)?.style.setProperty("--bd-drop-pos", live && s.duration ? `${(100 * s.position) / s.duration}%` : "-100%");
    // Not under the user's hand: later.
    if (live === this.live || this.list || this.panel?.querySelector("input:focus, select:focus, :active")) return;
    this.live = live;
    this.paint();
  },

  // ---------- "⋯" menus ----------
  injectMenus() {
    if (!BD.isEnabled(this.id)) return;
    for (const menu of BD.anchors.openContextMenus()) {
      const list = BD.anchors.contextMenuList(menu);
      if (!list || BD.q(".bd-drop-menu", list)) continue;
      if (![BD.anchors.contextMenuInDock, BD.anchors.contextMenuRow, BD.anchors.contextMenuPage, BD.anchors.contextMenuItem].some((is) => is(menu))) continue;
      const text = BD.t("Planifier le drop", "Schedule the drop");
      const onclick = async () => {
        const tracks = this.menuTracks(menu).catch(() => []); // reads the menu's place before it closes
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        this.loading = true; // open at once: Deezer's API can take a moment
        this.toggle(true, false);
        this.fromMenu(await tracks);
      };
      const li = BD.h("li", { class: "bd-drop-menu" }, BD.h("button", { type: "button", class: "bd-drop-menu-btn", title: `Better Deezer · ${text}`, onclick }, this.icon(), BD.h("span", { class: "bd-drop-menu-label" }, text)));
      const sep = BD.q(".bd-mix-menu-sep", list);
      if (sep) sep.before(li);
      else list.prepend(li, BD.h("li", { class: "bd-mix-menu bd-mix-menu-sep", role: "separator", "aria-hidden": "true" }));
    }
  },

  same(a, b) {
    const norm = (x) => String(x || "").toLowerCase().normalize("NFD").replace(/[^\p{L}\p{N}]+/gu, "");
    return Boolean(norm(a)) && norm(a) === norm(b);
  },

  /** Deezer's public API, tracks only: [{ id, title, artist, duration, rank }]. */
  async tracksOf(type, id) {
    const path = { album: `album/${id}`, playlist: `playlist/${id}/tracks?limit=100`, artist: `artist/${id}/top?limit=50`, track: `track/${id}` }[type];
    const r = await BD.net.json(`https://api.deezer.com/${path}`, { ttl: BD.net.TTL.radio });
    const list = type === "track" ? [r] : r?.tracks?.data || r?.data || [];
    return list.filter((t) => t?.id && t.readable !== false).map((t) => ({ id: String(t.id), title: t.title, artist: t.artist?.name || "", duration: Number(t.duration) || 0, rank: Number(t.rank) || 0, cover: t.md5_image || t.album?.md5_image || r.md5_image || "" }));
  },

  /** The track(s) a "⋯" menu is about. */
  async menuTracks(menu) {
    if (BD.anchors.contextMenuInDock(menu)) return [await BD.dz.current()].filter(Boolean);
    const page = BD.path().match(/\/(album|playlist)\/(\d+)/);
    const row = BD.anchors.contextMenuRow(menu);
    if (row) {
      const title = BD.anchors.rowTitle(row).replace(/^\d+\.\s+/, "");
      const target = await BD.recoUI.menuTarget(menu);
      // On an album or playlist page the exact track is in its list; search otherwise.
      const inPage = page ? (await this.tracksOf(page[1], page[2]).catch(() => [])).filter((t) => this.same(t.title, title) && (!target || page[1] === "album" || this.same(t.artist, target.artist))) : [];
      if (inPage.length) return inPage.slice(0, 1);
      const found = target && (await BD.recoUI.resolveTrack(target));
      if (!found) return [];
      const exact = await this.tracksOf("track", found.id).catch(() => []);
      return exact.length ? exact : [{ ...found, duration: 0 }];
    }
    const item = BD.anchors.contextMenuPage(menu) || BD.anchors.contextMenuItem(menu);
    if (!item) return [];
    const names = BD.anchors.contextMenuPage(menu) ? [] : BD.anchors.contextMenuNames(menu);
    const tracks = await this.tracksOf(item.type, item.id);
    // A track's own card (search results) links to its album: its title tells which one.
    const own = item.type === "album" ? tracks.find((t) => names.some((n) => this.same(n, t.title))) : null;
    return own ? [own] : tracks;
  },

  fromMenu(tracks) {
    this.loading = false;
    if (!tracks.length) {
      if (!this.armed) this.target = null; // never leave another track under this message
      this.note = BD.t("Titre introuvable.", "Track not found.");
      return this.paint();
    }
    this.pick(tracks.reduce((a, b) => ((b.rank || 0) > (a.rank || 0) ? b : a)), tracks.length > 1 ? tracks : []);
  },

  /** A new target, drop or time while a drop is scheduled: schedule again with it. */
  changed() {
    if (this.armed) this.arm();
    this.paint();
  },

  /** Shown once, on the first start with this feature (not on top of another card). */
  intro() {
    if (["bd-welcome", "bd-update", "bd-drop-intro"].some((id) => document.getElementById(id)) || !BD.q(".bd-drop-btn")) return;
    BD.settings.set("drop:intro", true);
    const year = this.newYear();
    const close = () => {
      card.setAttribute("data-closing", "true");
      setTimeout(() => card.remove(), 180);
    };
    const card = BD.h(
      "aside",
      { id: "bd-drop-intro", class: "bd-welcome", role: "dialog", "aria-labelledby": "bd-drop-intro-title" },
      BD.h("p", { class: "bd-welcome-kicker" }, BD.t("Nouveau", "New")),
      BD.h("h2", { id: "bd-drop-intro-title" }, year ? BD.t("Passez en {year} pile sur le drop", "Enter {year} right on the drop", { year }) : BD.t("Le drop, pile à l'heure", "The drop, right on time")),
      BD.h("p", { class: "bd-update-text" }, BD.t("Choisissez un titre et une heure : la file s'enchaîne pour que son drop tombe à la seconde près, avec un décompte en plein écran.", "Pick a track and a time: the queue leads up to it so that its drop lands on the second, with a full screen countdown.")),
      BD.h(
        "div",
        { class: "bd-welcome-actions" },
        BD.h("button", { type: "button", class: "bd-btn bd-btn-ghost", onclick: close }, BD.t("Plus tard", "Later")),
        BD.h("button", { type: "button", class: "bd-btn", onclick: () => (close(), this.toggle(true)) }, BD.t("Essayer", "Try it"))
      )
    );
    document.body.append(card);
  },

  /** The coming year on December 30 and 31, else 0. */
  newYear(d = new Date()) {
    return d.getMonth() === 11 && d.getDate() >= 30 ? d.getFullYear() + 1 : 0;
  },

  // ---------- panel ----------
  toggle(open, pick = true) {
    if (this.panel) this.flushTime?.();
    this.panel?.remove();
    this.panel = null;
    if (open) {
      this.panel = BD.h("section", { id: "bd-drop", role: "dialog", "aria-label": BD.t("Drop planifié", "Scheduled drop"), onkeydown: (e) => e.key !== "Escape" && e.stopPropagation() });
      document.body.append(this.panel);
    }
    BD.q(".bd-drop-btn")?.setAttribute("aria-expanded", String(Boolean(open)));
    this.paint();
    if (open && pick && !this.target) this.pick();
  },

  paint() {
    this.paintStatus();
    if (!this.panel) return;
    this.panel.setAttribute("aria-busy", String(Boolean(this.loading)));
    if (this.loading) {
      this.panel.replaceChildren(BD.h("h3", {}, BD.t("Drop planifié", "Scheduled drop")), BD.h("p", {}, BD.t("Chargement…", "Loading…")));
      return;
    }
    const t = this.target;
    const chip = (text, fn, props = {}) => BD.h("button", { type: "button", class: "bd-chip-btn", onclick: fn, ...props }, text);
    const nudge = (d, text) => chip(text, () => this.setDrop((t.drop ?? 0) + d), { "aria-label": BD.t("Drop : {n} s", "Drop: {n} s", { n: d > 0 ? `+${d}` : d }) });
    const choices = this.choices || [];
    const kept = this.kept();
    this.list = null;
    this.panel.replaceChildren(
      BD.h("h3", {}, BD.t("Drop planifié", "Scheduled drop")),
      BD.h(
        "div",
        { class: "bd-drop-row" },
        t ? this.cover(t.cover) : "",
        BD.h("div", { class: "bd-drop-track" }, BD.h("strong", {}, t ? t.title : BD.t("Aucun titre", "No track")), t ? BD.h("span", {}, t.artist) : null),
        chip(BD.t("Titre en cours", "Playing track"), () => this.pick())
      ),
      choices.length || kept.length
        ? BD.h(
            "div",
            { class: "bd-drop-chips" },
            choices.length ? this.picker("choices", (n) => BD.t("Choisir le titre ({n})", "Choose the track ({n})", { n }), choices, (m) => this.pick(m, choices)) : "",
            kept.length ? this.picker("kept", (n) => BD.t("Drops enregistrés ({n})", "Saved drops ({n})", { n }), kept, (m) => this.pick(m), (m) => this.forget(m.id)) : ""
          )
        : "",
      ...(t ? this.dropField() : []),
      BD.h(
        "div",
        { class: "bd-drop-chips" },
        ...(t && this.live ? [chip(BD.t("C'est maintenant", "It's now"), () => this.mark(), { "data-drop": "mark" })] : []),
        ...(t ? [chip(t.drop != null ? BD.t("Réécouter", "Listen again") : BD.t("Écouter", "Listen"), () => this.listen(), { "data-drop": "listen" })] : []),
      ),
      t ? BD.h("div", { class: "bd-drop-chips bd-drop-nudges" }, nudge(-1, "−1 s"), nudge(-0.1, "−0,1"), nudge(0.1, "+0,1"), nudge(1, "+1 s")) : "",
      BD.h("p", { class: "bd-drop-hint" }),
      BD.h("div", { class: "bd-drop-row" }, BD.h("span", {}, BD.t("Heure du drop", "Time of the drop")), this.timeField()),
      BD.h(
        "div",
        { class: "bd-drop-chips" },
        chip(BD.t("Minuit", "Midnight"), () => this.setTime([0, 0, 0])),
        ...[1, 5].map((n) => chip(BD.t("Dans {n} min", "In {n} min", { n }), () => {
          const d = new Date(Date.now() + n * 60000);
          this.setTime([d.getHours(), d.getMinutes(), d.getSeconds()]);
        }))
      ),
      BD.h(
        "button",
        { type: "button", class: "bd-drop-go", onclick: () => (this.armed ? this.disarm() : (this.flushTime(), this.arm())) }
      ),
      BD.h("p", { class: "bd-drop-status", role: "status" })
    );
    this.sync();
  },

  hint() {
    const t = this.target;
    return this.armed && BD.isEnabled("nowplaying")
      ? BD.t("Le plein écran s'ouvre tout seul pour la dernière minute.", "The full screen view opens by itself for the last minute.")
      : !t
      ? BD.t("Lancez le titre voulu, puis choisissez-le ici.", "Play the track you want, then pick it here.")
      : this.guessing
        ? BD.t("Recherche du drop…", "Looking for the drop…")
        : t.drop == null
          ? BD.t("Écoutez le titre et cliquez « C'est maintenant » au moment du drop.", "Listen to the track and click “It's now” when the drop hits.")
          : t.guess
            ? BD.t("Estimé d'après les paroles : réécoutez pour vérifier.", "Guessed from the lyrics: listen again to check.")
            : BD.t("Enregistré pour ce titre.", "Saved for this track.");
  },

  /** Update the values in place: rebuilding the panel would take the field being edited away. */
  sync() {
    this.paintStatus();
    const p = this.panel;
    const go = p && BD.q(".bd-drop-go", p);
    if (!go) return;
    const t = this.target;
    const put = (el, value) => el && el !== document.activeElement && el.value !== value && (el.value = value);
    const at = BD.q(".bd-drop-at", p);
    if (at) at.value = t?.drop != null ? this.clock(t.drop, true) : "";
    const slider = BD.q(".bd-drop-slider input", p);
    if (slider) slider.value = String(t?.drop ?? 0);
    const time = this.timeParts(BD.settings.get("drop:time", "00:00"));
    BD.qa(".bd-drop-time input", p).forEach((el, i) => put(el, time[i]));
    BD.q(".bd-drop-hint", p).textContent = this.hint();
    const listen = BD.q('[data-drop="listen"]', p);
    if (listen) listen.textContent = t?.drop != null ? BD.t("Réécouter", "Listen again") : BD.t("Écouter", "Listen");
    go.dataset.variant = this.armed ? "stop" : "go";
    go.textContent = this.armed ? BD.t("Annuler", "Cancel") : t?.drop != null ? BD.t("Programmer", "Schedule") : BD.t("Lancer le décompte seul", "Start the countdown only");
  },

  timeParts: (time) => [0, 1, 2].map((i) => String(Number(String(time).split(":")[i]) || 0).padStart(2, "0")),

  /** "1:14.2", "1:14,2" or "74.2" -> seconds, null when it is not a time. */
  parseClock(text) {
    const m = /^\s*(?:(\d{1,3}):)?(\d{1,4}(?:[.,]\d+)?)\s*$/.exec(text || "");
    return m ? Number(m[1] || 0) * 60 + Number(m[2].replace(",", ".")) : null;
  },

  setTime(parts) {
    clearTimeout(this.timeTimer);
    this.timeTimer = null;
    BD.settings.set("drop:time", parts.map((n) => String(n).padStart(2, "0")).join(":"));
    if (this.armed) this.arm();
    else this.sync();
  },

  /** Hours, minutes, seconds: type them, or use the arrows or the wheel. Always 24 h. */
  timeField() {
    const max = [23, 59, 59];
    const names = [BD.t("Heures", "Hours"), BD.t("Minutes", "Minutes"), BD.t("Secondes", "Seconds")];
    const values = this.timeParts(BD.settings.get("drop:time", "00:00"));
    const read = () => fields.map((el, i) => Math.min(max[i], Number(el.value) || 0));
    // While typing, wait: a time half typed must not start anything.
    const later = () => {
      clearTimeout(this.timeTimer);
      this.timeTimer = setTimeout(() => this.setTime(read()), 900);
    };
    const step = (i, d) => {
      fields[i].value = String((read()[i] + d + max[i] + 1) % (max[i] + 1)).padStart(2, "0");
      later();
    };
    const fields = values.map((value, i) => {
      const el = BD.h("input", { type: "text", inputmode: "numeric", maxlength: "2", autocomplete: "off", "aria-label": names[i], value });
      el.addEventListener("focus", () => el.select());
      el.addEventListener("input", () => {
        el.value = el.value.replace(/\D/g, "");
        if (el.value.length === 2 && fields[i + 1]) fields[i + 1].focus();
        later();
      });
      el.addEventListener("keydown", (e) => {
        if (e.key === "ArrowUp" || e.key === "ArrowDown") {
          e.preventDefault();
          step(i, e.key === "ArrowUp" ? 1 : -1);
        } else if (e.key === "Enter") el.blur();
      });
      el.addEventListener("wheel", (e) => (e.preventDefault(), step(i, e.deltaY < 0 ? 1 : -1)), { passive: false });
      el.addEventListener("blur", () => {
        el.value = String(read()[i]).padStart(2, "0");
        if (this.timeTimer) later();
      });
      return el;
    });
    this.flushTime = () => this.timeTimer && this.setTime(read());
    return BD.h("div", { class: "bd-drop-time", role: "group", "aria-label": BD.t("Heure du drop", "Time of the drop") }, fields[0], ":", fields[1], ":", fields[2]);
  },

  /** The whole track under a slider, with a mark where the music is. */
  dropField() {
    const t = this.target;
    const at = BD.h("input", { type: "text", inputmode: "decimal", autocomplete: "off", class: "bd-drop-at", placeholder: "0:00.0", "aria-label": BD.t("Moment du drop", "Drop at"), value: t.drop != null ? this.clock(t.drop, true) : "" });
    at.addEventListener("focus", () => at.select());
    at.addEventListener("change", () => {
      const sec = this.parseClock(at.value);
      if (sec != null) this.setDrop(sec);
      else this.sync();
    });
    at.addEventListener("keydown", (e) => {
      if (e.key === "Enter") at.blur();
      if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
      e.preventDefault();
      this.setDrop((t.drop ?? 0) + (e.key === "ArrowUp" ? 0.1 : -0.1));
    });
    const slider = BD.h("input", { type: "range", min: "0", max: String(Math.max(1, (t.duration || 600) - 1)), step: "0.1", value: String(t.drop ?? 0), "aria-label": BD.t("Moment du drop", "Drop at") });
    slider.addEventListener("input", () => (at.value = this.clock(Number(slider.value), true)));
    slider.addEventListener("change", () => this.setDrop(Number(slider.value)));
    return [
      BD.h("div", { class: "bd-drop-row" }, BD.h("span", {}, BD.t("Moment du drop", "Drop at")), at),
      BD.h("div", { class: "bd-drop-slider" }, slider, BD.h("i", { "aria-hidden": "true" }))
    ];
  },

  paintStatus() {
    const a = this.armed;
    const left = a ? Math.max(0, Math.ceil((a.at - Date.now()) / 1000)) : 0;
    const set = (el, text) => el && el.textContent !== text && (el.textContent = text);
    const button = BD.q(".bd-drop-btn");
    if (button) {
      BD.mark(button, String(Boolean(a)), "data-on");
      set(BD.q(".bd-drop-left", button), a ? this.clock(left) : "");
    }
    if (!this.panel) return;
    const start = a?.drop != null && new Date(a.at - a.drop * 1000).toLocaleTimeString(BD.locale(), { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    set(
      BD.q(".bd-drop-status", this.panel),
      !a
        ? this.note || ""
        : a.drop == null
          ? BD.t("Décompte : {left}.", "Countdown: {left}.", { left: this.clock(left) })
          : this.phase === "wait"
          ? BD.t("Drop dans {left}. Le titre démarre à {start}.", "Drop in {left}. The track starts at {start}.", { left: this.clock(left), start })
          : BD.t("Drop dans {left}. Calé sur l'horloge.", "Drop in {left}. Locked to the clock.", { left: this.clock(left) })
    );
  }
});
