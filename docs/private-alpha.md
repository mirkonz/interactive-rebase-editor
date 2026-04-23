# Private Alpha Packaging and QA

This is the single private-alpha path for the current MVP.

## Preconditions

- Node/npm dependencies installed with `npm install`
- VS Code available locally
- No active rebase running in the repo you use for validation

## 1. Build the private VSIX

```bash
npm run build:vsix
```

Expected result:

- the extension builds successfully
- a versioned VSIX is written to `artifacts/interactive-rebase-editor-<version>.vsix`

## 2. Create a disposable validation repo

```bash
npm run smoke:fixture
```

Record the printed values:

- `repoRoot`
- `suggestedRebaseInput`
- `cleanup`

## 3. Install the VSIX into VS Code

Use one of these paths:

- VS Code command palette: `Extensions: Install from VSIX...`
- CLI:

```bash
code --install-extension artifacts/interactive-rebase-editor-<version>.vsix --force
```

If you are rerunning the alpha, reinstall with `--force` so the current local build wins.

## 4. Manual QA checklist

### Scenario A, built-in Git only

- Open the fixture repo in VS Code.
- Disable Git Graph for the workspace if it is installed.
- Run `Interactive Rebase Editor: Start Rebase`.
- Use the printed `suggestedRebaseInput` value.
- Confirm the webview opens with the expected commits.
- Reorder at least two commits.
- Change one commit to `reword`.
- Start the rebase.
- Confirm the raw `git-rebase-todo` editor does not stay open.
- Update the commit message inside the webview.
- Continue and confirm the rebase completes.
- Run `git log --oneline -3` in the fixture repo and confirm the new order and reworded message.

### Scenario B, Git Graph installed

- Reset by creating a fresh fixture repo with `npm run smoke:fixture`.
- Open the new fixture repo in VS Code.
- Ensure Git Graph is enabled.
- Open Git Graph once before starting the rebase.
- Run `Interactive Rebase Editor: Start Rebase`.
- Use the printed `suggestedRebaseInput` value.
- Repeat the reorder plus `reword` flow.
- Confirm the rebase webview still owns the workflow.
- Confirm Git Graph remains usable before and after the rebase.
- Confirm there are no obvious style collisions or command collisions.

## 5. Record the result

For each scenario, capture:

- date/time
- VSIX filename
- scenario name
- pass/fail
- any defect or follow-up note

Then mirror the outcome into the shared project progress log.

## 6. Clean up

Run the printed cleanup command for each disposable fixture repo when finished.

## Exit criteria for the current private alpha

The current MVP is ready for private alpha use when all of these are true:

- `npm run lint` passes
- `npm test` passes
- `npm run build` passes
- `npm run build:vsix` produces a VSIX in `artifacts/`
- both manual scenarios pass on the disposable fixture flow
