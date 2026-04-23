import { describe, expect, it } from "vitest";

import { analyzeRebaseTodo, draftSubject, parseRebaseTodo, serializeRebaseTodo, validatePlan } from "../src/rebaseTodo";
import { RebasePlanEntry } from "../src/types";

function entry(overrides: Partial<RebasePlanEntry> = {}): RebasePlanEntry {
  return {
    sha: "abc123",
    shortSha: "abc123",
    authorName: "Mirko",
    authoredAt: "2026-04-22T12:00:00Z",
    subject: "Add feature",
    body: "",
    parentCount: 1,
    action: "pick",
    messageDraft: "Add feature",
    originalIndex: 0,
    rewordDone: false,
    ...overrides
  };
}

describe("parseRebaseTodo", () => {
  it("reads supported interactive rebase actions", () => {
    const content = `
pick 1111111 First
reword 2222222 Second
# comment
fixup 3333333 Third
`;

    expect(parseRebaseTodo(content)).toEqual([
      { action: "pick", sha: "1111111", subject: "First" },
      { action: "reword", sha: "2222222", subject: "Second" },
      { action: "fixup", sha: "3333333", subject: "Third" }
    ]);
  });
});

describe("analyzeRebaseTodo", () => {
  it("detects merge-aware commands instead of treating all rebase-merge sessions as special", () => {
    const analysis = analyzeRebaseTodo(`
label branch-point
pick 1111111 First
merge -C deadbeef topic-merge
`);

    expect(analysis.entries).toEqual([{ action: "pick", sha: "1111111", subject: "First" }]);
    expect(analysis.unsupportedCommands).toEqual(["label", "merge"]);
  });
});

describe("serializeRebaseTodo", () => {
  it("maps reword to edit for same-UI reword pauses", () => {
    const todo = serializeRebaseTodo([
      entry(),
      entry({
        sha: "def456",
        shortSha: "def456",
        subject: "Rewrite title",
        messageDraft: "Rewrite title",
        action: "reword"
      })
    ]);

    expect(todo).toContain("pick abc123 Add feature");
    expect(todo).toContain("edit def456 Rewrite title");
  });

  it("uses the draft subject line when serializing the todo", () => {
    const todo = serializeRebaseTodo([
      entry({
        messageDraft: "Refined feature title\n\nBody stays here."
      })
    ]);

    expect(todo).toContain("pick abc123 Refined feature title");
  });
});

describe("draftSubject", () => {
  it("returns the first non-empty draft line when present", () => {
    expect(draftSubject("New title\n\nBody", "Fallback")).toBe("New title");
    expect(draftSubject("", "Fallback")).toBe("Fallback");
  });
});

describe("validatePlan", () => {
  it("rejects empty reword messages", () => {
    const issues = validatePlan([
      entry({
        action: "reword",
        messageDraft: "   "
      })
    ]);

    expect(issues[0]).toContain("cannot use an empty reword message");
  });

  it("rejects reordered plans when merge-safe reorder is disabled", () => {
    const issues = validatePlan(
      [
        entry({ sha: "def456", shortSha: "def456", originalIndex: 1 }),
        entry({ sha: "abc123", shortSha: "abc123", originalIndex: 0 })
      ],
      "Unsafe reorder is disabled for this session."
    );

    expect(issues).toContain("Unsafe reorder is disabled for this session.");
  });
});
