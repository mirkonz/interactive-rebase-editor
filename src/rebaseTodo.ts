import { RebaseAction, RebasePlanEntry } from "./types";

const SUPPORTED_ACTIONS = new Set<RebaseAction>([
  "pick",
  "reword",
  "edit",
  "squash",
  "fixup",
  "drop"
]);

export interface ParsedTodoLine {
  action: RebaseAction;
  sha: string;
  subject: string;
}

export interface ParsedTodoAnalysis {
  entries: ParsedTodoLine[];
  unsupportedCommands: string[];
}

export function draftSubject(messageDraft: string, fallback = ""): string {
  const firstLine = messageDraft.split(/\r?\n/u, 1)[0]?.trim() ?? "";
  return firstLine.length > 0 ? firstLine : fallback;
}

export function isSupportedAction(value: string): value is RebaseAction {
  return SUPPORTED_ACTIONS.has(value as RebaseAction);
}

export function parseRebaseTodo(content: string): ParsedTodoLine[] {
  return analyzeRebaseTodo(content).entries;
}

export function analyzeRebaseTodo(content: string): ParsedTodoAnalysis {
  const lines = content
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"));

  const parsed: ParsedTodoLine[] = [];
  const unsupportedCommands = new Set<string>();

  for (const line of lines) {
    const [action, sha, ...subjectParts] = line.split(/\s+/u);
    if (!action || !sha) {
      continue;
    }

    if (!isSupportedAction(action)) {
      unsupportedCommands.add(action);
      continue;
    }

    parsed.push({
      action,
      sha,
      subject: subjectParts.join(" ")
    });
  }

  return {
    entries: parsed,
    unsupportedCommands: [...unsupportedCommands]
  };
}

export function serializeRebaseTodo(plan: RebasePlanEntry[]): string {
  const body = plan
    .map((entry) => {
      const gitAction = entry.action === "reword" ? "edit" : entry.action;
      return `${gitAction} ${entry.sha} ${draftSubject(entry.messageDraft, entry.subject)}`;
    })
    .join("\n");

  return `${body}\n`;
}

export function validatePlan(plan: RebasePlanEntry[], reorderDisabledReason?: string): string[] {
  const issues: string[] = [];
  const seen = new Set<string>();

  if (plan.length === 0) {
    issues.push("The rebase plan is empty.");
  }

  for (const entry of plan) {
    if (seen.has(entry.sha)) {
      issues.push(`Commit ${entry.shortSha} appears more than once.`);
    }
    seen.add(entry.sha);

    if (entry.action === "reword" && entry.messageDraft.trim().length === 0) {
      issues.push(`Commit ${entry.shortSha} cannot use an empty reword message.`);
    }
  }

  if (reorderDisabledReason) {
    const orderChanged = plan.some((entry, index) => entry.originalIndex !== index);
    if (orderChanged) {
      issues.push(reorderDisabledReason);
    }
  }

  return issues;
}

export function planCurrentRewordSha(plan: RebasePlanEntry[], currentSha?: string): string | undefined {
  if (!currentSha) {
    return undefined;
  }

  const match = plan.find((entry) => entry.sha === currentSha && entry.action === "reword" && !entry.rewordDone);
  return match?.sha;
}
