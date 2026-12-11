# Releasing to npm

Seven packages: six `@disklens/gdu-<os>-<cpu>` packages, each holding the unmodified gdu binary (MIT,
see [ADR 0001](../adr/0001-ship-upstream-gdu-binaries.md)), and `disklens`, which lists them as
`optionalDependencies` at its own exact version. They are always released together, with one version.

## Steps

Releases are published by `.github/workflows/release.yml` through npm's trusted publishing: no token
or one-time code. Each of the seven packages trusts that workflow (npmjs.com, package Settings,
Trusted Publisher: `racstan` / `disklens` / `release.yml`).

1. Set the version in `package.json` and in its six `optionalDependencies`, run `npm install` so the
   lockfile follows, and merge that to `main`.
2. Tag the merged commit and push the tag: `git tag -a v<version> -m "disklens <version>"`, then
   `git push origin v<version>`.
3. The workflow checks that the tag, the version and the six `optionalDependencies` agree, downloads
   and checks gdu, typechecks, tests, builds, packs with `scripts/pack-release.py`, then publishes the
   gdu packages first and `disklens` last. A version already on npm is skipped, so a failed run can be
   started again from the Actions tab ("Run workflow" publishes the version in `package.json`).
4. Check it: `npm view disklens`, then `npm i -g disklens` and `disklens overview` on a clean machine.

## By hand (if the workflow can't be used)

1. Set the version in `package.json` and in its six `optionalDependencies`.
2. Lay out the platform packages, check, build and pack:

   ```powershell
   npm run fetch-gdu        # downloads the pinned gdu, checks SHA-256, writes npm/gdu-*/
   npm run typecheck; npm test; npm run build
   python scripts/pack-release.py
   ```

   `pack-release.py` writes `release/*.tgz` and checks each one. It also sets `bin/gdu` to 0755 inside
   the macOS and Linux tarballs, because `npm pack` on Windows stores every file as 0644 and gdu
   would not start there.
3. Optional: install the tarballs in an empty folder and run a scan, on Windows and in WSL:
   `npm i <platform>.tgz disklens-<version>.tgz`, then `npx disklens scan <folder>`.
4. Publish the platform packages first, then `disklens`. Publishing needs an npm login with rights on
   the `@disklens` organization; npm asks for the one-time code itself.

   ```powershell
   npm login
   Get-ChildItem release\disklens-gdu-*.tgz | ForEach-Object { npm publish $_.FullName --access public }
   npm publish (Get-Item release\disklens-[0-9]*.tgz).FullName --access public
   ```

5. Check it: `npm view disklens`, then `npm i -g disklens` and `disklens overview` on a clean machine.
   Tag the release: `git tag v<version>` and push the tag.
