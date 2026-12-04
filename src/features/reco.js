/*
 * Recommendations, client side only (localStorage, nothing sent to Deezer).
 * For now: "Don't recommend" — cards and track rows whose text matches an
 * entry of bd:reco:blocklist (artist, genre or mood) are hidden everywhere.
 * The other ideas of the Settings artboard are listed as "Soon".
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

/** Console API: __betterDeezer.reco (debugging, and the "Done when" checks of docs/reco-implementation.md). */
BD.recoApi = {
  /** The last `n` log records (all with n = 0), printed as a table. */
  async log(n = 20) {
    const all = await BD.recoLog.all();
    const rows = n ? all.slice(-n) : all;
    console.table(rows.map(({ f, ...r }) => ({ ...r, startedAt: new Date(r.startedAt).toLocaleString() })));
    return rows;
  },
  /** Network counters since the last reset. */
  stats: () => JSON.parse(JSON.stringify(BD.net.stats)),
  player: () => BD.dz.state(),
  seed: () => BD.recoLog.seed()
};
BD.recoApi.play = (ids, index) => BD.dz.play(ids, index);
BD.recoApi.queue = (ids) => BD.dz.queue(ids);
