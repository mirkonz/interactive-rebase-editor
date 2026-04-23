# Interactive Rebase Editor

Focused VS Code extension for interactive rebase only.

## Product Direction

- Workflow target: GitLens-style interactive rebase editing.
- Visual target: Git Graph-compatible colors, density, and graph-oriented row design.
- Differentiator: reword commit messages inside the same rebase UI instead of showing raw Git text files on the happy path.

## Current State

- Repo onboarded into OpenClaw on 2026-04-22.
- Planning and architecture docs exist.
- A runnable extension MVP now exists with:
  - `Start Rebase` command
  - `Open Active Rebase` command
  - webview plan editor
  - typed rebase todo parser/writer
  - same-UI reword flow implemented by pausing on `edit` and amending before `rebase --continue`

## Canonical Planning Docs

- Project dossier: `/Users/mirko/Code/openclaw-workspace/shared/PROJECTS/interactive-rebase-editor/PROJECT.md`
- Architecture notes: `docs/architecture.md`
- Dev workflow notes: `docs/dev.md`
- Private alpha packaging + QA: `docs/private-alpha.md`

## Scope Guard

- This repo is for the interactive rebase editor only.
- Do not widen into a full Git graph/history client.

## Current Commands

- `npm run lint`
- `npm test`
- `npm run build`
- `npm run build:vsix`
- `npm run smoke:fixture`

## Smoke Coverage

- Manual coexistence smoke steps live in `docs/smoke-testing.md`.
- `npm run smoke:fixture` creates a disposable Git repo for the built-in Git-only and Git Graph-installed scenarios.

## Packaging

- `npm run build:vsix` builds the extension and writes a `.vsix` to `artifacts/`.
- The full private alpha packaging, install, and manual QA path lives in `docs/private-alpha.md`.
