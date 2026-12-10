import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  // .claude/worktrees holds helper agents' copies of the repo, with their own tests;
  // npm/ holds the generated gdu platform packages.
  test: { exclude: [...configDefaults.exclude, ".claude/**", "npm/**"] },
});
