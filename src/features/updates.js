/*
 * New versions: a card says when a release is out, with the button that fits
 * how Better Deezer was installed (BD.updates.channel()):
 *
 *   app         Windows app: the hook of desktop/patch.ps1 runs "better-deezer update"
 *   command     Windows app whose hook cannot do it: the command to copy
 *   userscript  opens the new better-deezer.user.js, the manager offers to install it
 *   unpacked    extension loaded by hand: opens the release page
 *   store       extension from the Chrome Web Store: Chrome updates it, so nothing here
 *
 * One request to GitHub's public API per day at most (docs/privacy.md). Settings ›
 * About turns it off (feature "updates") or checks right away.
 */
BD.updates = {
  REPO: "https://github.com/Gabizoc/Better-Deezer",
  API: "https://api.github.com/repos/Gabizoc/Better-Deezer/releases/latest",
  COMMAND: "better-deezer update",
  DAY: 86400000,
  INSTALL_TIMEOUT: 5 * 60000,

  channel() {
    if (BD.target === "extension") return globalThis.chrome?.runtime?.getManifest?.().update_url ? "store" : "unpacked";
    if (typeof window.__betterDeezerHost?.update === "function") return "app";
    if (typeof GM_info !== "undefined") return "userscript";
    return /Electron|deezer-desktop/i.test(navigator.userAgent) || BD.routePrefix() ? "command" : "userscript";
  },

  /** Is version a ("1.10.0") newer than b? */
  newer(a, b) {
    const [x, y] = [a, b].map((v) => String(v).split(".").map(Number));
    for (let i = 0; i < Math.max(x.length, y.length); i++) {
      if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
    }
    return false;
  },

  /** The newer version found by the last check, or null. */
  available() {
    const { version } = BD.settings.get("updates:last", null) || {};
    return /^\d+(\.\d+){1,3}$/.test(version || "") && this.newer(version, BD.version) ? version : null;
  },

  due() {
    const age = Date.now() - (BD.settings.get("updates:last", null)?.at || 0);
    return age < 0 || age >= this.DAY;
  },

  /** Ask GitHub for the latest release. Throws when it cannot be reached. */
  async check() {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 10000);
    try {
      const res = await fetch(this.API, { credentials: "omit", cache: "no-cache", signal: ctrl.signal, headers: { Accept: "application/vnd.github+json" } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const release = await res.json();
      const version = /^v?(\d+(?:\.\d+){1,3})$/.exec(release.tag_name || "")?.[1];
      if (!version) throw new Error("unexpected answer");
      // A release is published before its files are all uploaded: wait for the last one.
      const files = (release.assets || []).map((a) => a.name);
      if (!["SHA256SUMS.txt", "better-deezer.user.js", "better-deezer-windows.zip"].every((f) => files.includes(f))) throw new Error("release still uploading");
      BD.settings.set("updates:last", { at: Date.now(), version });
    } finally {
      clearTimeout(timer);
    }
    return this.available();
  },

  releaseUrl(version) {
    return `${this.REPO}/releases/tag/v${version}`;
  },

  /** Windows app: resolves when the new version is installed, rejects when it could not be. */
  install() {
    return new Promise((resolve, reject) => {
      const done = (e) => {
        clearTimeout(timer);
        window.removeEventListener("better-deezer-update", done);
        e?.detail === 0 ? resolve() : reject(new Error("update failed"));
      };
      const timer = setTimeout(done, this.INSTALL_TIMEOUT);
      window.addEventListener("better-deezer-update", done);
      window.__betterDeezerHost.update();
    });
  }
};

BD.feature({
  id: "updates",
  label: ["Prévenir des nouvelles versions", "Tell me about new versions"],
  description: ["Demande à GitHub, une fois par jour au plus, si une version est sortie. Rien sur vous n'est envoyé.", "Asks GitHub, once a day at most, whether a version is out. Nothing about you is sent."],
  live: true,

  setup() {
    if (BD.updates.channel() === "store") return;
    this.first = setTimeout(() => this.tick(), 5000);
    this.timer = setInterval(() => this.tick(), 3600000); // the app can stay open for days
  },

  teardown() {
    clearTimeout(this.first);
    clearInterval(this.timer);
    document.getElementById("bd-update")?.remove();
  },

  async tick() {
    if (BD.updates.due()) {
      try {
        await BD.updates.check();
      } catch (err) {
        BD.log("update check failed:", err);
      }
    }
    const version = BD.updates.available();
    const later = BD.settings.get("updates:later", null);
    if (!version || !BD.isEnabled(this.id) || document.getElementById("bd-welcome") || document.getElementById("bd-drop-intro")) return;
    if (later?.version === version && Date.now() < later.until) return;
    this.show(version);
  },

  /** "Later": quiet about this version for a week. */
  dismiss(card, version) {
    BD.settings.set("updates:later", { version, until: Date.now() + 7 * BD.updates.DAY });
    card.setAttribute("data-closing", "true");
    setTimeout(() => card.remove(), 180);
  },

  show(version) {
    const old = document.getElementById("bd-update");
    if (old?.dataset.version === version) return;
    old?.remove();

    const text = BD.h("p", { class: "bd-update-text", role: "status" });
    const command = BD.h("div", { class: "bd-update-command", hidden: true });
    const actions = BD.h("div", { class: "bd-welcome-actions" });
    const card = BD.h(
      "aside",
      { id: "bd-update", class: "bd-welcome", role: "dialog", "aria-labelledby": "bd-update-title", "data-version": version },
      BD.h("p", { class: "bd-welcome-kicker" }, "Better Deezer"),
      BD.h("h2", { id: "bd-update-title" }, BD.t("La version {version} est disponible", "Version {version} is available", { version })),
      text,
      command,
      BD.h(
        "p",
        { class: "bd-update-notes" },
        BD.t("Vous avez la {version}.", "You have {version}.", { version: BD.version }),
        " ",
        BD.h("a", { href: BD.updates.releaseUrl(version), target: "_blank", rel: "noopener" }, BD.t("Voir les nouveautés", "See what's new"))
      ),
      actions
    );
    const later = BD.h("button", { type: "button", class: "bd-btn bd-btn-ghost", onclick: () => this.dismiss(card, version) }, BD.t("Plus tard", "Later"));
    const button = (label, onclick) => BD.h("button", { type: "button", class: "bd-btn", onclick }, label);
    const link = (label, href, onclick) => BD.h("a", { class: "bd-btn", href, target: "_blank", rel: "noopener", onclick }, label);

    const showCommand = () => {
      const code = BD.h("code", {}, BD.updates.COMMAND);
      command.replaceChildren(code);
      command.hidden = false;
      const copy = button(BD.t("Copier la commande", "Copy the command"), async () => {
        try {
          await navigator.clipboard.writeText(BD.updates.COMMAND);
          copy.textContent = BD.t("Commande copiée", "Command copied");
        } catch {
          getSelection()?.selectAllChildren(code); // clipboard refused: ready for Ctrl + C
        }
      });
      actions.replaceChildren(later, copy);
    };

    const channel = BD.updates.channel();
    if (channel === "app") {
      text.textContent = BD.t("Deezer se recharge à la fin de l'installation : la musique s'arrête.", "Deezer reloads once it is installed: the music stops.");
      const update = button(BD.t("Mettre à jour", "Update"), async () => {
        update.disabled = later.disabled = true;
        update.textContent = BD.t("Installation…", "Installing…");
        try {
          await BD.updates.install();
          location.reload(); // the hook reads the new file on every load
        } catch {
          later.disabled = false;
          text.textContent = BD.t("La mise à jour n'a pas abouti. Lancez cette commande dans PowerShell :", "The update did not go through. Run this command in PowerShell:");
          showCommand();
        }
      });
      actions.append(later, update);
    } else if (channel === "command") {
      text.textContent = BD.t("Lancez cette commande dans PowerShell :", "Run this command in PowerShell:");
      showCommand();
    } else if (channel === "userscript") {
      text.textContent = BD.t("Acceptez l'installation dans votre gestionnaire de scripts, puis rechargez Deezer.", "Accept the install in your userscript manager, then reload Deezer.");
      actions.append(later, link(BD.t("Mettre à jour", "Update"), `${BD.updates.REPO}/releases/download/v${version}/better-deezer.user.js`));
    } else {
      text.textContent = BD.t("Remplacez le dossier de l'extension par celui du nouveau zip, puis rechargez-la dans chrome://extensions.", "Replace the extension's folder with the one from the new zip, then reload it in chrome://extensions.");
      actions.append(later, link(BD.t("Télécharger", "Download"), `${BD.updates.REPO}/releases/download/v${version}/better-deezer-extension.zip`));
    }
    document.body.appendChild(card);
  },

  /** Rows of Settings › About. */
  settingsSection(ui) {
    if (BD.updates.channel() === "store") {
      return ui.section(BD.t("Mises à jour", "Updates"), BD.h("p", { class: "bd-set-hint" }, BD.t("Votre navigateur met l'extension à jour tout seul.", "Your browser updates the extension by itself.")));
    }
    const hint = () => {
      const version = BD.updates.available();
      if (version) return BD.t("La version {version} est disponible", "Version {version} is available", { version });
      const at = BD.settings.get("updates:last", null)?.at;
      if (!at) return BD.t("Pas encore vérifié.", "Not checked yet.");
      return BD.t("À jour. Vérifié le {date}.", "Up to date. Checked on {date}.", { date: new Date(at).toLocaleString(BD.locale(), { dateStyle: "medium", timeStyle: "short" }) });
    };
    const button = BD.h("button", { type: "button", class: "bd-btn bd-btn-ghost" });
    const row = ui.row(BD.t("Version installée : {version}", "Installed version: {version}", { version: BD.version }), hint(), button);
    const status = BD.q(".bd-set-hint", row);
    status.setAttribute("role", "status");
    const refresh = () => {
      status.textContent = hint();
      button.textContent = BD.updates.available() ? BD.t("Voir", "View") : BD.t("Vérifier", "Check now");
    };
    refresh();
    button.addEventListener("click", async () => {
      const known = BD.updates.available();
      if (known) {
        ui.close();
        this.show(known);
        return;
      }
      button.disabled = true;
      try {
        await BD.updates.check();
        refresh();
      } catch {
        status.textContent = BD.t("GitHub ne répond pas. Réessayez dans quelques minutes.", "GitHub is not answering. Try again in a few minutes.");
      }
      button.disabled = false;
    });
    return ui.section(BD.t("Mises à jour", "Updates"), ui.featureToggle("updates"), row);
  }
});
