import { Chess, DEFAULT_POSITION } from "chess.js";
import { escapeHtml, sanitizeRichText } from "../core/utils.js";
import {
  parseHeaders,
  positionForPgn,
  validateFen,
  parseLine,
} from "../chess/pgn.js";
import { closeDialog, openDialog, showToast } from "./dom.js";

function inputField(
  label,
  name,
  value = "",
  { type = "text", required = false, hint = "", placeholder = "" } = {},
) {
  return `<label class="field"><span>${escapeHtml(label)}${required ? ' <b class="required-mark">*</b>' : ""}</span><input name="${name}" type="${type}" value="${escapeHtml(value)}" ${required ? "required" : ""} placeholder="${escapeHtml(placeholder)}">${hint ? `<small>${escapeHtml(hint)}</small>` : ""}</label>`;
}

function textArea(
  label,
  name,
  value = "",
  { required = false, rows = 5, hint = "", placeholder = "" } = {},
) {
  return `<label class="field"><span>${escapeHtml(label)}${required ? ' <b class="required-mark">*</b>' : ""}</span><textarea name="${name}" rows="${rows}" ${required ? "required" : ""} placeholder="${escapeHtml(placeholder)}">${escapeHtml(value)}</textarea>${hint ? `<small>${escapeHtml(hint)}</small>` : ""}</label>`;
}

function selectField(
  label,
  name,
  value = "white",
  options = [
    ["white", "White"],
    ["black", "Black"],
  ],
  hint = "",
) {
  return `<label class="field"><span>${escapeHtml(label)}</span><select name="${name}">${options.map(([key, title]) => `<option value="${key}" ${String(value).toLowerCase() === key ? "selected" : ""}>${escapeHtml(title)}</option>`).join("")}</select>${hint ? `<small>${escapeHtml(hint)}</small>` : ""}</label>`;
}

function noteEditor(content = "") {
  return `
    <label class="field full-width">
      <span>Note content</span>

      <div class="editor-toolbar" role="toolbar" aria-label="Text formatting">
        <button type="button" data-command="bold"><b>B</b></button>
        <button type="button" data-command="italic"><i>I</i></button>
        <button type="button" data-command="underline"><u>U</u></button>

        <button type="button" data-command="formatBlock" data-value="h2">
          Heading
        </button>

        <button type="button" data-command="insertUnorderedList">
          • List
        </button>

        <button type="button" data-command="insertOrderedList">
          1. List
        </button>

        <button type="button" data-insert-link>
          ↗ Link
        </button>

        <button type="button" data-insert-image>
          ▧ Image
        </button>

        <input
          type="file"
          accept="image/png,image/jpeg,image/gif,image/webp"
          data-editor-image
          hidden
        >
      </div>

      <div
        class="rich-editor"
        contenteditable="true"
        data-rich-editor
      >${content || "<p></p>"}</div>

      <small>
        Add text, images, or both. Images are embedded in the note
        and included in backups. Maximum image size: 5 MB.
      </small>
    </label>
  `;
}

function entryFormMarkup(type, entry = {}) {
  const title = entry.title || "";
  const bodyStart = '<form class="entry-form"><div class="form-grid">';
  let fields = "";
  if (type === "item")
    fields += inputField("Title", "title", title, {
      required: true,
      placeholder: "For example, Lesson 1",
    });
  if (type === "puzzle") {
    fields += inputField("Puzzle name", "title", title, {
      required: true,
      placeholder: "For example, Fork 1",
    });
    fields += textArea("Starting position FEN", "fen", entry.fen || "", {
      required: true,
      rows: 2,
      placeholder: DEFAULT_POSITION,
    });
    fields += textArea("Solution PGN", "solutionPgn", entry.solutionPgn || "", {
      required: true,
      rows: 4,
      hint: "Enter the move sequence from the FEN position. The app will play the opponent replies.",
    });
    fields += selectField(
      "Side to solve",
      "solveSide",
      entry.solveSide || "white",
      [
        ["white", "White"],
        ["black", "Black"],
      ],
      "Defaults to the side to move in the FEN.",
    );
    fields += inputField("Theme / motif", "theme", entry.theme || "", {
      placeholder: "Fork, pin, mate…",
    });
    fields += inputField("Difficulty", "difficulty", entry.difficulty || "", {
      placeholder: "Optional",
    });
    fields += inputField("Tags", "tags", (entry.tags || []).join(", "), {
      placeholder: "Comma-separated",
    });
    fields += textArea("Hint", "hints", entry.hints || "", { rows: 2 });
    fields += inputField("Source", "source", entry.source || "");
  }
  if (type === "line") {
    fields += inputField("Line name", "title", title, {
      required: true,
      placeholder: "Opening, variation, or line name",
    });
    fields += textArea(
      "PGN from the standard starting position",
      "pgn",
      entry.pgn || "",
      {
        required: true,
        rows: 6,
        hint: "Each Line is one named route. Import separate variations as separate Lines.",
      },
    );
    fields += selectField(
      "Side to train",
      "trainSide",
      entry.trainSide || "white",
    );
    fields += inputField("Tags", "tags", (entry.tags || []).join(", "), {
      placeholder: "Comma-separated",
    });
    fields += inputField("Source", "source", entry.source || "");
    fields += textArea("Notes", "notes", entry.notes || "", { rows: 2 });
  }
  if (type === "diagram") {
    fields += inputField("Diagram name", "title", title, { required: true });
    fields += textArea("Position FEN", "fen", entry.fen || "", {
      required: true,
      rows: 2,
      placeholder: DEFAULT_POSITION,
    });
    fields += textArea("Caption / notes", "caption", entry.caption || "", {
      rows: 3,
    });
    fields += inputField("Tags", "tags", (entry.tags || []).join(", "), {
      placeholder: "Comma-separated",
    });
    fields += inputField("Source", "source", entry.source || "");
  }
  if (type === "game") {
    fields += inputField("Game title (optional)", "title", title, {
      placeholder: "Uses PGN player names if left blank",
    });
    fields += textArea("Full-game PGN", "pgn", entry.pgn || "", {
      required: true,
      rows: 8,
      hint: "Player names, event, date, and result are read from PGN headers when available.",
    });
    fields += selectField(
      "Side to train",
      "trainSide",
      entry.trainSide || "white",
    );
    fields += `<label class="checkbox-field"><input name="showPlayerNames" type="checkbox" ${entry.showPlayerNames === false ? "" : "checked"}><span>Show player names</span></label>`;
  }
  if (type === "note") {
    fields += inputField("Note title", "title", title, { required: true });
    fields += `<div class="full-width">${noteEditor(entry.content || "")}</div>`;
    fields += inputField("Tags", "tags", (entry.tags || []).join(", "), {
      placeholder: "Comma-separated",
    });
    fields += inputField("Source", "source", entry.source || "");
  }
  return `${bodyStart}${fields}</div><div class="form-error" data-form-error></div><div class="dialog-actions"><button type="button" class="button button-quiet" data-cancel>Cancel</button><button type="submit" class="button button-primary">${entry.id ? "Save changes" : "Create"}</button></div></form>`;
}

function readForm(form, type) {
  const data = new FormData(form);
  const value = (name) => String(data.get(name) || "").trim();
  const tags = value("tags")
    .split(/[;,]/)
    .map((item) => item.trim())
    .filter(Boolean);
  const result = { title: value("title"), type };
  if (type === "puzzle") {
    const fen = validateFen(value("fen"));
    if (!fen.ok) throw new Error(`FEN is invalid: ${fen.error}`);
    const solutionPgn = value("solutionPgn");
    const moves = parseLine(solutionPgn, fen.fen);
    const solveSide = value("solveSide").toLowerCase();
    if (solveSide !== fen.turn)
      throw new Error(
        `The FEN says ${fen.turn} is to move. Change the FEN or select ${fen.turn}.`,
      );
    return {
      ...result,
      fen: fen.fen,
      solutionPgn,
      solveSide,
      theme: value("theme"),
      difficulty: value("difficulty"),
      tags,
      hints: value("hints"),
      source: value("source"),
      moveCount: moves.length,
    };
  }
  if (type === "line") {
    const pgn = value("pgn");
    const moves = parseLine(pgn, DEFAULT_POSITION);
    return {
      ...result,
      pgn,
      trainSide: value("trainSide"),
      tags,
      source: value("source"),
      notes: value("notes"),
      moveCount: moves.length,
    };
  }
  if (type === "diagram") {
    const fen = validateFen(value("fen"));
    if (!fen.ok) throw new Error(`FEN is invalid: ${fen.error}`);
    return {
      ...result,
      fen: fen.fen,
      caption: value("caption"),
      tags,
      source: value("source"),
    };
  }
  if (type === "game") {
    const pgn = value("pgn");
    const headers = parseHeaders(pgn);
    const startFen = positionForPgn(pgn);
    const moves = parseLine(pgn, startFen);
    return {
      ...result,
      title:
        value("title") ||
        `${headers.White || "White"} vs ${headers.Black || "Black"}`,
      pgn,
      startFen,
      whiteName: headers.White || "White",
      blackName: headers.Black || "Black",
      event: headers.Event || "",
      date: headers.Date || "",
      result: headers.Result || "",
      trainSide: value("trainSide"),
      showPlayerNames: data.has("showPlayerNames"),
      moveCount: moves.length,
    };
  }
  if (type === "note") {
    const editor = form.querySelector("[data-rich-editor]");

    const content = sanitizeRichText(editor?.innerHTML || "");

    const hasText = Boolean(editor?.textContent?.trim());
    const hasImage = Boolean(editor?.querySelector("img"));

    if (!hasText && !hasImage) {
      throw new Error("Add text or an image to the note content.");
    }

    return {
      ...result,
      content,
      tags,
      source: value("source"),
    };
  }
  return result;
}

export function openEntryForm(type, entry, context, onSave) {
  entry = entry || {};
  const body = openDialog({
    title: `${entry?.id ? "Edit" : "Add"} ${type[0].toUpperCase()}${type.slice(1)}`,
    body: entryFormMarkup(type, entry),
    wide: ["puzzle", "line", "game", "note"].includes(type),
  });
  const form = body.querySelector("form");
  const errorBox = body.querySelector("[data-form-error]");
  body.querySelector("[data-cancel]").addEventListener("click", closeDialog);
  if (type === "note") {
    // Text formatting
    body.querySelectorAll("[data-command]").forEach((button) => {
      button.addEventListener("click", () => {
        const editor = body.querySelector("[data-rich-editor]");

        editor.focus();

        if (button.dataset.command === "formatBlock") {
          document.execCommand("formatBlock", false, button.dataset.value);
        } else {
          document.execCommand(button.dataset.command, false, null);
        }
      });
    });

    // Insert hyperlink
    body.querySelector("[data-insert-link]")?.addEventListener("click", () => {
      const href = window.prompt(
        "Paste a web link (https://...) or email link (mailto:)",
      );

      if (!href) return;

      document.execCommand("createLink", false, href);

      body.querySelector("[data-rich-editor]")?.focus();
    });

    // Image insertion
    const imageInput = body.querySelector("[data-editor-image]");

    let savedRange = null;

    body.querySelector("[data-insert-image]")?.addEventListener("click", () => {
      const selection = window.getSelection();

      savedRange = selection?.rangeCount
        ? selection.getRangeAt(0).cloneRange()
        : null;

      imageInput?.click();
    });

    imageInput?.addEventListener("change", () => {
      const file = imageInput.files?.[0];

      if (!file) return;

      if (file.size > 5 * 1024 * 1024) {
        showToast("Images must be 5 MB or smaller.", "error");
        imageInput.value = "";
        return;
      }

      const editor = body.querySelector("[data-rich-editor]");

      const reader = new FileReader();

      reader.onload = () => {
        if (!editor) return;

        editor.focus();

        const selection = window.getSelection();

        if (savedRange && selection) {
          selection.removeAllRanges();
          selection.addRange(savedRange);
        }

        const image = document.createElement("img");

        image.src = String(reader.result);
        image.alt = file.name;

        const active = window.getSelection();

        if (active?.rangeCount) {
          active.getRangeAt(0).insertNode(image);
        } else {
          editor.append(image);
        }

        savedRange = null;
        imageInput.value = "";
      };

      reader.onerror = () => {
        showToast("Could not read this image. Try again.", "error");
      };

      reader.readAsDataURL(file);
    });
  }
  if (type === "puzzle") {
    const fenField = form.elements.fen;
    const sideField = form.elements.solveSide;
    fenField.addEventListener("change", () => {
      const result = validateFen(fenField.value.trim());
      if (result.ok) sideField.value = result.turn;
    });
  }
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    errorBox.textContent = "";
    try {
      const payload = readForm(form, type);
      await onSave(payload);
      closeDialog();
    } catch (error) {
      errorBox.textContent =
        error.message || "Please review the fields and try again.";
    }
  });
  return form;
}

export function showImportDialog(onDownload, onImport) {
  const body = openDialog({
    title: "Import content",
    body: `
    <p class="dialog-copy">The workbook has a separate sheet for each content type. This Import action processes only the selected type's sheet. The example row is ignored.</p>
    <div class="parent-path-help"><strong>How to fill Parent Path</strong><p>Leave it blank to place the entry in the container where you opened Import. Otherwise, enter the Item titles from that container down to the destination, separated by <code>&gt;</code>.</p><ul><li>At the challenge root, <code>Tactics &gt; Forks</code> places a Puzzle under the Item Forks inside Tactics.</li><li>If you opened Import while inside Tactics, enter just <code>Forks</code>.</li><li>For the Items sheet, a blank path creates an Item at the current level. To create nested Items, put each parent title in the child's Parent Path.</li></ul><p>Items can be created together in the Items sheet. For other types, destination Items must already exist.</p></div>
    <div class="import-actions"><button class="button button-secondary" type="button" data-template>Download Excel template</button><label class="button button-primary file-button">Choose completed workbook<input type="file" accept=".xlsx,.xls" data-workbook></label></div>
    <div data-import-preview class="import-preview"></div>`,
    wide: true,
  });
  body.querySelector("[data-template]").addEventListener("click", onDownload);
  const fileInput = body.querySelector("[data-workbook]");
  fileInput.addEventListener("change", async () => {
    const file = fileInput.files?.[0];
    if (file) await onImport(file, body.querySelector("[data-import-preview]"));
  });
  return body;
}

export function showCreateChallengeForm(onSave) {
  const body = openDialog({
    title: "Create a chess challenge",
    body: `<form class="challenge-form">
    <div class="form-grid">
      ${inputField("Challenge name", "title", "", { required: true, placeholder: "For example, Chess Challenge 2027" })}
      ${inputField("Main objective", "objective", "", { placeholder: "Optional" })}
      ${inputField("Start date", "startDate", "", { type: "date" })}
      ${inputField("Target date", "targetDate", "", { type: "date" })}
      <div class="full-width">${textArea("Description", "description", "", { rows: 3 })}</div>
    </div><div class="form-error" data-form-error></div>
    <div class="dialog-actions"><button type="button" class="button button-quiet" data-cancel>Cancel</button><button type="submit" class="button button-primary">Create challenge</button></div>
  </form>`,
  });
  const form = body.querySelector("form");
  body.querySelector("[data-cancel]").addEventListener("click", closeDialog);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const payload = Object.fromEntries(data.entries());
    if (!String(payload.title || "").trim()) {
      body.querySelector("[data-form-error]").textContent =
        "Challenge name is required.";
      return;
    }
    try {
      await onSave({ ...payload, title: payload.title.trim() });
      closeDialog();
    } catch (error) {
      body.querySelector("[data-form-error]").textContent = error.message;
    }
  });
}
