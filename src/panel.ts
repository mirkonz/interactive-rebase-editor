import * as vscode from "vscode";

import { planCurrentRewordSha, validatePlan } from "./rebaseTodo";
import { RebaseSession, SerializedPlanEntry, WebviewState } from "./types";

export interface PanelHandlers {
  onPlanChanged(plan: SerializedPlanEntry[]): Promise<void>;
  onStart(plan: SerializedPlanEntry[]): Promise<void>;
  onContinue(plan: SerializedPlanEntry[]): Promise<void>;
  onAbort(): Promise<void>;
  onReset(): Promise<void>;
  onClosed(): Promise<void>;
}

export class InteractiveRebasePanel {
  private panel: vscode.WebviewPanel | undefined;
  private suppressCloseHandler = false;
  private readonly extensionUri: vscode.Uri;
  private readonly handlers: PanelHandlers;

  constructor(extensionUri: vscode.Uri, handlers: PanelHandlers) {
    this.extensionUri = extensionUri;
    this.handlers = handlers;
  }

  reveal(session: RebaseSession): void {
    if (!this.panel) {
      this.panel = vscode.window.createWebviewPanel(
        "interactiveRebaseEditor",
        "Interactive Rebase Editor",
        vscode.ViewColumn.Active,
        {
          enableScripts: true,
          retainContextWhenHidden: true,
          localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, "dist", "media")]
        }
      );
      this.panel.iconPath = vscode.Uri.joinPath(this.extensionUri, "resources", "icon.png");

      this.panel.onDidDispose(() => {
        const shouldNotify = !this.suppressCloseHandler;
        this.suppressCloseHandler = false;
        this.panel = undefined;
        if (shouldNotify) {
          void this.handlers.onClosed();
        }
      });

      this.panel.webview.onDidReceiveMessage(async (message) => {
        switch (message.type) {
          case "ready":
            this.postState(session);
            break;
          case "planChanged":
            await this.handlers.onPlanChanged(message.plan ?? []);
            break;
          case "start":
            await this.handlers.onStart(message.plan ?? []);
            break;
          case "continue":
            await this.handlers.onContinue(message.plan ?? []);
            break;
          case "abort":
            await this.handlers.onAbort();
            break;
          case "reset":
            await this.handlers.onReset();
            break;
          default:
            break;
        }
      });

      this.panel.webview.html = this.renderHtml(this.panel.webview);
    }

    this.panel.title = session.phase === "planning" ? "Interactive Rebase Editor" : "Interactive Rebase In Progress";
    this.panel.reveal(vscode.ViewColumn.Active);
    this.postState(session);
  }

  update(session: RebaseSession): void {
    if (!this.panel) {
      return;
    }

    this.postState(session);
  }

  close(): void {
    if (!this.panel) {
      return;
    }

    this.suppressCloseHandler = true;
    this.panel.dispose();
  }

  private postState(session: RebaseSession): void {
    const issues = validatePlan(session.plan, session.reorderDisabledReason);
    const currentRewordSha = planCurrentRewordSha(session.plan, session.currentSha);
    const reverseCommitOrder = vscode.workspace.getConfiguration("interactiveRebaseEditor").get<boolean>("reverseCommitOrder", true);
    const state: WebviewState & { validationIssues: string[] } = {
      session,
      canStart: session.phase === "planning" && issues.length === 0,
      canContinue: ["paused", "paused_for_reword", "conflicted"].includes(session.phase) && issues.length === 0,
      canAbort: ["running", "paused", "paused_for_reword", "conflicted"].includes(session.phase),
      isActiveRebase: session.phase !== "planning" && session.phase !== "finished",
      currentRewordSha,
      reverseCommitOrder,
      validationIssues: issues
    };

    this.panel?.webview.postMessage({ type: "state", state });
  }

  private renderHtml(webview: vscode.Webview): string {
    const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, "dist", "media", "main.js"));
    const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, "dist", "media", "styles.css"));
    const nonce = String(Date.now());

    return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta
      http-equiv="Content-Security-Policy"
      content="default-src 'none'; img-src ${webview.cspSource} data:; script-src 'nonce-${nonce}'; style-src ${webview.cspSource};"
    />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <link rel="stylesheet" href="${styleUri}" />
    <title>Interactive Rebase Editor</title>
  </head>
  <body>
    <div id="app"></div>
    <script nonce="${nonce}" src="${scriptUri}"></script>
  </body>
</html>`;
  }
}
