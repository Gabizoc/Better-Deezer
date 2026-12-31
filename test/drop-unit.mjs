// Scheduled drop (src/features/drop.js): how tracks are cut, the clock and the
// lyrics guess in Node, then a whole run against a player that behaves like Deezer's
// (0.27 s position steps, slow starts, seeks on duration - 1).
//   node test/drop-unit.mjs        (part of npm test / npm run check)
import { readFileSync } from "node:fs";

let failed = 0;
const check = (name, ok, detail = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? `  (${detail})` : ""}`);
};
const load = () => {
  const store = { "drop:intro": true };
  const BD = { defaultOff: new Set(), feature: (f) => (BD.f = f), features: [], q: () => null, mark() {}, t: (fr, en) => en, log() {}, warn: (...a) => console.log(...a), locale: () => "en-GB", settings: { get: (k, d) => store[k] ?? d, set: (k, v) => (store[k] = v) }, recoLog: {} };
  const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
  const page = { dzPlayer: null };
  new Function("BD", "window", "localStorage", "document", read("src/core/42-player.js") + read("src/features/drop.js") + read("src/features/drop-count.js"))(BD, page, { getItem: () => null }, { getElementById: () => null, addEventListener() {}, removeEventListener() {} });
  return { BD, page, f: BD.f };
};
const { f, BD: B } = load();
const sum = (a) => a.reduce((x, y) => x + y, 0);
const near = (a, b, e = 1e-6) => Math.abs(a - b) <= e;

// ---------- cuts ----------
const p1 = f.plan(210, [200, 200, 180]);
check("cuts fill the gap exactly, with as few tracks as possible", p1.length === 2 && near(sum(p1), 210), p1.join(" "));
check("no track under the minimum when it can be avoided", p1.every((d) => d >= 45));
check("a gap the playing track covers uses it alone", f.plan(60, [120, 200]).length === 1);
check("an almost finished track is not cut", near(f.plan(150, [10, 200, 200])[0], 10));
check("an impossible gap still adds up", near(sum(f.plan(20, [5, 200])), 20));
check("a queue that is too short is left alone", f.plan(500, [100, 100]) === null);

// ---------- clock ----------
const evening = new Date(2026, 11, 31, 20, 0, 0).getTime();
check("00:00 is the next midnight", new Date(f.nextAt("00:00", evening)).getTime() === new Date(2027, 0, 1).getTime());
check("seconds count, same day", f.nextAt("21:30:15", evening) === new Date(2026, 11, 31, 21, 30, 15).getTime());
check("an empty time is refused", f.nextAt("", evening) === null);
check("tenths never show 60", f.clock(59.97, true) === "1:00.0" && f.clock(83.4, true) === "1:23.4", f.clock(59.97, true));

check("a drop can be typed in several ways", f.parseClock("1:14,2") === 74.2 && f.parseClock("74.2") === 74.2 && f.parseClock("abc") === null);

// ---------- guess ----------
const L = (time, text, end) => ({ time, text, end });
check("the drop is where the voice stops for long", f.guess([L(10, "a", 14), L(40, "b", 44), L(80, "c", 84)], 200) === 44);
check("else the first chorus", f.guess([L(10, "x", 20), L(21, "y", 30), L(40, "Oh", 45), L(46, "yeah!", 50), L(55, "z", 62), L(70, "oh", 75), L(76, "Yeah", 80)], 200) === 40);
check("no guess without a clue", f.guess([L(10, "a", 15), L(20, "b", 25)], 200) === null);

// ---------- countdown on screen ----------
const C = B.dropCount;
const ny = new Date(2027, 0, 1).getTime();
check("New Year's midnight wishes a happy new year", C.finale(ny, true).kicker === "Happy New Year" && C.finale(ny, false).main === "2027" && C.finale(ny, false).newYear === 2027);
check("any other time has a neutral finale", C.finale(evening, true).main === "Drop!" && C.finale(evening, false).main === "It's time!" && C.finale(evening, false).newYear === 0);
check("corner clock keeps fixed digit widths", C.clock(59) === "00:59" && C.clock(3605) === "1:00:05" && C.clock(0) === "00:00");
check("stages", [61, 60, 16, 15, 10, 0.2, 0, -13, -14].map((s) => C.stage(ny, ny - s * 1000)).map((x) => x.name + x.left).join() === "far61,open60,open16,last15,last10,last1,finale0,finale0,idle0");

// ---------- whole runs ----------
async function play({ drop, inMs, queue, target = "9", position = 0, saveVolume = 0.6, then }) {
  const { BD, page, f } = load();
  const len = { 9: 60 };
  const song = (id) => ({ SNG_ID: String(id), SNG_TITLE: `T${id}`, DURATION: len[id] || queue[id] });
  const P = { list: Object.keys(queue).map(song), i: 0, vol: saveVolume, started: Date.now() - position * 1000, on: true, log: [] };
  const real = () => Math.max(0, (Date.now() - P.started) / 1000);
  const dur = () => Number(P.list[P.i].DURATION);
  const go = (i, delay) => ((P.i = i), (P.started = Date.now() + delay), P.log.push([P.list[i].SNG_ID, Date.now()]));
  const seen = setInterval(() => real() >= dur() && P.i + 1 < P.list.length && go(P.i + 1, 0), 20);
  page.dzPlayer = {
    getTrackList: () => P.list, getIndexSong: () => P.i, getCurrentSong: () => P.list[P.i], getContext: () => ({ ID: P.list[0].SNG_ID, TYPE: "track_page" }),
    getPosition: () => Math.floor(real() / 0.27) * 0.27, getDuration: dur, isPlaying: () => P.on, getVolume: () => P.vol, isMuted: () => false, getNbSongs: () => P.list.length,
    play: (o) => setTimeout(() => (o.addQueue ? P.list.splice(P.i + 1, 0, ...o.id.map(song)) : ((P.list = o.id.map(song)), go(0, 300))), 150),
    control: { nextSong: () => go(P.i + 1, 240), setVolume: (v) => (P.vol = v), seek: (r) => (P.started = Date.now() + 180 - r * (dur() - 1) * 1000) }
  };
  Object.assign(f, { QUEUE_AT: 3, FADE: 800, MIN_PLAY: 1 });
  Object.assign(BD.dropCount, { tick() {}, clear() {} });
  f.setup();
  f.target = { id: target, title: "T", artist: "A", duration: 60, drop };
  f.nextAt = () => at;
  let at = Date.now() + inMs;
  f.arm();
  if (then) await then({ f, P, setAt: (ms) => ((at = Date.now() + ms), f.changed()) });
  await new Promise((r) => setTimeout(r, at - Date.now()));
  const r = { pos: real(), id: P.list[P.i].SNG_ID, ids: P.log.map((x) => x[0]).join(), vol: P.vol, cutUntil: BD.recoLog.cutUntil };
  await new Promise((r) => setTimeout(r, 1500));
  f.teardown();
  clearInterval(seen);
  return { ...r, idle: f.phase === "idle" };
}
const runs = await Promise.all([
  play({ drop: 5, inMs: 14000, queue: { 1: 6, 2: 6, 3: 30 } }),
  play({ drop: 30, inMs: 7000, queue: { 1: 100, 2: 100 } }),
  play({ drop: 4, inMs: 30000, queue: { 1: 100, 2: 100 }, then: async ({ setAt }) => (await new Promise((r) => setTimeout(r, 1000)), setAt(11000)) }),
  play({ drop: 20, inMs: 8000, queue: { 9: 60 }, position: 40 })
]);
const names = ["after cut tracks", "too late to start at the top: joins in the middle", "time changed while scheduled", "target already playing"];
runs.forEach((r, i) => {
  const drop = [5, 30, 4, 20][i];
  check(`drop on time, ${names[i]}`, r.id === "9" && near(r.pos, drop, 0.13), `${Math.round((r.pos - drop) * 1000)} ms, tracks ${r.ids}`);
  check("  volume back, schedule over", r.vol === 0.6 && r.idle);
});
check("the tracks before it were played in order", runs[0].ids === "2,9", runs[0].ids);
check("cuts are not logged as skips", runs[0].cutUntil > 0);

console.log(failed ? `\n${failed} failed` : "\nall ok");
process.exit(failed ? 1 : 0);
