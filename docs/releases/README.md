# Release notes

One file per version, `X.Y.Z.md`, in English. It becomes the top of the GitHub release page: a one-sentence summary, then what's new for users, under `### Added`, `### Changed` and `### Fixed` (only the ones needed). [CHANGELOG.md](../../CHANGELOG.md) keeps the full detail, in French.

- Say what users see, not how it was done. One or two lines per item.
- Credit outside contributors (`by @name in #12`).
- The *Update*, *Install* and *Files* sections are added by `scripts/release-notes.mjs`. Preview the page with `node scripts/release-notes.mjs`.

The CI fails when the version in `package.json` has no file here.
