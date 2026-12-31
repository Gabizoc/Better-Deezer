/*
 * The scheduled drop's countdown in the Now playing view (features/nowplaying.js):
 * the album cover stays in the background, a corner countdown with animated digits
 * sits in the bottom right until the last ten seconds (and the view opens by itself
 * for the last minute), the last ten seconds are counted down on the whole screen,
 * then comes a finale with confetti ("Happy New Year" when the time is New Year's
 * midnight). It only reads the clock, so it is the same for every track, with or
 * without lyrics or a drop. Driven by feature "drop" (drop.js).
 */
BD.dropCount = {
  OPEN: 60, // s before the time: the view opens by itself
  COUNT: 15, // s before the time: the digits take the screen
  FINALE: 14, // s
  event: null, // { at, drop: bool }
  opened: 0, // the `at` the view was opened for: closing it is respected

  /** What the screen says at the time itself. */
  finale(at, drop) {
    const d = new Date(at);
    const newYear = d.getMonth() === 0 && d.getDate() === 1 && d.getHours() === 0 && d.getMinutes() === 0 ? d.getFullYear() : 0;
    if (newYear) {
      return { newYear, kicker: BD.t("Bonne année", "Happy New Year"), main: String(newYear) };
    }
    return { newYear: 0, kicker: d.toLocaleTimeString(BD.locale(), { hour: "2-digit", minute: "2-digit" }), main: drop ? BD.t("Drop !", "Drop!") : BD.t("C'est l'heure !", "It's time!") };
  },

  /** Fixed-width clock for the corner reel: H:MM:SS or MM:SS. */
  clock(sec) {
    const t = Math.max(0, Math.floor(sec));
    const h = Math.floor(t / 3600);
    const m = Math.floor((t % 3600) / 60);
    const s = t % 60;
    const mm = String(m).padStart(2, "0");
    const ss = String(s).padStart(2, "0");
    return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
  },

  /** idle | far | open | last | finale, and the seconds to show. */
  stage(at, now) {
    const left = (at - now) / 1000;
    if (left <= -this.FINALE) return { name: "idle", left: 0 };
    if (left <= 0) return { name: "finale", left: 0 };
    const s = Math.ceil(left);
    return { name: s <= this.COUNT ? "last" : s <= this.OPEN ? "open" : "far", left: s };
  },

  view: () => BD.features.find((f) => f.id === "nowplaying"),

  set(event) {
    this.event = event;
    if (!event) this.clear();
    else this.tick();
  },

  /** Called 5 times a second by drop.js. */
  tick() {
    if (!this.event) return;
    const now = Date.now();
    const { name } = this.stage(this.event.at, now);
    if (name === "idle") return this.set(null);
    const np = this.view();
    if (!np || !BD.isEnabled("nowplaying")) return;
    if (name !== "far" && this.opened !== this.event.at) {
      this.opened = this.event.at;
      if (!np.state) {
        np.open();
        document.activeElement?.blur(); // nobody pressed a key: no focus ring on Close
      }
    }
    if (np.state && this.layer?.parentNode !== np.state.root) this.mount(np.state.root);
  },

  mount(root) {
    this.clear();
    this.canvas = BD.h("canvas", { class: "bd-count-confetti", "aria-hidden": "true" });
    this.kicker = BD.h("p", { class: "bd-count-kicker" });
    this.main = BD.h("p", { class: "bd-count-main" });
    // Corner countdown shown in the bottom right while the Now playing view stays visible.
    this.label = BD.h("p", { class: "bd-count-label" });
    this.clockEl = BD.h("p", { class: "bd-count-clock", "aria-hidden": "true" });
    this.corner = BD.h("div", { class: "bd-count-corner" }, this.label, this.clockEl);
    // Read out once a stage, not every second.
    this.live = BD.h("p", { class: "bd-count-live", role: "status" });
    this.ring = BD.h("i", { class: "bd-count-ring", "aria-hidden": "true" });
    this.ring2 = BD.h("i", { class: "bd-count-ring bd-count-ring-2", "aria-hidden": "true" });
    this.flash = BD.h("i", { class: "bd-count-flash", "aria-hidden": "true" });
    this.layer = BD.h("div", { class: "bd-count" }, this.canvas, this.flash, this.ring, this.ring2, this.kicker, this.main, this.corner, this.live);
    this.shown = "";
    this.shownClock = "";
    this.name = "";
    root.append(this.layer);
    this.frame = requestAnimationFrame(() => this.draw());
  },

  clear() {
    cancelAnimationFrame(this.frame);
    const root = this.layer?.parentNode;
    root?.removeAttribute("data-count");
    root?.removeAttribute("data-newyear");
    root?.removeAttribute("data-intense");
    root?.removeAttribute("data-urgent");
    root?.removeAttribute("data-pulse");
    this.layer?.remove();
    this.layer = null;
    this.corner = null;
    this.label = null;
    this.clockEl = null;
    this.ring2 = null;
    this.flash = null;
    this.bits = null;
    this.rockets = null;
    this.sparks = null;
    this.shownClock = "";
  },

  /** Update the corner clock, animating only the digits that changed. */
  paintClock(text) {
    if (!this.clockEl || text === this.shownClock) return;
    const prev = this.shownClock;
    this.shownClock = text;
    if (text.length !== prev.length || !this.clockEl.children.length) {
      this.clockEl.replaceChildren(
        ...[...text].map((ch) =>
          ch === ":"
            ? BD.h("span", { class: "bd-count-sep" }, ch)
            : BD.h("span", { class: "bd-count-slot bd-count-digit" }, BD.h("span", { class: "bd-count-prev" }, ch), BD.h("span", { class: "bd-count-curr" }, ch))
        )
      );
      return;
    }
    const changed = [];
    for (let i = 0; i < text.length; i++) {
      if (text[i] === prev[i]) continue;
      const slot = this.clockEl.children[i];
      if (!slot?.classList.contains("bd-count-digit")) continue;
      slot.firstChild.textContent = prev[i];
      slot.lastChild.textContent = text[i];
      slot.removeAttribute("data-roll");
      changed.push(slot);
    }
    if (!changed.length) return;
    void this.clockEl.offsetWidth; // one reflow to restart all changed digits together
    for (const slot of changed) slot.setAttribute("data-roll", "true");
  },

  draw() {
    if (!this.layer?.isConnected || !this.event) return;
    const { at, drop } = this.event;
    const { name, left } = this.stage(at, Date.now());
    if (name === "idle") return this.set(null);
    const end = this.finale(at, drop);
    const root = this.layer.parentNode;
    const isCorner = name === "far" || name === "open";
    const cornerText = isCorner ? this.clock(left) : "";
    const cornerLabel = end.newYear ? BD.t("{year} dans", "{year} in", { year: end.newYear }) : drop ? BD.t("Drop dans", "Drop in") : BD.t("Plus que", "Only");
    const main = name === "finale" ? end.main : name === "last" ? String(left) : "";
    if (name !== this.name) {
      this.name = name;
      BD.mark(root, name, "data-count");
      this.kicker.textContent = name === "finale" ? end.kicker : "";
      this.live.textContent = isCorner ? `${cornerLabel} ${cornerText}` : `${this.kicker.textContent} ${main}`.trim();
    }
    const newYear = String(Boolean(end.newYear));
    if (root.getAttribute("data-newyear") !== newYear) BD.mark(root, newYear, "data-newyear");
    if (isCorner && this.label.textContent !== cornerLabel) this.label.textContent = cornerLabel;
    if (isCorner) this.paintClock(cornerText);
    if (main !== this.shown) {
      this.shown = main;
      this.main.textContent = main;
      BD.mark(this.main, String(main.length > 4), "data-long");
      BD.mark(root, String(name === "last" && left <= 10), "data-intense");
      BD.mark(root, String(name === "last" && left <= 3), "data-urgent");
      if (name === "last" || name === "finale") {
        const beatEls = [this.main, this.ring, this.ring2, ...(name === "finale" ? [this.kicker, this.flash] : [])].filter(Boolean);
        for (const el of beatEls) el.removeAttribute("data-beat");
        root.removeAttribute("data-pulse");
        void this.main.offsetWidth; // restart all beat animations in sync
        for (const el of beatEls) el.setAttribute("data-beat", "true");
        root.setAttribute("data-pulse", "true");
      }
    }
    if (name === "finale" && !matchMedia("(prefers-reduced-motion: reduce)").matches) this.celebrate((Date.now() - at) / 1000);
    this.frame = requestAnimationFrame(() => this.draw());
  },

  /** Fireworks + corner confetti cannons for the finale (kept light and crisp at HiDPI). */
  celebrate(t) {
    const c = this.canvas;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = innerWidth;
    const h = innerHeight;
    const g = c.getContext("2d");
    if (!this.bits) {
      // Fixed festive New Year palette so celebrations always pop regardless of the active theme.
      this.colors = ["#ffd166", "#ff9f1c", "#ff5d73", "#fff5d6", "#4cc9f0", "#72efdd"];
      this.bits = [];
      this.rockets = [];
      this.sparks = [];
      this.burst = 0;
      this.nextShell = 0;
      this.last = t;
      // Fire an immediate triple burst right as the clock hits zero.
      this.spawnBurst(w * 0.5, h * 0.34, h, 90, 0);
      this.spawnBurst(w * 0.22, h * 0.38, h, 65, 1);
      this.spawnBurst(w * 0.78, h * 0.36, h, 65, 3);
    }
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
    }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    // Confetti cannons from both bottom corners for the first 8 s.
    if (t < 8 && t / 1.45 >= this.burst) {
      this.burst = Math.floor(t / 1.45) + 1;
      for (let i = 0; i < 110; i++) {
        const side = i % 2 ? 1 : -1;
        const up = h * (0.95 + Math.random() * 0.72);
        const ribbon = i % 5 === 0;
        this.bits.push({
          x: side < 0 ? 0 : w,
          y: h,
          vx: -side * w * (0.09 + Math.random() * 0.56),
          vy: -up,
          a: Math.random() * 6,
          va: (Math.random() - 0.5) * 13,
          w: ribbon ? 4 + Math.random() * 3 : 6 + Math.random() * 7,
          h: ribbon ? 14 + Math.random() * 8 : 4 + Math.random() * 5,
          c: this.colors[i % this.colors.length]
        });
      }
    }
    // Launch firework shells across the sky for the first 10.5 s.
    if (t < 10.5 && t >= this.nextShell) {
      this.nextShell = t + 0.55 + Math.random() * 0.5;
      const x = w * (0.14 + Math.random() * 0.72);
      const targetY = h * (0.18 + Math.random() * 0.34);
      const cIdx = Math.floor(Math.random() * this.colors.length);
      this.rockets.push({ x, y: h + 8, vx: (Math.random() - 0.5) * 70, vy: -(h * (0.95 + Math.random() * 0.25)), targetY, cIdx, trail: [] });
    }
    const dt = Math.min(0.05, Math.max(0, t - this.last));
    this.last = t;
    g.clearRect(0, 0, w, h);

    // Update & draw firework rockets.
    for (const r of this.rockets) {
      r.trail.push({ x: r.x, y: r.y });
      if (r.trail.length > 7) r.trail.shift();
      r.vy += h * 0.45 * dt;
      r.x += r.vx * dt;
      r.y += r.vy * dt;
      g.strokeStyle = this.colors[r.cIdx];
      g.lineWidth = 2;
      for (let i = 1; i < r.trail.length; i++) {
        g.globalAlpha = (i / r.trail.length) * 0.65;
        g.beginPath();
        g.moveTo(r.trail[i - 1].x, r.trail[i - 1].y);
        g.lineTo(r.trail[i].x, r.trail[i].y);
        g.stroke();
      }
      g.globalAlpha = 1;
      if (r.y <= r.targetY || r.vy >= -40) {
        r.done = true;
        this.spawnBurst(r.x, r.y, h, 58 + Math.floor(Math.random() * 24), r.cIdx);
      }
    }
    this.rockets = this.rockets.filter((r) => !r.done);

    // Update & draw firework sparks.
    for (const p of this.sparks) {
      p.px = p.x;
      p.py = p.y;
      p.life -= dt / p.maxLife;
      p.vx *= Math.pow(0.24, dt);
      p.vy *= Math.pow(0.24, dt);
      p.vy += h * 0.28 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.life <= 0) continue;
      g.globalAlpha = Math.max(0, p.life * p.life);
      g.strokeStyle = p.c;
      g.lineWidth = p.size;
      g.lineCap = "round";
      g.beginPath();
      g.moveTo(p.px, p.py);
      g.lineTo(p.x, p.y);
      g.stroke();
    }
    this.sparks = this.sparks.filter((p) => p.life > 0);
    g.globalAlpha = 1;

    // Update & draw fluttering confetti.
    for (const b of this.bits) {
      b.vy += h * 0.92 * dt;
      b.vx *= 1 - 0.72 * dt;
      if (b.vy > h * 0.28) b.vy = h * 0.28; // paper floats down
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.a += b.va * dt;
      g.save();
      g.translate(b.x, b.y);
      g.rotate(b.a);
      g.scale(1, Math.cos(b.a * 1.7)); // turning in the air
      g.fillStyle = b.c;
      g.fillRect(-b.w / 2, -b.h / 2, b.w, b.h);
      g.restore();
    }
    this.bits = this.bits.filter((b) => b.y < h + 24);
  },

  /** Radial chrysanthemum burst with two speed layers and matching theme colors. */
  spawnBurst(x, y, h, count, colorIndex) {
    const base = this.colors[colorIndex % this.colors.length];
    const alt = this.colors[(colorIndex + 1) % this.colors.length];
    const power = h * (0.28 + Math.random() * 0.16);
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.12;
      const ring = i % 3 === 0 ? 0.56 : 1;
      const speed = power * ring * (0.78 + Math.random() * 0.34);
      this.sparks.push({
        x,
        y,
        px: x,
        py: y,
        vx: Math.cos(ang) * speed,
        vy: Math.sin(ang) * speed,
        c: i % 4 === 0 ? alt : base,
        size: ring < 1 ? 2 : 2.6,
        life: 1,
        maxLife: 0.95 + Math.random() * 0.65
      });
    }
  }
};
