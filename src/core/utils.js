export const TYPES = [
  { id: "item", label: "Item", icon: "▤" },
  { id: "puzzle", label: "Puzzle", icon: "♟" },
  { id: "line", label: "Line", icon: "♜" },
  { id: "diagram", label: "Diagram", icon: "▦" },
  { id: "game", label: "Game", icon: "♞" },
  { id: "note", label: "Note", icon: "✎" },
];

export const TYPE_LABELS = Object.fromEntries(
  TYPES.map((t) => [t.id, t.label]),
);

export function uid() {
  return (
    globalThis.crypto?.randomUUID?.() ??
    `id-${Date.now()}-${Math.random().toString(16).slice(2)}`
  );
}

export function escapeHtml(value = "") {
  return String(value).replace(
    /[&<>"']/g,
    (char) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[char],
  );
}

export function plainText(html = "") {
  const node = document.createElement("div");
  node.innerHTML = html;
  return (node.textContent || "").replace(/\s+/g, " ").trim();
}

export function naturalCompare(a, b) {
  return String(a || "").localeCompare(String(b || ""), undefined, {
    numeric: true,
    sensitivity: "base",
  });
}

export function sortEntries(entries, mode = "manual") {
  const copy = [...entries];
  if (mode === "original")
    return copy.sort((a, b) => {
      const createdDiff =
        (Date.parse(a.createdAt || "") || 0) -
        (Date.parse(b.createdAt || "") || 0);
      return (
        createdDiff ||
        (a.originalOrder ?? a.sortOrder ?? 0) -
          (b.originalOrder ?? b.sortOrder ?? 0) ||
        naturalCompare(a.title, b.title)
      );
    });
  if (mode === "title-asc")
    return copy.sort((a, b) => naturalCompare(a.title, b.title));
  if (mode === "title-desc")
    return copy.sort((a, b) => naturalCompare(b.title, a.title));
  if (mode === "modified-newest")
    return copy.sort((a, b) =>
      (b.updatedAt || "").localeCompare(a.updatedAt || ""),
    );
  if (mode === "modified-oldest")
    return copy.sort((a, b) =>
      (a.updatedAt || "").localeCompare(b.updatedAt || ""),
    );
  return copy.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
}

export function formatDate(value) {
  if (!value) return "";
  const date = new Date(`${value}T12:00:00`);
  return Number.isNaN(date.valueOf())
    ? ""
    : new Intl.DateTimeFormat(undefined, {
        month: "short",
        day: "numeric",
        year: "numeric",
      }).format(date);
}

export function formatDuration(seconds = 0) {
  const total = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(total / 60);
  const remainder = total % 60;
  return minutes ? `${minutes}m ${remainder}s` : `${remainder}s`;
}

export function startOfDayStamp() {
  const d = new Date();
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
}

export function safeFilename(value = "chess-notebook") {
  return (
    String(value)
      .normalize("NFKD")
      .replace(/[^a-z0-9-_]+/gi, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "chess-notebook"
  );
}

export function sanitizeRichText(html = "") {
  const parser = new DOMParser();
  const doc = parser.parseFromString(String(html), "text/html");

  const allowed = new Set([
    "P",
    "BR",
    "STRONG",
    "B",
    "EM",
    "I",
    "U",
    "H2",
    "H3",
    "UL",
    "OL",
    "LI",
    "A",
    "BLOCKQUOTE",
    "IMG",
  ]);

  const cleanNode = (node) => {
    [...node.childNodes].forEach((child) => {
      if (child.nodeType === Node.ELEMENT_NODE) {
        if (!allowed.has(child.tagName)) {
          child.replaceWith(...child.childNodes);
          return;
        }

        // Handle images separately
        if (child.tagName === "IMG") {
          const src = child.getAttribute("src") || "";

          const safeImage = /^data:image\/(png|jpeg|gif|webp);base64,/i.test(
            src,
          );

          if (!safeImage) {
            child.remove();
            return;
          }

          const alt = child.getAttribute("alt") || "";

          [...child.attributes].forEach((attr) => {
            child.removeAttribute(attr.name);
          });

          child.setAttribute("src", src);
          child.setAttribute("alt", alt);

          return;
        }

        // Handle other elements
        [...child.attributes].forEach((attr) => {
          if (child.tagName === "A" && attr.name === "href") {
            try {
              const url = new URL(attr.value, window.location.href);

              if (!["http:", "https:", "mailto:"].includes(url.protocol)) {
                child.removeAttribute(attr.name);
              }
            } catch {
              child.removeAttribute(attr.name);
            }
          } else if (attr.name !== "href") {
            child.removeAttribute(attr.name);
          }
        });

        if (child.tagName === "A") {
          child.setAttribute("target", "_blank");
          child.setAttribute("rel", "noopener noreferrer");
        }

        cleanNode(child);
      } else if (child.nodeType !== Node.TEXT_NODE) {
        child.remove();
      }
    });
  };

  cleanNode(doc.body);

  return doc.body.innerHTML;
}

export function countDirect(entries) {
  return {
    complete: entries.filter((entry) => entry.completed).length,
    total: entries.length,
  };
}

export function typeMeta(type) {
  return (
    TYPES.find((item) => item.id === type) || {
      id: type,
      label: type,
      icon: "•",
    }
  );
}
