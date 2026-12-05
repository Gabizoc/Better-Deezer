/*
 * Recommendations, client side only (nothing is written to the Deezer account).
 *
 *  - "Don't recommend": cards and track rows whose text matches an entry of
 *    bd:reco:blocklist (artist, genre or mood) are hidden everywhere, and the
 *    Better Deezer Mix never picks them.
 *  - Better Deezer Mix (module "reco-mix"): a card at the top of the home page
 *    (For you, Discovery, Rediscover), "Better Deezer Mix" entries in track menus
 *    and on artist pages, "Why this track?" in the Now playing view, and the
 *    Settings › Recommendations sections (slider, sources, data, dashboard).
 *    Engine: reco-engine.js, reco-sources.js, reco-mix.js, reco-log.js.
 */
BD.feature({
  id: "reco",
  label: ["Liste « Ne plus me recommander »", "“Don't recommend” list"],

  norm: (s) => s.toLocaleLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, ""),

  update() {
    const list = BD.settings.get("reco:blocklist", []).map(this.norm).filter(Boolean);
    const page = BD.anchors.page();
    if (!page) return;
    const items = BD.qa('[data-bd-role="card"], [data-bd-role="track-row"]', page);
    for (const el of items) {
      const text = this.norm(el.textContent || "");
      const blocked = list.length > 0 && list.some((term) => text.includes(term));
      if (blocked) BD.mark(el, "true", "data-bd-blocked");
      else if (el.hasAttribute("data-bd-blocked")) el.removeAttribute("data-bd-blocked");
    }
  }
});

/** UI pieces of the Better Deezer Mix. */
BD.recoUI = {
  GLYPH: "M4 12c2.5-6 5.5-6 8 0s5.5 6 8 0M4 6h3M17 18h3",

  icon(d) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", d);
    svg.append(path);
    return svg;
  },

  kinds: {
    foryou: ["Pour toi", "For you"],
    discovery: ["Découverte", "Discovery"],
    rediscover: ["Redécouverte", "Rediscover"],
    artist: ["Artiste", "Artist"],
    track: ["Titre", "Track"],
    cluster: ["Mix du jour", "Daily mix"],
    mood: ["Ambiance", "Mood"],
    weekly: ["Découvertes de la semaine", "Weekly discoveries"]
  },

  /** A short message above the player bar. */
  toast(text, { action, onAction, ms = 4000 } = {}) {
    BD.q(".bd-reco-toast")?.remove();
    const el = BD.h(
      "div",
      { class: "bd-reco-toast", role: "status", "aria-live": "polite" },
      BD.h("span", {}, text),
      action ? BD.h("button", { type: "button", class: "bd-reco-toast-btn", onclick: () => (el.remove(), onAction?.()) }, action) : null
    );
    document.body.append(el);
    clearTimeout(this.toastTimer);
    if (ms) this.toastTimer = setTimeout(() => el.remove(), ms);
    return el;
  },

  /** Start a mix and report what happens. */
  async start(kind, seed = null, options = {}) {
    const name = seed?.name || seed?.title || BD.t(...this.kinds[kind]);
    this.toast(BD.t("Préparation du mix « {name} »…", "Building the “{name}” mix…", { name }), { ms: 0 });
    this.setCardState("building");
    const res = await BD.recoMix.start(kind, seed, options);
    this.setCardState(res.reason || "playing");
    if (res.ok) this.toast(BD.t("Mix « {name} » lancé · {n} titres, la suite arrive au fil de l'écoute", "“{name}” mix playing · {n} tracks, more come as you listen", { name, n: Math.min(BD.recoMix.BATCH, res.tracks.length) }));
    else if (res.reason === "cold") {
      // Logged in with favorites still being imported: wait for them, never ask for artists first.
      const st = BD.recoLog.seedState.state;
      if ((st === "idle" || st === "running") && !options.afterSeed) {
        this.toast(BD.t("Importation de vos coups de cœur…", "Importing your favorites…"), { ms: 0 });
        this.setCardState("importing");
        const done = await BD.recoLog.ensureSeed().catch(() => null);
        if (done?.state === "done" && done.count > 0) return this.start(kind, seed, { ...options, afterSeed: true });
      }
      BD.q(".bd-reco-toast")?.remove();
      this.setCardState("cold");
      this.showPicker();
    } else if (res.reason === "player") {
      BD.q(".bd-reco-toast")?.remove();
      this.showList(res.tracks, name);
    } else if (res.reason === "busy") this.toast(BD.t("Un mix est déjà en préparation.", "A mix is already being built."));
    else this.toast(BD.t("Impossible de préparer ce mix pour l'instant (Deezer ne répond pas).", "Can't build this mix right now (Deezer isn't answering)."));
    return res;
  },

  // ---------- home card ----------
  card: null,

  setCardState(state) {
    if (this.card) this.card.dataset.state = state;
  },

  buildCard() {
    const button = (kind, primary) =>
      BD.h(
        "button",
        { type: "button", class: `bd-btn ${primary ? "" : "bd-btn-ghost"} bd-mix-kind`, "data-kind": kind, onclick: () => this.start(kind) },
        BD.t(...this.kinds[kind])
      );
    const card = BD.h(
      "section",
      { class: "bd-mix-card", "aria-labelledby": "bd-mix-title", "data-state": "idle" },
      BD.h(
        "div",
        { class: "bd-mix-head" },
        BD.h("span", { class: "bd-mix-glyph" }, this.icon(this.GLYPH)),
        BD.h(
          "div",
          { class: "bd-mix-text" },
          BD.h("h2", { id: "bd-mix-title", class: "bd-mix-title" }, "Better Deezer Mix"),
          BD.h("p", { class: "bd-mix-sub" }, BD.t("Composé sur cet appareil, d'après ce que vous écoutez, passez et aimez.", "Made on this device, from what you play, skip and like.")),
          BD.h("p", { class: "bd-mix-status", "aria-live": "polite", hidden: true })
        )
      ),
      BD.h("div", { class: "bd-mix-actions" }, button("foryou", true), button("discovery"), button("rediscover")),
      BD.h("div", { class: "bd-mix-picker", hidden: true })
    );
    return card;
  },

  isHome() {
    return /^\/([a-z]{2}(-[a-z]{2})?)?\/?$/i.test(BD.path());
  },

  /**
   * Our blocks on the home page live in one container, right before Deezer's
   * first section (after the greeting): the Mix card, then the rows of tiles
   * (daily mixes...). Each can be hidden (Settings › Home / Recommendations).
   */
  injectCard() {
    const old = BD.q(".bd-mix-home");
    const want = {
      card: BD.settings.get("home:mixcard", true) !== false,
      daily: BD.settings.get("home:dailymixes", true) !== false,
      weekly: BD.settings.get("home:weekly", true) !== false,
      moods: BD.settings.get("home:moods", true) !== false
    };
    if (!this.isHome() || !Object.values(want).some(Boolean)) {
      old?.remove();
      return;
    }
    const page = BD.anchors.page();
    const first = BD.anchors.homeSections()[0] || (page && BD.q('[data-testid="section_title"]', page)?.closest("section"));
    if (!first) return;
    let home = old;
    if (!home) home = BD.h("div", { class: "bd-mix-home" });
    if (home.nextElementSibling !== first) first.before(home);
    this.card = BD.q(".bd-mix-card", home);
    if (want.card && !this.card) home.prepend((this.card = this.buildCard()));
    if (!want.card && this.card) (this.card.remove(), (this.card = null));
    // Rows in a fixed order: daily mixes, weekly discoveries, moods.
    for (const [key, build] of [["daily", () => this.dailyRow(home)], ["weekly", () => this.weeklyRow(home)], ["moods", () => this.moodsRow(home)]]) {
      const row = BD.q(`.bd-mix-row[data-row="${key}"]`, home);
      if (want[key] && !row) build();
      if (!want[key] && row) row.remove();
    }
    this.align(home, first);
    this.status();
    this.optIn();
  },

  /**
   * Line our container up with the page's content column: same left edge as the
   * section titles (and the greeting), same right gutter as the sections' header
   * row ("See all" side). Deezer pads inside its sections, so the container,
   * a sibling of the sections, would otherwise run under the rail and to the edge.
   */
  align(home, first) {
    const ref = BD.q('[data-testid="section_title"]', first) || BD.q("h2, h1", first);
    if (!ref) return;
    const box = home.getBoundingClientRect();
    if (!box.width) return;
    let row = ref;
    const fw = first.getBoundingClientRect().width;
    while (row.parentElement && row.parentElement !== first && row.getBoundingClientRect().width < fw * 0.5) row = row.parentElement;
    const left = Math.max(0, Math.round(ref.getBoundingClientRect().left - box.left));
    let right = Math.round(box.right - row.getBoundingClientRect().right);
    if (right <= 0 || right > box.width / 3) right = left;
    const value = `0 ${right}px 0 ${left}px`;
    if (home.style.padding !== value) home.style.padding = value;
  },

  /** The card's status line: favorites import now; ready / playing come with the UX pass. */
  status() {
    const line = this.card && BD.q(".bd-mix-status", this.card);
    if (!line) return;
    const st = BD.recoLog.seedState.state;
    const text = st === "running" ? BD.t("Importation de vos coups de cœur…", "Importing your favorites…") : "";
    if (line.textContent !== text) line.textContent = text;
    line.hidden = !text;
  },

  /** "Your daily mixes": one tile per taste cluster, filled once computed (cached for the day). */
  dailyRow(home) {
    const row = BD.h(
      "section",
      { class: "bd-mix-row", "data-row": "daily", "aria-labelledby": "bd-daily-title", hidden: true },
      BD.h("h2", { id: "bd-daily-title", class: "bd-mix-row-title" }, BD.t("Vos mix du jour", "Your daily mixes")),
      BD.h("ul", { class: "bd-tiles" })
    );
    home.append(row);
    if (this.dailyBusy) return;
    this.dailyBusy = true;
    // Let the page settle first: the first computation fetches related artists.
    setTimeout(async () => {
      try {
        const mixes = await BD.recoMix.dailyMixes();
        const list = BD.q(".bd-tiles", row);
        if (!mixes.length || !list) return;
        list.replaceChildren(...mixes.map((m, i) => this.tile({ id: m.id, title: this.listNames(m.names), sub: BD.t("Mix du jour {n}", "Daily mix {n}", { n: i + 1 }), pictures: m.artists.slice(0, 4).map((a) => `https://api.deezer.com/artist/${a.id}/image?size=medium`), onplay: () => this.start("cluster", { ...m, name: this.listNames(m.names) }) })));
        row.hidden = false;
      } catch (err) {
        BD.log("daily mixes:", err.message);
      } finally {
        this.dailyBusy = false;
      }
    }, BD.settings.get("reco:dailyDelay", 3000));
  },

  listNames: (names) => BD.recoMix.list(names),

  /** "Weekly discoveries": one tile, same 30 tracks all week, "New" until played. */
  weeklyRow(home) {
    const row = BD.h(
      "section",
      { class: "bd-mix-row", "data-row": "weekly", "aria-labelledby": "bd-weekly-title", hidden: true },
      BD.h("h2", { id: "bd-weekly-title", class: "bd-mix-row-title" }, BD.t("Découvertes de la semaine", "Weekly discoveries")),
      BD.h("ul", { class: "bd-tiles" })
    );
    home.append(row);
    setTimeout(async () => {
      try {
        const w = await BD.recoMix.weekly();
        if (!w) return;
        const artists = [...new Map(w.tracks.map((t) => [t.artistId, t.artist])).entries()];
        const since = new Date(`${w.week}T12:00:00`).toLocaleDateString(BD.locale(), { day: "numeric", month: "long" });
        const tile = this.tile({
          id: `weekly-${w.week}`,
          title: this.listNames(artists.slice(0, 3).map(([, n]) => n)),
          sub: BD.t("30 titres, depuis le {date}", "30 tracks, since {date}", { date: since }),
          pictures: artists.slice(0, 4).map(([id]) => `https://api.deezer.com/artist/${id}/image?size=medium`),
          badge: w.played ? "" : BD.t("Nouveau", "New"),
          onplay: () => {
            BD.recoMix.weeklyPlayed();
            BD.q(".bd-tile-badge", tile)?.remove();
            this.start("weekly", { name: BD.t("Découvertes de la semaine", "Weekly discoveries") }, { tracks: w.tracks });
          }
        });
        BD.q(".bd-tiles", row)?.replaceChildren(tile);
        row.hidden = false;
      } catch (err) {
        BD.log("weekly:", err.message);
      }
    }, BD.settings.get("reco:dailyDelay", 3000) + 500);
  },

  MOOD_NAMES: { chill: ["Chill", "Chill"], focus: ["Concentration", "Focus"], energy: ["Énergie", "Energy"], party: ["Fête", "Party"], night: ["Nuit", "Night"] },
  moodName(mood) {
    const n = this.MOOD_NAMES[mood];
    return n ? BD.t(...n) : mood;
  },

  /** Mood tiles (Chill, Focus, Energy, Party, Night): Deezer's mood radios, sorted by your taste. */
  moodsRow(home) {
    const row = BD.h(
      "section",
      { class: "bd-mix-row", "data-row": "moods", "aria-labelledby": "bd-moods-title", hidden: true },
      BD.h("h2", { id: "bd-moods-title", class: "bd-mix-row-title" }, BD.t("Selon l'ambiance", "By mood")),
      BD.h("ul", { class: "bd-tiles bd-tiles-moods" })
    );
    home.append(row);
    setTimeout(async () => {
      try {
        const tiles = [];
        for (const mood of Object.keys(BD.recoSources.MOODS)) {
          const radios = await BD.recoSources.moodRadios(mood, 2).catch(() => []);
          if (!radios.length) continue;
          const name = this.moodName(mood);
          tiles.push(this.tile({ id: `mood-${mood}`, title: name, sub: BD.t("D'après {radio}, à votre goût", "From {radio}, to your taste", { radio: radios.map((r) => r.title).join(", ") }), pictures: radios[0].picture ? [radios[0].picture] : [], onplay: () => this.start("mood", { mood, name }) }));
        }
        if (!tiles.length) return;
        BD.q(".bd-tiles", row)?.replaceChildren(...tiles);
        row.hidden = false;
      } catch (err) {
        BD.log("moods:", err.message);
      }
    }, BD.settings.get("reco:dailyDelay", 3000) + 1000);
  },

  /** Settings rows that show or hide each of our home blocks (Home and Recommendations tabs). */
  homeRows(ui) {
    return [
      ui.row(BD.t("Carte Better Deezer Mix", "Better Deezer Mix card"), BD.t("Pour toi, Découverte, Redécouverte.", "For you, Discovery, Rediscover."), ui.toggle("home:mixcard", true)),
      ui.row(BD.t("Mix du jour sur l'accueil", "Daily mixes on the home page"), BD.t("Un mix par famille de vos artistes, refait chaque jour.", "One mix per family of your artists, remade every day."), ui.toggle("home:dailymixes", true)),
      ui.row(BD.t("Découvertes de la semaine", "Weekly discoveries"), BD.t("30 nouveautés pour vous, les mêmes toute la semaine, renouvelées le lundi.", "30 discoveries for you, the same all week, renewed on Monday."), ui.toggle("home:weekly", true)),
      ui.row(BD.t("Selon l'ambiance", "By mood"), BD.t("Chill, Concentration, Énergie, Fête, Nuit.", "Chill, Focus, Energy, Party, Night."), ui.toggle("home:moods", true))
    ];
  },

  /** A play tile: cover mosaic (1 to 4 pictures), title, subtitle, round play button on hover. */
  tile({ id, title, sub, pictures = [], badge = "", onplay }) {
    const pics = pictures.slice(0, 4);
    return BD.h(
      "li",
      { class: "bd-tile", "data-tile": id },
      BD.h(
        "button",
        { type: "button", class: "bd-tile-btn", "aria-label": BD.t("Écouter {name}", "Play {name}", { name: title }), onclick: onplay },
        BD.h(
          "span",
          { class: "bd-tile-cover", "data-count": String(pics.length) },
          pics.map((src) => BD.h("img", { src, alt: "", loading: "lazy", decoding: "async" })),
          BD.h("span", { class: "bd-tile-play", "aria-hidden": "true" }, this.icon("M8 6.2v11.6c0 1 1.1 1.6 1.9 1.1l9.2-5.8c.8-.5.8-1.7 0-2.2L9.9 5.1C9.1 4.6 8 5.2 8 6.2z")),
          badge ? BD.h("span", { class: "bd-tile-badge" }, badge) : null
        ),
        BD.h("span", { class: "bd-tile-title" }, title),
        BD.h("span", { class: "bd-tile-sub" }, sub)
      )
    );
  },

  /**
   * One-time question, once a first mix has played: add ListenBrainz? Either
   * answer is final (the toggle stays in Settings › Recommendations › Sources).
   */
  optIn() {
    const box = this.card && BD.q(".bd-mix-optin", this.card);
    // Only once 3 mixes have been played, never on a first visit; either answer is final.
    const ask = !BD.settings.get("reco:listenbrainz", false) && !BD.settings.get("reco:lbAsked", false) && (Number(BD.settings.get("reco:mixesStarted", 0)) || 0) >= 3;
    if (!ask) return box?.remove();
    if (box || !this.card) return;
    const answer = (on) => {
      BD.settings.set("reco:lbAsked", true);
      if (on) BD.settings.set("reco:listenbrainz", true);
      BD.q(".bd-mix-optin", this.card)?.remove();
      BD.recoMix.invalidate();
      if (on) this.toast(BD.t("ListenBrainz activé : vos prochains mix en profitent.", "ListenBrainz is on: your next mixes use it."));
    };
    const details = BD.t(
      "Données libres de MetaBrainz. Envoie des noms d'artistes et de titres, des ISRC et des identifiants MusicBrainz à musicbrainz.org et listenbrainz.org, rien sur vous.",
      "MetaBrainz open data. Sends artist and track names, ISRCs and MusicBrainz ids to musicbrainz.org and listenbrainz.org, nothing about you."
    );
    this.card.append(
      BD.h(
        "div",
        { class: "bd-mix-optin", role: "group", "aria-label": "ListenBrainz" },
        BD.h("span", { class: "bd-mix-optin-text", "data-bd-tip": details, title: details }, BD.t("Des mix plus variés avec ListenBrainz ?", "More varied mixes with ListenBrainz?")),
        BD.h("button", { type: "button", class: "bd-mix-optin-btn", "data-primary": "true", onclick: () => answer(true) }, BD.t("Activer", "Turn on")),
        BD.h("button", { type: "button", class: "bd-mix-optin-btn", onclick: () => answer(false) }, BD.t("Non merci", "No thanks")),
        BD.h("a", { class: "bd-mix-optin-link", href: `https://github.com/Gabizoc/Better-Deezer/blob/main/docs/${BD.lang() === "fr" ? "confidentialite.md#les-seules-requêtes-réseau-de-better-deezer" : "privacy.md#network-requests"}`, target: "_blank", rel: "noopener" }, BD.t("En savoir plus", "Learn more")),
        BD.h("button", { type: "button", class: "bd-mix-optin-close", "aria-label": BD.t("Fermer", "Close"), onclick: () => answer(false) }, this.icon("M6 6l12 12M18 6L6 18"))
      )
    );
  },

  // ---------- cold start: pick 3 artists ----------
  showPicker() {
    this.injectCard();
    const box = BD.q(".bd-mix-picker", this.card);
    if (!box) {
      this.toast(BD.t("Ouvrez l'accueil pour choisir quelques artistes.", "Open the home page to pick a few artists."));
      return;
    }
    const picked = new Map(BD.settings.get("reco:coldArtists", []).map((a) => [a.id, a]));
    const chips = BD.h("ul", { class: "bd-taglist bd-mix-picked" });
    const results = BD.h("ul", { class: "bd-mix-results", role: "listbox", "aria-label": BD.t("Artistes", "Artists") });
    const go = BD.h("button", { type: "button", class: "bd-btn", disabled: true }, BD.t("Lancer mon mix", "Start my mix"));
    const input = BD.h("input", { type: "search", class: "bd-input", placeholder: BD.t("Un artiste que vous aimez…", "An artist you like…"), "aria-label": BD.t("Chercher un artiste", "Search for an artist") });
    const draw = () => {
      chips.replaceChildren(
        ...[...picked.values()].map((a) =>
          BD.h("li", {}, BD.h("span", {}, a.name), BD.h("button", { type: "button", class: "bd-icon-btn", "aria-label": BD.t("Retirer {name}", "Remove {name}", { name: a.name }), onclick: () => (picked.delete(a.id), draw()) }, this.icon("M6 6l12 12M18 6L6 18")))
        )
      );
      go.disabled = picked.size < 3;
      go.textContent = picked.size < 3 ? BD.t("Encore {n}…", "{n} more…", { n: 3 - picked.size }) : BD.t("Lancer mon mix", "Start my mix");
    };
    let timer = 0;
    input.addEventListener("input", () => {
      clearTimeout(timer);
      const q = input.value.trim();
      if (q.length < 2) return results.replaceChildren();
      timer = setTimeout(async () => {
        const list = await BD.recoSources.deezer.searchArtist(q, 6).catch(() => []);
        if (input.value.trim() !== q) return;
        results.replaceChildren(
          ...list.map((a) =>
            BD.h(
              "li",
              {},
              BD.h(
                "button",
                {
                  type: "button",
                  class: "bd-mix-result",
                  "data-artist": a.id,
                  onclick: () => {
                    if (picked.size < 5) picked.set(a.id, { id: a.id, name: a.name });
                    input.value = "";
                    results.replaceChildren();
                    draw();
                    input.focus();
                  }
                },
                a.picture ? BD.h("img", { src: a.picture, alt: "", width: "32", height: "32", loading: "lazy" }) : null,
                BD.h("span", {}, a.name)
              )
            )
          )
        );
      }, 300);
    });
    go.addEventListener("click", () => {
      const artists = [...picked.values()];
      BD.settings.set("reco:coldArtists", artists);
      box.hidden = true;
      this.start("foryou", null, { artists });
    });
    box.replaceChildren(
      BD.h("p", { class: "bd-mix-sub" }, BD.t("Pour commencer, choisissez 3 artistes que vous aimez. Le mix apprendra ensuite de vos écoutes.", "To begin, pick 3 artists you like. The mix then learns from what you play.")),
      BD.h("div", { class: "bd-inline-form" }, input, go),
      results,
      chips
    );
    box.hidden = false;
    draw();
    input.focus();
  },

  // ---------- fallback: the list, when Deezer's player doesn't take it ----------
  showList(tracks, name) {
    document.getElementById("bd-mix-list")?.remove();
    const close = () => root.remove();
    const root = BD.h(
      "div",
      { id: "bd-mix-list", class: "bd-mix-list", role: "dialog", "aria-modal": "true", "aria-labelledby": "bd-mix-list-title" },
      BD.h("div", { class: "bd-settings-scrim", onclick: close }),
      BD.h(
        "section",
        { class: "bd-mix-list-panel" },
        BD.h(
          "header",
          { class: "bd-mix-list-head" },
          BD.h("h2", { id: "bd-mix-list-title" }, BD.t("Mix « {name} »", "“{name}” mix", { name })),
          BD.h("button", { type: "button", class: "bd-icon-btn", "aria-label": BD.t("Fermer", "Close"), onclick: close }, this.icon("M6 6l12 12M18 6L6 18"))
        ),
        BD.h("p", { class: "bd-set-hint" }, BD.t("Le lecteur de Deezer n'a pas accepté la liste. Lancez les titres d'ici :", "Deezer's player didn't take the list. Play the tracks from here:")),
        BD.h(
          "ol",
          { class: "bd-mix-tracks" },
          tracks.map((t) =>
            BD.h(
              "li",
              {},
              BD.h("a", { href: `${BD.routePrefix()}/track/${t.id}`, onclick: close }, BD.h("span", { class: "bd-mix-t" }, t.title), BD.h("span", { class: "bd-mix-a" }, t.artist)),
              BD.h("span", { class: "bd-mix-why" }, BD.recoMix.explain(t.id))
            )
          )
        )
      )
    );
    root.addEventListener("keydown", (e) => e.key === "Escape" && close());
    document.body.append(root);
    BD.q(".bd-icon-btn", root).focus();
  },

  // ---------- artist pages ----------
  artistFromPath() {
    const m = BD.path().match(/\/artist\/(\d+)/);
    return m ? m[1] : null;
  },

  /** An artist's name: the page title on its page, else Deezer's API (cached a month). */
  async artistName(id) {
    const onPage = this.artistFromPath() === String(id) ? BD.anchors.page() && BD.q('[data-testid="masthead"] h1, [data-testid="masthead"] h2', BD.anchors.page())?.textContent.trim() : "";
    if (onPage) return onPage;
    return (await BD.recoSources.deezer.artist(id).catch(() => null))?.name || "";
  },

  injectArtistButton() {
    const id = this.artistFromPath();
    const group = id && BD.anchors.artistActions();
    const old = BD.q(".bd-mix-artist");
    if (!group) return old?.remove();
    if (old && old.dataset.artist === id && group.contains(old)) return;
    old?.remove();
    const li = BD.h(
      "li",
      { class: "bd-mix-artist", "data-artist": id },
      BD.h(
        "button",
        { type: "button", class: "bd-mix-artist-btn", "aria-label": BD.t("Better Deezer Mix à partir de cet artiste", "Better Deezer Mix from this artist"), "data-bd-tip": BD.t("Mix Better Deezer depuis cet artiste", "Better Deezer Mix from this artist"), onclick: async () => this.start("artist", { id, name: await this.artistName(id) }) },
        this.icon(this.GLYPH)
      )
    );
    group.append(li);
  },

  // ---------- track context menus ----------
  /** What a menu is about: its track row, or the playing track for the player bar's menu. */
  async menuTarget(menu) {
    const row = BD.anchors.contextMenuRow(menu);
    if (!row) return null;
    const title = BD.anchors.rowTitle(row).replace(/^\d+\.\s+/, "");
    const link = BD.anchors.rowArtists(row)[0];
    const artistId = link?.getAttribute("href")?.match(/\/artist\/(\d+)/)?.[1] || this.artistFromPath();
    if (!title || !artistId) return null;
    const artist = link?.textContent.trim() || (await this.artistName(artistId));
    return { title, artistId, artist };
  },

  /** Track id of a row: Deezer's search by artist and title, same artist and closest title. */
  async resolveTrack(target) {
    const q = `artist:"${target.artist}" track:"${target.title.replace(/"/g, "")}"`;
    const r = await BD.net.json(`https://api.deezer.com/search?q=${encodeURIComponent(q)}&limit=5`, { ttl: BD.net.TTL.search }).catch(() => null);
    const norm = BD.recoMix.norm;
    const hit = (r?.data || []).find((t) => String(t.artist?.id) === target.artistId && norm(t.title).startsWith(norm(target.title).slice(0, 12))) || (r?.data || []).find((t) => String(t.artist?.id) === target.artistId);
    return hit ? { id: String(hit.id), title: hit.title, artistId: target.artistId, artist: hit.artist?.name || target.artist } : null;
  },

  injectMenuEntries() {
    for (const menu of BD.anchors.openContextMenus()) {
      const list = BD.anchors.contextMenuList(menu);
      if (!list || BD.q(".bd-mix-menu", list) || !BD.anchors.contextMenuRow(menu)) continue;
      const item = (fr, en, onclick) =>
        BD.h(
          "li",
          { class: "bd-mix-menu" },
          BD.h("button", { type: "button", role: "button", class: "bd-mix-menu-btn", onclick }, this.icon(this.GLYPH), BD.h("span", {}, BD.t(fr, en)))
        );
      const closeMenu = () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      const fromTrack = item("Better Deezer Mix depuis ce titre", "Better Deezer Mix from this track", async () => {
        const target = await this.menuTarget(menu);
        closeMenu();
        if (!target) return this.toast(BD.t("Titre introuvable.", "Track not found."));
        const track = await this.resolveTrack(target);
        if (track) this.start("track", track);
        else this.start("artist", { id: target.artistId, name: target.artist });
      });
      const fromArtist = item("Better Deezer Mix depuis cet artiste", "Better Deezer Mix from this artist", async () => {
        const target = await this.menuTarget(menu);
        closeMenu();
        if (target) this.start("artist", { id: target.artistId, name: target.artist });
      });
      list.prepend(fromTrack, fromArtist);
    }
  },

  // ---------- Now playing: "Why this track?" ----------
  async updateWhy() {
    const np = document.getElementById("bd-np");
    if (!np) return;
    const meta = BD.q(".bd-np-meta", np);
    if (!meta) return;
    const song = await BD.dz.current();
    let box = BD.q(".bd-np-reco", meta);
    if (!song) return box?.remove();
    if (!box) {
      const act = (cls, fr, en, tip, fn) =>
        BD.h("button", { type: "button", class: `bd-np-reco-btn ${cls}`, "data-bd-tip": tip, onclick: () => fn(box.dataset.song) }, BD.t(fr, en));
      box = BD.h(
        "div",
        { class: "bd-np-reco" },
        BD.h("p", { class: "bd-np-why", hidden: true }, BD.h("span", { class: "bd-np-why-label" }, BD.t("Pourquoi ce titre ?", "Why this track?")), BD.h("span", { class: "bd-np-why-text" })),
        BD.h(
          "div",
          { class: "bd-np-reco-actions" },
          act("bd-np-less", "Moins comme ça", "Less like this", BD.t("Passe ce titre ; cet artiste sort des mix pour 30 jours", "Skips this track; this artist leaves your mixes for 30 days"), () => this.less()),
          act("bd-np-more", "Plus comme ça", "More like this", BD.t("5 titres proches juste après celui-ci", "5 close tracks right after this one"), () => this.more())
        )
      );
      meta.append(box);
    }
    box.dataset.song = song.id;
    const text = BD.recoMix.explain(song.id, await this.profile());
    const why = BD.q(".bd-np-why", box);
    why.hidden = !text;
    const out = BD.q(".bd-np-why-text", box);
    if (out.textContent !== text) out.textContent = text;
  },

  async less() {
    const song = await BD.dz.current();
    if (await BD.recoMix.lessLikeThis(song)) this.toast(BD.t("Moins de {name} : plus dans vos mix pendant 30 jours.", "Less {name}: out of your mixes for 30 days.", { name: song.artist }));
  },

  async more() {
    const song = await BD.dz.current();
    const added = await BD.recoMix.moreLikeThis(song);
    this.toast(added.length ? BD.t("{n} titres proches arrivent juste après.", "{n} close tracks coming right up.", { n: added.length }) : BD.t("Rien de proche à ajouter pour l'instant.", "Nothing close to add right now."));
  },

  /** The profile, cached for a minute (explanations, dashboard). */
  async profile() {
    if (this.cachedProfile && Date.now() - this.cachedProfile.at < 60000) return this.cachedProfile.p;
    const p = BD.recoEngine.profile(await BD.recoLog.all());
    this.cachedProfile = { at: Date.now(), p };
    return p;
  },

  // ---------- data: export, import, erase ----------
  async exportData() {
    const get = (k) => BD.idb.get("kv", k).catch(() => null);
    return {
      app: "better-deezer",
      kind: "recommendations",
      version: 1,
      exported: new Date().toISOString(),
      settings: Object.fromEntries(["reco:discovery", "pages:hideExplicit", "reco:listenbrainz", "reco:coldArtists", "reco:blocklist"].map((k) => [k, BD.settings.get(k, null)])),
      log: await BD.recoLog.all(),
      model: await get("model"),
      bandit: await get("bandit"),
      mixTracks: await get("mixTracks")
    };
  },

  download(data) {
    const blob = new Blob([JSON.stringify(data)], { type: "application/json" });
    const a = BD.h("a", { href: URL.createObjectURL(blob), download: `better-deezer-reco-${new Date().toISOString().slice(0, 10)}.json` });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  },

  /** Merge an export into this device: log records (no duplicates), model, bandit, settings. */
  async importData(data) {
    if (data?.app !== "better-deezer" || data.kind !== "recommendations" || !Array.isArray(data.log)) throw new Error("not a Better Deezer recommendations export");
    const clean = data.log.filter((r) => r && /^\d+$/.test(String(r.trackId)) && Number.isFinite(r.startedAt)).map((r) => ({ ...r, trackId: String(r.trackId), artistId: String(r.artistId || "") }));
    const have = new Set((await BD.recoLog.all()).map((r) => `${r.trackId}|${r.startedAt}`));
    const fresh = clean.filter((r) => !have.has(`${r.trackId}|${r.startedAt}`));
    if (fresh.length) await BD.idb.addMany("log", fresh);
    if (data.model?.w) await BD.idb.put("kv", data.model, "model");
    if (data.bandit && typeof data.bandit === "object") await BD.idb.put("kv", data.bandit, "bandit");
    const allowed = ["reco:discovery", "pages:hideExplicit", "reco:listenbrainz", "reco:coldArtists", "reco:blocklist"];
    for (const [k, v] of Object.entries(data.settings || {})) if (allowed.includes(k) && v !== null) BD.settings.set(k, v);
    this.cachedProfile = null;
    return fresh.length;
  },

  async eraseAll() {
    await Promise.all([BD.idb.clear("log"), BD.idb.clear("kv"), BD.net.clear()].map((p) => p.catch(() => {})));
    // Erased on purpose: don't import the favorites again behind the user's back.
    await BD.idb.put("kv", { at: Date.now(), erased: true }, "seeded").catch(() => {});
    BD.recoMix.entries.clear();
    BD.recoMix.session = null;
    BD.recoLog.memory = [];
    BD.settings.set("reco:coldArtists", []);
    this.cachedProfile = null;
  }
};

/** The favorites import, in words (Settings, toasts). No token, only the step that failed. */
BD.recoUI.seedText = function (st) {
  switch (st?.state) {
    case "running":
      return BD.t("Importation de vos coups de cœur…", "Importing your favorites…");
    case "done":
      return BD.t("Coups de cœur Deezer importés : {n}.", "Deezer favorites imported: {n}.", { n: st.count || 0 });
    case "empty":
      return BD.t("Aucun coup de cœur à importer sur ce compte.", "No favorites to import on this account.");
    case "logged-out":
      return BD.t("Connectez-vous à Deezer pour importer vos coups de cœur.", "Log in to Deezer to import your favorites.");
    case "failed":
      return BD.t("L'import des coups de cœur a échoué ({error}). Nouvel essai au prochain chargement.", "Importing your favorites failed ({error}). It will try again on the next load.", { error: st.error || "?" });
    case "no-storage":
      return BD.t("Stockage indisponible (navigation privée ?).", "Storage unavailable (private browsing?).");
    default:
      return BD.t("Vos coups de cœur Deezer seront importés au premier lancement.", "Your Deezer favorites are imported on the first run.");
  }
};

/**
 * Dashboard numbers from the log (last 30 days): skip rate per source family
 * (our mixes vs Flow, playlists, albums...), likes, discoveries that stuck,
 * top artists now, and the learning state. Pure: testable from the console.
 */
BD.recoUI.stats = function (records, { now = Date.now(), days = 30, model = null, bandit = null } = {}) {
  const E = BD.recoEngine;
  const since = now - days * E.DAY;
  const sorted = records.slice().sort((a, b) => a.startedAt - b.startedAt);
  const seenArtist = new Set();
  const fam = {};
  let likedDiscoveries = 0;
  let mixDiscoveries = 0;
  for (const r of sorted) {
    const isNew = r.endReason !== "seed-like" && !seenArtist.has(r.artistId);
    if (r.startedAt >= since && r.endReason !== "seed-like") {
      const f = BD.recoLog.family(r.source);
      const e = (fam[f] ||= { plays: 0, judged: 0, skips: 0, likes: 0, completes: 0 });
      e.plays++;
      if (r.endReason === "complete" || r.endReason === "skip") e.judged++;
      if (r.endReason === "skip" && r.listened < 30) e.skips++;
      if (r.endReason === "complete") e.completes++;
      if (r.liked) e.likes++;
      if (f === "bd-mix" && isNew) {
        mixDiscoveries++;
        if (r.liked || r.endReason === "complete") likedDiscoveries++;
      }
    }
    if (E.signal(r) > 0) seenArtist.add(r.artistId);
  }
  const families = Object.entries(fam)
    .map(([family, e]) => ({ family, ...e, skipRate: e.judged ? e.skips / e.judged : null, likesPer100: e.plays ? (100 * e.likes) / e.plays : 0 }))
    .sort((a, b) => b.plays - a.plays);
  const profile = E.profile(records, now);
  const top = [...profile.artists.values()].filter((a) => a.short > 0).sort((a, b) => b.short - a.short).slice(0, 5).map((a) => a.name);
  const generators = Object.entries(bandit || {}).map(([g, ctx]) => {
    const [s, f] = Object.values(ctx).reduce(([x, y], [a, b]) => [x + a, y + b], [0, 0]);
    return { generator: g, tries: s + f, rate: s + f ? s / (s + f) : null };
  });
  return { families, likedDiscoveries, mixDiscoveries, top, learned: model?.n || 0, active: (model?.n || 0) >= (model?.minEvents ?? 20), generators };
};

BD.recoUI.familyName = (f) =>
  ({
    "bd-mix": "Better Deezer Mix",
    flow: "Flow",
    playlist: BD.t("Playlists", "Playlists"),
    album: BD.t("Albums", "Albums"),
    artist: BD.t("Artistes", "Artists"),
    search: BD.t("Recherche", "Search"),
    favorites: BD.t("Coups de cœur", "Favorites"),
    other: BD.t("Autres", "Other"),
    unknown: BD.t("Autres", "Other")
  })[f] || f;

BD.recoUI.generatorName = (g) =>
  ({
    g1: BD.t("Artistes proches", "Close artists"),
    g2: BD.t("Deuxième cercle", "Second circle"),
    g3: BD.t("Radios d'artistes", "Artist radios"),
    g4: BD.t("Radios ListenBrainz", "ListenBrainz radios"),
    g5: BD.t("Tags", "Tags"),
    g6: BD.t("Redécouverte", "Rediscovery"),
    g7: BD.t("Nouveautés", "New releases"),
    fav: BD.t("Vos favoris", "Your favorites")
  })[g] || g;

/** Settings › Recommendations › Dashboard. Filled asynchronously from the log. */
BD.recoUI.dashboard = function (ui) {
  const body = BD.h("div", { class: "bd-reco-dash-body" }, BD.h("p", { class: "bd-set-hint" }, "…"));
  (async () => {
    const records = await BD.recoLog.all();
    const get = (k) => BD.idb.get("kv", k).catch(() => null);
    const st = BD.recoUI.stats(records, { model: await get("model"), bandit: await get("bandit") });
    const pct = (x) => (x === null ? "—" : `${Math.round(x * 100)} %`.replace(" %", BD.lang() === "en" ? "%" : " %"));
    const ours = st.families.find((f) => f.family === "bd-mix");
    const flow = st.families.find((f) => f.family === "flow");
    const tile = (value, label) => BD.h("div", { class: "bd-reco-tile" }, BD.h("span", { class: "bd-reco-tile-value" }, value), BD.h("span", { class: "bd-reco-tile-label" }, label));
    if (!st.families.length) {
      body.replaceChildren(BD.h("p", { class: "bd-set-empty" }, BD.t("Écoutez un peu de musique : les chiffres apparaîtront ici.", "Play some music: the numbers will show up here.")));
      return;
    }
    const maxRate = Math.max(0.01, ...st.families.map((f) => f.skipRate || 0));
    body.replaceChildren(
      BD.h(
        "div",
        { class: "bd-reco-dash" },
        tile(pct(ours?.skipRate ?? null), BD.t("passés en moins de 30 s dans vos mix", "skipped within 30 s in your mixes")),
        tile(pct(flow?.skipRate ?? null), BD.t("passés en moins de 30 s dans le Flow", "skipped within 30 s in Flow")),
        tile(String(st.likedDiscoveries), BD.t("découvertes écoutées en entier ou aimées", "discoveries played through or liked")),
        tile(ours ? (Math.round(ours.likesPer100 * 10) / 10).toLocaleString(BD.locale()) : "—", BD.t("coups de cœur pour 100 titres de mix", "likes per 100 mix tracks"))
      ),
      BD.h("p", { class: "bd-set-hint" }, BD.t("Titres passés en moins de 30 s, par source, sur 30 jours :", "Tracks skipped within 30 s, by source, over 30 days:")),
      BD.h(
        "ul",
        { class: "bd-reco-bars" },
        st.families.slice(0, 6).map((f) =>
          BD.h(
            "li",
            { class: "bd-reco-bar", "data-ours": String(f.family === "bd-mix") },
            BD.h("span", {}, BD.recoUI.familyName(f.family)),
            BD.h("span", { class: "bd-reco-bar-track" }, BD.h("span", { class: "bd-reco-bar-fill", style: `width: ${Math.round(((f.skipRate || 0) / maxRate) * 100)}%` })),
            BD.h("span", { class: "bd-reco-bar-value" }, pct(f.skipRate))
          )
        )
      ),
      st.top.length ? BD.h("p", { class: "bd-set-hint" }, BD.t("En ce moment : {names}", "Right now: {names}", { names: st.top.join(", ") })) : null,
      BD.h(
        "p",
        { class: "bd-set-hint" },
        st.active
          ? BD.t("Le classement apprend de vos réactions ({n} titres de mix jugés).", "The ranking learns from your reactions ({n} mix tracks judged).", { n: st.learned })
          : BD.t("L'apprentissage démarre après 20 titres de mix écoutés ou passés ({n} pour l'instant).", "Learning starts after 20 mix tracks played or skipped ({n} so far).", { n: st.learned })
      ),
      st.generators.some((g) => g.tries >= 3)
        ? BD.h(
            "p",
            { class: "bd-set-hint" },
            BD.t("Ce qui vous plaît le plus : {list}", "What you like most: {list}", {
              list: st.generators
                .filter((g) => g.tries >= 3)
                .sort((a, b) => b.rate - a.rate)
                .slice(0, 3)
                .map((g) => `${BD.recoUI.generatorName(g.generator)} (${pct(g.rate)})`)
                .join(", ")
            })
          )
        : null
    );
  })().catch(() => body.replaceChildren(BD.h("p", { class: "bd-set-empty" }, BD.t("Stockage indisponible (navigation privée ?).", "Storage unavailable (private browsing?)."))));
  return ui.section(BD.t("Tableau de bord", "Dashboard"), body);
};

/** Settings › Recommendations: the Mix sections, above "Home order" and "Don't recommend". */
BD.recoUI.settingsSections = function (ui) {
  const slider = BD.h("input", { type: "range", class: "bd-range", min: "0", max: "100", step: "10", "aria-label": BD.t("Familier ou découverte", "Familiar or discovery") });
  slider.value = String(BD.settings.get("reco:discovery", 30));
  const value = BD.h("span", { class: "bd-range-value" });
  const show = () => (value.textContent = BD.t("{n} % de découvertes", "{n}% discoveries", { n: slider.value }));
  show();
  slider.addEventListener("input", show);
  slider.addEventListener("change", () => BD.settings.set("reco:discovery", Number(slider.value)));

  const lbHint = BD.t(
    "Ajoute les artistes similaires et les radios de ListenBrainz (données libres de MetaBrainz). Envoie des noms d'artistes, des identifiants MusicBrainz et des ISRC à musicbrainz.org et listenbrainz.org, jamais rien sur vous.",
    "Adds ListenBrainz's similar artists and radios (MetaBrainz open data). Sends artist names, MusicBrainz ids and ISRCs to musicbrainz.org and listenbrainz.org, never anything about you."
  );
  const stats = BD.h("p", { class: "bd-set-hint bd-reco-stats" }, "…");
  (async () => {
    const n = (await BD.recoLog.all()).length;
    const mixed = BD.recoMix.entries.size;
    stats.textContent = BD.t("{n} écoutes retenues sur cet appareil · {m} titres de mix", "{n} plays remembered on this device · {m} mix tracks", { n: n.toLocaleString(BD.locale()), m: mixed.toLocaleString(BD.locale()) });
  })().catch(() => (stats.textContent = BD.t("Stockage indisponible (navigation privée ?).", "Storage unavailable (private browsing?).")));

  const file = BD.h("input", { type: "file", accept: "application/json,.json", hidden: true });
  file.addEventListener("change", async () => {
    const f = file.files?.[0];
    if (!f) return;
    try {
      const n = await BD.recoUI.importData(JSON.parse(await f.text()));
      BD.recoUI.toast(BD.t("{n} écoutes importées.", "{n} plays imported.", { n }));
      ui.refresh();
    } catch (err) {
      BD.recoUI.toast(BD.t("Fichier non reconnu : {msg}", "File not recognized: {msg}", { msg: err.message }));
    }
  });

  const seedLine = BD.h("p", { class: "bd-set-hint bd-reco-seed" }, BD.recoUI.seedText(BD.recoLog.seedState));
  return [
    ui.section(
      "Better Deezer Mix",
      ui.featureToggle("reco-mix"),
      ui.row(BD.t("Familier ↔ Découverte", "Familiar ↔ Discovery"), BD.t("Part des titres d'artistes que vous n'avez jamais écoutés.", "Share of tracks by artists you have never played."), BD.h("div", { class: "bd-range-box" }, slider, value)),
      ui.row(BD.t("Masquer les titres explicites", "Hide explicit tracks"), BD.t("Le même filtre que sur les pages d'album et de playlist.", "The same filter as on album and playlist pages."), ui.toggle("pages:hideExplicit", false)),
      ...BD.recoUI.homeRows(ui),
      ui.featureToggle("reco-log")
    ),
    ui.section(
      BD.t("Sources", "Sources"),
      ui.row("Deezer", BD.t("Artistes similaires, radios, titres phares et nouveautés (API publique, sans compte).", "Similar artists, radios, top tracks and new releases (public API, no account)."), ui.toggle("reco:deezer", true, null, true)),
      ui.row("ListenBrainz", lbHint, ui.toggle("reco:listenbrainz", false))
    ),
    BD.recoUI.dashboard?.(ui),
    ui.section(
      BD.t("Vos données", "Your data"),
      stats,
      seedLine,
      BD.h(
        "div",
        { class: "bd-actions" },
        BD.h("button", { type: "button", class: "bd-btn bd-btn-ghost", onclick: async () => BD.recoUI.download(await BD.recoUI.exportData()) }, BD.t("Exporter (JSON)", "Export (JSON)")),
        BD.h("button", { type: "button", class: "bd-btn bd-btn-ghost", onclick: () => file.click() }, BD.t("Importer", "Import")),
        BD.h(
          "button",
          {
            type: "button",
            class: "bd-btn bd-btn-ghost",
            onclick: async () => {
              const r = await BD.recoLog.seed({ force: true });
              BD.recoUI.toast(BD.recoUI.seedText(r));
              BD.recoMix.invalidate();
              ui.refresh();
            }
          },
          BD.t("Importer mes coups de cœur", "Import my favorites")
        ),
        BD.h(
          "button",
          {
            type: "button",
            class: "bd-btn bd-btn-danger",
            onclick: async () => {
              if (!confirm(BD.t("Effacer le journal d'écoute, l'apprentissage et le cache des recommandations sur cet appareil ?", "Erase the listening log, the learning and the recommendation cache on this device?"))) return;
              await BD.recoUI.eraseAll();
              ui.refresh();
            }
          },
          BD.t("Tout effacer", "Erase all")
        ),
        file
      )
    )
  ];
};

BD.feature({
  id: "reco-mix",
  module: true,
  live: true,
  glyph: BD.recoUI.GLYPH,
  label: ["Better Deezer Mix", "Better Deezer Mix"],
  description: [
    "Des mix composés sur cet appareil d'après vos écoutes : carte sur l'accueil, menus des titres et pages d'artistes. Les sources sont l'API publique de Deezer (et ListenBrainz si vous l'activez).",
    "Mixes made on this device from what you play: a card on the home page, track menus and artist pages. Sources: Deezer's public API (and ListenBrainz if you turn it on)."
  ],

  setup() {
    BD.recoMix.load();
    this.onRecord = (rec) => {
      BD.recoMix.feedback(rec);
      BD.recoUI.cachedProfile = null;
    };
    BD.on("reco:record", this.onRecord);
    this.timer = setInterval(() => {
      BD.recoMix.watch().catch(() => {});
      BD.recoUI.updateWhy().catch(() => {});
    }, 2000);
  },

  teardown() {
    clearInterval(this.timer);
    const list = BD.listeners["reco:record"] || [];
    const i = list.indexOf(this.onRecord);
    if (i >= 0) list.splice(i, 1);
    BD.qa(".bd-mix-home, .bd-mix-artist, .bd-mix-menu, .bd-np-reco, .bd-reco-toast, #bd-mix-list").forEach((el) => el.remove());
    BD.recoUI.card = null;
  },

  update() {
    BD.recoUI.injectCard();
    BD.recoUI.injectArtistButton();
    BD.recoUI.injectMenuEntries();
  }
});

/** Console API: __betterDeezer.reco (debugging, and the "Done when" checks of docs/reco-implementation.md). */
BD.recoApi = {
  /** The last `n` log records (all with n = 0), printed as a table. */
  async log(n = 20) {
    const all = await BD.recoLog.all();
    const rows = n ? all.slice(-n) : all;
    console.table(rows.map(({ f, ...r }) => ({ ...r, startedAt: new Date(r.startedAt).toLocaleString() })));
    return rows;
  },
  /** Network counters since the last reset, and the last mix (time, requests, candidates). */
  stats: () => JSON.parse(JSON.stringify({ net: BD.net.stats, lastMix: BD.recoMix.lastMix, seed: BD.recoLog.seedState })),
  resetStats: () => BD.net.resetStats(),
  player: () => BD.dz.state(),
  play: (ids, index) => BD.dz.play(ids, index),
  queue: (ids) => BD.dz.queue(ids),
  seed: (force = false) => BD.recoLog.seed({ force }),
  /** Build a mix without playing it: __betterDeezer.reco.mix("foryou"). */
  async mix(kind = "foryou", seed = null) {
    const res = await BD.recoMix.compute({ kind, seed });
    console.table(res.tracks.map((t) => ({ title: t.title, artist: t.artist, generator: t.generator, score: t.score?.toFixed(2) })));
    return res;
  },
  start: (kind = "foryou", seed = null) => BD.recoUI.start(kind, seed),
  why: (id) => BD.recoMix.explain(id),
  profile: async () => {
    const p = await BD.recoUI.profile();
    return BD.recoEngine.topArtists(p, 20).map((a) => ({ name: a.name, affinity: +a.aff.toFixed(2), plays: a.plays }));
  },
  /** Dashboard numbers (skip rates by source, discoveries, learning). */
  dashboard: async () => BD.recoUI.stats(await BD.recoLog.all(), { model: await BD.idb.get("kv", "model").catch(() => null), bandit: await BD.idb.get("kv", "bandit").catch(() => null) }),
  /** The learned weights and the bandit's counts. */
  learning: async () => ({ model: await BD.idb.get("kv", "model").catch(() => null), bandit: await BD.idb.get("kv", "bandit").catch(() => null) }),
  /** gw-light through its read-only allowlist (anything else throws). */
  gw: (method, params) => BD.recoLog.gw(method, params),
  remember: (tracks) => BD.recoMix.remember(tracks),
  export: () => BD.recoUI.exportData(),
  import: (data) => BD.recoUI.importData(data),
  erase: () => BD.recoUI.eraseAll()
};
