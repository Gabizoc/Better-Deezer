// The text of a GitHub release: docs/releases/<version>.md, then how to update and install.
//
//   node scripts/release-notes.mjs [folder of release files]
//
// Prints Markdown for the version in package.json. With a folder, the file table lists
// only what is really in it.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(join(root, path), "utf8").replaceAll("\r\n", "\n");
const fail = (message) => {
  console.error(message);
  process.exit(1);
};

const { version } = JSON.parse(read("package.json"));
const repo = "https://github.com/Gabizoc/Better-Deezer";
const store = "https://chromewebstore.google.com/detail/miceabadgmpgdkfgjihkihbgeonlekbb";

const file = `docs/releases/${version}.md`;
if (!existsSync(join(root, file))) fail(`${file} is missing: write the English notes of ${version} (see docs/releases/README.md).`);
const [summary, ...rest] = read(file).trim().split(/\n(?=### )/);
if (!rest.length || !summary.trim() || summary.startsWith("#")) fail(`${file}: expected a summary, then at least one "### " section.`);

// "[1.3.2]: https://…/compare/v1.3.1...v1.3.2", at the bottom of the CHANGELOG.
const compare = read("CHANGELOG.md").split("\n").find((l) => l.startsWith(`[${version}]: `))?.split(": ")[1];
if (!compare) fail(`CHANGELOG.md has no [${version}] link at the bottom.`);

const FILES = {
  "better-deezer-windows.zip": "Windows app, install without the PowerShell command",
  "better-deezer-extension.zip": "Browser extension, install without the Chrome Web Store",
  "better-deezer.user.js": "Userscript",
  "install.ps1": "What the PowerShell command runs",
  "SHA256SUMS.txt": "Checksums, checked by `better-deezer update`"
};
const present = process.argv[2] ? readdirSync(process.argv[2]) : Object.keys(FILES);
const missing = Object.keys(FILES).filter((name) => !present.includes(name));
if (missing.length) fail(`Missing release files: ${missing.join(", ")}`);
const table = Object.entries(FILES).map(([name, use]) => `| \`${name}\` | ${use} |`);
if (present.includes("setup.ps1")) table.push("| the other `.ps1` files | Nothing to download: `better-deezer update` needs them in 1.3.1 and earlier |");

console.log(`${summary.trim()}

## What's new

${rest.join("\n").trim()}

## Update

**Windows app**: click **Update** on the card shown in Deezer. No card? Run this in PowerShell:

\`\`\`powershell
better-deezer update
\`\`\`

**Chrome Web Store**: nothing to do. Your browser installs the new version once Google has approved it.

**Userscript**: open [better-deezer.user.js](${repo}/releases/download/v${version}/better-deezer.user.js) again and accept the update.

## Install

**Windows app**: install Deezer, then paste this in PowerShell. No admin rights needed.

\`\`\`powershell
irm ${repo}/releases/latest/download/install.ps1 | iex
\`\`\`

**Chrome, Edge, Brave, Opera**: [add it from the Chrome Web Store](${store}).

**Userscript**: with Violentmonkey or Tampermonkey, open [better-deezer.user.js](${repo}/releases/download/v${version}/better-deezer.user.js).

<details>
<summary>Which file is which?</summary>

| File | For |
| --- | --- |
${table.join("\n")}

To load the extension by hand: unzip it, open \`chrome://extensions\`, turn on Developer mode, then *Load unpacked*.

</details>

Something wrong? See [Troubleshooting](${repo}/blob/HEAD/docs/troubleshooting.md). [All the code changes](${compare}).`);
