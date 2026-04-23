const vscode = acquireVsCodeApi();

const state = {
  view: undefined,
  expandedSha: undefined,
  drag: undefined,
  baselinePlan: [],
  draftPlan: [],
  undoStack: []
};

window.addEventListener("message", (event) => {
  const message = event.data;
  if (message?.type !== "state") {
    return;
  }

  state.view = message.state;
  state.baselinePlan = clonePlan(message.state.session.plan);
  state.draftPlan = clonePlan(message.state.session.plan);
  state.undoStack = [];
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
  app.appendChild(renderShell(currentSessionView()));
}

function renderShell(session) {
  const shell = document.createElement("div");
  shell.className = `shell${usesReverseCommitOrder() ? " reverse-order" : ""}`;
  shell.appendChild(renderHeader(session));
  shell.appendChild(renderTable(session));
  return shell;
}

function renderHeader(session) {
  const header = document.createElement("header");
  header.className = "header";
  const hasChanges = hasDraftChanges();
  const canContinue = hasChanges && validateDraftPlan(state.draftPlan, session.reorderDisabledReason).length === 0;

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
  metaRow.appendChild(phase);

  const actions = document.createElement("div");
  actions.className = "toolbar";
  actions.appendChild(toolbarButton("Abort", "danger", () => {
    vscode.postMessage({ type: "abort" });
  }, session.phase === "planning"
    ? "Discard this rebase plan and close the editor."
    : "Abort the active rebase and restore the branch to its pre-rebase state.", false));
  actions.appendChild(toolbarButton("Reset", "secondary", () => {
    if (!window.confirm("Discard local changes and reset this editor to the latest rebase state?")) {
      return;
    }

    resetDraftPlan();
    vscode.postMessage({ type: "reset" });
  }, "Discard local changes and reset this editor to the latest rebase state.", !hasChanges));
  actions.appendChild(toolbarButton("Undo", "secondary", () => {
    undoDraftChange();
  }, "Undo the most recent local change in this editor.", state.undoStack.length === 0));
  actions.appendChild(toolbarButton("Continue", "primary", () => {
    flushPlanSync();
    const payload = { plan: serializedPlan() };
    if (session.phase === "planning") {
      vscode.postMessage({ type: "start", ...payload });
      return;
    }

    vscode.postMessage({ type: "continue", ...payload });
  }, session.phase === "planning"
    ? "Start the interactive rebase using the current edited plan."
    : "Continue the active rebase using the current edited plan.", !canContinue));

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
  table.className = `rebase-table${usesReverseCommitOrder() ? " reverse-order" : ""}`;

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

  visiblePlan(session).forEach((entry, index) => {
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
    commitDraftChange();
    entry.action = action.value;
    applyActionPresentation(row, action, actionBadge, entry);
    render();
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

  const messagePreview = document.createElement("div");
  messagePreview.className = "message-preview";
  messagePreview.textContent = entry.subject;
  details.appendChild(messagePreview);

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

function toolbarButton(label, tone, onClick, tooltip, disabled = false) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `toolbar-button ${tone}`;
  button.textContent = label;
  if (tooltip) {
    button.dataset.tooltip = tooltip;
    button.setAttribute("aria-label", tooltip);
  }
  button.disabled = disabled;
  button.addEventListener("click", onClick);
  return button;
}

function serializedPlan() {
  return state.draftPlan.map((entry) => ({
    sha: entry.sha,
    action: entry.action,
    messageDraft: entry.messageDraft
  }));
}

function schedulePlanSync() {
  return undefined;
}

function flushPlanSync() {
  return undefined;
}

function reorderPlan(sourceSha, insertionIndex) {
  const session = currentSessionView();
  const movable = session.plan.filter((entry) => canReorderEntry(session, entry));
  const locked = session.plan.filter((entry) => !canReorderEntry(session, entry));
  const visibleMovable = usesReverseCommitOrder() ? [...movable].reverse() : [...movable];
  const sourceIndex = visibleMovable.findIndex((entry) => entry.sha === sourceSha);
  if (sourceIndex === -1) {
    return;
  }

  const nextVisibleMovable = [...visibleMovable];
  const [moved] = nextVisibleMovable.splice(sourceIndex, 1);
  const boundedIndex = clamp(insertionIndex, 0, nextVisibleMovable.length);
  nextVisibleMovable.splice(boundedIndex, 0, moved);
  const nextMovable = usesReverseCommitOrder() ? [...nextVisibleMovable].reverse() : nextVisibleMovable;
  const nextPlan = [...locked, ...nextMovable];
  if (samePlanOrder(session.plan, nextPlan)) {
    return;
  }

  commitDraftChange();
  state.draftPlan = nextPlan;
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
  switch (session.phase) {
    case "planning":
      return "planning";
    case "running":
      return "running";
    case "paused":
      return "paused";
    case "paused_for_reword":
      return "paused";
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
    insertionIndex: 0,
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

    const sourceIndex = visibleReorderableEntries(drag.session).findIndex((entry) => entry.sha === drag.sourceSha);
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
  if (usesReverseCommitOrder()) {
    preview.classList.add("reverse-order-preview");
  }
  return preview;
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

function currentSessionView() {
  return {
    ...state.view.session,
    plan: state.draftPlan
  };
}

function visiblePlan(session) {
  return usesReverseCommitOrder() ? [...session.plan].reverse() : session.plan;
}

function visibleReorderableEntries(session) {
  const movable = session.plan.filter((entry) => canReorderEntry(session, entry));
  return usesReverseCommitOrder() ? [...movable].reverse() : movable;
}

function usesReverseCommitOrder() {
  return Boolean(state.view?.reverseCommitOrder);
}

function clonePlan(plan) {
  return plan.map((entry) => ({ ...entry }));
}

function hasDraftChanges() {
  return JSON.stringify(serializedPlan()) !== JSON.stringify(state.baselinePlan.map((entry) => ({
    sha: entry.sha,
    action: entry.action,
    messageDraft: entry.messageDraft
  })));
}

function commitDraftChange() {
  state.undoStack.push(clonePlan(state.draftPlan));
}

function resetDraftPlan() {
  state.draftPlan = clonePlan(state.baselinePlan);
  state.undoStack = [];
  render();
}

function undoDraftChange() {
  const previous = state.undoStack.pop();
  if (!previous) {
    return;
  }

  state.draftPlan = previous;
  render();
}

function validateDraftPlan(plan, reorderDisabledReason) {
  const issues = [];
  const seen = new Set();

  if (plan.length === 0) {
    issues.push("The rebase plan is empty.");
  }

  for (const entry of plan) {
    if (seen.has(entry.sha)) {
      issues.push(`Commit ${entry.shortSha} appears more than once.`);
    }
    seen.add(entry.sha);
  }

  if (reorderDisabledReason) {
    const orderChanged = plan.some((entry, index) => entry.originalIndex !== index);
    if (orderChanged) {
      issues.push(reorderDisabledReason);
    }
  }

  return issues;
}

function samePlanOrder(leftPlan, rightPlan) {
  if (leftPlan.length !== rightPlan.length) {
    return false;
  }

  return leftPlan.every((entry, index) => entry.sha === rightPlan[index]?.sha && entry.action === rightPlan[index]?.action);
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
