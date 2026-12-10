# Ship gdu on npm

## Tasks

- [/] Rename folder, init repo ^t1
  - summary: Rename C:\Programming\Disktree to DiskLens, git init, public GitHub repo racstan/disklens, PolyForm Noncommercial 1.0.0 licence, TypeScript + vitest skeleton copied from Dejafix/Multimouse.
  - code: `README.md`
  - code: `LICENSE.md`
  - code: `package.json`
  - code: `.gitignore`
  - estimate: 1h
  - timing since: 2026-12-10T08:34:11.762Z
  - started: 2026-12-10T08:34:11.762Z
  - added: 2026-12-10T08:31:53.372Z by AI
  - updated: 2026-12-10T08:34:11.762Z by AI
- [ ] Platform packages from gdu releases ^t2
  - summary: Script downloads a pinned gdu release for six targets (win32/darwin/linux x x64/arm64), checks checksums, and lays out @disklens/gdu-<os>-<arch> packages with gdu's MIT licence.
  - code: `scripts/fetch-gdu.ts`
  - code: `npm/gdu-*/package.json`
  - estimate: 2h
  - added: 2026-12-10T08:31:53.372Z by AI
- [ ] Resolve and run the binary ^t3
  - summary: Main package lists the platform packages as optionalDependencies and resolves the right binary at runtime, with a clear error when none fits.
  - code: `src/gdu/binary.ts`
  - code: `src/gdu/binary.test.ts`
  - estimate: 1h
  - added: 2026-12-10T08:31:53.372Z by AI
- [ ] CI build and pack ^t4
  - summary: GitHub Actions: typecheck, tests, and npm pack of all packages on Windows, macOS and Linux; publishing stays a manual, asked-for step.
  - code: `.github/workflows/ci.yml`
  - estimate: 1h 30m
  - added: 2026-12-10T08:31:53.372Z by AI
