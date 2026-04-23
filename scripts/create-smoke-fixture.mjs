import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const prefix = path.join(os.tmpdir(), "interactive-rebase-editor-smoke-");
const repoRoot = mkdtempSync(prefix);

const runGit = (args, options = {}) => {
  return execFileSync("git", args, {
    cwd: repoRoot,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    ...options
  }).trim();
};

const commit = (message, body) => {
  writeFileSync(path.join(repoRoot, "fixture.txt"), `${message}\n${body}\n`, "utf8");
  runGit(["add", "fixture.txt"]);
  runGit(["commit", "-m", message, ...(body ? ["-m", body] : [])], {
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Smoke Fixture",
      GIT_AUTHOR_EMAIL: "smoke@example.com",
      GIT_COMMITTER_NAME: "Smoke Fixture",
      GIT_COMMITTER_EMAIL: "smoke@example.com"
    }
  });
};

try {
  runGit(["init", "-b", "main"]);
  runGit(["config", "user.name", "Smoke Fixture"]);
  runGit(["config", "user.email", "smoke@example.com"]);

  commit("initial commit", "baseline");
  commit("add parser helpers", "todo parsing helpers");
  commit("tighten rebase validation", "validation edge cases");
  commit("polish lane styling", "ui density tweaks");

  const head = runGit(["rev-parse", "HEAD"]);
  const upstream = runGit(["rev-parse", "HEAD~3"]);

  console.log(JSON.stringify({
    repoRoot,
    branch: "main",
    upstream,
    head,
    suggestedRebaseInput: "HEAD~3",
    cleanup: `rm -rf ${JSON.stringify(repoRoot)}`
  }, null, 2));
} catch (error) {
  rmSync(repoRoot, { force: true, recursive: true });
  throw error;
}
