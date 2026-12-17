# Update manifests

The files the apps read to learn about a new version:

- `desktop/latest.json`: the desktop updater manifest (version, notes, and a signed archive per
  platform with its Sigsum proof), written by `scripts/release-desktop.mjs`.
- `android/latest.json`: the newest Android release (version, `pub_date`, APK `url`, `sha256`,
  `size`, `release_url`), written by `scripts/release.ts` once the release is public.

The apps fetch them from this repository's `main` branch on raw.githubusercontent.com, so every
install gets the same file and any change to it is a public commit. Bramble's own servers can't
answer one person differently. bramble.sh serves copies at `/desktop/latest.json` and
`/android/latest.json` for installs from before the move (website/astro.config.mjs).

Only release commits change these files. docs/update-transparency.md has the reasoning.
