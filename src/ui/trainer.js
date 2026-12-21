import { Chess, DEFAULT_POSITION } from "chess.js";
import { ChessBoard } from "../chess/board.js";
import {
  commentsFromPgn,
  parseHeaders,
  parseLine,
  positionForPgn,
} from "../chess/pgn.js";
import { deleteRecord, getAll, put } from "../core/db.js";
import { formatDuration, escapeHtml, uid } from "../core/utils.js";
import { scheduleAutomaticBackup } from "../core/backup.js";
import { appRoot, closeDialog, openDialog, showToast } from "./dom.js";

const replyDelay = 300;

function getStartPosition(entry) {
  if (entry.type === "puzzle" || entry.type === "diagram") return entry.fen;
  if (entry.type === "game") return entry.startFen || positionForPgn(entry.pgn);
  return DEFAULT_POSITION;
}

function getPgn(entry) {
  return entry.type === "puzzle" ? entry.solutionPgn : entry.pgn;
}

function expectedMovesFor(entry) {
  const pgn = getPgn(entry);
  if (!pgn) return [];
  return parseLine(pgn, getStartPosition(entry));
}

function initialMode(entry) {
  if (entry.type === "puzzle") return "train";
  if (entry.type === "line" || entry.type === "game") return "train";
  return "view";
}

function colorName(color) {
  return color === "white" || color === "w" ? "White" : "Black";
}

function calcAccuracy(firstTry, expected) {
  return expected ? Math.round((firstTry / expected) * 100) : 0;
}

function sessionSummary(session) {
  const accuracy = session.accuracy ?? 0;
  return `${accuracy}% first-try accuracy · ${session.mistakes || 0} mistakes · ${session.attemptCount || 1} attempt${(session.attemptCount || 1) === 1 ? "" : "s"} · ${formatDuration(session.durationSeconds || 0)}`;
}

export async function openActivity(entry, handlers = {}) {
  const sessions = await getAll("sessions");
  const priorSessions = sessions.filter(
    (item) => item.entryId === entry.id && item.status === "completed",
  );
  const startFen = getStartPosition(entry);
  const pgn = getPgn(entry) || "";
  const moves =
    entry.type === "diagram" || entry.type === "note"
      ? []
      : expectedMovesFor(entry);
  const headers = entry.type === "game" ? parseHeaders(entry.pgn || "") : {};
  let mode = initialMode(entry);
  let game = new Chess(startFen);
  let userSide =
    entry.type === "puzzle"
      ? entry.solveSide || (game.turn() === "w" ? "white" : "black")
      : entry.trainSide || "white";
  let orientation =
    ["puzzle", "line", "game"].includes(entry.type) && userSide === "black"
      ? "black"
      : "white";
  let board;
  let selectedMoveIndex = 0;
  let scratchMoves = [];
  let scratchCursor = 0;
  let marks = [];
  let activeSession = null;
  let sessionSaveChain = Promise.resolve();
  let sessionTimer = null;
  let wrongMoveCountForCurrent = 0;
  let completed = false;
  let showNames = entry.showPlayerNames !== false;
  let moveContextMenu = null;
  let analysisRenderToken = 0;
  let commentSortOrder = "oldest";

  function hasTrainingMove() {
    return Boolean(
      activeSession?.moveRecords.some((record) => !record.automatic),
    );
  }

  function persistSessionProgress() {
    if (!activeSession || completed || !hasTrainingMove())
      return sessionSaveChain;
    activeSession.durationSeconds = Math.max(
      0,
      Math.floor((Date.now() - Date.parse(activeSession.startedAt)) / 1000),
    );
    const snapshot = {
      ...activeSession,
      moveRecords: [...activeSession.moveRecords],
    };
    sessionSaveChain = sessionSaveChain
      .catch(() => {})
      .then(() => put("sessions", snapshot))
      .then(() => scheduleAutomaticBackup())
      .catch((error) =>
        showToast(
          error.message || "Could not save training progress.",
          "error",
        ),
      );
    return sessionSaveChain;
  }

  async function touchEntry() {
    entry.updatedAt = new Date().toISOString();
    await put("entries", entry);
    scheduleAutomaticBackup();
  }

  function safeName(color) {
    const headerName =
      color === "white"
        ? entry.whiteName || headers.White
        : entry.blackName || headers.Black;
    return showNames && headerName ? headerName : colorName(color);
  }

  function startTraining() {
    if (activeSession && !completed) return;
    game = new Chess(startFen);
    activeSession = {
      id: uid(),
      entryId: entry.id,
      challengeId: entry.challengeId,
      contentVersion: entry.version || 1,
      mode: "train",
      side: userSide,
      startedAt: new Date().toISOString(),
      completedAt: null,
      status: "in-progress",
      expectedUserMoves: moves.filter(
        (move) => move.color === (userSide === "white" ? "w" : "b"),
      ).length,
      correctFirstTryMoves: 0,
      mistakes: 0,
      retries: 0,
      hints: 0,
      attemptCount: 1,
      moveRecords: [],
      accuracy: 0,
      durationSeconds: 0,
      contentSnapshot: {
        title: entry.title,
        type: entry.type,
        pgn,
        fen: startFen,
      },
    };
    selectedMoveIndex = 0;
    scratchMoves = [];
    scratchCursor = 0;
    wrongMoveCountForCurrent = 0;
    completed = false;
    if (sessionTimer) clearInterval(sessionTimer);
    sessionTimer = setInterval(updateTimer, 1000);
    renderTrainingBoard();
    autoPlayOpponents();
  }

  function discardUnstartedTraining() {
    if (sessionTimer) clearInterval(sessionTimer);
    sessionTimer = null;
    activeSession = null;
    completed = false;
    sessionSaveChain = Promise.resolve();
  }

  function resetTraining() {
    discardUnstartedTraining();
    game = new Chess(startFen);
    selectedMoveIndex = 0;
    scratchMoves = [];
    scratchCursor = 0;
    wrongMoveCountForCurrent = 0;
    renderTrainingBoard();
  }

  function updateTimer() {
    if (!activeSession || completed) return;
    const elapsed = Math.floor(
      (Date.now() - new Date(activeSession.startedAt).getTime()) / 1000,
    );
    const timer = appRoot.querySelector("[data-timer]");
    if (timer) timer.textContent = formatDuration(elapsed);
  }

  async function leaveTrainingIfNeeded(message) {
    if (mode !== "train" || !activeSession || completed) return true;
    if (hasTrainingMove()) {
      if (!confirm(message)) return false;
      await finishSession("abandoned");
    } else discardUnstartedTraining();
    return true;
  }

  function renderShell() {
    const noteLayout = entry.type === "note";
    const activityMarkup = noteLayout
      ? `
        <div class="activity-topline">
          <button class="back-link" type="button" data-back>← Back</button>
          <div class="activity-breadcrumb">${escapeHtml(handlers.breadcrumb || "Challenge")}</div>
          <div class="activity-top-actions">
            <button class="button ${entry.completed ? "button-complete" : "button-quiet"} button-small" type="button" data-complete>${entry.completed ? "✓ Completed" : "Mark complete"}</button>
            <button class="icon-button" type="button" data-edit aria-label="Edit">✎</button>
            <button class="icon-button danger-icon" type="button" data-delete aria-label="Delete">⌫</button>
          </div>
        </div>
        <header class="activity-titlebar">
          <div class="activity-title-copy"><div class="type-kicker">${escapeHtml(entry.type)}</div><h1>${escapeHtml(entry.title)}</h1><p class="muted" data-subtitle></p></div>
          <nav class="activity-sibling-nav" data-sibling-nav aria-label="Note navigation">
            <button type="button" data-sibling-prev aria-label="Previous note" ${handlers.previousSibling ? "" : "disabled"}>← Previous</button>
            <span>${handlers.siblingPosition || 1} / ${handlers.siblingCount || 1}</span>
            <button type="button" data-sibling-next aria-label="Next note" ${handlers.nextSibling ? "" : "disabled"}>Next →</button>
          </nav>
        </header>
        <div class="general-activity-layout">
          <main class="general-workspace"><article class="note-reading" data-note-content></article></main>
          <aside class="general-sidepanel" data-sidepanel></aside>
        </div>`
      : `
        <div class="activity-layout">
          <section class="board-panel">
            <div class="board-toolbar" data-board-toolbar></div>
            <div class="board-stage"><div class="board-host" data-board-host></div></div>
          </section>
          <div class="activity-right-column">
            <div class="activity-info-panel">
              <div class="activity-topline">
                <button class="back-link" type="button" data-back>← Back</button>
                <div class="activity-breadcrumb">${escapeHtml(handlers.breadcrumb || "Challenge")}</div>
                <div class="activity-top-actions">
                  <button class="button button-quiet button-small" type="button" data-complete>${entry.completed ? "✓ Completed" : "Mark complete"}</button>
                  <button class="icon-button" type="button" data-edit aria-label="Edit">✎</button>
                  <button class="icon-button danger-icon" type="button" data-delete aria-label="Delete">⌫</button>
                </div>
              </div>
              <header class="activity-titlebar">
                <div class="activity-title-copy"><div class="type-kicker">${escapeHtml(entry.type)}</div><h1>${escapeHtml(entry.title)}</h1><p class="muted" data-subtitle></p></div>
                <div class="mode-switcher" data-mode-switch></div>
              </header>
            </div>
            <aside class="activity-sidepanel" data-sidepanel></aside>
            <div class="analysis-controls-panel"><div class="board-controls" data-board-controls></div><div class="activity-sibling-nav" data-sibling-nav><button type="button" data-sibling-prev aria-label="Previous lesson in this container" title="Previous lesson in this container" ${handlers.previousSibling ? "" : "disabled"}>‹ <span>Prev lesson</span></button><button type="button" data-sibling-next aria-label="Next lesson in this container" title="Next lesson in this container" ${handlers.nextSibling ? "" : "disabled"}><span>Next lesson</span> ›</button></div></div>
          </div>
        </div>
        <div class="completion-strip" data-result-strip></div>`;
    appRoot.innerHTML = `
      <section class="activity-page${noteLayout ? " chess-note-viewer" : ""}" data-mode="${escapeHtml(mode)}" data-entry-type="${escapeHtml(entry.type)}">${activityMarkup}</section>`;
    appRoot.querySelector("[data-back]").addEventListener("click", async () => {
      if (
        !(await leaveTrainingIfNeeded(
          "Leave this training session? Its current result will be saved as incomplete.",
        ))
      )
        return;
      clearInterval(sessionTimer);
      document.removeEventListener("keydown", handleActivityKeydown);
      closeMoveContextMenu();
      handlers.onBack?.();
    });
    appRoot
      .querySelector("[data-complete]")
      .addEventListener("click", async () => {
        const nextCompleted = !entry.completed;
        await handlers.onToggleCompleted?.(nextCompleted);
        entry.completed = nextCompleted;
        const completionButton = appRoot.querySelector("[data-complete]");
        completionButton.textContent = entry.completed
          ? "✓ Completed"
          : "Mark complete";
        if (entry.type === "note") {
          completionButton.classList.toggle("button-complete", entry.completed);
          completionButton.classList.toggle("button-quiet", !entry.completed);
          renderNoteSidepanel();
        }
        if (mode === "train" && !activeSession) renderTrainingBoard();
      });
    appRoot.querySelector("[data-edit]").addEventListener("click", async () => {
      if (
        !(await leaveTrainingIfNeeded(
          "Pause this training session before editing? Its current result will be saved as incomplete.",
        ))
      )
        return;
      clearInterval(sessionTimer);
      document.removeEventListener("keydown", handleActivityKeydown);
      closeMoveContextMenu();
      handlers.onEdit?.(entry);
    });
    appRoot
      .querySelector("[data-delete]")
      .addEventListener("click", async () => {
        if (mode === "train" && activeSession && !completed)
          await finishSession("abandoned");
        clearInterval(sessionTimer);
        document.removeEventListener("keydown", handleActivityKeydown);
        closeMoveContextMenu();
        handlers.onDelete?.(entry);
      });
    const navigateToSibling = async (sibling) => {
      if (!sibling) return;
      if (
        !(await leaveTrainingIfNeeded(
          "Leave this training session? Its current result will be saved as incomplete.",
        ))
      )
        return;
      if (sessionTimer) clearInterval(sessionTimer);
      document.removeEventListener("keydown", handleActivityKeydown);
      closeMoveContextMenu();
      handlers.onNavigate?.(sibling);
    };
    appRoot
      .querySelector("[data-sibling-prev]")
      ?.addEventListener(
        "click",
        () => void navigateToSibling(handlers.previousSibling),
      );
    appRoot
      .querySelector("[data-sibling-next]")
      ?.addEventListener(
        "click",
        () => void navigateToSibling(handlers.nextSibling),
      );
    document.addEventListener("keydown", handleActivityKeydown);
    appRoot.querySelector("[data-subtitle]").textContent =
      entry.type === "game"
        ? `${safeName("white")} vs ${safeName("black")}${headers.Event ? ` · ${headers.Event}` : ""}`
        : entry.type === "puzzle"
          ? `Solve for ${colorName(userSide)}`
          : "";
    renderModes();
    if (!noteLayout) renderToolbar();
    renderModeContent();
  }

  function renderModes() {
    const root = appRoot.querySelector("[data-mode-switch]");
    if (!root) return;
    if (entry.type === "diagram") {
      root.innerHTML = `<button type="button" class="mode-button ${mode === "view" ? "active" : ""}" data-mode="view">Position</button><button type="button" class="mode-button ${mode === "analyse" ? "active" : ""}" data-mode="analyse">Analyse</button>`;
    } else if (entry.type === "note") root.innerHTML = "";
    else
      root.innerHTML = `<button type="button" class="mode-button ${mode === "train" ? "active" : ""}" data-mode="train">${entry.type === "puzzle" ? "Solve" : "Train"}</button><button type="button" class="mode-button ${mode === "analyse" ? "active" : ""}" data-mode="analyse">Analyse</button>`;
    root
      .querySelectorAll("[data-mode]")
      .forEach((button) =>
        button.addEventListener("click", () => switchMode(button.dataset.mode)),
      );
    if ((entry.type === "line" || entry.type === "game") && mode === "train") {
      const side = document.createElement("label");
      side.className = "side-select";
      side.innerHTML = `<span>Play as</span><select data-side><option value="white">White</option><option value="black">Black</option></select>`;
      side.querySelector("select").value = userSide;
      side.querySelector("select").addEventListener("change", async (event) => {
        const nextSide = event.target.value;
        if (
          !(await leaveTrainingIfNeeded(
            "Change the training side? This session will be saved as incomplete.",
          ))
        ) {
          event.target.value = userSide;
          return;
        }
        userSide = nextSide;
        orientation = nextSide;
        if (mode === "train") resetTraining();
      });
      root.append(side);
    }
    if (entry.type === "game") {
      const names = document.createElement("button");
      names.type = "button";
      names.className = "button button-quiet button-small";
      names.textContent = showNames ? "Hide names" : "Show names";
      names.addEventListener("click", () => {
        showNames = !showNames;
        names.textContent = showNames ? "Hide names" : "Show names";
        renderModes();
        renderShellSubtitle();
      });
      root.append(names);
    }
  }

  function renderShellSubtitle() {
    const subtitle = appRoot.querySelector("[data-subtitle]");
    if (subtitle && entry.type === "game")
      subtitle.textContent = `${safeName("white")} vs ${safeName("black")}${headers.Event ? ` · ${headers.Event}` : ""}`;
  }

  function renderToolbar() {
    const toolbar = appRoot.querySelector("[data-board-toolbar]");
    toolbar.hidden = mode === "analyse";
    if (toolbar.hidden) {
      toolbar.innerHTML = "";
      return;
    }
    const toolbarActions =
      mode === "analyse"
        ? ""
        : '<div class="toolbar-actions"><button type="button" class="button button-quiet button-small" data-flip>Flip board</button><button type="button" class="button button-quiet button-small" data-clear-marks>Clear marks</button></div>';
    const help =
      '<small class="mark-help">Right-click a square to circle it; right-drag to draw an arrow.</small>';
    toolbar.innerHTML = `<div><span class="position-label" data-position-label></span>${help}</div>${toolbarActions}`;
    toolbar.querySelector("[data-flip]")?.addEventListener("click", flipBoard);
    toolbar
      .querySelector("[data-clear-marks]")
      ?.addEventListener("click", () => board?.clearMarks());
  }

  function updatePositionLabel() {
    const label = appRoot.querySelector("[data-position-label]");
    if (!label) return;
    const turn = game.turn() === "w" ? "White to move" : "Black to move";
    label.textContent = turn;
  }

  function flipBoard() {
    orientation = orientation === "white" ? "black" : "white";
    board?.update({ orientation });
  }

  function addBoard(gameInstance, canMove, localMarks = marks) {
    const host = appRoot.querySelector("[data-board-host]");
    board = new ChessBoard(host, {
      game: gameInstance,
      orientation,
      canMove,
      marks: localMarks,
      onMove: (move) => {
        if (!canMove) return;
        if (mode === "train") handleBoardMove(move);
        else if (mode === "analyse") handleAnalysisMove(move);
      },
      onMarksChange: (value) => handleMarksChange(value),
    });
    updatePositionLabel();
  }

  function renderTrainingBoard() {
    const host = appRoot.querySelector("[data-board-host]");
    if (!host) return;
    addBoard(game, Boolean(activeSession && !completed), []);
    renderTrainingContent(
      appRoot.querySelector("[data-board-controls]"),
      appRoot.querySelector("[data-sidepanel]"),
      appRoot.querySelector("[data-result-strip]"),
    );
    updatePositionLabel();
  }

  function renderNoteSidepanel() {
    const panel = appRoot.querySelector("[data-sidepanel]");
    if (!panel) return;
    panel.innerHTML = `<h2>Note</h2><p>Use this note as a quick reference.</p>${entry.completed ? '<span class="challenge-completed-badge">✓ Completed</span>' : '<button class="button button-primary" type="button" data-note-studied>Mark as studied</button>'}`;
    panel.querySelector("[data-note-studied]")?.addEventListener("click", () => {
      appRoot.querySelector("[data-complete]").click();
    });
  }

  function renderModeContent() {
    if (entry.type === "note") {
      const content = appRoot.querySelector("[data-note-content]");
      if (!content) return;
      content.innerHTML = `<div class="rich-content">${entry.content || ""}</div><div class="note-source">${entry.source ? `Source: ${escapeHtml(entry.source)}` : ""}</div>`;
      renderNoteSidepanel();
      return;
    }
    const controls = appRoot.querySelector("[data-board-controls]");
    const panel = appRoot.querySelector("[data-sidepanel]");
    const resultStrip = appRoot.querySelector("[data-result-strip]");
    if (!controls || !panel) return;
    if (mode === "train") {
      renderTrainingBoard();
    } else if (mode === "analyse") {
      renderAnalysisContent(controls, panel, resultStrip);
    } else {
      renderStaticContent(controls, panel, resultStrip);
    }
  }

  function renderTrainingContent(controls, panel, resultStrip) {
    const started = Boolean(activeSession);
    controls.innerHTML = started
      ? `<span class="move-progress" data-move-progress></span><button type="button" class="button button-quiet button-small" data-restart>Restart</button><button type="button" class="button button-quiet button-small" data-hint ${completed ? "disabled" : ""}>Hint</button><button type="button" class="button button-quiet button-small" data-reveal ${completed ? "disabled" : ""}>Reveal move</button>`
      : '<span class="move-progress">Training not started</span>';
    controls
      .querySelector("[data-restart]")
      ?.addEventListener("click", async () => {
        if (
          !(await leaveTrainingIfNeeded(
            "Restart this training session? Its current result will be saved as incomplete.",
          ))
        )
          return;
        resetTraining();
      });
    controls.querySelector("[data-hint]")?.addEventListener("click", () => {
      if (!activeSession || completed) return;
      activeSession.hints += 1;
      persistSessionProgress();
      showToast(
        `Expected ${colorName(userSide)} move from ${moves[selectedMoveIndex]?.from || "the current position"}.`,
        "info",
      );
      updateResultPanel(panel);
    });
    controls
      .querySelector("[data-reveal]")
      ?.addEventListener("click", () => revealNextMove());
    const readyStatus = entry.completed ? "COMPLETED" : "READY";
    const startLabel =
      entry.type === "puzzle"
        ? entry.completed
          ? "Solve again"
          : "Start solving"
        : entry.completed
          ? "Train again"
          : "Start training";
    panel.innerHTML = `<div class="session-card"><div class="session-card-heading"><strong>${entry.type === "puzzle" ? "Solve the position" : "Recall the line"}</strong><span class="live-dot" ${started ? "" : "data-ready"}>${started ? (completed ? "COMPLETE" : "LIVE") : readyStatus}</span></div><p class="muted">${entry.type === "puzzle" ? `Find the move for ${colorName(userSide)}.` : `You play ${colorName(userSide)}. The app replies for the other side.`}</p>${!started ? `<div class="training-start-prompt">${entry.completed ? "Already completed. Start again for extra practice." : "Start when you are ready. The timer begins when training starts."}<button type="button" class="button button-primary" data-start-training>${startLabel}</button></div>` : ""}<div class="session-stats"><div><b data-session-mistakes>0</b><small>Mistakes</small></div><div><b data-session-hints>0</b><small>Hints</small></div><div><b data-timer>${started ? "0s" : "—"}</b><small>Time</small></div></div>${started ? '<div class="feedback-box" data-feedback>Make your move on the board.</div>' : ""}<div data-session-result></div><div class="result-history" data-history></div></div>`;
    panel
      .querySelector("[data-start-training]")
      ?.addEventListener("click", () => startTraining());
    resultStrip.innerHTML = "";
    updateTrainingProgress(controls);
    updateResultPanel(panel);
  }

  function updateTrainingProgress(
    controls = appRoot.querySelector("[data-board-controls]"),
  ) {
    const target = controls?.querySelector("[data-move-progress]");
    if (!target || !activeSession) return;
    const total = activeSession.expectedUserMoves || 0;
    const done = activeSession.moveRecords.filter(
      (record) => record.color === userSide && record.correct,
    ).length;
    target.textContent = `${Math.min(done, total)} / ${total} of your moves recalled`;
  }

  function updateResultPanel(
    panel = appRoot.querySelector("[data-sidepanel]"),
  ) {
    if (!panel) return;
    const mistakes = panel.querySelector("[data-session-mistakes]");
    const hints = panel.querySelector("[data-session-hints]");
    if (mistakes && activeSession)
      mistakes.textContent = String(activeSession.mistakes);
    if (hints && activeSession) hints.textContent = String(activeSession.hints);
    const history = panel.querySelector("[data-history]");
    if (!history) return;
    const relevant = priorSessions
      .filter((session) => session.status === "completed")
      .sort((a, b) => (b.completedAt || "").localeCompare(a.completedAt || ""));
    if (!relevant.length) {
      history.innerHTML =
        '<p class="small-muted">Your completed sessions will appear here.</p>';
      return;
    }
    const best = [...relevant].sort(
      (a, b) =>
        (b.accuracy || 0) - (a.accuracy || 0) ||
        (a.mistakes || 0) - (b.mistakes || 0) ||
        (a.durationSeconds || 0) - (b.durationSeconds || 0),
    )[0];
    const latest = relevant[0];
    history.innerHTML = `<div class="history-row"><span>Latest</span><small>${escapeHtml(sessionSummary(latest))}</small></div><div class="history-row"><span>Best</span><small>${escapeHtml(sessionSummary(best))}</small></div>`;
  }

  async function handleBoardMove(move) {
    if (!activeSession || completed) return;
    const expected = moves[selectedMoveIndex];
    if (!expected) return;
    const targetColor = userSide === "white" ? "w" : "b";
    if (expected.color !== targetColor) {
      showFeedback("The app is replying. Wait for its move.", "info");
      return;
    }
    const requestedUci = `${move.from}${move.to}${move.promotion || ""}`;
    if (requestedUci !== expected.uci) {
      wrongMoveCountForCurrent += 1;
      activeSession.mistakes += 1;
      activeSession.moveRecords.push({
        index: selectedMoveIndex,
        color: targetColor,
        uci: requestedUci,
        correct: false,
        at: new Date().toISOString(),
      });
      persistSessionProgress();
      showFeedback(
        "That move is not in this line. Try another move or reveal the answer.",
        "error",
      );
      updateResultPanel();
      return;
    }
    const played = game.move({
      from: move.from,
      to: move.to,
      promotion: move.promotion || "q",
    });
    if (!played) return;
    if (wrongMoveCountForCurrent === 0) activeSession.correctFirstTryMoves += 1;
    else activeSession.retries += wrongMoveCountForCurrent;
    wrongMoveCountForCurrent = 0;
    activeSession.moveRecords.push({
      index: selectedMoveIndex,
      color: targetColor,
      uci: expected.uci,
      correct: true,
      at: new Date().toISOString(),
    });
    activeSession.movesMade = (activeSession.movesMade || 0) + 1;
    persistSessionProgress();
    selectedMoveIndex += 1;
    board?.update({
      game,
      orientation,
      lastMove: [played.from, played.to],
      marks: [],
    });
    showFeedback("Correct.", "success");
    updateTrainingProgress();
    updatePositionLabel();
    scheduleAutomaticBackup();
    autoPlayOpponents();
  }

  function autoPlayOpponents() {
    if (mode !== "train" || completed || !activeSession) return;
    if (selectedMoveIndex >= moves.length) {
      finishSession("completed");
      return;
    }
    const expected = moves[selectedMoveIndex];
    if (!expected) {
      finishSession("completed");
      return;
    }
    if (expected.color === (userSide === "white" ? "w" : "b")) {
      showFeedback(`Your turn: ${colorName(userSide)}.`, "info");
      return;
    }
    showFeedback(
      `${safeName(expected.color === "w" ? "white" : "black")} is replying…`,
      "info",
    );
    setTimeout(() => {
      if (mode !== "train" || completed || !activeSession) return;
      const reply = game.move({
        from: expected.from,
        to: expected.to,
        promotion: expected.promotion || undefined,
      });
      if (!reply) {
        finishSession("error");
        showToast("The saved line could not be replayed.", "error");
        return;
      }
      activeSession.moveRecords.push({
        index: selectedMoveIndex,
        color: expected.color,
        uci: expected.uci,
        correct: true,
        automatic: true,
        at: new Date().toISOString(),
      });
      persistSessionProgress();
      selectedMoveIndex += 1;
      board?.update({
        game,
        orientation,
        lastMove: [reply.from, reply.to],
        marks: [],
      });
      updateTrainingProgress();
      updatePositionLabel();
      if (selectedMoveIndex >= moves.length) finishSession("completed");
      else autoPlayOpponents();
    }, replyDelay);
  }

  function showFeedback(message, tone = "info") {
    const box = appRoot.querySelector("[data-feedback]");
    if (box) {
      box.textContent = message;
      box.className = `feedback-box ${tone}`;
    }
  }

  async function finishSession(status = "completed") {
    if (completed || !activeSession) return;
    if (status !== "completed" && !hasTrainingMove()) {
      discardUnstartedTraining();
      game = new Chess(startFen);
      selectedMoveIndex = 0;
      if (mode === "train") renderTrainingBoard();
      return;
    }
    completed = true;
    if (sessionTimer) clearInterval(sessionTimer);
    activeSession.status = status;
    activeSession.completedAt = new Date().toISOString();
    activeSession.durationSeconds = Math.max(
      0,
      Math.round(
        (Date.parse(activeSession.completedAt) -
          Date.parse(activeSession.startedAt)) /
          1000,
      ),
    );
    activeSession.accuracy = calcAccuracy(
      activeSession.correctFirstTryMoves,
      activeSession.expectedUserMoves,
    );
    activeSession.outcome = status === "completed" ? "completed" : status;
    if (status === "completed") entry.completed = true;
    await sessionSaveChain.catch(() => {});
    await put("sessions", activeSession);
    priorSessions.push(activeSession);
    await touchEntry();
    if (status === "completed") {
      const completionButton = appRoot.querySelector("[data-complete]");
      if (completionButton) completionButton.textContent = "✓ Completed";
    }
    const sessionResult = appRoot.querySelector("[data-session-result]");
    if (sessionResult) {
      const repeatLabel =
        entry.type === "puzzle" ? "Solve again" : "Train again";
      sessionResult.innerHTML = `<div class="result-banner"><div><strong>${status === "completed" ? "Session complete" : "Session ended"}</strong><span>${activeSession.accuracy}% first-try accuracy · ${activeSession.mistakes} mistakes · ${activeSession.hints} hints · ${formatDuration(activeSession.durationSeconds)}</span></div><button type="button" class="button button-secondary" data-new-session>${repeatLabel}</button></div>`;
      sessionResult
        .querySelector("[data-new-session]")
        ?.addEventListener("click", () => startTraining());
    }
    const liveLabel = appRoot.querySelector(".live-dot");
    if (liveLabel)
      liveLabel.textContent = status === "completed" ? "COMPLETE" : "SAVED";
    showFeedback(
      status === "completed"
        ? "Well done. Your result has been saved."
        : "This session has been saved.",
      status === "completed" ? "success" : "info",
    );
    updateResultPanel();
    handlers.onSessionSaved?.(activeSession);
  }

  function revealNextMove() {
    if (!activeSession || completed) return;
    const expected = moves[selectedMoveIndex];
    if (!expected) return finishSession("completed");
    activeSession.hints += 1;
    persistSessionProgress();
    if (expected.color === (userSide === "white" ? "w" : "b")) {
      game.move({
        from: expected.from,
        to: expected.to,
        promotion: expected.promotion || undefined,
      });
      selectedMoveIndex += 1;
    }
    board?.update({
      game,
      orientation,
      lastMove: [expected.from, expected.to],
      marks: [],
    });
    updateTrainingProgress();
    updatePositionLabel();
    autoPlayOpponents();
  }

  async function switchMode(nextMode) {
    if (
      !(await leaveTrainingIfNeeded(
        "Leave this training session? Its current result will be saved as incomplete.",
      ))
    )
      return;
    if (sessionTimer) clearInterval(sessionTimer);
    closeMoveContextMenu();
    mode = nextMode;
    appRoot.querySelector(".activity-page")?.setAttribute("data-mode", mode);
    activeSession = null;
    completed = false;
    game = new Chess(startFen);
    selectedMoveIndex = 0;
    scratchMoves = [];
    scratchCursor = 0;
    marks = [];
    renderModes();
    renderToolbar();
    renderModeContent();
  }

  function renderStaticContent(controls, panel, resultStrip) {
    game = new Chess(startFen);
    controls.innerHTML = `<span class="move-progress">Static position</span><button type="button" class="button button-quiet button-small" data-copy-fen>Copy FEN</button>`;
    controls
      .querySelector("[data-copy-fen]")
      .addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(startFen);
          showToast("FEN copied.", "success");
        } catch {
          showToast("Clipboard access is unavailable in this browser.", "info");
        }
      });
    panel.innerHTML = `<div class="session-card"><strong>Diagram</strong><p>${escapeHtml(entry.caption || "A saved chess position.")}</p><p class="small-muted">Choose Analyse to explore moves, add comments, or mark the board.</p></div>`;
    resultStrip.innerHTML = "";
    marks = [];
    addBoard(game, false, marks);
  }

  async function getVisibleComments(moveIndex, positionFen) {
    const all = await getAll("annotations");
    const markRow = all.find(
      (item) =>
        item.entryId === entry.id &&
        item.kind === "marks" &&
        item.positionFen === positionFen,
    );
    const rows = all.filter(
      (item) =>
        item.entryId === entry.id &&
        item.kind === "comment" &&
        (moveIndex === null
          ? item.positionFen === positionFen
          : item.moveIndex === moveIndex),
    );
    const result = [];
    if (moveIndex !== null && entry.type !== "diagram") {
      const pgnComments = commentsFromPgn(pgn).filter(
        (item) => item.moveIndex === moveIndex,
      );
      const legacyHideAll = rows.some(
        (row) => row.pgnIndex === undefined && (row.deleted || row.text),
      );
      pgnComments.forEach((comment, pgnIndex) => {
        const override = rows.find((row) => row.pgnIndex === pgnIndex);
        if (override) {
          if (!override.deleted && override.text)
            result.push({ ...override, source: "pgn", pgnIndex, moveIndex });
        } else if (!legacyHideAll)
          result.push({
            id: `pgn-${moveIndex}-${pgnIndex}`,
            text: comment.text,
            source: "pgn",
            pgnIndex,
            moveIndex,
            positionFen,
          });
      });
    }
    rows
      .filter((row) => row.pgnIndex === undefined && !row.deleted && row.text)
      .forEach((row) => result.push({ ...row, source: "user" }));
    return { comments: result, marks: markRow?.marks || [] };
  }

  function closeMoveContextMenu() {
    if (!moveContextMenu) return;
    document.removeEventListener("pointerdown", moveContextMenu.onOutside);
    document.removeEventListener("keydown", moveContextMenu.onEscape);
    moveContextMenu.node.remove();
    moveContextMenu = null;
  }

  function showMoveContextMenu(event, ply) {
    event.preventDefault();
    event.stopPropagation();
    closeMoveContextMenu();
    const menu = document.createElement("div");
    menu.className = "move-context-menu";
    menu.setAttribute("role", "menu");
    menu.innerHTML =
      '<button type="button" role="menuitem">Add a comment to this move</button>';
    menu.style.left = `${Math.max(8, Math.min(event.clientX, window.innerWidth - 220))}px`;
    menu.style.top = `${Math.max(8, Math.min(event.clientY, window.innerHeight - 60))}px`;
    document.body.append(menu);
    const onOutside = (outsideEvent) => {
      if (!menu.contains(outsideEvent.target)) closeMoveContextMenu();
    };
    const onEscape = (keyEvent) => {
      if (keyEvent.key === "Escape") closeMoveContextMenu();
    };
    moveContextMenu = { node: menu, onOutside, onEscape };
    document.addEventListener("pointerdown", onOutside);
    document.addEventListener("keydown", onEscape);
    const addCommentButton = menu.querySelector("button");
    let commentActionStarted = false;
    const addCommentToMove = async (actionEvent) => {
      actionEvent.preventDefault();
      actionEvent.stopPropagation();
      if (commentActionStarted) return;
      commentActionStarted = true;
      const move = moves[ply - 1];
      closeMoveContextMenu();
      if (!move) {
        showToast("Could not identify the selected move.", "error");
        return;
      }
      selectedMoveIndex = ply;
      clearExploration();
      try {
        await renderAnalysisContent(
          appRoot.querySelector("[data-board-controls]"),
          appRoot.querySelector("[data-sidepanel]"),
          appRoot.querySelector("[data-result-strip]"),
        );
        openCommentEditor({
          moveIndex: ply - 1,
          positionFen: move.after || startFen,
        });
      } catch (error) {
        showToast(
          error?.message || "Could not open the comment editor.",
          "error",
        );
      }
    };
    addCommentButton.addEventListener("pointerdown", (actionEvent) => {
      if (actionEvent.button === 0) void addCommentToMove(actionEvent);
    });
    addCommentButton.addEventListener("click", (actionEvent) => {
      void addCommentToMove(actionEvent);
    });
  }

  function openCommentEditor(scope, existing = null) {
    const move =
      scope.moveIndex === null || scope.moveIndex === undefined
        ? null
        : moves[scope.moveIndex];
    const label = move
      ? `${scope.moveIndex % 2 === 0 ? `${Math.floor(scope.moveIndex / 2) + 1}.` : ""} ${move.san}`.trim()
      : scope.moveIndex === -1
        ? "starting position"
        : "explored position";
    const body = openDialog({
      title: `${existing ? "Edit" : "Add"} comment${label ? ` · ${label}` : ""}`,
      body: `<form class="comment-editor-form"><label class="field"><span>Comment</span><textarea name="text" rows="5" required placeholder="Explain the idea, plan, or alternative…">${escapeHtml(existing?.text || "")}</textarea></label><div class="form-error" data-comment-error></div><div class="dialog-actions"><button type="button" class="button button-quiet" data-cancel>Cancel</button><button type="submit" class="button button-primary">Save comment</button></div></form>`,
    });
    body.querySelector("[data-cancel]").addEventListener("click", closeDialog);
    body.querySelector("form").addEventListener("submit", async (event) => {
      event.preventDefault();
      const text = String(
        new FormData(event.currentTarget).get("text") || "",
      ).trim();
      if (!text) {
        body.querySelector("[data-comment-error]").textContent =
          "Write a comment before saving.";
        return;
      }
      const all = await getAll("annotations");
      const existingRow =
        existing?.source === "pgn"
          ? all.find(
              (row) =>
                row.entryId === entry.id &&
                row.kind === "comment" &&
                row.moveIndex === scope.moveIndex &&
                row.pgnIndex === existing.pgnIndex,
            )
          : existing
            ? all.find((row) => row.id === existing.id)
            : null;
      const now = new Date().toISOString();
      const row = {
        ...(existingRow || {}),
        id: existingRow?.id || uid(),
        entryId: entry.id,
        challengeId: entry.challengeId,
        moveIndex: scope.moveIndex,
        positionFen: scope.positionFen,
        kind: "comment",
        text,
        ...(existing?.source === "pgn" ? { pgnIndex: existing.pgnIndex } : {}),
        deleted: false,
        createdAt: existingRow?.createdAt || existingRow?.updatedAt || now,
        updatedAt: now,
      };
      await put("annotations", row);
      await touchEntry();
      closeDialog();
      showToast(existing ? "Comment updated." : "Comment saved.");
      renderAnalysisContent(
        appRoot.querySelector("[data-board-controls]"),
        appRoot.querySelector("[data-sidepanel]"),
        appRoot.querySelector("[data-result-strip]"),
      );
    });
  }

  function editComment(id, comments) {
    const comment = comments.find((item) => item.id === id);
    if (comment)
      openCommentEditor(
        {
          moveIndex: comment.moveIndex ?? null,
          positionFen: comment.positionFen || game.fen(),
        },
        comment,
      );
  }

  async function removeComment(id, comments) {
    const comment = comments.find((item) => item.id === id);
    if (!comment) return;
    if (comment.source === "pgn") {
      const all = await getAll("annotations");
      const existing = all.find(
        (row) =>
          row.entryId === entry.id &&
          row.kind === "comment" &&
          row.moveIndex === comment.moveIndex &&
          row.pgnIndex === comment.pgnIndex,
      );
      await put("annotations", {
        ...(existing || {}),
        id: existing?.id || uid(),
        entryId: entry.id,
        challengeId: entry.challengeId,
        moveIndex: comment.moveIndex,
        positionFen: comment.positionFen,
        kind: "comment",
        text: "",
        pgnIndex: comment.pgnIndex,
        deleted: true,
        updatedAt: new Date().toISOString(),
      });
    } else await deleteRecord("annotations", comment.id);
    await touchEntry();
    showToast("Comment deleted.");
    renderAnalysisContent(
      appRoot.querySelector("[data-board-controls]"),
      appRoot.querySelector("[data-sidepanel]"),
      appRoot.querySelector("[data-result-strip]"),
    );
  }

  function clearExploration() {
    scratchMoves = [];
    scratchCursor = 0;
  }

  function stepAnalysis(direction) {
    if (direction < 0) {
      if (scratchCursor > 0) scratchCursor -= 1;
      else if (selectedMoveIndex > 0) {
        selectedMoveIndex -= 1;
        clearExploration();
      }
    } else if (scratchCursor < scratchMoves.length) scratchCursor += 1;
    else if (selectedMoveIndex < moves.length) {
      selectedMoveIndex += 1;
      clearExploration();
    }
    renderAnalysisContent(
      appRoot.querySelector("[data-board-controls]"),
      appRoot.querySelector("[data-sidepanel]"),
      appRoot.querySelector("[data-result-strip]"),
    );
  }

  function jumpToAnalysisPosition(position) {
    selectedMoveIndex = Math.max(0, Math.min(moves.length, position));
    clearExploration();
    renderAnalysisContent(
      appRoot.querySelector("[data-board-controls]"),
      appRoot.querySelector("[data-sidepanel]"),
      appRoot.querySelector("[data-result-strip]"),
    );
  }

  function handleActivityKeydown(event) {
    if (
      mode !== "analyse" ||
      appRoot.querySelector(".dialog-backdrop") ||
      ["INPUT", "TEXTAREA", "SELECT"].includes(event.target?.tagName) ||
      event.target?.isContentEditable
    )
      return;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      stepAnalysis(-1);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      stepAnalysis(1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      jumpToAnalysisPosition(moves.length);
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      jumpToAnalysisPosition(0);
    }
  }

  async function renderAnalysisContent(controls, panel, resultStrip) {
    if (!controls || !panel || !resultStrip) return;
    const renderToken = ++analysisRenderToken;
    selectedMoveIndex = Math.min(selectedMoveIndex, moves.length);
    scratchCursor = Math.min(scratchCursor, scratchMoves.length);
    game = new Chess(startFen);
    let last = null;
    const activeLine = [
      ...moves.slice(0, selectedMoveIndex),
      ...scratchMoves.slice(0, scratchCursor),
    ];
    for (const move of activeLine) {
      const applied = game.move({
        from: move.from,
        to: move.to,
        promotion: move.promotion || undefined,
      });
      if (applied) last = [applied.from, applied.to];
    }
    const currentFen = game.fen();
    const onExploration = scratchCursor > 0;
    const currentMoveIndex =
      onExploration || entry.type === "diagram" ? null : selectedMoveIndex - 1;
    const annotationData = await getVisibleComments(
      currentMoveIndex,
      currentFen,
    );
    if (renderToken !== analysisRenderToken || mode !== "analyse") return;
    const annotations = annotationData.comments;
    const sortedAnnotations = [...annotations].sort((a, b) => {
      const timeA = Date.parse(a.createdAt || a.updatedAt || "") || 0;
      const timeB = Date.parse(b.createdAt || b.updatedAt || "") || 0;
      const timeOrder =
        commentSortOrder === "oldest" ? timeA - timeB : timeB - timeA;
      if (timeOrder) return timeOrder;
      if (a.source === "pgn" && b.source === "pgn")
        return (a.pgnIndex || 0) - (b.pgnIndex || 0);
      return 0;
    });
    marks = annotationData.marks;
    controls.innerHTML = `<div class="analysis-nav-group" aria-label="Move navigation">
      <button type="button" class="nav-icon-button" data-first aria-label="First move" title="First move (↓)">⏮</button>
      <button type="button" class="nav-icon-button" data-prev aria-label="Previous move" title="Previous move (←)">‹</button>
      <span class="analysis-move-position">${selectedMoveIndex}${scratchCursor ? ` + ${scratchCursor}` : ""} / ${moves.length}</span>
      <button type="button" class="nav-icon-button" data-next aria-label="Next move" title="Next move (→)">›</button>
      <button type="button" class="nav-icon-button" data-last aria-label="Final move" title="Final move (↑)">⏭</button>
      <button type="button" class="nav-icon-button nav-menu-button" data-nav-menu aria-label="More analysis controls" title="More controls">☰</button>
      <div class="analysis-control-menu" data-control-menu hidden><button type="button" data-reset-scratch>Reset exploration</button><button type="button" data-flip-analysis>Flip board</button><button type="button" data-clear-analysis-marks>Clear board markings</button><button type="button" data-copy-fen>Copy current FEN</button></div>
    </div>`;
    controls.querySelector("[data-prev]").disabled =
      selectedMoveIndex <= 0 && scratchCursor <= 0;
    controls.querySelector("[data-next]").disabled =
      selectedMoveIndex >= moves.length && scratchCursor >= scratchMoves.length;
    controls
      .querySelector("[data-prev]")
      .addEventListener("click", () => stepAnalysis(-1));
    controls
      .querySelector("[data-next]")
      .addEventListener("click", () => stepAnalysis(1));
    controls
      .querySelector("[data-first]")
      .addEventListener("click", () => jumpToAnalysisPosition(0));
    controls
      .querySelector("[data-last]")
      .addEventListener("click", () => jumpToAnalysisPosition(moves.length));
    controls.querySelector("[data-nav-menu]").addEventListener("click", () => {
      const menu = controls.querySelector("[data-control-menu]");
      menu.hidden = !menu.hidden;
    });
    controls
      .querySelector("[data-reset-scratch]")
      .addEventListener("click", () => {
        clearExploration();
        renderAnalysisContent(controls, panel, resultStrip);
      });
    controls
      .querySelector("[data-flip-analysis]")
      .addEventListener("click", flipBoard);
    controls
      .querySelector("[data-clear-analysis-marks]")
      .addEventListener("click", () => board?.clearMarks());
    controls
      .querySelector("[data-copy-fen]")
      .addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(game.fen());
          showToast("FEN copied.", "success");
        } catch {
          showToast("Clipboard access is unavailable in this browser.", "info");
        }
      });

    const moveButtons = moves
      .map(
        (move, index) =>
          `<button type="button" data-jump="${index + 1}" class="move-chip ${!onExploration && selectedMoveIndex === index + 1 ? "active" : ""}" title="Right-click to add a comment">${index % 2 === 0 ? `${Math.floor(index / 2) + 1}.` : ""} ${escapeHtml(move.san)}</button>`,
      )
      .join("");
    const explorationLine = scratchCursor
      ? `<div class="exploration-line"><strong>Exploring</strong>${scratchMoves
          .slice(0, scratchCursor)
          .map(
            (move, index) =>
              `<span>${index % 2 === 0 ? `${Math.floor((selectedMoveIndex + index) / 2) + 1}.` : ""} ${escapeHtml(move.san)}</span>`,
          )
          .join("")}</div>`
      : "";
    const commentItems = sortedAnnotations
      .map(
        (comment) =>
          `<article class="comment-tile"><div class="comment-tile-text">${escapeHtml(comment.text).replace(/\n/g, "<br>")}</div><div class="comment-tile-actions"><button type="button" data-edit-comment="${escapeHtml(comment.id)}">Edit</button><button type="button" data-delete-comment="${escapeHtml(comment.id)}">Delete</button></div></article>`,
      )
      .join("");
    panel.innerHTML = `<div class="analysis-card"><div class="analysis-heading"><strong>Analyse</strong><span class="analysis-turn-label">${game.turn() === "w" ? "White" : "Black"} to move</span></div>
      <div class="analysis-move-area">${moves.length ? `<div class="move-list" data-move-list>${moveButtons}</div>` : '<p class="small-muted">Explore this position with any legal move.</p>'}${explorationLine}</div>
      <div class="analysis-comment-space" data-comment-space aria-label="Comments for the selected position">${commentItems ? `<div class="comment-sort-toolbar"><span>Comments</span><label><span class="visually-hidden">Sort comments</span><select data-comment-sort aria-label="Sort comments"><option value="oldest" ${commentSortOrder === "oldest" ? "selected" : ""}>Oldest first</option><option value="newest" ${commentSortOrder === "newest" ? "selected" : ""}>Newest first</option></select></label></div><div class="comment-list" aria-live="polite">${commentItems}</div>` : ""}</div>
      </div>`;
    panel
      .querySelector("[data-comment-sort]")
      ?.addEventListener("change", (event) => {
        commentSortOrder =
          event.currentTarget.value === "newest" ? "newest" : "oldest";
        renderAnalysisContent(controls, panel, resultStrip);
      });
    panel.querySelectorAll("[data-jump]").forEach((button) => {
      button.addEventListener("click", () =>
        jumpToAnalysisPosition(Number(button.dataset.jump)),
      );
      button.addEventListener("contextmenu", (event) => {
        event.preventDefault();
        event.stopPropagation();
        showMoveContextMenu(event, Number(button.dataset.jump));
      });
    });
    panel
      .querySelectorAll("[data-edit-comment]")
      .forEach((button) =>
        button.addEventListener("click", () =>
          editComment(button.dataset.editComment, sortedAnnotations),
        ),
      );
    panel
      .querySelectorAll("[data-delete-comment]")
      .forEach((button) =>
        button.addEventListener("click", () =>
          removeComment(button.dataset.deleteComment, sortedAnnotations),
        ),
      );
    resultStrip.innerHTML = "";
    addBoard(game, true, marks);
    if (last)
      board.update({ game, orientation, canMove: true, marks, lastMove: last });
    updatePositionLabel();
  }

  async function handleAnalysisMove(move) {
    try {
      const moveSpec = { from: move.from, to: move.to };
      if (move.promotion) moveSpec.promotion = move.promotion;
      const played = game.move(moveSpec);
      if (!played) return;
      scratchMoves = scratchMoves.slice(0, scratchCursor);
      scratchMoves.push({
        san: played.san,
        from: played.from,
        to: played.to,
        promotion: played.promotion || null,
        fen: game.fen(),
      });
      scratchCursor += 1;
      await renderAnalysisContent(
        appRoot.querySelector("[data-board-controls]"),
        appRoot.querySelector("[data-sidepanel]"),
        appRoot.querySelector("[data-result-strip]"),
      );
    } catch {
      showToast("That move is not legal in this position.", "error");
    }
  }

  async function handleMarksChange(nextMarks) {
    marks = nextMarks;
    if (mode !== "analyse") return;
    const all = await getAll("annotations");
    const positionFen = game.fen();
    const existing = all.find(
      (item) =>
        item.entryId === entry.id &&
        item.kind === "marks" &&
        item.positionFen === positionFen,
    );
    const row = {
      id: existing?.id || uid(),
      entryId: entry.id,
      challengeId: entry.challengeId,
      moveIndex: selectedMoveIndex,
      positionFen,
      kind: "marks",
      marks,
      updatedAt: new Date().toISOString(),
    };
    await put("annotations", row);
    await touchEntry();
  }

  async function renderView() {
    renderShell();
  }

  await renderView();
}
