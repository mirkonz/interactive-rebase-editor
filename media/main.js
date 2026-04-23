const vscode = acquireVsCodeApi();

const state = {
  view: undefined,
  expandedSha: undefined,
  focusedEditor: undefined,
  pendingPlanSync: undefined,
  drag: undefined
};

window.addEventListener("message", (event) => {
  const message = event.data;
  if (message?.type !== "state") {
    return;
  }

  captureFocusedEditor();
  state.view = message.state;
  const currentRewordSha = state.view.currentRewordSha;
  if (currentRewordSha) {
    state.expandedSha = currentRewordSha;
  } else if (!state.expandedSha && state.view.session.plan.length > 0) {
    state.expandedSha = undefined;
  }

  render();
});

window.addEventListener("DOMContentLoaded", () => {
  vscode.postMessage({ type: "ready" });
});

function render() {
  const app = document.getElementById("app");
  if (!app || !state.view) {
    return;
  }

  app.innerHTML = "";
  app.appendChild(renderShell(state.view.session));
  restoreFocusedEditor();
}

function renderShell(session) {
  const shell = document.createElement("div");
  shell.className = "shell";
  shell.appendChild(renderHeader(session));
  shell.appendChild(renderTable(session));
  return shell;
}

function renderHeader(session) {
  const header = document.createElement("header");
  header.className = "header";
  const issues = state.view.validationIssues ?? [];

  const titleBlock = document.createElement("div");
  titleBlock.className = "title-block";
  titleBlock.innerHTML = `
    <div class="eyebrow">${escapeHtml(session.repoRoot)}</div>
    <div class="title-row">
      <h1>Interactive Rebase Editor</h1>
      <span class="todo-file-chip">${escapeHtml(session.todoFileName ?? "git-rebase-todo")}</span>
    </div>
    <p>${escapeHtml(session.branchName)} onto ${escapeHtml(session.upstreamRef)}</p>
  `;

  const controls = document.createElement("div");
  controls.className = "header-controls";

  const metaRow = document.createElement("div");
  metaRow.className = "header-meta";

  const phase = document.createElement("div");
  phase.className = "status-chip";
  phase.textContent = formatPhase(session);

  const validation = document.createElement("div");
  validation.className = `validation-status${issues.length === 0 ? " valid" : " invalid"}`;
  validation.textContent = issues.length === 0 ? "Plan is valid" : issues[0];

  metaRow.appendChild(phase);
  metaRow.appendChild(validation);

  const actions = document.createElement("div");
  actions.className = "toolbar";
  actions.appendChild(toolbarButton("Sync", "secondary", () => {
    vscode.postMessage({ type: "refresh" });
  }, "Reload rebase state from Git without discarding your current editor edits."));
  actions.appendChild(toolbarButton("Reset", "secondary", () => {
    flushPlanSync();
    vscode.postMessage({ type: "reset" });
  }, "Discard local edits in this UI and rebuild the plan from the current Git rebase state."));

  if (state.view.canStart) {
    actions.appendChild(toolbarButton("Start Rebase", "primary", () => {
      flushPlanSync();
      vscode.postMessage({ type: "start", plan: serializedPlan() });
    }, "Start the interactive rebase using the current plan shown in this table."));
  }

  if (state.view.canContinue) {
    actions.appendChild(toolbarButton("Continue", "primary", () => {
      flushPlanSync();
      vscode.postMessage({ type: "continue", plan: serializedPlan() });
    }, "Continue the active rebase, applying any edits currently shown here."));
  }

  if (state.view.canAbort) {
    actions.appendChild(toolbarButton("Abort", "danger", () => {
      vscode.postMessage({ type: "abort" });
    }, "Abort the active rebase and restore the branch to its pre-rebase state."));
  }

  header.appendChild(titleBlock);
  controls.appendChild(metaRow);
  controls.appendChild(actions);
  header.appendChild(controls);
  return header;
}

function renderTable(session) {
  const panel = document.createElement("section");
  panel.className = "panel table-panel";

  const warningText = session.editDisabledReason ?? session.reorderDisabledReason;
  if (warningText) {
    const warning = document.createElement("div");
    warning.className = "warning-banner";
    warning.textContent = warningText;
    panel.appendChild(warning);
  }

  const table = document.createElement("div");
  table.className = "rebase-table";

  const headerRow = document.createElement("div");
  headerRow.className = "table-row table-header";
  headerRow.innerHTML = `
    <div class="col-graph">Graph</div>
    <div class="col-action">Action</div>
    <div class="col-details">Details</div>
    <div class="col-date">Date</div>
    <div class="col-author">Author</div>
    <div class="col-commit">Commit</div>
  `;
  table.appendChild(headerRow);

  session.plan.forEach((entry, index) => {
    table.appendChild(renderEntryRow(session, entry, index));
  });

  panel.appendChild(table);
  return panel;
}

function renderEntryRow(session, entry, index) {
  const row = document.createElement("div");
  const expanded = state.expandedSha === entry.sha;
  row.className = `table-row action-${entry.action}${expanded ? " expanded" : ""}${session.currentSha === entry.sha ? " current" : ""}${entry.readOnly ? " read-only" : ""}`;
  row.dataset.reorderable = String(canReorderEntry(session, entry));
  row.dataset.sha = entry.sha;
  row.addEventListener("pointerdown", (event) => {
    if (!canReorderEntry(session, entry) || !canStartRowDrag(event)) {
      return;
    }

    beginRowDrag(event, row, session, entry.sha);
  });

  const graph = document.createElement("div");
  graph.className = "col-graph graph-cell";
  graph.innerHTML = `
    <span class="graph-line"></span>
    <span class="graph-dot${showsGraphDot(entry.action) ? "" : " hidden"}"></span>
    <span class="graph-arrow${showsGraphArrow(entry.action) ? "" : " hidden"}"></span>
    <span class="graph-index">${String(index + 1).padStart(2, "0")}</span>
  `;

  const actionCell = document.createElement("div");
  actionCell.className = "col-action action-cell";

  const details = document.createElement("div");
  details.className = "col-details details-cell";

  const action = document.createElement("select");
  action.className = `action-select action-${entry.action}`;
  action.disabled = !canEditEntry(session, entry);
  action.addEventListener("pointerdown", (event) => event.stopPropagation());
  action.addEventListener("click", (event) => event.stopPropagation());
  ["pick", "reword", "edit", "squash", "fixup", "drop"].forEach((name) => {
    const option = document.createElement("option");
    option.value = name;
    option.textContent = name;
    option.selected = entry.action === name;
    action.appendChild(option);
  });

  const actionBadge = document.createElement("span");
  actionBadge.className = `action-badge action-${entry.action}`;
  actionBadge.textContent = actionLabel(entry.action);

  action.addEventListener("change", () => {
    entry.action = action.value;
    applyActionPresentation(row, action, actionBadge, entry);
    syncPlan();
  });

  const actionMain = document.createElement("div");
  actionMain.className = "action-main";
  actionMain.appendChild(action);
  actionMain.appendChild(actionBadge);
  actionCell.appendChild(actionMain);

  if (session.currentSha === entry.sha) {
    const current = document.createElement("span");
    current.className = "current-pill";
    current.textContent = "current";
    actionCell.appendChild(current);
  }

  const editor = document.createElement("textarea");
  editor.className = `message-editor-inline${expanded ? " expanded" : ""}`;
  editor.rows = 1;
  editor.value = entry.messageDraft;
  editor.readOnly = !canEditEntry(session, entry);
  editor.addEventListener("pointerdown", (event) => event.stopPropagation());
  editor.addEventListener("click", (event) => event.stopPropagation());
  editor.addEventListener("focus", () => {
    if (state.expandedSha !== entry.sha) {
      collapseExpandedEditor();
      state.expandedSha = entry.sha;
      row.classList.add("expanded");
      editor.classList.add("expanded");
    }

    autoResizeTextarea(editor, true);
  });
  editor.addEventListener("blur", () => {
    flushPlanSync();
    state.expandedSha = undefined;
    row.classList.remove("expanded");
    editor.classList.remove("expanded");
    autoResizeTextarea(editor, false);
  });
  editor.addEventListener("input", () => {
    entry.messageDraft = editor.value;
    entry.subject = firstLine(editor.value, entry.subject);
    if (entry.action !== "drop" && entry.action !== "reword") {
      entry.action = "reword";
      action.value = "reword";
      applyActionPresentation(row, action, actionBadge, entry);
    }

    autoResizeTextarea(editor, true);
    schedulePlanSync();
  });
  autoResizeTextarea(editor, expanded);

  details.appendChild(editor);

  const date = document.createElement("div");
  date.className = "col-date";
  date.textContent = formatDate(entry.authoredAt);
  date.title = entry.authoredAt;

  const author = document.createElement("div");
  author.className = "col-author";
  author.textContent = entry.authorName || "Unknown";
  author.title = entry.authorName || "Unknown";

  const commit = document.createElement("div");
  commit.className = "col-commit";
  commit.textContent = entry.shortSha;

  row.appendChild(graph);
  row.appendChild(actionCell);
  row.appendChild(details);
  row.appendChild(date);
  row.appendChild(author);
  row.appendChild(commit);

  return row;
}

function toolbarButton(label, tone, onClick, tooltip) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `toolbar-button ${tone}`;
  button.textContent = label;
  if (tooltip) {
    button.title = tooltip;
    button.dataset.tooltip = tooltip;
    button.setAttribute("aria-label", tooltip);
  }
  button.addEventListener("click", onClick);
  return button;
}

function serializedPlan() {
  return state.view.session.plan.map((entry) => ({
    sha: entry.sha,
    action: entry.action,
    messageDraft: entry.messageDraft
  }));
}

function syncPlan() {
  vscode.postMessage({ type: "planChanged", plan: serializedPlan() });
}

function schedulePlanSync() {
  if (state.pendingPlanSync !== undefined) {
    clearTimeout(state.pendingPlanSync);
  }

  state.pendingPlanSync = window.setTimeout(() => {
    state.pendingPlanSync = undefined;
    syncPlan();
  }, 120);
}

function flushPlanSync() {
  if (state.pendingPlanSync !== undefined) {
    clearTimeout(state.pendingPlanSync);
    state.pendingPlanSync = undefined;
    syncPlan();
  }
}

function reorderPlan(sourceSha, insertionIndex) {
  const session = state.view.session;
  const movable = session.plan.filter((entry) => canReorderEntry(session, entry));
  const locked = session.plan.filter((entry) => !canReorderEntry(session, entry));
  const sourceIndex = movable.findIndex((entry) => entry.sha === sourceSha);
  if (sourceIndex === -1) {
    return;
  }

  const nextMovable = [...movable];
  const [moved] = nextMovable.splice(sourceIndex, 1);
  const boundedIndex = clamp(insertionIndex, 0, nextMovable.length);
  nextMovable.splice(boundedIndex, 0, moved);
  state.view.session.plan = [...locked, ...nextMovable];
  syncPlan();
  render();
}

function canEditEntry(session, entry) {
  if (entry.readOnly || session.editDisabledReason || session.phase === "finished" || session.phase === "running") {
    return false;
  }

  return true;
}

function canReorderEntry(session, entry) {
  if (!canEditEntry(session, entry) || session.reorderDisabledReason) {
    return false;
  }

  if (!session.currentSha) {
    return true;
  }

  const currentIndex = session.plan.findIndex((item) => item.sha === session.currentSha);
  const entryIndex = session.plan.findIndex((item) => item.sha === entry.sha);
  return currentIndex === -1 || entryIndex > currentIndex;
}

function applyActionPresentation(row, actionSelect, actionBadge, entry) {
  row.className = row.className.replace(/\baction-\w+\b/gu, "").trim();
  row.classList.add(`action-${entry.action}`);
  actionSelect.className = `action-select action-${entry.action}`;
  actionBadge.className = `action-badge action-${entry.action}`;
  actionBadge.textContent = actionLabel(entry.action);
  const graphDot = row.querySelector(".graph-dot");
  if (graphDot) {
    graphDot.classList.toggle("hidden", !showsGraphDot(entry.action));
  }
  const graphArrow = row.querySelector(".graph-arrow");
  if (graphArrow) {
    graphArrow.classList.toggle("hidden", !showsGraphArrow(entry.action));
  }
}

function actionLabel(action) {
  switch (action) {
    case "pick":
      return "keep";
    case "reword":
      return "rewrite";
    case "edit":
      return "pause";
    case "squash":
      return "merge";
    case "fixup":
      return "fixup";
    case "drop":
      return "drop";
    default:
      return action;
  }
}

function showsGraphDot(action) {
  return !["squash", "fixup", "drop"].includes(action);
}

function showsGraphArrow(action) {
  return ["squash", "fixup"].includes(action);
}

function formatPhase(session) {
  if (session.phase === "paused" && !session.currentSha) {
    return "editing todo";
  }

  switch (session.phase) {
    case "planning":
      return "planning";
    case "running":
      return "running";
    case "paused":
      return "paused";
    case "paused_for_reword":
      return "paused for reword";
    case "conflicted":
      return "conflicts";
    case "finished":
      return "finished";
    default:
      return session.phase;
  }
}

function formatDate(value) {
  if (!value) {
    return "Unknown";
  }

  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return value;
  }

  return new Intl.DateTimeFormat(undefined, {
    year: "numeric",
    month: "short",
    day: "2-digit"
  }).format(parsed);
}

function firstLine(value, fallback = "") {
  const line = value.split(/\r?\n/u, 1)[0]?.trim() ?? "";
  return line.length > 0 ? line : fallback;
}

function autoResizeTextarea(textarea, expanded) {
  textarea.style.height = "0px";
  const lineHeight = 20;
  const verticalPadding = 10;
  const targetHeight = expanded ? Math.max(textarea.scrollHeight, lineHeight * 3 + verticalPadding) : lineHeight + verticalPadding;
  textarea.style.height = `${targetHeight}px`;
}

function canStartRowDrag(event) {
  if (event.button !== 0) {
    return false;
  }

  const target = event.target;
  if (!(target instanceof Element)) {
    return false;
  }

  return !target.closest("select, textarea, button, option");
}

function beginRowDrag(event, row, session, sourceSha) {
  if (state.drag) {
    return;
  }

  const table = row.closest(".rebase-table");
  if (!(table instanceof HTMLElement)) {
    return;
  }

  const bounds = getDraggableBounds(table, sourceSha);
  if (!bounds) {
    return;
  }

  const pointerId = event.pointerId;
  const startY = clamp(event.clientY, bounds.top, bounds.bottom);

  state.drag = {
    pointerId,
    row,
    table,
    session,
    sourceSha,
    startY,
    currentY: startY,
    bounds,
    rowHeight: row.getBoundingClientRect().height,
    insertionIndex: getInsertionIndex(table, sourceSha, startY),
    showGap: false,
    placeholder: createDragPlaceholder(row.getBoundingClientRect().height),
    preview: createDragPreview(row),
    lastPointerY: startY,
    autoScrollFrame: undefined
  };

  row.setPointerCapture(pointerId);
  row.classList.add("dragging-origin");
  state.drag.preview.style.left = `${row.getBoundingClientRect().left}px`;
  state.drag.preview.style.top = `${row.getBoundingClientRect().top}px`;
  state.drag.preview.style.width = `${row.getBoundingClientRect().width}px`;
  document.body.appendChild(state.drag.preview);
  document.body.classList.add("is-row-dragging");
  updateDragPreview();

  const handleMove = (moveEvent) => {
    if (!state.drag || moveEvent.pointerId !== pointerId) {
      return;
    }

    moveEvent.preventDefault();
    state.drag.lastPointerY = moveEvent.clientY;
    updateDraggedRowPosition(sourceSha);
    ensureAutoScroll();
  };

  const handleEnd = (endEvent) => {
    if (!state.drag || endEvent.pointerId !== pointerId) {
      return;
    }

    endEvent.preventDefault();
    cleanupRowDrag();
  };

  const cleanupRowDrag = () => {
    const drag = state.drag;
    if (!drag) {
      return;
    }

    row.removeEventListener("pointermove", handleMove);
    row.removeEventListener("pointerup", handleEnd);
    row.removeEventListener("pointercancel", handleEnd);
    row.removeEventListener("lostpointercapture", handleEnd);

    row.classList.remove("dragging-origin");
    document.body.classList.remove("is-row-dragging");
    drag.placeholder.remove();
    drag.preview.remove();
    stopAutoScroll();

    const sourceIndex = drag.session.plan
      .filter((entry) => canReorderEntry(drag.session, entry))
      .findIndex((entry) => entry.sha === drag.sourceSha);
    const targetIndex = drag.insertionIndex;

    clearDragPreview();
    state.drag = undefined;

    if (sourceIndex !== -1 && targetIndex !== sourceIndex) {
      reorderPlan(sourceSha, targetIndex);
    }
  };

  row.addEventListener("pointermove", handleMove);
  row.addEventListener("pointerup", handleEnd);
  row.addEventListener("pointercancel", handleEnd);
  row.addEventListener("lostpointercapture", handleEnd);
}

function updateDragPreview() {
  if (!state.drag) {
    return;
  }

  if (!state.drag.showGap) {
    state.drag.placeholder.remove();
    return;
  }

  const rows = getReorderableRows(state.drag.table, state.drag.sourceSha);
  if (rows.length === 0) {
    state.drag.placeholder.remove();
    return;
  }

  const { table, placeholder } = state.drag;

  if (state.drag.insertionIndex >= rows.length) {
    const lastRow = rows.at(-1);
    const sourceRow = state.drag.row;
    const reorderableRows = [...table.querySelectorAll(".table-row[data-sha][data-reorderable='true']")];
    const lastReorderableRow = reorderableRows.at(-1);
    if (sourceRow.parentElement === table && sourceRow === lastReorderableRow) {
      const insertBeforeNode = sourceRow.nextSibling === placeholder ? placeholder.nextSibling : sourceRow.nextSibling;
      table.insertBefore(placeholder, insertBeforeNode);
      return;
    }

    if (lastRow instanceof HTMLElement && lastRow.parentElement === table) {
      table.insertBefore(placeholder, lastRow.nextSibling);
    }
    return;
  }

  const nextRow = rows[state.drag.insertionIndex];
  if (nextRow instanceof HTMLElement && nextRow.parentElement === table) {
    table.insertBefore(placeholder, nextRow);
  }
}

function updateDraggedRowPosition(sourceSha) {
  if (!state.drag) {
    return;
  }

  const nextBounds = getDraggableBounds(state.drag.table, sourceSha);
  if (nextBounds) {
    state.drag.bounds = nextBounds;
  }

  const currentY = clamp(state.drag.lastPointerY, state.drag.bounds.top, state.drag.bounds.bottom);
  state.drag.currentY = currentY;
  state.drag.preview.style.top = `${currentY - state.drag.rowHeight / 2}px`;
  const placement = getDragPlacement(state.drag.table, sourceSha, currentY);
  state.drag.insertionIndex = placement.insertionIndex;
  state.drag.showGap = placement.showGap;
  updateDragPreview();
}

function clearDragPreview() {
  state.drag?.placeholder.remove();
}

function getReorderableRows(table, sourceSha) {
  return [...table.querySelectorAll(".table-row[data-sha][data-reorderable='true']")].filter((row) => row.dataset.sha !== sourceSha);
}

function getDraggableBounds(table, sourceSha) {
  const rows = [...table.querySelectorAll(".table-row[data-sha][data-reorderable='true']")];
  const sourceRow = table.querySelector(`.table-row[data-sha="${cssEscape(sourceSha)}"]`);
  if (!(sourceRow instanceof HTMLElement)) {
    return undefined;
  }

  const firstRect = (rows[0] ?? sourceRow).getBoundingClientRect();
  const lastRect = (rows.at(-1) ?? sourceRow).getBoundingClientRect();
  const sourceRect = sourceRow.getBoundingClientRect();

  return {
    top: firstRect.top - sourceRect.height,
    bottom: lastRect.bottom + sourceRect.height
  };
}

function getDragPlacement(table, sourceSha, pointerY) {
  const allRows = [...table.querySelectorAll(".table-row[data-sha][data-reorderable='true']")];
  const sourceRow = table.querySelector(`.table-row[data-sha="${cssEscape(sourceSha)}"]`);
  if (!(sourceRow instanceof HTMLElement)) {
    return { insertionIndex: 0, showGap: false };
  }

  const sourceRect = sourceRow.getBoundingClientRect();
  const otherRows = allRows.filter((row) => row.dataset.sha !== sourceSha);
  const isInsideSourceRow = pointerY >= sourceRect.top && pointerY <= sourceRect.bottom;

  for (let index = 0; index < otherRows.length; index += 1) {
    const rect = otherRows[index].getBoundingClientRect();
    if (pointerY < rect.top + rect.height / 2) {
      return {
        insertionIndex: index,
        showGap: !isInsideSourceRow
      };
    }
  }

  return {
    insertionIndex: otherRows.length,
    showGap: !isInsideSourceRow
  };
}

function createDragPlaceholder(height) {
  const placeholder = document.createElement("div");
  placeholder.className = "drag-placeholder";
  placeholder.style.height = `${height}px`;
  return placeholder;
}

function createDragPreview(row) {
  const preview = row.cloneNode(true);
  preview.classList.add("drag-preview");
  preview.classList.remove("expanded", "current", "read-only");
  return preview;
}

function collapseExpandedEditor() {
  if (!state.expandedSha) {
    return;
  }

  const expandedRow = document.querySelector(`.table-row[data-sha="${cssEscape(state.expandedSha)}"]`);
  const expandedEditor = expandedRow?.querySelector(".message-editor-inline");
  expandedRow?.classList.remove("expanded");
  if (expandedEditor instanceof HTMLTextAreaElement) {
    expandedEditor.classList.remove("expanded");
    autoResizeTextarea(expandedEditor, false);
  }
}

function ensureAutoScroll() {
  if (state.drag?.autoScrollFrame !== undefined) {
    return;
  }

  const tick = () => {
    if (!state.drag) {
      return;
    }

    const threshold = 48;
    const maxStep = 18;
    const viewportHeight = window.innerHeight;
    let delta = 0;

    if (state.drag.lastPointerY < threshold) {
      delta = -Math.ceil(((threshold - state.drag.lastPointerY) / threshold) * maxStep);
    } else if (viewportHeight - state.drag.lastPointerY < threshold) {
      delta = Math.ceil(((threshold - (viewportHeight - state.drag.lastPointerY)) / threshold) * maxStep);
    }

    if (delta !== 0) {
      window.scrollBy(0, delta);
      updateDraggedRowPosition(state.drag.sourceSha);
      state.drag.autoScrollFrame = window.requestAnimationFrame(tick);
      return;
    }

    state.drag.autoScrollFrame = undefined;
  };

  state.drag.autoScrollFrame = window.requestAnimationFrame(tick);
}

function stopAutoScroll() {
  if (state.drag?.autoScrollFrame !== undefined) {
    window.cancelAnimationFrame(state.drag.autoScrollFrame);
    state.drag.autoScrollFrame = undefined;
  }
}

function getInsertionIndex(table, sourceSha, pointerY) {
  const rows = getReorderableRows(table, sourceSha);
  for (let index = 0; index < rows.length; index += 1) {
    const rect = rows[index].getBoundingClientRect();
    if (pointerY < rect.top + rect.height / 2) {
      return index;
    }
  }

  return rows.length;
}

function captureFocusedEditor() {
  const active = document.activeElement;
  if (!(active instanceof HTMLTextAreaElement)) {
    state.focusedEditor = undefined;
    return;
  }

  const row = active.closest(".table-row");
  const sha = row?.dataset.sha;
  if (!sha) {
    state.focusedEditor = undefined;
    return;
  }

  state.focusedEditor = {
    sha,
    selectionStart: active.selectionStart ?? active.value.length,
    selectionEnd: active.selectionEnd ?? active.value.length,
    scrollTop: active.scrollTop
  };
}

function restoreFocusedEditor() {
  if (!state.focusedEditor) {
    return;
  }

  const editor = document.querySelector(`.table-row[data-sha="${cssEscape(state.focusedEditor.sha)}"] .message-editor-inline`);
  if (!(editor instanceof HTMLTextAreaElement)) {
    state.focusedEditor = undefined;
    return;
  }

  editor.focus();
  editor.selectionStart = Math.min(state.focusedEditor.selectionStart, editor.value.length);
  editor.selectionEnd = Math.min(state.focusedEditor.selectionEnd, editor.value.length);
  editor.scrollTop = state.focusedEditor.scrollTop;
  autoResizeTextarea(editor, state.expandedSha === state.focusedEditor.sha);
}

function cssEscape(value) {
  if (window.CSS?.escape) {
    return window.CSS.escape(value);
  }

  return value.replace(/["\\.#:[\]()]/gu, "\\$&");
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function escapeHtml(value) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}
