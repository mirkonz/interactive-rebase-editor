# Dev Notes

## Current State

- The repo now has a real TypeScript extension scaffold and a webview MVP.
- The next coding passes should harden behavior, not recreate the foundation.

## Current Commands

- `npm run lint`
- `npm test`
- `npm run build`
- `npm run build:vsix`
- `npm run smoke:fixture`

## Next Coding Pass

1. Harden active rebase attachment and unmanaged-session recovery.
2. Add merge / `--rebase-merges` detection and disable unsafe reorder.
3. Add manual smoke coverage against a real fixture repo.
4. Decide whether to add explicit `sequence.editor` / `core.editor` interception after the current edit-and-amend reword path is proven stable.

## Private Alpha Path

- Use `docs/private-alpha.md` as the single packaging, install, and manual QA checklist for the current MVP.
- Do not create a second ad hoc release checklist unless the alpha flow actually branches.

## Guardrails

- Keep the product single-purpose.
- Use VS Code theme tokens for styling.
- Prefer explicit Git CLI calls over opaque shell scripts.
- Only add packaging/publishing metadata after the core workflow works.
