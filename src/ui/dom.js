import { escapeHtml } from "../core/utils.js";

export const appRoot = document.querySelector("#app");
const modalRoot = document.querySelector("#modal-root");
const toastRoot = document.querySelector("#toast-region");

export function showToast(message, tone = "success") {
  const node = document.createElement("div");
  node.className = `toast ${tone}`;
  node.textContent = message;
  toastRoot.append(node);
  setTimeout(() => node.remove(), 4300);
}

export function openDialog({
  title,
  body = "",
  wide = false,
  closeLabel = "Close",
}) {
  closeDialog();
  modalRoot.innerHTML = `
    <div class="dialog-backdrop" data-dismiss="true">
      <section class="dialog ${wide ? "dialog-wide" : ""}" role="dialog" aria-modal="true" aria-label="${escapeHtml(title)}">
        <header class="dialog-header"><h2>${escapeHtml(title)}</h2><button class="icon-button" type="button" data-close aria-label="${escapeHtml(closeLabel)}">×</button></header>
        <div class="dialog-content">${body}</div>
      </section>
    </div>`;
  modalRoot
    .querySelector("[data-close]")
    .addEventListener("click", closeDialog);
  const backdrop = modalRoot.querySelector("[data-dismiss]");
  let beganOutside = false;

  backdrop.addEventListener("pointerdown", (event) => {
    beganOutside = event.target === backdrop && event.button === 0;
  });

  backdrop.addEventListener("click", (event) => {
    const shouldClose = beganOutside && event.target === backdrop;

    beganOutside = false;

    if (shouldClose) {
      closeDialog();
    }
  });
  const dialog = modalRoot.querySelector(".dialog");
  dialog.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeDialog();
  });
  return dialog.querySelector(".dialog-content");
}

export function closeDialog() {
  modalRoot.innerHTML = "";
}

export function setAppContent(html) {
  appRoot.innerHTML = html;
  appRoot.focus({ preventScroll: true });
}

export function confirmAction({
  title,
  message,
  confirmText = "Delete",
  danger = true,
}) {
  return new Promise((resolve) => {
    const body = openDialog({
      title,
      body: `<p class="dialog-copy">${escapeHtml(message)}</p><div class="dialog-actions"><button type="button" class="button button-quiet" data-cancel>Cancel</button><button type="button" class="button ${danger ? "button-danger" : "button-primary"}" data-confirm>${escapeHtml(confirmText)}</button></div>`,
    });
    body.querySelector("[data-cancel]").addEventListener("click", () => {
      closeDialog();
      resolve(false);
    });
    body.querySelector("[data-confirm]").addEventListener("click", () => {
      closeDialog();
      resolve(true);
    });
  });
}
