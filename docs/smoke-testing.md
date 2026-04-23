# Smoke Testing

This repo now carries a lightweight manual smoke path for the two coexistence scenarios that matter right now:

1. VS Code with only the built-in Git extension enabled
2. VS Code with Git Graph installed alongside this extension

## Create a disposable fixture repo

```bash
npm run smoke:fixture
```

That prints a temporary repo path plus the suggested upstream input (`HEAD~3`).

## Scenario A: built-in Git only

1. Open the fixture repo in VS Code.
2. Disable Git Graph for the workspace if it is installed.
3. Install the latest private VSIX from `artifacts/` if needed.
4. Run `Interactive Rebase Editor: Start Rebase`.
5. Accept `HEAD~3`.
6. Verify the webview opens and shows the last three commits.
7. Reorder two commits and change one action to `reword`.
8. Start the rebase and confirm the raw `git-rebase-todo` text editor does not remain visible.
9. When the reword stop is reached, update the message in the same webview and continue.
10. Confirm the rebase completes and `git log --oneline -3` reflects the new order/message.

## Scenario B: Git Graph installed

1. Recreate or reset the fixture repo with `npm run smoke:fixture`.
2. Open the repo in VS Code with Git Graph enabled.
3. Open Git Graph once so its views and activation are live.
4. Run `Interactive Rebase Editor: Start Rebase`.
5. Accept `HEAD~3`.
6. Verify the Interactive Rebase Editor webview still opens correctly and keeps its own commands and styling.
7. Repeat the same reorder + `reword` flow from Scenario A.
8. Confirm Git Graph stays installed and usable before and after the rebase.
9. Confirm no command collisions, broken styling, or takeover failures appear.

## Record results

Capture the result in the project progress log with:

- date/time
- scenario run (`built-in-git-only` or `git-graph-installed`)
- pass/fail
- any follow-up defect

## Notes

- This is intentionally manual smoke coverage for now, not a full VS Code integration harness.
- The fixture repo is disposable. Remove it with the printed cleanup command when done.
