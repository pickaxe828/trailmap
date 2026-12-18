# CI and releases

`.github/workflows/ci.yml` (ubuntu): install, lint, typecheck, test, build, build:companion, then install Chromium and run E2E. It runs on pull requests to any branch and on pushes to `main` and `integration`.

`.github/workflows/release.yml` publishes a GitHub Release after every successful CI run on a push to `main`.
- **Version:** the latest `vX.Y.Z` tag with the patch raised by one, or `packages/extension/package.json`'s version if that is higher. Raise that version to start a new minor or major. It is stamped into the manifest only at release time; the repository keeps `0.0.0` until someone raises it.
- **Assets:**
  - `wxt zip` output for Chromium and Firefox.
  - The companion compiled for `darwin-arm64`, `darwin-x64`, `linux-x64` and `linux-arm64`. The macOS builds are ad-hoc signed and not notarized.
  - `SHA256SUMS`.
- **Mozilla (`amo` job):** runs after the GitHub Release exists, using the `MOZILLA_API_JWT_ISSUER` and `MOZILLA_API_JWT_SECRET` secrets.
  - Mozilla accepts each version once across both channels. So it signs an unlisted `X.Y.Z.1` build, attaches it as `trailmap-X.Y.Z-firefox.xpi` and updates `SHA256SUMS`.
  - It sets the store privacy policy from `docs/PRIVACY.md` (`packages/extension/scripts/amo-privacy-policy.ts`).
  - It submits `X.Y.Z` to the public listing for review (`--approval-timeout 0`), with listing fields from `.github/amo/metadata.json`. These overwrite edits made on the AMO site.
  - Reviewers get `.github/amo/source-archive.sh`'s monorepo archive and `BUILD.md`. The job first proves that the archive rebuilds the package byte for byte.
  - A rerun skips the `.xpi` if the release already has it. Keep `docs/PRIVACY.md` true whenever data handling changes.
- **Other runs:** running the workflow by hand creates a draft release and skips Mozilla. A pull request that changes the workflow, `.github/release-notes.md` (the install steps) or `.github/amo/` builds everything, runs the source-archive check, and publishes nothing.
