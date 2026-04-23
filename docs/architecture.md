# Repo Architecture Notes

This repo will host a single VS Code extension with a webview-based interactive rebase editor.

## Planned Layers

- extension activation and commands
- Git adapter
- rebase session store
- webview UI
- theme/token adapter

## Planned Entry Paths

- explicit command to start or resume an interactive rebase
- editor interception when Git invokes VS Code during an active rebase

## Core Constraint

- Same-UI commit-message rewording is required scope.

## Keep Out Of Scope

- full commit graph browsing
- PR workflows
- blame/history features unrelated to rebase
