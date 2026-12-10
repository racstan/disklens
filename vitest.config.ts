import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  // .claude/worktrees holds helper agents' copies of the repo, with their own tests;
  // npm/ holds the generated gdu platform packages.
  // The first drive listing runs PowerShell on Windows, which can take several seconds on a cold CI machine.
  test: { testTimeout: 30_000, exclude: [...configDefaults.exclude, ".claude/**", "npm/**"] },
});
