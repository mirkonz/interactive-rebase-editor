import { randomUUID } from "node:crypto";
import * as vscode from "vscode";

import { GitService } from "./git";
import { InteractiveRebasePanel } from "./panel";
import { clearSession, loadSession } from "./sessionStore";
import { GitEditorIntegrationStatus, SerializedPlanEntry, RebaseSession } from "./types";

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const git = new GitService();
  let currentSession: RebaseSession | undefined;
  let interceptInFlight = false;
  const recentRebaseExecutions: Array<{ terminal: vscode.Terminal; commandLine: string; cwd?: string; at: number }> = [];
  const setupPromptStateKey = "gitIntegrationPromptDismissedVersion";
  const extensionVersion = String(context.extension.packageJSON.version ?? "0.0.0");

  const showGitIntegrationGuide = async (status?: GitEditorIntegrationStatus): Promise<void> => {
    const effectiveStatus = status ?? await git.getGitEditorIntegrationStatus(currentSession?.repoRoot);
    const commandText = buildGitSetupCommands(effectiveStatus.cliCommand);
    const currentCore = effectiveStatus.coreEditor ?? "not set";
    const currentSequence = effectiveStatus.sequenceEditor ?? "not set";
    const cliState = effectiveStatus.cliAvailable
      ? `Detected VS Code CLI command: \`${effectiveStatus.cliCommand}\`.`
      : `The preferred VS Code CLI command \`${effectiveStatus.cliCommand}\` was not found in PATH.`;
    const content = [
      "# Interactive Rebase Editor Setup",
      "",
      "This extension can take over `git-rebase-todo` and commit message files when Git is configured to open them in VS Code.",
      "",
      "## Current Detection",
      "",
      `- core.editor: \`${currentCore}\``,
      `- sequence.editor: \`${currentSequence}\``,
      `- VS Code CLI available: ${effectiveStatus.cliAvailable ? "yes" : "no"}`,
      "",
      "## Recommended Configuration",
      "",
      "Run these commands in a terminal:",
      "",
      "```sh",
      commandText,
      "```",
      "",
      "## Notes",
      "",
      `- ${cliState}`,
      "- If the CLI command is not available yet, install the `code` command from VS Code first, then run the commands above again.",
      "- After configuration, start `git rebase --interactive ...` from the terminal or use the extension command palette entry.",
      "",
      "## Reverse Order",
      "",
      "- The list defaults to newest commit first.",
      "- Change `interactiveRebaseEditor.reverseCommitOrder` in VS Code settings if you prefer oldest commit first."
    ].join("\n");

    const document = await vscode.workspace.openTextDocument({
      language: "markdown",
      content
    });
    await vscode.window.showTextDocument(document, { preview: false });
  };

  const configureGitIntegration = async (status?: GitEditorIntegrationStatus): Promise<void> => {
    const effectiveStatus = status ?? await git.getGitEditorIntegrationStatus(currentSession?.repoRoot);
    if (effectiveStatus.fullyConfigured) {
      const choice = await vscode.window.showInformationMessage("Interactive Rebase Editor Git integration is already configured.", "Open Setup Guide");
      if (choice === "Open Setup Guide") {
        await showGitIntegrationGuide(effectiveStatus);
      }
      return;
    }

    if (!effectiveStatus.cliAvailable) {
      await showGitIntegrationGuide(effectiveStatus);
      await vscode.window.showWarningMessage(
        `Could not configure Git automatically because \`${effectiveStatus.cliCommand}\` is not available in PATH.`
      );
      return;
    }

    await git.configureGitEditors(effectiveStatus.cliCommand);
    await context.globalState.update(setupPromptStateKey, undefined);
    const refreshedStatus = await git.getGitEditorIntegrationStatus(currentSession?.repoRoot);
    const choice = await vscode.window.showInformationMessage(
      `Configured Git to use \`${refreshedStatus.cliCommand}\` for interactive rebase editing.`,
      "Open Setup Guide"
    );
    if (choice === "Open Setup Guide") {
      await showGitIntegrationGuide(refreshedStatus);
    }
  };

  const maybePromptForGitIntegration = async (force = false): Promise<void> => {
    if ((vscode.workspace.workspaceFolders?.length ?? 0) === 0) {
      return;
    }

    const status = await git.getGitEditorIntegrationStatus(currentSession?.repoRoot);
    if (status.fullyConfigured) {
      await context.globalState.update(setupPromptStateKey, undefined);
      if (force) {
        const choice = await vscode.window.showInformationMessage("Interactive Rebase Editor Git integration is configured.", "Open Setup Guide");
        if (choice === "Open Setup Guide") {
          await showGitIntegrationGuide(status);
        }
      }
      return;
    }

    if (!force) {
      const dismissedVersion = context.globalState.get<string>(setupPromptStateKey);
      if (dismissedVersion === extensionVersion) {
        return;
      }
    }

    const choice = await vscode.window.showInformationMessage(
      "Interactive Rebase Editor works best when Git opens rebase and commit-message files in VS Code.",
      "Configure Automatically",
      "Open Setup Guide",
      force ? "Cancel" : "Later"
    );

    if (choice === "Configure Automatically") {
      await configureGitIntegration(status);
      return;
    }

    if (choice === "Open Setup Guide") {
      await showGitIntegrationGuide(status);
      if (!force) {
        await context.globalState.update(setupPromptStateKey, extensionVersion);
      }
      return;
    }

    if (!force) {
      await context.globalState.update(setupPromptStateKey, extensionVersion);
    }
  };

  const maybeCloseTrackedTerminal = async (): Promise<void> => {
    if (!currentSession) {
      return;
    }

    const now = Date.now();
    const candidate = recentRebaseExecutions
      .filter((item) => {
        if (now - item.at > 10 * 60 * 1000) {
          return false;
        }

        if (!item.cwd) {
          return true;
        }

        return currentSession ? currentSession.repoRoot.startsWith(item.cwd) || item.cwd.startsWith(currentSession.repoRoot) : false;
      })
      .sort((left, right) => right.at - left.at)[0];

    if (!candidate) {
      return;
    }

    removeTrackedTerminal(candidate.terminal);

    try {
      await disposeTrackedTerminal(candidate.terminal);
    } catch {
      // Ignore terminal disposal failures.
    }
  };

  const panel = new InteractiveRebasePanel(context.extensionUri, {
    onPlanChanged: async (plan) => {
      if (!currentSession) {
        return;
      }
      currentSession = applyPlanPatch(currentSession, plan);
      await git.persistSessionChanges(currentSession);
      panel.update(currentSession);
    },
    onStart: async (plan) => {
      try {
        ensureSession(currentSession);
        currentSession = applyPlanPatch(currentSession, plan);
        currentSession = await git.startInteractiveRebase(currentSession);
        panel.update(currentSession);
        if (currentSession.phase === "finished") {
          panel.close();
          await maybeCloseTrackedTerminal();
          void vscode.window.showInformationMessage("Interactive rebase completed.");
        }
      } catch (error) {
        void showError(error);
      }
    },
    onContinue: async (plan) => {
      try {
        ensureSession(currentSession);
        currentSession = applyPlanPatch(currentSession, plan);
        await git.persistSessionChanges(currentSession);
        currentSession = await git.continueRebase(currentSession);
        panel.update(currentSession);
        if (currentSession.phase === "finished") {
          panel.close();
          await maybeCloseTrackedTerminal();
          void vscode.window.showInformationMessage("Interactive rebase completed.");
        }
      } catch (error) {
        void showError(error);
      }
    },
    onAbort: async () => {
      try {
        ensureSession(currentSession);
        if (currentSession.phase === "planning") {
          await clearSession(currentSession.gitDir);
          panel.close();
          currentSession = undefined;
          return;
        }

        currentSession = await git.abortRebase(currentSession);
        panel.close();
        await maybeCloseTrackedTerminal();
        void vscode.window.showWarningMessage("Interactive rebase aborted.");
      } catch (error) {
        void showError(error);
      }
    },
    onReset: async () => {
      try {
        ensureSession(currentSession);
        if (currentSession.phase === "planning") {
          currentSession = (await loadSession(currentSession.gitDir)) ?? currentSession;
        } else {
          currentSession = (await git.reloadActiveSessionFromRepo(currentSession.repoRoot))
            ?? (await git.refreshSessionFromRepo(currentSession.repoRoot))
            ?? currentSession;
        }
        panel.update(currentSession);
      } catch (error) {
        void showError(error);
      }
    },
    onClosed: async () => {
      if (!currentSession || !["running", "paused", "paused_for_reword", "conflicted"].includes(currentSession.phase)) {
        return;
      }

      try {
        currentSession = await git.abortRebase(currentSession);
        await maybeCloseTrackedTerminal();
        void vscode.window.showWarningMessage("Closing the rebase editor aborted the interactive rebase.");
      } catch (error) {
        void showError(error);
      }
    }
  });

  context.subscriptions.push(
    vscode.commands.registerCommand("interactiveRebaseEditor.start", async () => {
      try {
        const repo = await git.resolveRepoContext();
        const activeState = await git.getRebaseState(repo);
        if (activeState.active) {
          void vscode.window.showInformationMessage("A rebase is already active. Use 'Open Active Rebase' instead.");
          return;
        }

        const upstreamRef = await vscode.window.showInputBox({
          prompt: "Enter the upstream ref to rebase onto",
          placeHolder: "HEAD~3",
          value: "HEAD~3",
          ignoreFocusOut: true
        });

        if (!upstreamRef) {
          return;
        }

        currentSession = await git.buildPlanningSession(repo, upstreamRef.trim());
        await git.saveSession(currentSession);
        panel.reveal(currentSession);
      } catch (error) {
        void showError(error);
      }
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand("interactiveRebaseEditor.openActive", async () => {
      try {
        const repo = await git.resolveRepoContext();
        currentSession = (await loadSession(repo.gitDir)) ?? currentSession;

        if (currentSession?.repoRoot === repo.repoRoot) {
          currentSession = (await git.reloadActiveSessionFromRepo(repo.repoRoot))
            ?? (await git.refreshSessionFromRepo(repo.repoRoot))
            ?? currentSession;
        } else {
          currentSession = (await git.reloadActiveSessionFromRepo(repo.repoRoot)) ?? await git.loadOrAttachActiveSession(repo);
        }

        panel.reveal(currentSession);
      } catch (error) {
        void showError(error);
      }
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand("interactiveRebaseEditor.setupGitIntegration", async () => {
      try {
        await maybePromptForGitIntegration(true);
      } catch (error) {
        void showError(error);
      }
    })
  );

  const tryInterceptGitEditor = async (document: vscode.TextDocument): Promise<void> => {
    if (interceptInFlight || document.uri.scheme !== "file") {
      return;
    }

    const fileName = document.fileName.replace(/\\/gu, "/");
    const baseName = fileName.split("/").at(-1)?.toLowerCase();
    const isSequenceTodo = baseName === "git-rebase-todo";
    const isCommitMessage = baseName === "commit_editmsg";

    if (!isSequenceTodo && !isCommitMessage) {
      return;
    }

    interceptInFlight = true;

    try {
      const repo = await git.resolveRepoContext();
      const rebaseState = await git.getRebaseState(repo);
      if (!rebaseState.active) {
        return;
      }

      if (isSequenceTodo && rebaseState.todoPath && document.uri.fsPath !== rebaseState.todoPath) {
        return;
      }

      if (isCommitMessage && !rebaseState.currentSha) {
        return;
      }

      currentSession = (await git.reloadActiveSessionFromRepo(repo.repoRoot))
        ?? (await git.loadOrAttachActiveSession(repo))
        ?? currentSession;
      if (!currentSession) {
        return;
      }

      panel.reveal(currentSession);
      await closeDocumentEditor(document);

      const label = isCommitMessage ? "commit message" : "rebase plan";
      void vscode.window.setStatusBarMessage(`Interactive Rebase Editor took over the ${label}.`, 4000);
    } catch {
      // Fall back to the raw Git editor when takeover is not safe.
    } finally {
      interceptInFlight = false;
    }
  };

  context.subscriptions.push(
    vscode.workspace.onDidOpenTextDocument((document) => {
      void tryInterceptGitEditor(document);
    })
  );

  context.subscriptions.push(
    vscode.window.onDidChangeActiveTextEditor((editor) => {
      if (editor) {
        void tryInterceptGitEditor(editor.document);
      }
    })
  );

  context.subscriptions.push(
    vscode.workspace.onDidChangeWorkspaceFolders(async () => {
      if (!currentSession) {
        return;
      }

      currentSession = (await git.reloadActiveSessionFromRepo(currentSession.repoRoot))
        ?? (await git.refreshSessionFromRepo(currentSession.repoRoot))
        ?? currentSession;
      panel.update(currentSession);
    })
  );

  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration("interactiveRebaseEditor.reverseCommitOrder") && currentSession) {
        panel.update(currentSession);
      }
    })
  );

  context.subscriptions.push(
    vscode.window.onDidStartTerminalShellExecution((event) => {
      const commandLine = event.execution.commandLine.value;
      if (!/\bgit\s+rebase\b/u.test(commandLine) || !/(?:\s-i\b|\s--interactive\b)/u.test(commandLine)) {
        return;
      }

      removeTrackedTerminal(event.terminal);
      recentRebaseExecutions.push({
        terminal: event.terminal,
        commandLine,
        cwd: event.execution.cwd?.scheme === "file" ? event.execution.cwd.fsPath : undefined,
        at: Date.now()
      });
    })
  );

  context.subscriptions.push(
    vscode.window.onDidCloseTerminal((terminal) => {
      removeTrackedTerminal(terminal);
    })
  );

  for (const document of vscode.workspace.textDocuments) {
    void tryInterceptGitEditor(document);
  }

  const activeEditor = vscode.window.activeTextEditor;
  if (activeEditor) {
    void tryInterceptGitEditor(activeEditor.document);
  }

  void maybePromptForGitIntegration();

  function removeTrackedTerminal(terminal: vscode.Terminal): void {
    const matches = recentRebaseExecutions
      .map((item, index) => ({ item, index }))
      .filter(({ item }) => item.terminal === terminal)
      .map(({ index }) => index)
      .reverse();

    for (const index of matches) {
      recentRebaseExecutions.splice(index, 1);
    }
  }
}

async function closeDocumentEditor(document: vscode.TextDocument): Promise<void> {
  const visibleEditor = vscode.window.visibleTextEditors.find((editor) => editor.document.uri.toString() === document.uri.toString());
  if (!visibleEditor) {
    return;
  }

  await vscode.window.showTextDocument(document, {
    viewColumn: visibleEditor.viewColumn,
    preserveFocus: false,
    preview: false
  });
  await vscode.commands.executeCommand("workbench.action.closeActiveEditor");
}

function applyPlanPatch(session: RebaseSession, plan: SerializedPlanEntry[]): RebaseSession {
  const patches = new Map(plan.map((entry) => [entry.sha, entry]));
  const patchedEntries = session.plan.map((entry) => {
    const patch = patches.get(entry.sha);
    if (!patch) {
      return entry;
    }

    return {
      ...entry,
      action: patch.action,
      subject: patch.messageDraft.split(/\r?\n/u, 1)[0]?.trim() || entry.subject,
      messageDraft: patch.messageDraft
    };
  });

  const planOrder = session.reorderDisabledReason
    ? session.plan.map((entry) => entry.sha)
    : plan.map((entry) => entry.sha);
  const ordered = [...patchedEntries].sort((left, right) => {
    return planOrder.indexOf(left.sha) - planOrder.indexOf(right.sha);
  });

  return {
    ...session,
    plan: ordered,
    updatedAt: new Date().toISOString()
  };
}

function ensureSession(session: RebaseSession | undefined): asserts session is RebaseSession {
  if (!session) {
    throw new Error("No interactive rebase session is loaded.");
  }
}

async function showError(error: unknown): Promise<void> {
  const message = error instanceof Error ? error.message : String(error);
  await vscode.window.showErrorMessage(message);
}

async function disposeTrackedTerminal(terminal: vscode.Terminal): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (!vscode.window.terminals.includes(terminal)) {
      return;
    }

    if (attempt > 0) {
      try {
        terminal.show(false);
      } catch {
        // Ignore focus failures and keep trying to dispose.
      }
    }

    try {
      terminal.dispose();
    } catch {
      return;
    }

    await delay(100);
  }
}

async function delay(ms: number): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export function deactivate(): void {}

function buildGitSetupCommands(cliCommand: string): string {
  return [
    `git config --global core.editor "${cliCommand}"`,
    `git config --global sequence.editor "${cliCommand}"`
  ].join("\n");
}
