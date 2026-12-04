/*
 * Listening log, the base of the recommendation engine (docs/recommandation.md § 4.1).
 * Samples Deezer's player once a second (core/42-player.js) and writes one
 * record per played track to IndexedDB (store "log"), on this device only:
 *
 *   { trackId, artistId, artist, title, albumId, duration, listened, endReason,
 *     startedAt, hour, weekday, source, ctx, liked, fav, explicit, rank, isrc, f? }
 *
 *   listened   seconds actually played (wall clock while playing, seeks don't count)
 *   endReason  "complete" (80 % or more heard), "skip" (next track before 80 %),
 *              "stop" (something else started, page closed), "seed-like" (favorites
 *              imported on the first run)
 *   source     "bd-mix:<generator>" when the track came from a Better Deezer mix,
 *              else Deezer's context type ("album_page", "playlist_page"...)
 *   liked      the heart was clicked during the track; fav: it was already liked
 *   f          ranking features, for tracks from our mixes (online learning)
 *
 * At most 50 000 records; the oldest are dropped.
 */
BD.recoLog = {
  CAP: 50000,
  cur: null,
  added: 0,
  memory: [], // fallback when IndexedDB is unavailable (this page load only)

  /** All records, oldest first. */
  async all() {
    try {
      return await BD.idb.getAll("log");
    } catch {
      return this.memory.slice();
    }
  },

  async write(rec) {
    BD.emit("reco:record", rec);
    try {
      await BD.idb.add("log", rec);
      if (++this.added % 200 === 1) {
        const n = await BD.idb.count("log");
        if (n > this.CAP) await BD.idb.dropOldest("log", n - this.CAP);
      }
    } catch {
      this.memory.push(rec);
      if (this.memory.length > 2000) this.memory.shift();
    }
  },

  /** Deezer context type -> a short source family, for the dashboard. */
  family(ctx) {
    const t = String(ctx || "");
    if (t.startsWith("bd-mix")) return "bd-mix";
    if (/flow|user_radio|radio/i.test(t)) return "flow";
    if (/playlist/i.test(t)) return "playlist";
    if (/album/i.test(t)) return "album";
    if (/artist/i.test(t)) return "artist";
    if (/search/i.test(t)) return "search";
    if (/collection|loved|favorite|profile_tracks/i.test(t)) return "favorites";
    return t ? "other" : "unknown";
  },

  likeState() {
    const testid = BD.anchors.likeButton()?.getAttribute("data-testid") || "";
    return testid.endsWith("_on") ? "on" : testid.endsWith("_off") ? "off" : "";
  },

  start(state, now) {
    const s = state.song;
    this.cur = {
      song: s,
      startedAt: now,
      lastTick: now,
      lastPos: state.position,
      maxPos: state.position,
      listened: 0,
      index: state.index,
      count: state.count,
      ctx: state.context?.type || "",
      ctxId: state.context?.id || "",
      likeAtStart: null,
      liked: false
    };
  },

  /** Close the current play: complete, skip or stop. */
  finish(reason) {
    const c = this.cur;
    this.cur = null;
    if (!c || !c.song) return null;
    const duration = c.song.duration || 0;
    const heard = Math.max(c.listened, c.maxPos);
    const complete = duration > 0 && heard >= duration * 0.8;
    const mix = BD.recoMix?.sourceOf?.(c.song.id);
    const d = new Date(c.startedAt);
    const rec = {
      trackId: c.song.id,
      artistId: c.song.artistId,
      artist: c.song.artist,
      title: c.song.title,
      albumId: c.song.albumId,
      duration,
      listened: Math.round(c.listened),
      endReason: complete ? "complete" : reason,
      startedAt: c.startedAt,
      hour: d.getHours(),
      weekday: d.getDay(),
      source: mix ? `bd-mix:${mix.generator}` : c.ctx,
      ctx: c.ctx,
      liked: c.liked,
      fav: c.likeAtStart === "on",
      explicit: Boolean(c.song.explicit),
      rank: c.song.rank || 0,
      isrc: c.song.isrc || ""
    };
    if (mix?.f) rec.f = mix.f;
    this.write(rec);
    return rec;
  },

  /** One sample of the player. */
  async tick() {
    const state = await BD.dz.state();
    const now = Date.now();
    const c = this.cur;
    if (!state || !state.song) return;
    const same = c && c.song.id === state.song.id && state.index === c.index;
    // Same track restarted from the top after (nearly) finishing it: a new play.
    const replay = same && c.maxPos >= (c.song.duration || 1) * 0.8 && state.position < 5 && c.lastPos > state.position + 10;
    if (!c || !same || replay) {
      if (c) {
        // Next track of the same list (or the queue moved on): the user skipped it.
        // Anything else (a new album, our own mix, previous): stopped, no judgement.
        const sameList = state.context?.type === c.ctx && state.context?.id === c.ctxId && state.count >= c.count;
        const advanced = sameList && state.index === c.index + 1;
        this.finish(replay || advanced ? "skip" : "stop");
      }
      this.start(state, now);
      return;
    }
    if (state.playing) c.listened += Math.min(2, (now - c.lastTick) / 1000);
    c.lastTick = now;
    c.lastPos = state.position;
    // Seeking forward does not count as listening: only small steps raise maxPos.
    if (state.position <= c.maxPos + 3) c.maxPos = Math.max(c.maxPos, state.position);
    const like = this.likeState();
    if (like && c.likeAtStart === null && now - c.startedAt > 1500) c.likeAtStart = like;
    else if (like && c.likeAtStart !== null) c.liked = like === "on" && c.likeAtStart === "off";
  },

  // ---------- first run: seed with the user's favorites ----------
  /**
   * gw-light.php is the API Deezer's own page calls, same origin, with the
   * user's session. Read-only, enforced: only the methods below, anything else
   * throws before a request is made.
   *   deezer.getUserData     user id (0 when logged out) and the page's api_token
   *   favorite_song.getList  the favorite tracks (first-run seed)
   *   song.getSearchTrackMix Deezer's "Mix inspired by this track" (a Deezer-side G4)
   * The api_token (checkForm) is kept in memory only, at most 4 minutes like the
   * lyrics token: never stored, never logged, never sent anywhere but Deezer.
   */
  GW_READ_ONLY: new Set(["deezer.getUserData", "favorite_song.getList", "song.getSearchTrackMix"]),

  async gw(method, params = {}, token = "") {
    if (!this.GW_READ_ONLY.has(method)) throw new Error(`gw-light method not allowed: ${method}`);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    try {
      const url = `/ajax/gw-light.php?method=${encodeURIComponent(method)}&input=3&api_version=1.0&api_token=${encodeURIComponent(token)}`;
      const res = await fetch(url, { method: "POST", credentials: "include", body: JSON.stringify(params), signal: ctrl.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = await res.json();
      const err = body?.error;
      if (err && (Array.isArray(err) ? err.length : Object.keys(err).length)) throw new Error(`gw ${method}: ${JSON.stringify(err).slice(0, 80)}`);
      return body?.results;
    } finally {
      clearTimeout(timer);
    }
  },

  /** { id, token } of the session (id "0" when logged out), cached in memory for 4 minutes. */
  async session() {
    if (this.sess && Date.now() - this.sess.at < 240000) return this.sess;
    const r = await this.gw("deezer.getUserData").catch(() => null);
    if (!r) return null;
    this.sess = { id: String(r.USER?.USER_ID || "0"), token: String(r.checkForm || ""), at: Date.now() };
    return this.sess;
  },

  /** { id, token } of the logged-in user, or null when logged out. */
  async user() {
    const s = await this.session();
    return s && s.id !== "0" ? s : null;
  },

  seedRecord: (t) => ({
    trackId: String(t.id),
    artistId: String(t.artistId),
    artist: t.artist,
    title: t.title,
    albumId: String(t.albumId || ""),
    duration: Number(t.duration) || 0,
    listened: 0,
    endReason: "seed-like",
    startedAt: t.at || Date.now(),
    hour: new Date(t.at || Date.now()).getHours(),
    weekday: new Date(t.at || Date.now()).getDay(),
    source: "seed",
    ctx: "seed",
    liked: true,
    fav: true,
    explicit: Boolean(t.explicit),
    rank: Number(t.rank) || 0,
    isrc: ""
  }),

  /**
   * The user's favorite tracks: the public API first (works when the profile is
   * public), then the same read-only call Deezer's own Favorites page makes.
   */
  async favorites(user) {
    try {
      const pub = await BD.net.json(`https://api.deezer.com/user/${user.id}/tracks?limit=200`, { ttl: BD.net.DAY });
      if (pub?.data?.length)
        return pub.data.map((t) => ({ id: t.id, title: t.title, artistId: t.artist?.id, artist: t.artist?.name, albumId: t.album?.id, duration: t.duration, explicit: t.explicit_lyrics, rank: t.rank, at: t.time_add ? t.time_add * 1000 : 0 }));
    } catch (err) {
      BD.log("public favorites unavailable:", err.message);
    }
    const r = await this.gw("favorite_song.getList", { user_id: user.id, start: 0, nb: 200 }, user.token);
    return (r?.data || []).map((s) => ({ id: s.SNG_ID, title: s.SNG_TITLE, artistId: s.ART_ID, artist: s.ART_NAME, albumId: s.ALB_ID, duration: s.DURATION, explicit: String(s.EXPLICIT_LYRICS) === "1", rank: s.RANK_SNG, at: s.DATE_ADD ? Number(s.DATE_ADD) * 1000 : 0 }));
  },

  /** Once per device (and again after "Erase"), when logged in. */
  async seed() {
    try {
      if (await BD.idb.get("kv", "seeded")) return "done";
    } catch {
      return "no-storage";
    }
    const user = await this.user();
    if (!user) return "logged-out";
    let tracks = [];
    try {
      tracks = (await this.favorites(user)).filter((t) => t.id && t.artistId);
    } catch (err) {
      BD.log("favorites unavailable:", err.message);
      return "failed";
    }
    if (tracks.length) await BD.idb.addMany("log", tracks.map((t) => this.seedRecord(t)));
    await BD.idb.put("kv", { at: Date.now(), count: tracks.length }, "seeded");
    BD.emit("reco:seeded", tracks.length);
    return tracks.length;
  }
};

BD.feature({
  id: "reco-log",
  live: true,
  label: ["Journal d'écoute (pour les recommandations)", "Listening log (for recommendations)"],
  description: [
    "Retient ce que vous écoutez, passez ou aimez, sur cet appareil uniquement. Les mix Better Deezer s'en servent.",
    "Remembers what you play, skip or like, on this device only. Better Deezer mixes use it."
  ],

  setup() {
    const log = BD.recoLog;
    this.timer = setInterval(() => log.tick().catch((err) => BD.log("log tick:", err)), 1000);
    this.onHide = () => log.finish("stop");
    addEventListener("pagehide", this.onHide);
    setTimeout(() => log.seed().catch((err) => BD.log("seed:", err)), 5000);
  },

  teardown() {
    clearInterval(this.timer);
    removeEventListener("pagehide", this.onHide);
    BD.recoLog.finish("stop");
  }
});
