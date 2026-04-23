# Interactive Rebase Editor

Interactive rebase editing for VS Code with a Git Graph-inspired table UI.

This extension is intentionally narrow in scope: it focuses on editing an interactive rebase plan, not on replacing your full Git history viewer.

## What It Does

- Opens `git-rebase-todo` in a dedicated VS Code editor instead of leaving you in the raw Git todo file.
- Lets you reorder commits and change actions like `pick`, `reword`, `edit`, `squash`, `fixup`, and `drop`.
- Uses a dense graph/table layout designed to sit comfortably beside Git Graph and similar Git extensions.
- Attaches to an already-running interactive rebase and lets you continue or abort it from the same editor.

## Current Scope

- Built for standard interactive rebases.
- Designed to work alongside Git Graph, but does not depend on it.

## Commands

- `Interactive Rebase Editor: Start Rebase`
- `Interactive Rebase Editor: Open Active Rebase`

## Typical Flow

1. Start an interactive rebase from the command palette.
2. Reorder commits or change actions in the table.
3. Press `Continue` to start or continue the rebase with your edited plan.
4. Use `Abort` if you want to stop and restore the branch state.

## Install

If you have a packaged `.vsix`, install it in VS Code with:

1. `Extensions: Install from VSIX...`
2. Select the generated package from `artifacts/`

## Git Setup

This extension works best when Git opens interactive rebase and commit-message files in VS Code.

The extension can guide you through setup:

- It shows a setup prompt when Git is not configured yet.
- Run `Interactive Rebase Editor: Setup Git Integration` from the command palette any time.
- If the VS Code CLI is available in your shell, the extension can configure Git automatically in one click.

Manual setup:

```sh
git config --global core.editor "code --wait"
git config --global sequence.editor "code --wait"
```

If you use VS Code Insiders, replace `code --wait` with `code-insiders --wait`.

## Settings

- `interactiveRebaseEditor.reverseCommitOrder`
  Default: `true`
  Shows the newest commit at the top of the table. Set it to `false` if you prefer oldest-first order.

## Limitations

- Merge-aware interactive rebase commands such as `label` and `merge` are not fully editable in the table.
- Terminal closing is best-effort for tracked VS Code integrated terminals only.

## Contributing

Development and packaging notes live in the `CONTRIBUTING.md` file in this repository.
