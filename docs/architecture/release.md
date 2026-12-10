# Releasing to npm

Seven packages: six `@disklens/gdu-<os>-<cpu>` packages, each holding the unmodified gdu binary (MIT,
see [ADR 0001](../adr/0001-ship-upstream-gdu-binaries.md)), and `disklens`, which lists them as
`optionalDependencies` at its own exact version. They are always released together, with one version.

## Steps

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
