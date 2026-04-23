import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { chmod, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import * as vscode from "vscode";

import { analyzeRebaseTodo, parseRebaseTodo, serializeRebaseTodo } from "./rebaseTodo";
import { clearSession, loadSession, saveSession } from "./sessionStore";
import {
  CommitDetails,
  GitEditorIntegrationStatus,
  RebasePlanEntry,
  RebaseSession,
  RebaseState,
  RepoContext
} from "./types";

const execFileAsync = promisify(execFile);

export class GitError extends Error {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode?: number;

  constructor(message: string, stdout = "", stderr = "", exitCode?: number) {
    super(message);
    this.name = "GitError";
    this.stdout = stdout;
    this.stderr = stderr;
    this.exitCode = exitCode;
  }
}

export class GitService {
  async getGitEditorIntegrationStatus(repoRoot?: string): Promise<GitEditorIntegrationStatus> {
    const cwd = repoRoot ?? process.cwd();
    const cliCommand = preferredVsCodeCliCommand();
    const coreEditor = await this.readGitConfig(cwd, ["config", "--get", "core.editor"]);
    const sequenceEditor = await this.readGitConfig(cwd, ["config", "--get", "sequence.editor"]);
    const coreEditorMatches = matchesVsCodeEditor(coreEditor);
    const sequenceEditorMatches = sequenceEditor === undefined ? coreEditorMatches : matchesVsCodeEditor(sequenceEditor);

    return {
      coreEditor,
      sequenceEditor,
      coreEditorMatches,
      sequenceEditorMatches,
      fullyConfigured: coreEditorMatches && sequenceEditorMatches,
      cliCommand,
      cliAvailable: await this.isCommandAvailable(cliCommand)
    };
  }

  async configureGitEditors(cliCommand: string): Promise<void> {
    const cwd = process.cwd();
    await this.runGit(cwd, ["config", "--global", "core.editor", cliCommand]);
    await this.runGit(cwd, ["config", "--global", "sequence.editor", cliCommand]);
  }

  async resolveRepoContext(): Promise<RepoContext> {
    const candidates = new Set<string>();

    const activeUri = vscode.window.activeTextEditor?.document.uri;
    if (activeUri && activeUri.scheme === "file") {
      candidates.add(path.dirname(activeUri.fsPath));
    }

    for (const folder of vscode.workspace.workspaceFolders ?? []) {
      candidates.add(folder.uri.fsPath);
    }

    if (candidates.size === 0) {
      throw new Error("Open a Git repository in VS Code first.");
    }

    for (const candidate of candidates) {
      try {
        const repoRoot = (await this.runGit(candidate, ["rev-parse", "--show-toplevel"])).trim();
        const gitDir = (await this.runGit(repoRoot, ["rev-parse", "--absolute-git-dir"])).trim();
        const branchName = (await this.runGit(repoRoot, ["branch", "--show-current"])).trim() || "HEAD";
        const headSha = (await this.runGit(repoRoot, ["rev-parse", "HEAD"])).trim();

        return { repoRoot, gitDir, branchName, headSha };
      } catch {
        continue;
      }
    }

    throw new Error("Could not resolve a Git repository from the current workspace.");
  }

  async buildPlanningSession(repo: RepoContext, upstreamRef: string): Promise<RebaseSession> {
    const commits = await this.getCommitsSince(repo.repoRoot, upstreamRef);
    if (commits.length === 0) {
      throw new Error(`No commits found between ${upstreamRef} and HEAD.`);
    }

    const reorderDisabledReason = this.getReorderDisabledReason(commits);
    const plan: RebasePlanEntry[] = commits.map((commit, index) => ({
      ...commit,
      action: "pick",
      originalIndex: index,
      messageDraft: fullMessage(commit),
      rewordDone: false
    }));

    return {
      id: randomUUID(),
      repoRoot: repo.repoRoot,
      gitDir: repo.gitDir,
      branchName: repo.branchName,
      upstreamRef,
      todoFileName: "git-rebase-todo",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      phase: "planning",
      plan,
      reorderDisabledReason
    };
  }

  async loadOrAttachActiveSession(repo: RepoContext): Promise<RebaseSession> {
    const stored = await loadSession(repo.gitDir);
    const rebaseState = await this.getRebaseState(repo);

    if (stored) {
      return this.refreshSessionFromGit(stored, rebaseState);
    }

    if (!rebaseState.active) {
      throw new Error("No active rebase session found for this repository.");
    }

    return this.createAttachedSession(repo, rebaseState);
  }

  async reloadActiveSessionFromRepo(repoRoot: string): Promise<RebaseSession | undefined> {
    const repo = await this.resolveRepoContextFromRoot(repoRoot);
    const rebaseState = await this.getRebaseState(repo);
    if (!rebaseState.active) {
      return undefined;
    }

    const stored = await loadSession(repo.gitDir);
    const attached = await this.createAttachedSession(repo, rebaseState, stored);
    await this.saveSession(attached);
    return attached;
  }

  async saveSession(session: RebaseSession): Promise<void> {
    session.updatedAt = new Date().toISOString();
    await saveSession(session);
  }

  async persistSessionChanges(session: RebaseSession): Promise<void> {
    session.updatedAt = new Date().toISOString();
    await saveSession(session);

    if (session.phase === "planning" || session.phase === "finished") {
      return;
    }

    const repo = await this.resolveRepoContextFromRoot(session.repoRoot);
    const rebaseState = await this.getRebaseState(repo);
    if (!rebaseState.active || !rebaseState.todoPath) {
      return;
    }

    const nextTodoEntries = this.getRemainingTodoEntries(session);
    await writeFile(rebaseState.todoPath, serializeRebaseTodo(nextTodoEntries), "utf8");
  }

  async startInteractiveRebase(session: RebaseSession): Promise<RebaseSession> {
    const todo = serializeRebaseTodo(session.plan);
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), "interactive-rebase-editor-"));
    const todoPath = path.join(tmpRoot, "git-rebase-todo");
    const scriptPath = path.join(tmpRoot, "sequence-editor.sh");

    await writeFile(todoPath, todo, "utf8");
    await writeFile(scriptPath, `#!/bin/sh\ncp "${escapeDoubleQuotes(todoPath)}" "$1"\n`, "utf8");
    await chmod(scriptPath, 0o755);

    session.phase = "running";
    session.currentSha = undefined;
    await this.saveSession(session);

    try {
      await this.runGit(session.repoRoot, ["-c", `sequence.editor=${scriptPath}`, "rebase", "-i", session.upstreamRef]);
    } catch (error) {
      if (!(error instanceof GitError)) {
        throw error;
      }
    } finally {
      await rm(tmpRoot, { force: true, recursive: true });
    }

    const refreshed = await this.refreshSessionFromRepo(session.repoRoot);
    return refreshed ?? this.finishSession(session);
  }

  async continueRebase(session: RebaseSession): Promise<RebaseSession> {
    const currentSha = session.currentSha;
    const currentEntry = currentSha ? session.plan.find((entry) => entry.sha === currentSha) : undefined;

    if (currentEntry && currentEntry.action === "reword" && !currentEntry.rewordDone) {
      const tmpRoot = await mkdtemp(path.join(os.tmpdir(), "interactive-rebase-message-"));
      const messagePath = path.join(tmpRoot, "message.txt");
      await writeFile(messagePath, `${currentEntry.messageDraft.trimEnd()}\n`, "utf8");

      try {
        await this.runGit(session.repoRoot, ["commit", "--amend", "-F", messagePath, "--no-verify"]);
        currentEntry.rewordDone = true;
        await this.saveSession(session);
      } finally {
        await rm(tmpRoot, { force: true, recursive: true });
      }
    }

    await this.runGit(session.repoRoot, ["rebase", "--continue"]).catch((error: unknown) => {
      if (!(error instanceof GitError)) {
        throw error;
      }
    });

    const refreshed = await this.refreshSessionFromRepo(session.repoRoot);
    return refreshed ?? this.finishSession(session);
  }

  async abortRebase(session: RebaseSession): Promise<RebaseSession> {
    await this.runGit(session.repoRoot, ["rebase", "--abort"]).catch((error: unknown) => {
      if (!(error instanceof GitError)) {
        throw error;
      }
    });

    await clearSession(session.gitDir);
    session.phase = "finished";
    session.updatedAt = new Date().toISOString();
    return session;
  }

  async refreshSessionFromRepo(repoRoot: string): Promise<RebaseSession | undefined> {
    const repo = await this.resolveRepoContextFromRoot(repoRoot);
    const stored = await loadSession(repo.gitDir);
    const rebaseState = await this.getRebaseState(repo);

    if (!stored) {
      return undefined;
    }

    const refreshed = this.refreshSessionFromGit(stored, rebaseState);
    if (refreshed.phase === "finished") {
      await clearSession(repo.gitDir);
      return refreshed;
    }

    await this.saveSession(refreshed);
    return refreshed;
  }

  async getRebaseState(repo: RepoContext): Promise<RebaseState> {
    const mergeDir = path.join(repo.gitDir, "rebase-merge");
    const applyDir = path.join(repo.gitDir, "rebase-apply");

    const mergeExists = await pathExists(mergeDir);
    const applyExists = await pathExists(applyDir);

    if (!mergeExists && !applyExists) {
      return { active: false, hasConflicts: false };
    }

    const mode = mergeExists ? "rebase-merge" : "rebase-apply";
    const rebaseDir = mode === "rebase-merge" ? mergeDir : applyDir;
    const todoPath = path.join(rebaseDir, "git-rebase-todo");
    const donePath = path.join(rebaseDir, "done");
    const currentSha = await firstNonEmpty([
      path.join(rebaseDir, "stopped-sha"),
      path.join(repo.gitDir, "REBASE_HEAD")
    ]);
    const onto = await firstNonEmpty([path.join(rebaseDir, "onto")]);
    const headName = await firstNonEmpty([path.join(rebaseDir, "head-name")]);
    const conflictOutput = await this.runGit(repo.repoRoot, ["diff", "--name-only", "--diff-filter=U"]).catch(() => "");

    return {
      active: true,
      mode,
      rebaseDir,
      currentSha,
      onto,
      headName,
      hasConflicts: conflictOutput.trim().length > 0,
      todoPath: (await pathExists(todoPath)) ? todoPath : undefined,
      donePath: (await pathExists(donePath)) ? donePath : undefined
    };
  }

  private refreshSessionFromGit(session: RebaseSession, rebaseState: RebaseState): RebaseSession {
    if (!rebaseState.active) {
      return this.finishSession(session);
    }

    const currentSha = rebaseState.currentSha;
    let phase = session.phase;

    if (rebaseState.hasConflicts) {
      phase = "conflicted";
    } else if (currentSha) {
      const currentEntry = session.plan.find((entry) => entry.sha === currentSha);
      if (currentEntry?.action === "reword" && !currentEntry.rewordDone) {
        phase = "paused_for_reword";
      } else {
        phase = "paused";
      }
    } else {
      phase = "running";
    }

    return {
      ...session,
      currentSha,
      todoFileName: rebaseState.todoPath ? path.basename(rebaseState.todoPath) : session.todoFileName,
      phase,
      updatedAt: new Date().toISOString(),
      lastError: undefined
    };
  }

  private finishSession(session: RebaseSession): RebaseSession {
    return {
      ...session,
      phase: "finished",
      currentSha: undefined,
      updatedAt: new Date().toISOString(),
      lastError: undefined
    };
  }

  private async resolveRepoContextFromRoot(repoRoot: string): Promise<RepoContext> {
    const gitDir = (await this.runGit(repoRoot, ["rev-parse", "--absolute-git-dir"])).trim();
    const branchName = (await this.runGit(repoRoot, ["branch", "--show-current"])).trim() || "HEAD";
    const headSha = (await this.runGit(repoRoot, ["rev-parse", "HEAD"])).trim();
    return { repoRoot, gitDir, branchName, headSha };
  }

  private async getCommitsSince(repoRoot: string, upstreamRef: string): Promise<CommitDetails[]> {
    const format = ["%H", "%h", "%an", "%aI", "%P", "%s", "%b"].join("%x1f") + "%x1e";
    const output = await this.runGit(repoRoot, ["log", "--reverse", "--topo-order", `--format=${format}`, `${upstreamRef}..HEAD`]);
    return parseCommitList(output);
  }

  private async getCommitDetails(repoRoot: string, shas: string[]): Promise<Map<string, CommitDetails>> {
    if (shas.length === 0) {
      return new Map();
    }

    const format = ["%H", "%h", "%an", "%aI", "%P", "%s", "%b"].join("%x1f") + "%x1e";
    const output = await this.runGit(repoRoot, ["show", "--no-patch", `--format=${format}`, ...shas]);
    return new Map(parseCommitList(output).map((commit) => [commit.sha, commit]));
  }

  private getReorderDisabledReason(commits: CommitDetails[]): string | undefined {
    if (commits.some((commit) => commit.parentCount > 1)) {
      return "Unsafe reorder is disabled because this range includes merge commits. Use regular action changes only, or fall back to raw Git for --rebase-merges work.";
    }

    return undefined;
  }

  private getRemainingTodoEntries(session: RebaseSession): RebasePlanEntry[] {
    if (!session.currentSha) {
      return session.plan;
    }

    const currentIndex = session.plan.findIndex((entry) => entry.sha === session.currentSha);
    if (currentIndex === -1) {
      return session.plan;
    }

    return session.plan.slice(currentIndex + 1);
  }

  private async runGit(repoRoot: string, args: string[], env?: NodeJS.ProcessEnv): Promise<string> {
    try {
      const { stdout } = await execFileAsync("git", args, {
        cwd: repoRoot,
        env: {
          ...process.env,
          ...env
        },
        maxBuffer: 8 * 1024 * 1024
      });

      return stdout;
    } catch (error) {
      const childError = error as NodeJS.ErrnoException & {
        stdout?: string;
        stderr?: string;
        code?: number;
      };
      throw new GitError(
        `git ${args.join(" ")} failed`,
        childError.stdout ?? "",
        childError.stderr ?? childError.message,
        typeof childError.code === "number" ? childError.code : undefined
      );
    }
  }

  private async readGitConfig(cwd: string, args: string[]): Promise<string | undefined> {
    try {
      const value = await this.runGit(cwd, args);
      const trimmed = value.trim();
      return trimmed.length > 0 ? trimmed : undefined;
    } catch {
      return undefined;
    }
  }

  private async isCommandAvailable(commandLine: string): Promise<boolean> {
    const binary = commandLine.trim().split(/\s+/u)[0];
    if (!binary) {
      return false;
    }

    try {
      await execFileAsync(binary, ["--version"], {
        env: process.env,
        maxBuffer: 1024 * 1024
      });
      return true;
    } catch {
      return false;
    }
  }

  private async createAttachedSession(
    repo: RepoContext,
    rebaseState: RebaseState,
    stored?: RebaseSession
  ): Promise<RebaseSession> {
    if (rebaseState.mode !== "rebase-merge" || !rebaseState.todoPath) {
      throw new Error("An active rebase exists, but its state cannot be attached safely yet.");
    }

    const todoContent = await readFile(rebaseState.todoPath, "utf8");
    const todoAnalysis = analyzeRebaseTodo(todoContent);
    const parsed = todoAnalysis.entries;
    const details = await this.getCommitDetails(repo.repoRoot, parsed.map((line) => line.sha));
    const editDisabledReason =
      todoAnalysis.unsupportedCommands.length > 0
        ? `Inline editing is disabled because this todo contains merge-aware Git commands: ${todoAnalysis.unsupportedCommands.join(", ")}.`
        : undefined;

    const plan: RebasePlanEntry[] = parsed.map((line, index) => {
      const commit = findCommitDetails(details, line.sha);
      const previousEntry = stored?.plan.find((entry) => entry.sha === (commit?.sha ?? line.sha));
      return {
        ...(commit ?? {
          sha: line.sha,
          shortSha: line.sha.slice(0, 8),
          authorName: "Unknown",
          authoredAt: "",
          subject: line.subject,
          body: "",
          parentCount: 1
        }),
        action: line.action,
        originalIndex: index,
        messageDraft: previousEntry?.messageDraft ?? (commit ? fullMessage(commit) : line.subject),
        rewordDone: previousEntry?.rewordDone ?? false,
        readOnly: editDisabledReason ? true : undefined
      };
    });

    return {
      id: stored?.id ?? randomUUID(),
      repoRoot: repo.repoRoot,
      gitDir: repo.gitDir,
      branchName: repo.branchName,
      upstreamRef: stored?.upstreamRef ?? rebaseState.onto ?? "unknown",
      todoFileName: rebaseState.todoPath ? path.basename(rebaseState.todoPath) : "git-rebase-todo",
      createdAt: stored?.createdAt ?? new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      phase: rebaseState.hasConflicts ? "conflicted" : "paused",
      currentSha: rebaseState.currentSha,
      plan,
      unmanaged: true,
      reorderDisabledReason: editDisabledReason,
      editDisabledReason
    };
  }
}

function parseCommitList(output: string): CommitDetails[] {
  return output
    .split("\x1e")
    .map((record) => record.trim())
    .filter(Boolean)
    .map((record) => {
      const [sha, shortSha, authorName, authoredAt, parents, subject, body] = record.split("\x1f");
      return {
        sha,
        shortSha,
        authorName,
        authoredAt,
        subject,
        body: body?.trimEnd() ?? "",
        parentCount: parents ? parents.trim().split(/\s+/u).filter(Boolean).length : 0
      };
    });
}

function findCommitDetails(details: Map<string, CommitDetails>, sha: string): CommitDetails | undefined {
  const exact = details.get(sha);
  if (exact) {
    return exact;
  }

  for (const commit of details.values()) {
    if (commit.sha.startsWith(sha) || commit.shortSha === sha) {
      return commit;
    }
  }

  return undefined;
}

function fullMessage(commit: CommitDetails): string {
  return commit.body.trim().length > 0 ? `${commit.subject}\n\n${commit.body.trim()}` : commit.subject;
}

async function pathExists(targetPath: string): Promise<boolean> {
  try {
    await stat(targetPath);
    return true;
  } catch {
    return false;
  }
}

async function firstNonEmpty(paths: string[]): Promise<string | undefined> {
  for (const filePath of paths) {
    try {
      const content = (await readFile(filePath, "utf8")).trim();
      if (content.length > 0) {
        return content;
      }
    } catch {
      continue;
    }
  }

  return undefined;
}

function escapeDoubleQuotes(value: string): string {
  return value.replace(/"/gu, "\\\"");
}

function preferredVsCodeCliCommand(): string {
  return vscode.env.appName.toLowerCase().includes("insiders") ? "code-insiders --wait" : "code --wait";
}

function matchesVsCodeEditor(value: string | undefined): boolean {
  if (!value) {
    return false;
  }

  const normalized = value.toLowerCase();
  const hasWait = normalized.includes("--wait");
  const mentionsVsCode =
    normalized.includes("code") ||
    normalized.includes("visual studio code") ||
    normalized.includes("code-insiders");

  return hasWait && mentionsVsCode;
}
