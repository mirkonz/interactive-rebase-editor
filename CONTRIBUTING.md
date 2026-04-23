# Contributing

## Development Commands

- `npm run lint`
- `npm test`
- `npm run build`
- `npm run build:vsix`
- `npm run smoke:fixture`

## Repo Notes

- The extension entry point is `src/extension.ts`.
- The Git / rebase orchestration lives in `src/git.ts`.
- The webview host is `src/panel.ts`.
- The webview UI lives in `media/main.js` and `media/styles.css`.

## Packaging

- `npm run build:vsix` creates a VSIX in `artifacts/`.
- The extension icon assets live in `resources/`.

## Additional Project Docs

- Architecture notes: `docs/architecture.md`
- Dev workflow notes: `docs/dev.md`
- Smoke testing notes: `docs/smoke-testing.md`
- Private alpha checklist: `docs/private-alpha.md`

## Scope Guard

- Keep this extension limited to interactive rebase editing.
- Do not expand it into a full Git graph or history browser.
