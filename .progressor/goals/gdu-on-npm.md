# Ship gdu on npm

## Tasks

- [x] Rename folder, init repo ^t1
  - summary: git init, public GitHub repo racstan/disklens, PolyForm Noncommercial 1.0.0 licence, TypeScript + vitest skeleton. The folder rename to DiskLens was left for the Developer (it can't be renamed while a session runs in it).
  - code: `README.md`
  - code: `LICENSE.md`
  - code: `package.json`
  - code: `.gitignore`
  - code: `tsconfig.json`
  - code: `tsconfig.build.json`
  - code: `vitest.config.ts`
  - commits: d4258dd
  - branch: main
  - estimate: 1h
  - time spent: 5m
  - started: 2026-12-10T08:34:11.762Z
  - finished: 2026-12-10T08:38:56.746Z
  - added: 2026-12-10T08:31:53.372Z by AI
  - updated: 2026-12-10T08:38:56.904Z by AI
- [x] Platform packages from gdu releases ^t2
  - summary: Script downloads a pinned gdu release for six targets (win32/darwin/linux x x64/arm64), checks checksums, and lays out @disklens/gdu-<os>-<arch> packages with gdu's MIT licence.
  - code: `scripts/fetch-gdu.ts`
  - code: `npm/gdu-*/package.json`
  - code: `scripts/lib/archive.ts`
  - code: `scripts/lib/gdu-release.ts`
  - code: `scripts/lib/layout.ts`
  - code: `third_party/gdu/LICENSE.md`
  - code: `THIRD_PARTY_NOTICES.md`
  - branch: main
  - estimate: 2h
  - finished: 2026-12-10T08:38:56.747Z
  - added: 2026-12-10T08:31:53.372Z by AI
  - updated: 2026-12-10T08:38:57.003Z by AI
- [x] Resolve and run the binary ^t3
  - summary: Main package lists the platform packages as optionalDependencies and resolves the right binary at runtime, with a clear error when none fits.
  - code: `src/gdu/binary.ts`
  - code: `src/gdu/binary.test.ts`
  - code: `src/gdu/platforms.ts`
  - code: `src/cli.ts`
  - code: `src/index.ts`
  - code: `test/binary.test.ts`
  - code: `test/fetch-gdu.test.ts`
  - branch: main
  - tests: 16 passed
  - estimate: 1h
  - finished: 2026-12-10T08:38:56.747Z
  - added: 2026-12-10T08:31:53.372Z by AI
  - updated: 2026-12-10T08:38:57.097Z by AI
- [/] CI build and pack ^t4
  - summary: GitHub Actions: typecheck, tests, and npm pack of all packages on Windows, macOS and Linux; publishing stays a manual, asked-for step.
  - code: `.github/workflows/ci.yml`
  - estimate: 1h 30m
  - timing since: 2026-12-10T08:38:56.748Z
  - started: 2026-12-10T08:38:56.748Z
  - added: 2026-12-10T08:31:53.372Z by AI
  - updated: 2026-12-10T08:38:56.748Z by AI

## Decisions

- Platform packages are @disklens/gdu-<os>-<cpu> (the @disklens npm org didn't exist on 2026-12-10; it must be created before the first publish) and share the disklens version; gdu's version is recorded in each package's description and a "gdu" field. ^c1
  - added: 2026-12-10T08:38:57.100Z by AI
- linux-x64 ships gdu_linux_amd64_static so it also runs on musl (Alpine). ^c2
  - added: 2026-12-10T08:38:57.103Z by AI
- Publish the darwin/linux platform packages from Linux or macOS: npm pack on Windows can't keep the executable bit. ^c3
  - added: 2026-12-10T08:38:57.105Z by AI
- DISKLENS_GDU_PATH overrides the bundled gdu, for unsupported platforms and installs that skipped optional dependencies. ^c4
  - added: 2026-12-10T08:38:57.108Z by AI
