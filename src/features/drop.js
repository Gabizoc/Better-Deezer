/*
 * Scheduled drop: the chosen moment of a track (its drop) lands at an exact time.
 *
 *  - The target is the playing track, picked in the panel. Its drop is guessed from
 *    the synced lyrics when it can be, and set by ear otherwise (remembered per track).
 *  - Until then the queue plays on, automixed: tracks are cut short with a fade so
 *    that the last one ends when the target has to start (plan()).
 *  - The target is inserted in the queue 15 s before, started on time, then nudged
 *    until its position matches the clock (hold()).
 *
 * Deezer has one player, so tracks fade out then in: they cannot overlap.
 * Everything goes through BD.dz (core/42-player.js). Off by default.
 */
BD.defaultOff.add("drop");
BD.feature({
  id: "drop",
  module: true,
  live: true,
  glyph: "M3 12h3l2-4 3 12 3-16 2 8h5",
  label: ["Drop planifié", "Scheduled drop"],
  description: [
    "Le drop d'un titre tombe pile à l'heure choisie, par exemple minuit. D'ici là, les titres de la file s'enchaînent en fondu et sont écourtés si besoin. Bouton dans la barre de lecture.",
    "A track's drop lands exactly at the time you choose, midnight for example. Until then the queue plays on with fades, cut short when needed. Button in the player bar."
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
    if (saved?.at > Date.now() && saved.id && Number.isFinite(saved.drop)) {
      this.target = { ...saved };
      this.armed = saved;
      this.phase = "wait";
    }
    this.timer = setInterval(() => this.step(), 200);
    this.onKey = (e) => e.key === "Escape" && this.panel && this.toggle(false);
    document.addEventListener("keydown", this.onKey);
  },

  teardown() {
    clearInterval(this.timer);
    document.removeEventListener("keydown", this.onKey);
    this.disarm();
    this.toggle(false);
    BD.q(".bd-drop-btn")?.remove();
  },

  update() {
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
    if (!at || this.target?.drop == null) return;
    this.release();
    this.armed = { ...this.target, time, at };
    this.phase = "wait";
    this.note = "";
    BD.settings.set("drop:armed", this.armed);
    this.paint();
  },

  disarm(note = "") {
    this.release();
    if (this.armed) BD.settings.set("drop:armed", null);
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
    if (!this.armed) return;
    this.paintStatus();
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
  async pick() {
    const s = await BD.dz.current();
    if (!s) return;
    const marks = BD.settings.get("drop:marks", {});
    const drop = Number.isFinite(marks[s.id]) ? marks[s.id] : null;
    const target = { id: s.id, title: s.title, artist: s.artist, duration: s.duration, drop, guess: false };
    this.target = target;
    this.note = "";
    this.changed();
    if (drop != null) return;
    const np = BD.features.find((f) => f.id === "nowplaying");
    const track = np?.track();
    if (!track) return;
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
    const marks = Object.entries(BD.settings.get("drop:marks", {})).filter(([id]) => id !== t.id);
    BD.settings.set("drop:marks", Object.fromEntries([...marks.slice(-299), [t.id, t.drop]]));
    this.changed();
  },

  /** "The drop is now": the position at the click, not when Deezer next reports it. */
  async mark() {
    const at = Date.now();
    const p = await BD.dz.exactPosition();
    if (p && p.song?.id === this.target?.id) this.setDrop(p.position - (p.at - at) / 1000);
  },

  async listen() {
    const s = await BD.dz.state();
    if (s?.song?.id === this.target?.id) BD.dz.seek(Math.max(0, this.target.drop - 5));
  },

  /** A new target, drop or time while a drop is scheduled: schedule again with it. */
  changed() {
    if (this.armed && this.target?.drop != null) this.arm();
    else if (this.armed) this.disarm();
    else this.paint();
  },

  // ---------- panel ----------
  toggle(open) {
    this.panel?.remove();
    this.panel = null;
    if (open) {
      this.panel = BD.h("section", { id: "bd-drop", role: "dialog", "aria-label": BD.t("Drop planifié", "Scheduled drop"), onkeydown: (e) => e.key !== "Escape" && e.stopPropagation() });
      document.body.append(this.panel);
    }
    BD.q(".bd-drop-btn")?.setAttribute("aria-expanded", String(Boolean(open)));
    this.paint();
    if (open && !this.target) this.pick();
  },

  paint() {
    this.paintStatus();
    if (!this.panel) return;
    const t = this.target;
    const chip = (text, fn, props = {}) => BD.h("button", { type: "button", class: "bd-chip-btn", onclick: fn, ...props }, text);
    const nudge = (d, text) => chip(text, () => this.setDrop(t.drop + d), { "aria-label": BD.t("Drop : {n} s", "Drop: {n} s", { n: d > 0 ? `+${d}` : d }) });
    const time = BD.h("input", { type: "time", step: "1", class: "bd-drop-time", "aria-label": BD.t("Heure du drop", "Time of the drop"), value: BD.settings.get("drop:time", "00:00") });
    time.addEventListener("change", () => {
      if (!time.value) return;
      BD.settings.set("drop:time", time.value);
      this.changed();
    });
    const hint = !t
      ? BD.t("Lancez le titre voulu, puis choisissez-le ici.", "Play the track you want, then pick it here.")
      : this.guessing
        ? BD.t("Recherche du drop…", "Looking for the drop…")
        : t.drop == null
          ? BD.t("Écoutez le titre et cliquez « C'est maintenant » au moment du drop.", "Listen to the track and click “It's now” when the drop hits.")
          : t.guess
            ? BD.t("Estimé d'après les paroles : réécoutez pour vérifier.", "Guessed from the lyrics: listen again to check.")
            : BD.t("Gardé pour ce titre.", "Kept for this track.");
    this.panel.replaceChildren(
      BD.h("h3", {}, BD.t("Drop planifié", "Scheduled drop")),
      BD.h(
        "div",
        { class: "bd-drop-row" },
        BD.h("div", { class: "bd-drop-track" }, BD.h("strong", {}, t ? t.title : BD.t("Aucun titre", "No track")), t ? BD.h("span", {}, t.artist) : null),
        chip(BD.t("Titre en cours", "Playing track"), () => this.pick())
      ),
      BD.h("div", { class: "bd-drop-row" }, BD.h("span", {}, BD.t("Moment du drop", "Drop at")), BD.h("output", { class: "bd-drop-at" }, t?.drop != null ? this.clock(t.drop, true) : "–:––")),
      BD.h(
        "div",
        { class: "bd-drop-chips" },
        ...(t ? [chip(BD.t("C'est maintenant", "It's now"), () => this.mark(), { "data-drop": "mark" })] : []),
        ...(t?.drop != null ? [chip(BD.t("Réécouter", "Listen again"), () => this.listen()), nudge(-1, "−1 s"), nudge(-0.1, "−0,1"), nudge(0.1, "+0,1"), nudge(1, "+1 s")] : [])
      ),
      BD.h("p", { class: "bd-drop-hint" }, hint),
      BD.h("label", { class: "bd-drop-row" }, BD.h("span", {}, BD.t("Heure du drop", "Time of the drop")), time),
      BD.h(
        "button",
        { type: "button", class: "bd-drop-go", "data-variant": this.armed ? "stop" : "go", disabled: !this.armed && t?.drop == null, onclick: () => (this.armed ? this.disarm() : this.arm()) },
        this.armed ? BD.t("Annuler", "Cancel") : BD.t("Programmer", "Schedule")
      ),
      BD.h("p", { class: "bd-drop-status", role: "status" })
    );
    this.paintStatus();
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
    const start = a && new Date(a.at - a.drop * 1000).toLocaleTimeString(BD.locale(), { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    set(
      BD.q(".bd-drop-status", this.panel),
      !a
        ? this.note || ""
        : this.phase === "wait"
          ? BD.t("Drop dans {left}. Le titre démarre à {start}.", "Drop in {left}. The track starts at {start}.", { left: this.clock(left), start })
          : BD.t("Drop dans {left}. Calé sur l'horloge.", "Drop in {left}. Locked to the clock.", { left: this.clock(left) })
    );
  }
});
