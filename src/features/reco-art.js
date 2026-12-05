/*
 * The Better Deezer Mix identity, drawn in code (no bitmap, no network):
 *
 *  BD.mixMark({ size })  the Mix mark, "the b in orbit": the logo's b, an orbit arc
 *                        and a satellite. currentColor, so it follows the theme.
 *  BD.mixCover({ kind, mood, title, eyebrow, seed, avatars })
 *                        a mix cover in the app's look (store/social-preview.png):
 *                        a surface, 2–4 thin concentric arcs placed from a seed (so
 *                        each cover differs but stays calm), the mix name large in
 *                        the display font. Daily mixes show their 3 artists' photos
 *                        large, top right, and take their color from the lead
 *                        artist's photo (BD.mixArt.tint). Moods and the main kinds carry their own line
 *                        icon top left, in the accent (then the arcs stay neutral);
 *                        the others carry the mark there.
 *  BD.mixArt.icon(name)  those icons: 24 grid, stroke 1.75, round caps, currentColor.
 *
 * Colors only come from the live theme tokens (CSS classes in 70-reco.css read
 * --bd-surface-*, --bd-line-strong, --bd-text, --bd-text-2, --bd-accent): covers
 * change at once with the theme, light / dark, a custom theme or the accent.
 * One accent element per cover (an arc or the moon), never a gradient.
 */
BD.mixArt = {
  uid: 0,
  SVG: "http://www.w3.org/2000/svg",

  el(tag, attrs = {}) {
    const node = document.createElementNS(this.SVG, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
    return node;
  },

  /** Small seeded random (mulberry32 over a string hash): same seed, same cover. */
  rng(seed) {
    let h = 2166136261;
    for (const ch of String(seed)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
    let a = h >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  },

  /**
   * Arcs of a cover, in a 100×100 box: [{ cx, cy, r }] plus which one is the
   * accent, and an optional dot. Moods have their own composition.
   */
  arcs(kind, mood, seed, neutral = false, photos = false) {
    const r = this.rng(`${kind}|${mood || ""}|${seed}`);
    const jitter = (v, d) => v + (r() - 0.5) * d;
    const ring = (cx, cy, radii) => radii.map((rad) => ({ cx, cy, r: rad }));
    let list;
    let dot = null;
    // Daily mixes: the photos bring the color; two quiet rings from the top right corner behind them.
    if (photos) return { list: ring(jitter(97, 2), jitter(3, 2), [29, 37]), accent: -1, dot: null };
    switch (mood) {
      case "chill": // wide, soft
        list = ring(jitter(55, 20), jitter(120, 10), [44, 62, 80]);
        break;
      case "focus": // tight, centered rings
        list = ring(jitter(74, 6), jitter(28, 6), [9, 18, 27]);
        break;
      case "energy": // many tight arcs, like a charge
        list = ring(jitter(84, 6), jitter(18, 6), [8, 12, 16, 20, 24]);
        break;
      case "party": // two small groups
        list = [...ring(jitter(62, 8), jitter(12, 4), [8, 15]), ...ring(jitter(90, 4), jitter(60, 8), [12, 20])]; // clear of the icon, top left
        break;
      case "night": // wide, slow arcs around the moon (the icon)
        list = ring(jitter(12, 6), jitter(14, 6), [30, 44]);
        break;
      default: {
        // like the social preview: rings from beyond the top right corner
        const cx = jitter(92, 22);
        const cy = jitter(10, 18);
        const r1 = 24 + r() * 12;
        const step = 11 + r() * 7;
        const n = 2 + Math.floor(r() * 2);
        // Rings stay clear of the text's safe area (bottom left: eyebrow, title, avatars).
        const room = this.distToRect(cx, cy, this.SAFE) - 3;
        list = ring(cx, cy, Array.from({ length: n }, (_, i) => r1 + i * step).filter((rad) => rad <= room));
        if (!list.length) list = ring(cx, cy, [Math.max(8, room)]);
      }
    }
    // One accent per cover: an arc, unless the icon is the accent.
    const accent = dot || neutral ? -1 : Math.floor(r() * list.length);
    return { list, accent, dot };
  },

  /** Line icons of the covers (24 grid). Dots are zero-length segments, drawn by the round caps. */
  ICONS: {
    // Moods
    chill: ["M5 19c0-8.3 5.6-14 14-14 0 8.4-5.7 14-14 14z", "M5 19l8-8"],
    focus: ["M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z", "M12 7.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9z", "M12 12h.01"],
    energy: ["M13.5 2.8 5.8 13.2h5.7l-1 8 7.7-10.4h-5.7z"],
    party: ["M3.8 20.2 8.4 9.2l6.4 6.4z", "M11.6 7.6c.4-1.8-.8-2.8.4-4.6", "M16.4 12.4c1.8-.4 2.8.8 4.6-.4", "M15.6 4.4h.01", "M19.6 8.4h.01", "M19 3.4h.01"],
    night: ["M19.6 14.6A8.2 8.2 0 1 1 9.4 4.4a6.6 6.6 0 0 0 10.2 10.2z", "M17.5 3v3", "M16 4.5h3"],
    // Kinds
    foryou: ["M12 17s-4.2-2.6-4.2-5.8a2.3 2.3 0 0 1 4.2-1.3 2.3 2.3 0 0 1 4.2 1.3C16.2 14.4 12 17 12 17z", "M4 15.6A9 9 0 0 1 18.6 5.9", "M20.6 9.4h.01"],
    discovery: ["M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z", "M15.6 8.4l-2.1 5.1-5.1 2.1 2.1-5.1z"],
    rediscover: ["M4.2 12a7.8 7.8 0 1 0 2.3-5.5", "M3.8 4v4.2H8", "M12 8v4l2.8 1.8"],
    weekly: ["M5.5 5.5h13a1.5 1.5 0 0 1 1.5 1.5v11.5a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5V7a1.5 1.5 0 0 1 1.5-1.5z", "M4 10h16", "M8.5 3.5v4", "M15.5 3.5v4", "M8.5 14h.01", "M12 14h.01", "M15.5 14h.01"]
  },

  /** The icon of a cover: the mood's, else the kind's, else none (the mark). */
  iconFor(kind, mood) {
    if (mood && this.ICONS[mood]) return mood;
    return ["foryou", "discovery", "rediscover", "weekly"].includes(kind) ? kind : "";
  },

  icon(name, { size = 24, className = "bd-icon" } = {}) {
    const svg = this.el("svg", { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "1.75", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true", class: className, "data-bd-icon": name });
    if (size) {
      svg.setAttribute("width", String(size));
      svg.setAttribute("height", String(size));
    }
    for (const d of this.ICONS[name] || []) svg.append(this.el("path", { d, "stroke-width": d.endsWith("h.01") ? "2.6" : "1.75" }));
    return svg;
  },

  /** Width of the display font, in em per character (Space Grotesk 800, measured ≈ 0.51–0.54). */
  EM_PER_CHAR: 0.55,

  /** One title size for every tile of a row (cqw): a long word breaks, it is never set smaller. */
  ROW_TITLE: 13,

  /**
   * Soft hyphens in the words too long for one line at `size`, at a syllable
   * boundary near the middle: between two vowels' consonants (Concen-tration,
   * Wiederent-decken, Redécou-verte), keeping onsets like "tr", "bl", "ch", "ck"
   * together. The browser shows the hyphen only if it breaks there.
   */
  hyphenate(title, size, width = 80) {
    const perLine = Math.floor(width / (size * this.EM_PER_CHAR));
    const vowel = (c) => /[aeiouyàâäéèêëîïôöùûüáíóúãõæœ]/i.test(c);
    const onset = /^(?:[bcdfgkpt][rl]|ch|ck|ph|th|sch|gn|qu)$/i;
    const splitPoints = (w) => {
      const out = [];
      let i = 0;
      while (i < w.length && !vowel(w[i])) i++;
      while (i < w.length) {
        while (i < w.length && vowel(w[i])) i++;
        const start = i;
        while (i < w.length && !vowel(w[i])) i++;
        if (i >= w.length) break; // the word's final consonants stay with it
        const run = w.slice(start, i);
        let cut = run.length - 1; // before the last consonant (V|CV, VC|CV, VCC|CV)
        if (run.length >= 2 && onset.test(run.slice(-2))) cut = run.length - 2;
        if (run.length >= 3 && onset.test(run.slice(-3))) cut = run.length - 3;
        out.push(start + Math.max(0, cut));
      }
      return out.filter((p) => p >= 2 && p <= w.length - 2);
    };
    return String(title || "")
      .split(" ")
      .map((w) => {
        if (w.length <= perLine) return w;
        const fits = splitPoints(w).filter((p) => p + 1 <= perLine && w.length - p <= perLine);
        if (!fits.length) return w;
        const best = fits.reduce((a, b) => (Math.abs(b - w.length / 2) < Math.abs(a - w.length / 2) ? b : a));
        return `${w.slice(0, best)}\u00AD${w.slice(best)}`;
      })
      .join(" ");
  },

  /** Text safe area of a cover, in its 100×100 box: [x0, y0, x1, y1]. */
  SAFE: [6, 44, 86, 96],

  distToRect(x, y, [x0, y0, x1, y1]) {
    const dx = Math.max(x0 - x, 0, x - x1);
    const dy = Math.max(y0 - y, 0, y - y1);
    return Math.hypot(dx, dy);
  },

  /** The Mix mark. Mask ids are unique per render; the arc is bolder at 16 px and below. */
  mark({ size = 24, className = "bd-mixmark" } = {}) {
    const id = `bd-mixmark-${++this.uid}`;
    const svg = this.el("svg", { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "1.75", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true", class: className, "data-bd-mixmark": "" });
    if (size) {
      svg.setAttribute("width", String(size));
      svg.setAttribute("height", String(size));
    }
    const mask = this.el("mask", { id });
    mask.append(this.el("rect", { width: 24, height: 24, fill: "#fff" }), this.el("path", { d: "M11 13.1 14.5 15 11 16.9z", fill: "#000", stroke: "#000", "stroke-width": ".8", "stroke-linejoin": "round" }));
    const g = this.el("g", { mask: `url(#${id})`, stroke: "none", fill: "currentColor" });
    g.append(this.el("rect", { x: 3.4, y: 3.2, width: 3.1, height: 15.6, rx: 1.55 }), this.el("circle", { cx: 11.6, cy: 15, r: 4.6 }));
    const arc = this.el("path", { d: "M12.9 7.7A7.4 7.4 0 0 1 17.3 19.8" });
    if (size && size <= 16) arc.setAttribute("stroke-width", "2");
    svg.append(mask, g, arc, this.el("circle", { cx: 9.6, cy: 7.9, r: 1.25, fill: "currentColor", stroke: "none" }));
    return svg;
  },

  /**
   * Largest title size (in % of the cover's width) whose greedy wrap fits in two
   * lines of the safe area. Display fonts average about 0.56 em per character.
   */
  titleSize(title, width = 80) {
    const words = String(title || "").split(/\s+/).filter(Boolean);
    for (const size of [17, 15, 13, 11.5, 10, 8.5, 7.5]) {
      const perLine = Math.floor(width / (size * 0.58));
      let lines = 1;
      let len = 0;
      let ok = true;
      for (const w of words) {
        if (w.length > perLine) {
          ok = false;
          break;
        }
        if (len && len + 1 + w.length > perLine) {
          lines++;
          len = w.length;
        } else len += (len ? 1 : 0) + w.length;
      }
      if (ok && lines <= 2) return size;
    }
    return 7;
  },

  /** Dominant colors of artist photos, by artist id (this page load). */
  tints: new Map(),

  /**
   * The dominant color of an artist's photo, "rgb(r, g, b)", or null. Read on a
   * small canvas from Deezer's image (its CDN allows deezer.com to read it); a
   * photo that cannot be read (tainted, failed) gives null: the neutral surface.
   * Colorful pixels count more than greys, so a portrait on white gives its color.
   */
  tint(id) {
    id = String(id || "");
    if (!id) return Promise.resolve(null);
    if (!this.tints.has(id))
      this.tints.set(
        id,
        new Promise((resolve) => {
          const img = new Image();
          img.crossOrigin = "anonymous";
          img.decoding = "async";
          const done = (v) => resolve(v);
          img.onerror = () => done(null);
          img.onload = () => {
            try {
              const c = document.createElement("canvas");
              c.width = c.height = 16;
              const ctx = c.getContext("2d", { willReadFrequently: true });
              ctx.drawImage(img, 0, 0, 16, 16);
              const px = ctx.getImageData(0, 0, 16, 16).data;
              let r = 0, g = 0, b = 0, w = 0;
              for (let i = 0; i < px.length; i += 4) {
                const max = Math.max(px[i], px[i + 1], px[i + 2]);
                const min = Math.min(px[i], px[i + 1], px[i + 2]);
                const weight = 0.08 + (max ? (max - min) / max : 0) * (max > 24 ? 1 : 0.2);
                r += px[i] * weight;
                g += px[i + 1] * weight;
                b += px[i + 2] * weight;
                w += weight;
              }
              done(w ? `rgb(${Math.round(r / w)}, ${Math.round(g / w)}, ${Math.round(b / w)})` : null);
            } catch {
              done(null); // tainted canvas: no color, the neutral surface stays
            }
          };
          img.src = `https://api.deezer.com/artist/${id}/image?size=small`;
        })
      );
    return this.tints.get(id);
  },

  /** An artist's photo for a cover (Deezer's big size for the lead), or initials on a token disc. */
  photo(a, lead) {
    const initial = BD.h("span", { class: "bd-cover-initial" }, (a.name || "?").trim().slice(0, 1).toUpperCase());
    const src = a.id ? `https://api.deezer.com/artist/${a.id}/image?size=${lead ? "big" : "medium"}` : a.picture;
    if (!src) return initial;
    const img = BD.h("img", { src, alt: "", loading: "lazy", decoding: "async", class: "bd-cover-avatar" });
    img.addEventListener("error", () => img.replaceWith(initial));
    return img;
  },

  cover({ kind = "foryou", mood = "", title = "", eyebrow = "", seed = "", avatars = [], titleSize = 0 } = {}) {
    const photos = avatars.length > 0;
    const iconName = photos ? "" : this.iconFor(kind, mood);
    const { list, accent, dot } = this.arcs(kind, mood, seed || title, Boolean(iconName), photos);
    const svg = this.el("svg", { viewBox: "0 0 100 100", preserveAspectRatio: "xMidYMid slice", class: "bd-cover-art", "aria-hidden": "true" });
    svg.append(this.el("rect", { width: 100, height: 100, class: "bd-cover-bg" }));
    list.forEach((c, i) => svg.append(this.el("circle", { cx: c.cx.toFixed(1), cy: c.cy.toFixed(1), r: c.r.toFixed(1), class: i === accent ? "bd-cover-arc bd-cover-accent" : "bd-cover-arc" })));
    if (dot) svg.append(this.el("circle", { cx: dot.cx.toFixed(1), cy: dot.cy.toFixed(1), r: dot.r, class: "bd-cover-dot bd-cover-accent" }));
    // A row passes one size for all its tiles (long words break); alone, the largest that fits.
    // With photos above, a smaller title keeps them clear.
    const size = titleSize || Math.min(this.titleSize(title), photos ? 13 : 17);
    const text = titleSize ? this.hyphenate(title, size) : title;
    // Top left: the cover's icon in the accent (its one accent element), else the mark.
    // With an icon, the mark moves, small and quiet, before the eyebrow.
    const corner = iconName
      ? BD.h("span", { class: "bd-cover-icon" }, this.icon(iconName, { size: 0, className: "bd-cover-accent" }))
      : BD.h("span", { class: "bd-cover-mark" }, this.mark({ size: 0 }));
    const face = BD.h(
      "span",
      { class: "bd-cover-face" },
      corner,
      BD.h(
        "span",
        { class: "bd-cover-text" },
        eyebrow ? BD.h("span", { class: "bd-cover-eyebrow" }, iconName ? BD.h("span", { class: "bd-cover-eyemark" }, this.mark({ size: 0 })) : null, eyebrow) : null,
        BD.h("span", { class: "bd-cover-title", style: `--bd-cover-title: ${size}cqw` }, text)
      )
    );
    // The artists' photos, large and top right (lead in front), each cut out by a ring of the surface.
    const cluster = photos
      ? BD.h(
          "span",
          { class: "bd-cover-photos", "aria-hidden": "true" },
          avatars
            .slice(0, 3)
            .map((a, i) => BD.h("span", { class: `bd-cover-photo bd-cover-photo-${i + 1}` }, this.photo(a, i === 0)))
            .reverse() // the lead last, so it sits in front
        )
      : null;
    const el = BD.h("span", { class: "bd-cover", "data-kind": kind, "data-mood": mood || null, "data-icon": iconName || null, "data-photos": photos ? String(Math.min(3, avatars.length)) : null }, svg, cluster, face);
    // Each daily mix its own color: the lead artist's photo, with the album header's ambient recipe.
    if (photos && avatars[0]?.id)
      this.tint(avatars[0].id).then((rgb) => {
        if (!rgb) return;
        el.style.setProperty("--bd-cover-tint", rgb);
        el.setAttribute("data-tint", "");
      });
    return el;
  }
};

BD.mixMark = (opts) => BD.mixArt.mark(opts);
BD.mixCover = (opts) => BD.mixArt.cover(opts);
