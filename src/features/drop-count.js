/*
 * The scheduled drop's countdown in the Now playing view (features/nowplaying.js):
 * a small line at the top, big digits for the last minute, a beat per second for the
 * last ten, then a finale with confetti ("Happy New Year" when the time is New Year's
 * midnight). It only reads the clock, so it is the same for every track, with or
 * without lyrics or a drop. Driven by feature "drop" (drop.js).
 */
BD.dropCount = {
  BIG: 60, // s before the time: the digits take the screen, and the view opens by itself
  FINALE: 14, // s
  event: null, // { at, drop: bool }
  opened: 0, // the `at` the view was opened for: closing it is respected

  /** What the screen says at the time itself. */
  finale(at, drop) {
    const d = new Date(at);
    if (d.getMonth() === 0 && d.getDate() === 1 && d.getHours() === 0 && d.getMinutes() === 0) {
      return { newYear: d.getFullYear(), kicker: BD.t("Bonne année", "Happy New Year"), main: String(d.getFullYear()) };
    }
    return { newYear: 0, kicker: d.toLocaleTimeString(BD.locale(), { hour: "2-digit", minute: "2-digit" }), main: drop ? BD.t("Drop !", "Drop!") : BD.t("C'est l'heure !", "It's time!") };
  },

  /** idle | far | big | last | finale, and the seconds to show. */
  stage(at, now) {
    const left = (at - now) / 1000;
    if (left <= -this.FINALE) return { name: "idle", left: 0 };
    if (left <= 0) return { name: "finale", left: 0 };
    const s = Math.ceil(left);
    return { name: s <= 10 ? "last" : s <= this.BIG ? "big" : "far", left: s };
  },

  view: () => BD.features.find((f) => f.id === "nowplaying"),

  set(event) {
    this.event = event;
    if (!event) this.clear();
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
    // Read out once a stage, not every second.
    this.live = BD.h("p", { class: "bd-count-live", role: "status" });
    this.layer = BD.h("div", { class: "bd-count" }, this.canvas, this.kicker, this.main, this.live);
    this.shown = "";
    this.name = "";
    root.append(this.layer);
    this.frame = requestAnimationFrame(() => this.draw());
  },

  clear() {
    cancelAnimationFrame(this.frame);
    this.layer?.parentNode?.removeAttribute("data-count");
    this.layer?.remove();
    this.layer = null;
    this.bits = null;
  },

  draw() {
    if (!this.layer?.isConnected || !this.event) return;
    const { at, drop } = this.event;
    const { name, left } = this.stage(at, Date.now());
    if (name === "idle") return this.set(null);
    const end = this.finale(at, drop);
    const main = name === "finale" ? end.main : BD.dropCount.clock(left);
    if (name !== this.name) {
      this.name = name;
      BD.mark(this.layer.parentNode, name, "data-count");
      this.kicker.textContent = name === "finale" ? end.kicker : end.newYear ? BD.t("{year} dans", "{year} in", { year: end.newYear }) : drop ? BD.t("Drop dans", "Drop in") : BD.t("Plus que", "Only");
      this.live.textContent = `${this.kicker.textContent} ${main}`;
    }
    if (main !== this.shown) {
      this.shown = main;
      this.main.textContent = main;
      BD.mark(this.main, String(name !== "far" && main.length > 4), "data-long");
      if (name === "last" || name === "finale") {
        this.main.removeAttribute("data-beat");
        void this.main.offsetWidth; // restart the CSS animation
        this.main.setAttribute("data-beat", "true");
      }
    }
    if (name === "finale" && !matchMedia("(prefers-reduced-motion: reduce)").matches) this.confetti((Date.now() - at) / 1000);
    this.frame = requestAnimationFrame(() => this.draw());
  },

  clock(s) {
    const two = (n) => String(n).padStart(2, "0");
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    return h ? `${h}:${two(m)}:${two(s % 60)}` : m ? `${m}:${two(s % 60)}` : String(s);
  },

  /** Bursts from both bottom corners for the first 8 s, then what is in the air falls. */
  confetti(t) {
    const c = this.canvas;
    const w = innerWidth;
    const h = innerHeight;
    const g = c.getContext("2d");
    if (!this.bits) {
      const css = getComputedStyle(document.documentElement);
      this.colors = ["--bd-accent", "--bd-accent-text", "--bd-text", "--bd-warn", "--bd-success"].map((v) => css.getPropertyValue(v).trim()).filter(Boolean);
      this.bits = [];
      this.burst = Math.floor(t / 1.6);
      this.last = t;
    }
    if (c.width !== w || c.height !== h) Object.assign(c, { width: w, height: h });
    if (t < 8 && t / 1.6 >= this.burst) {
      this.burst = Math.floor(t / 1.6) + 1;
      for (let i = 0; i < 120; i++) {
        const side = i % 2 ? 1 : -1;
        const up = h * (0.9 + Math.random() * 0.75);
        this.bits.push({ x: side < 0 ? 0 : w, y: h, vx: -side * w * (0.1 + Math.random() * 0.55), vy: -up, a: Math.random() * 6, va: (Math.random() - 0.5) * 12, s: 6 + Math.random() * 8, c: this.colors[i % this.colors.length] });
      }
    }
    const dt = Math.min(0.05, Math.max(0, t - this.last));
    this.last = t;
    g.clearRect(0, 0, w, h);
    for (const b of this.bits) {
      b.vy += h * 0.95 * dt;
      b.vx *= 1 - 0.7 * dt;
      if (b.vy > h * 0.3) b.vy = h * 0.3; // paper floats down
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.a += b.va * dt;
      g.save();
      g.translate(b.x, b.y);
      g.rotate(b.a);
      g.scale(1, Math.cos(b.a * 1.7)); // turning in the air
      g.fillStyle = b.c;
      g.fillRect(-b.s / 2, -b.s / 3, b.s, b.s * 0.66);
      g.restore();
    }
    this.bits = this.bits.filter((b) => b.y < h + 20);
  }
};
