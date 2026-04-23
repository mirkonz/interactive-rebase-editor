export type RebaseAction = "pick" | "reword" | "edit" | "squash" | "fixup" | "drop";

export type SessionPhase =
  | "planning"
  | "running"
  | "paused"
  | "paused_for_reword"
  | "conflicted"
  | "finished";

export interface CommitDetails {
  sha: string;
  shortSha: string;
  authorName: string;
  authoredAt: string;
  subject: string;
  body: string;
  parentCount: number;
}

export interface RebasePlanEntry extends CommitDetails {
  action: RebaseAction;
  messageDraft: string;
  originalIndex: number;
  rewordDone: boolean;
  readOnly?: boolean;
}

export interface RepoContext {
  repoRoot: string;
  gitDir: string;
  branchName: string;
  headSha: string;
}

export interface RebaseState {
  active: boolean;
  mode?: "rebase-merge" | "rebase-apply";
  rebaseDir?: string;
  currentSha?: string;
  onto?: string;
  headName?: string;
  hasConflicts: boolean;
  todoPath?: string;
  donePath?: string;
}

export interface RebaseSession {
  id: string;
  repoRoot: string;
  gitDir: string;
  branchName: string;
  upstreamRef: string;
  todoFileName?: string;
  createdAt: string;
  updatedAt: string;
  phase: SessionPhase;
  plan: RebasePlanEntry[];
  currentSha?: string;
  lastError?: string;
  unmanaged?: boolean;
  reorderDisabledReason?: string;
  editDisabledReason?: string;
}

export interface SerializedPlanEntry {
  sha: string;
  action: RebaseAction;
  messageDraft: string;
}

export interface WebviewState {
  session: RebaseSession;
  canStart: boolean;
  canContinue: boolean;
  canAbort: boolean;
  isActiveRebase: boolean;
  currentRewordSha?: string;
  reverseCommitOrder: boolean;
}

export interface GitEditorIntegrationStatus {
  coreEditor?: string;
  sequenceEditor?: string;
  coreEditorMatches: boolean;
  sequenceEditorMatches: boolean;
  fullyConfigured: boolean;
  cliCommand: string;
  cliAvailable: boolean;
}
