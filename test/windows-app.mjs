// The Windows app, for real (windows-latest in the CI): an Electron app stands in for
// Deezer (Deezer.exe, resources/app.asar with build/main.js, deezer.com served from
// test/fixture.html), and the scripts of desktop/ are installed into it.
//
//   1. the hook of an older version is replaced, and Deezer's own file is kept as backup
//   2. a click on Update installs the latest GitHub release and reloads the page
//   3. an update that closes Deezer (new hook) still finishes
//   4. a failed update is reported to the page, and logged
//   5. uninstalling gives Deezer's file back
//   6. install.ps1 alone, as "irm | iex" gets it, installs the latest GitHub release
//
//   npm run build && npm i --no-save electron@33 @electron/asar@3 playwright@1.48.2 && node test/windows-app.mjs
//
// It installs into the real %LOCALAPPDATA%\BetterDeezer: only run it on a machine without Better Deezer.
import { createRequire } from "node:module";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync, mkdirSync, mkdtempSync, cpSync, renameSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const installed = join(process.env.LOCALAPPDATA || "", "BetterDeezer");
if (process.platform !== "win32" || existsSync(installed)) {
  console.error("Windows only, and only where Better Deezer is not installed.");
  process.exit(2);
}
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

let failed = 0;
const check = (name, ok, detail = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail && !ok ? `  (${detail})` : ""}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 60000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(500)) {
    const value = await Promise.resolve().then(fn).catch(() => null);
    if (value) return value;
  }
  return null;
};
const ps = (file, ...args) => {
  const r = spawnSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", file, ...args], { encoding: "utf8", timeout: 180000 });
  if (r.status !== 0) console.log(r.stdout, r.stderr);
  return r;
};

// In processes of their own: @electron/asar keeps the archive open, which Windows turns into a lock.
const asar = (...args) => {
  const r = spawnSync(process.execPath, ["-e", args[0], ...args.slice(1)], { cwd: root, encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stderr);
  return r.stdout;
};
const pack = (from, to) => asar('require("@electron/asar").createPackage(process.argv[1], process.argv[2])', from, to);
const mainOf = (file) => asar('process.stdout.write(require("@electron/asar").extractFile(process.argv[1], "build\\\\main.js"))', file);

// ---------- The stand-in for Deezer ----------
const work = mkdtempSync(join(tmpdir(), "bd-app-"));
const app = join(work, "Deezer");
cpSync(join(dirname(require.resolve("electron/package.json")), "dist"), app, { recursive: true });
renameSync(join(app, "electron.exe"), join(app, "Deezer.exe"));
rmSync(join(app, "resources/default_app.asar"), { force: true });
const source = join(work, "source");
mkdirSync(join(source, "build"), { recursive: true });
writeFileSync(join(source, "package.json"), JSON.stringify({ name: "deezer-stand-in", version: "1.0.0", main: "build/main.js" }));
cpSync(join(root, "test/fixture.html"), join(source, "build/fixture.html"));
const main = `const { app, BrowserWindow, protocol, net } = require("electron");
const fs = require("fs"), path = require("path");
app.commandLine.appendSwitch("remote-debugging-port", "9333");
app.setPath("userData", ${JSON.stringify(join(work, "profile"))});
app.whenReady().then(() => {
  const html = fs.readFileSync(path.join(__dirname, "fixture.html"));
  protocol.handle("https", (req) => new URL(req.url).hostname === "www.deezer.com"
    ? new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } })
    : net.fetch(req, { bypassCustomProtocolHandlers: true }));
  new BrowserWindow({ width: 1300, height: 850 }).loadURL("https://www.deezer.com/fr/");
});
app.on("window-all-closed", () => app.quit());
`;
writeFileSync(join(source, "build/main.js"), main);
const archive = join(app, "resources/app.asar");
pack(source, archive);
const mainNow = () => mainOf(archive);

const exe = join(app, "Deezer.exe");
const start = () => spawn(exe, [], { detached: true, stdio: "ignore" }).unref();
const running = () => /Deezer\.exe/i.test(spawnSync("tasklist", ["/FI", "IMAGENAME eq Deezer.exe"], { encoding: "utf8" }).stdout);
const kill = async () => {
  spawnSync("taskkill", ["/F", "/T", "/IM", "Deezer.exe"]);
  await sleep(1500);
};
/** Run a function in the app's page (null while it is not there). */
const inPage = async (fn, arg) => {
  const browser = await chromium.connectOverCDP("http://127.0.0.1:9333", { timeout: 5000 });
  try {
    return await browser.contexts()[0].pages()[0].evaluate(fn, arg);
  } finally {
    await browser.close();
  }
};
const version = () => inPage(() => window.__betterDeezer?.version);
/** Have a newer version known to the page, then click the card's Update button. */
const clickUpdate = async () => {
  await inPage(async () => {
    localStorage.setItem("bd:welcome", "true");
    localStorage.setItem("bd:updates:last", JSON.stringify({ at: Date.now(), version: "99.0.0" }));
    localStorage.removeItem("bd:updates:later");
    setTimeout(() => location.reload()); // the card comes 5 s after a load
  });
  const clicked = await until(() =>
    inPage(() => {
      const button = document.querySelector("#bd-update .bd-btn:not(.bd-btn-ghost)");
      if (!button || !/Update|Mettre/.test(button.textContent)) return false;
      button.click();
      return true;
    })
  );
  check("the card has an Update button, clicked", clicked);
};

// ---------- 1. Install, over the hook of an older version ----------
const release = join(work, "release");
mkdirSync(release);
for (const f of ["setup.ps1", "patch.ps1", "uninstall.ps1", "cli.ps1", "ui.ps1", "install.ps1"]) cpSync(join(root, "desktop", f), join(release, f));
// Version 0.0.1, so that any published release is newer.
const current = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;
const payload = readFileSync(join(root, "dist/better-deezer.user.js"), "utf8").replaceAll(current, "0.0.1");
writeFileSync(join(release, "better-deezer.user.js"), payload);

const oldHook = `\n;(function(){/*better-deezer-hook*/try{var old=1}catch(x){}})();/*/better-deezer-hook*/`;
writeFileSync(join(source, "build/main.js"), main + oldHook);
cpSync(archive, `${archive}.bd-backup`);
pack(source, archive);

const setup = ps(join(release, "setup.ps1"), "-DeezerPath", exe, "-NoLaunch");
check("setup.ps1 succeeds", setup.status === 0);
if (setup.status !== 0) process.exit(1);
check("the older hook is replaced, not doubled", !mainNow().includes("var old=1") && mainNow().split("/*/better-deezer-hook*/").length === 2 && mainNow().startsWith(main));
check("the backup is still Deezer's own file", !mainOf(`${archive}.bd-backup`).includes("better-deezer-hook"));
const patched = readFileSync(archive);
const again = ps(join(installed, "patch.ps1"), "-DeezerPath", exe);
check("patching again changes nothing", again.status === 0 && readFileSync(archive).equals(patched));

// ---------- 2. Update from the app ----------
const cli = readFileSync(join(installed, "cli.ps1"), "utf8");
start();
const first = await until(version);
check("the installed skin runs in the app", first === "0.0.1", first);
if (!first) process.exit(1);
await clickUpdate();
const updated = await until(async () => {
  const v = await version();
  return v && v !== "0.0.1" ? v : null;
}, 180000);
check(`the page runs the published release (${updated})`, /^\d+\.\d+\.\d+$/.test(updated || ""), "see patch.log below");
if (!updated && existsSync(join(installed, "patch.log"))) console.log(readFileSync(join(installed, "patch.log"), "utf8"));

// ---------- 3 and 4. Updates that close Deezer, or fail ----------
// Same path, with the download replaced: only the installed "update" command changes.
const withUpdate = (body) => {
  writeFileSync(join(installed, "cli.ps1"), cli.replace(/function Invoke-BdUpdate \{\r?\n/, (m) => `${m}  ${body}\n`));
  writeFileSync(join(installed, "better-deezer.user.js"), payload);
};
await kill();
const proof = join(work, "finished.txt");
withUpdate(`Get-Process -Name Deezer | Stop-Process -Force; Start-Sleep -Seconds 4; Set-Content '${proof}' 'yes'; return 0`);
start();
await until(version);
await clickUpdate();
check("an update that closes Deezer still finishes", await until(() => existsSync(proof), 60000));
check("Deezer was closed", !running());

withUpdate("throw 'test failure'");
start();
await until(version);
await clickUpdate();
check("a failed update shows the command", await until(() => inPage(() => document.querySelector("#bd-update code")?.textContent === "better-deezer update")));
check("and is logged", /update from Deezer failed: test failure/.test(readFileSync(join(installed, "patch.log"), "utf8")));
await kill();

// ---------- 5. Uninstall ----------
cpSync(join(release, "patch.ps1"), join(installed, "patch.ps1"));
ps(join(installed, "patch.ps1"), "-Remove", "-DeezerPath", exe);
check("removing the hook gives Deezer's main.js back", mainNow() === main);
ps(join(release, "uninstall.ps1"), "-Quiet");

// ---------- 6. install.ps1 alone ----------
const alone = join(work, "alone");
mkdirSync(alone);
cpSync(join(root, "desktop/install.ps1"), join(alone, "install.ps1"));
process.env.BD_DEEZER_PATH = exe;
const bootstrap = ps(join(alone, "install.ps1"));
const done = existsSync(join(installed, "cli.ps1")) && existsSync(join(installed, "better-deezer.user.js"));
check("install.ps1 alone installs the published release", done);
if (!done) console.log(bootstrap.stdout, bootstrap.stderr);
check("and patches Deezer", mainNow().includes("better-deezer-hook"));
await kill();
ps(join(release, "uninstall.ps1"), "-Quiet");

console.log(failed ? `\n${failed} failed` : "\nAll Windows app checks passed");
process.exit(failed ? 1 : 0);
