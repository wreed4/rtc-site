/* Dev-only page review tool: inline text edits, deletions, and comments with
   highlights. Items are saved to the dev container's review store
   (/api/review/<build>) and mirrored in localStorage; Carl reads them from the
   dev server and applies them in the next build. Linked into dev-index.html
   only, never into the production site. */
(() => {
  "use strict";

  if (window.__rtcReview) {
    return;
  }
  window.__rtcReview = true;

  const scriptEl = document.currentScript;
  const BUILD = (scriptEl && scriptEl.dataset.rtcBuild) || "dev";
  const API = `/api/review/${encodeURIComponent(BUILD)}`;
  const LOCAL_KEY = `rtc-review:${BUILD}`;
  const RETRY_MS = 5000;

  const UNSTABLE_CLASSES = new Set([
    "reveal",
    "in",
    "is-open",
    "is-success",
    "is-error",
    "reveal-ready",
  ]);

  const TEXT_TARGETS =
    "p, h1, h2, h3, h4, h5, h6, li, a, button, dt, dd, label, figcaption, blockquote, " +
    ".offer-number, .offer-time, .experience-tag, .section-index, .form-privacy, .optional";
  const BLOCK_TARGETS =
    "section, article, .offer, .offer-overview, .offer-pricing, .offer-details, " +
    ".offer-inputs, .offer-output, .offer-list, .offer-topline, .hero-copy, " +
    ".hero-facts, .hero-actions, .proof-band, .section-heading, .outcome-evidence, " +
    ".follow-on, .experience-intro, .experience-list, .experience-item, .experience-grid, " +
    ".contact-copy, .contact-note, .contact-form, .field-row, .field, .form-bottom, " +
    ".footer-main, .footer-bottom, .site-footer, .brand, .brand-text";
  const PARENT_TARGETS =
    "section, article, .offer, .offer-overview, .offer-pricing, .offer-details, " +
    ".offer-inputs, .offer-output, .offer-list, .offer-topline, .hero-copy, " +
    ".hero-facts, .hero-actions, .proof-band, .section-heading, .outcome-evidence, " +
    ".follow-on, .experience-intro, .experience-list, .experience-item, " +
    ".contact-copy, .contact-note, .contact-form, .field-row, .field, .form-bottom, " +
    ".footer-main, .footer-bottom, .site-footer, .brand, .brand-text";

  const state = {
    mode: false,
    items: [],
    tombstones: [],
    serverOk: true,
    selected: null,
    editing: null,
  };

  const originals = new WeakMap();
  const touched = new Set();

  let fabEl, barEl, barStatusEl, barCountEl, notesBadgeEl, popoverEl, notesEl, notesListEl, notesCountEl, toastEl, selBtnEl;
  let toastTimer = 0;
  let syncTimer = 0;
  let retryTimer = 0;
  let syncing = false;
  let pendingSync = false;
  let selectionTimer = 0;
  let pendingSelection = null;

  /* ---------- small helpers ---------- */

  const clean = (value) => (value || "").replace(/\s+/g, " ").trim();
  const nowIso = () => new Date().toISOString();
  const uid = () => `rv-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

  const clamp = (value, min, max) => Math.min(Math.max(value, min), max);

  const snippet = (value, max = 70) => {
    const text = clean(value);
    return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
  };

  const el = (tag, props, children) => {
    const node = document.createElement(tag);
    if (props) {
      for (const [key, value] of Object.entries(props)) {
        if (key === "class") node.className = value;
        else if (key === "text") node.textContent = value;
        else if (key === "html") node.innerHTML = value;
        else if (key.startsWith("on") && typeof value === "function") {
          node.addEventListener(key.slice(2), value);
        } else if (value === true) node.setAttribute(key, "");
        else if (value !== false && value != null) node.setAttribute(key, String(value));
      }
    }
    if (children) {
      for (const child of Array.isArray(children) ? children : [children]) {
        if (child == null) continue;
        node.append(child instanceof Node ? child : document.createTextNode(String(child)));
      }
    }
    return node;
  };

  const cssEscape = (value) => {
    if (window.CSS && typeof window.CSS.escape === "function") {
      return window.CSS.escape(value);
    }
    return value.replace(/[^a-zA-Z0-9_-]/g, (char) => `\\${char}`);
  };

  /* ---------- selectors ---------- */

  const matchesExactly = (selector, node) => {
    try {
      const found = document.querySelectorAll(selector);
      return found.length === 1 && found[0] === node;
    } catch (error) {
      return false;
    }
  };

  const segmentFor = (node) => {
    let segment = node.tagName.toLowerCase();
    const classes = Array.from(node.classList).filter(
      (name) => !UNSTABLE_CLASSES.has(name) && !name.startsWith("rtc-")
    );
    if (classes.length) {
      segment += `.${classes.map(cssEscape).join(".")}`;
    }
    const parent = node.parentElement;
    if (parent) {
      const sameTag = Array.from(parent.children).filter(
        (child) => child.tagName === node.tagName
      );
      if (sameTag.length > 1) {
        const matchesSiblings = Array.from(parent.children).filter((child) => {
          try {
            return child.matches(segment);
          } catch (error) {
            return false;
          }
        });
        if (matchesSiblings.length > 1) {
          segment += `:nth-of-type(${sameTag.indexOf(node) + 1})`;
        }
      }
    }
    return segment;
  };

  const buildSelector = (node) => {
    if (node.id) {
      return `#${cssEscape(node.id)}`;
    }

    const chain = [];
    let cursor = node;
    while (cursor && cursor !== document.body && !cursor.id) {
      chain.unshift(cursor);
      cursor = cursor.parentElement;
    }

    const anchor = cursor && cursor !== document.body ? `#${cssEscape(cursor.id)}` : "body";
    const segments = chain.map(segmentFor);
    const parts = [anchor, ...segments];

    // Drop intermediate segments when the shorter selector still resolves to
    // the exact element, so references stay readable.
    let index = 1;
    while (index < parts.length - 1) {
      const trial = parts.slice(0, index).concat(parts.slice(index + 1));
      if (matchesExactly(trial.join(" "), node)) {
        parts.splice(index, 1);
      } else {
        index += 1;
      }
    }

    const compact = parts.join(" > ");
    if (matchesExactly(compact, node)) {
      return compact;
    }

    const loose = parts.join(" ");
    if (matchesExactly(loose, node)) {
      return loose;
    }

    return [anchor, ...segments].join(" > ");
  };

  const resolveEl = (selector) => {
    if (!selector) return null;
    try {
      const found = document.querySelector(selector);
      if (!found || found.closest(".rtc-rv-ui")) return null;
      return found;
    } catch (error) {
      return null;
    }
  };

  const labelFor = (node) => {
    const tag = node.tagName.toLowerCase();
    const cls = Array.from(node.classList).find((name) => !name.startsWith("rtc-"));
    return cls ? `${tag}.${cls}` : tag;
  };

  /* ---------- target resolution ---------- */

  const resolveTarget = (start) => {
    let node = start instanceof Element ? start : start && start.parentElement;
    if (!node) return null;
    if (node.closest(".rtc-rv-ui, .dev-banner, .skip-link, script, style")) return null;

    const root = node.closest("header, main, footer");
    if (!root) return null;

    const textHit = node.closest(TEXT_TARGETS);
    if (textHit && root.contains(textHit)) {
      return textHit;
    }

    const blockHit = node.closest(BLOCK_TARGETS);
    if (blockHit && blockHit !== root && root.contains(blockHit)) {
      return blockHit;
    }

    return null;
  };

  const parentTarget = (node) => {
    if (!node) return null;
    const root = node.closest("header, main, footer");
    if (!root) return null;
    let candidate = node.parentElement;
    while (candidate && candidate !== root && candidate !== document.body) {
      try {
        if (candidate.matches(PARENT_TARGETS)) {
          return candidate;
        }
      } catch (error) {
        // Ignore malformed matches and keep climbing.
      }
      candidate = candidate.parentElement;
    }
    return null;
  };

  /* ---------- local + server sync ---------- */

  const readLocal = () => {
    try {
      const raw = window.localStorage.getItem(LOCAL_KEY);
      if (!raw) return { items: [], tombstones: [] };
      const parsed = JSON.parse(raw);
      return {
        items: Array.isArray(parsed.items) ? parsed.items : [],
        tombstones: Array.isArray(parsed.tombstones) ? parsed.tombstones : [],
      };
    } catch (error) {
      return { items: [], tombstones: [] };
    }
  };

  const writeLocal = () => {
    try {
      window.localStorage.setItem(
        LOCAL_KEY,
        JSON.stringify({ items: state.items.map(plainItem), tombstones: state.tombstones })
      );
    } catch (error) {
      // Private mode or full storage: server sync still carries the data.
    }
  };

  const plainItem = (item) => {
    const out = {};
    for (const [key, value] of Object.entries(item)) {
      if (!key.startsWith("_")) out[key] = value;
    }
    return out;
  };

  const currentDoc = () => ({
    version: 1,
    build: BUILD,
    items: state.items.map(plainItem),
    tombstones: state.tombstones,
    updatedAt: nowIso(),
  });

  const mergeDocs = (a, b) => {
    const items = new Map();
    const tombstones = new Map();

    for (const source of [a, b]) {
      if (!source) continue;
      for (const tomb of source.tombstones || []) {
        if (!tomb || !tomb.id) continue;
        const prev = tombstones.get(tomb.id);
        if (!prev || String(tomb.removedAt || "") > String(prev.removedAt || "")) {
          tombstones.set(tomb.id, tomb);
        }
      }
      for (const item of source.items || []) {
        if (!item || !item.id) continue;
        const prev = items.get(item.id);
        if (!prev || String(item.updatedAt || "") > String(prev.updatedAt || "")) {
          items.set(item.id, item);
        }
      }
    }

    const kept = [];
    for (const [id, item] of items) {
      const tomb = tombstones.get(id);
      if (tomb && String(tomb.removedAt || "") >= String(item.updatedAt || "")) {
        continue;
      }
      kept.push(item);
    }
    kept.sort((x, y) => String(x.createdAt || "").localeCompare(String(y.createdAt || "")));
    return { items: kept, tombstones: Array.from(tombstones.values()) };
  };

  const setStatus = (kind) => {
    if (!barStatusEl) return;
    barStatusEl.classList.remove("is-saved", "is-saving", "is-local");
    barStatusEl.classList.add(`is-${kind}`);
    if (kind === "saved") barStatusEl.textContent = "Saved";
    else if (kind === "saving") barStatusEl.textContent = "Saving…";
    else barStatusEl.textContent = "Saved here only";
    barStatusEl.title =
      kind === "local"
        ? "The dev server is unreachable. Changes stay in this browser and sync when it returns."
        : "Changes are saved to the dev server for Carl.";
  };

  const scheduleSync = (delay = 350) => {
    writeLocal();
    window.clearTimeout(syncTimer);
    window.clearTimeout(retryTimer);
    syncTimer = window.setTimeout(pushDoc, delay);
  };

  const pushDoc = async () => {
    if (syncing) {
      pendingSync = true;
      return;
    }
    syncing = true;
    setStatus("saving");
    let failed = false;
    try {
      const response = await fetch(API, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(currentDoc()),
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      state.serverOk = true;
      setStatus("saved");
    } catch (error) {
      failed = true;
      state.serverOk = false;
      setStatus("local");
      retryTimer = window.setTimeout(pushDoc, RETRY_MS);
    } finally {
      syncing = false;
      if (pendingSync && !failed) {
        pendingSync = false;
        scheduleSync(120);
      }
    }
  };

  const loadDoc = async () => {
    const local = readLocal();
    let server = null;
    try {
      const response = await fetch(API, {
        headers: { Accept: "application/json" },
        cache: "no-store",
      });
      if (response.ok) {
        server = await response.json();
        state.serverOk = true;
      } else {
        state.serverOk = false;
      }
    } catch (error) {
      state.serverOk = false;
    }

    const merged = mergeDocs(local, server);
    state.items = merged.items;
    state.tombstones = merged.tombstones;

    const serverDoc = server
      ? { items: server.items || [], tombstones: server.tombstones || [] }
      : { items: [], tombstones: [] };
    const sameAsServer =
      JSON.stringify(serverDoc.items) === JSON.stringify(merged.items) &&
      JSON.stringify(serverDoc.tombstones) === JSON.stringify(merged.tombstones);

    if (!state.serverOk) {
      setStatus("local");
    } else if (!sameAsServer) {
      pushDoc();
    } else {
      setStatus("saved");
    }
  };

  /* ---------- item mutations ---------- */

  const findItem = (type, selector, quote) => {
    return state.items.find(
      (item) =>
        item.type === type &&
        item.selector === selector &&
        (quote === undefined || (item.quote || "") === (quote || ""))
    );
  };

  const commitDoc = () => {
    state.items.sort((x, y) =>
      String(x.createdAt || "").localeCompare(String(y.createdAt || ""))
    );
    scheduleSync();
    renderAll();
    updateUI();
  };

  const upsertItem = (patch) => {
    const existing = patch.id ? state.items.find((item) => item.id === patch.id) : null;
    const stamp = nowIso();
    if (existing) {
      Object.assign(existing, patch, { updatedAt: stamp });
    } else {
      state.items.push({
        id: uid(),
        createdAt: stamp,
        updatedAt: stamp,
        ...patch,
      });
    }
    commitDoc();
  };

  const removeItem = (id) => {
    const index = state.items.findIndex((item) => item.id === id);
    if (index === -1) return;
    state.items.splice(index, 1);
    state.tombstones.push({ id, removedAt: nowIso() });
    commitDoc();
  };

  /* ---------- rendering ---------- */

  const touch = (node) => {
    if (!originals.has(node)) {
      originals.set(node, node.innerHTML);
    }
    touched.add(node);
  };

  const restoreTouched = () => {
    for (const node of touched) {
      if (originals.has(node)) {
        node.innerHTML = originals.get(node);
      }
      node.classList.remove("rtc-rv-mark", "rtc-rv-edit", "rtc-rv-delete", "rtc-rv-comment");
      node.removeAttribute("data-rtc-rv-label");
    }
    touched.clear();
  };

  const wrapQuote = (root, quote, itemId) => {
    const needle = clean(quote);
    if (!needle) return false;

    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
        if (node.parentElement && node.parentElement.closest("mark.rtc-rv-quote")) {
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      },
    });

    let node;
    while ((node = walker.nextNode())) {
      const value = node.nodeValue;
      const direct = value.indexOf(needle);
      let start = direct;
      let length = needle.length;
      if (start === -1) {
        const collapsed = value.replace(/\s+/g, " ");
        const found = collapsed.indexOf(needle);
        if (found !== -1) {
          // Map the collapsed index back to the raw text node offsets.
          let rawIndex = 0;
          let collapsedIndex = 0;
          let rawStart = -1;
          while (rawIndex < value.length && collapsedIndex <= found) {
            if (rawStart === -1 && collapsedIndex === found) {
              rawStart = rawIndex;
            }
            const char = value[rawIndex];
            if (/\s/.test(char)) {
              while (rawIndex < value.length && /\s/.test(value[rawIndex])) rawIndex += 1;
              collapsedIndex += 1;
            } else {
              rawIndex += 1;
              collapsedIndex += 1;
            }
          }
          if (rawStart !== -1) {
            start = rawStart;
            const endMatch = value.indexOf(collapsed.slice(found + needle.length), rawStart);
            length = endMatch === -1 ? value.length - rawStart : endMatch - rawStart;
          }
        }
      }
      if (start !== -1 && length > 0) {
        const range = document.createRange();
        range.setStart(node, start);
        range.setEnd(node, Math.min(node.nodeValue.length, start + length));
        const mark = document.createElement("mark");
        mark.className = "rtc-rv-quote";
        mark.dataset.rtcItem = itemId;
        try {
          range.surroundContents(mark);
          return true;
        } catch (error) {
          return false;
        }
      }
    }
    return false;
  };

  const renderAll = () => {
    restoreTouched();

    const labels = new Map();
    const addLabel = (node, text) => {
      const list = labels.get(node) || [];
      list.push(text);
      labels.set(node, list);
    };

    let noteCount = 0;
    const noteNumbers = new Map();
    for (const item of state.items) {
      if (item.type === "comment") {
        noteCount += 1;
        noteNumbers.set(item.id, noteCount);
      }
    }

    for (const item of state.items) {
      if (item.type === "comment") continue;
      const node = resolveEl(item.selector);
      item._missing = !node;
      if (!node) continue;
      touch(node);
      if (item.type === "edit") {
        node.textContent = item.text;
        node.classList.add("rtc-rv-mark", "rtc-rv-edit");
        addLabel(node, "Edited");
      } else if (item.type === "delete") {
        node.classList.add("rtc-rv-mark", "rtc-rv-delete");
        addLabel(node, "Delete");
      }
    }

    for (const item of state.items) {
      if (item.type !== "comment") continue;
      const node = resolveEl(item.selector);
      item._missing = !node;
      if (!node) continue;
      touch(node);
      node.classList.add("rtc-rv-mark", "rtc-rv-comment");
      addLabel(node, `Note ${noteNumbers.get(item.id)}`);
      if (item.quote) {
        item._quoteMatched = wrapQuote(node, item.quote, item.id);
      }
    }

    for (const [node, list] of labels) {
      node.setAttribute("data-rtc-rv-label", list.join(" · "));
    }

    renderNotesList();
    updateCounts();
  };

  /* ---------- UI construction ---------- */

  const buildUI = () => {
    const root = el("div", { class: "rtc-rv-ui", id: "rtc-rv-ui" });

    fabEl = el(
      "button",
      {
        class: "rtc-rv-fab",
        type: "button",
        "aria-label": "Open review mode to suggest edits and comments",
        onclick: () => setMode(true),
      },
      [
        el("span", { class: "rtc-rv-fab-dot", "aria-hidden": "true" }),
        el("span", { text: "Suggest edits" }),
        el("span", { class: "rtc-rv-fab-count", hidden: true }),
      ]
    );

    barCountEl = el("span", { class: "rtc-rv-bar-count" });
    barStatusEl = el("span", { class: "rtc-rv-bar-status" });
    notesBadgeEl = el("span", { class: "rtc-rv-notes-badge" });
    barEl = el("div", { class: "rtc-rv-bar", role: "region", "aria-label": "Review mode" }, [
      el("span", { class: "rtc-rv-bar-live" }, [
        el("span", { class: "rtc-rv-fab-dot", "aria-hidden": "true" }),
        el("strong", { text: "Review mode" }),
      ]),
      el("span", {
        class: "rtc-rv-bar-hint",
        text: "Click text to edit, delete or comment — select text to note it",
      }),
      barCountEl,
      barStatusEl,
      el(
        "button",
        {
          class: "rtc-rv-bar-btn",
          type: "button",
          onclick: () => toggleNotes(true),
        },
        ["Notes", notesBadgeEl]
      ),
      el("button", {
        class: "rtc-rv-bar-btn rtc-rv-bar-done",
        type: "button",
        text: "Done",
        onclick: () => setMode(false),
      }),
    ]);

    popoverEl = el("div", {
      class: "rtc-rv-popover",
      role: "dialog",
      "aria-label": "Review actions",
      hidden: true,
    });

    selBtnEl = el("button", {
      class: "rtc-rv-selbtn",
      type: "button",
      text: "Add note",
      hidden: true,
    });
    selBtnEl.addEventListener("mousedown", (event) => event.preventDefault());
    selBtnEl.addEventListener("click", () => {
      if (!pendingSelection) return;
      const { target, quote, rect } = pendingSelection;
      hideSelButton();
      const sel = window.getSelection();
      if (sel) sel.removeAllRanges();
      openCommentComposer(target, quote, rect, null);
    });

    notesCountEl = el("span", { class: "rtc-rv-notes-total" });
    notesListEl = el("ul", { class: "rtc-rv-notes-list" });
    notesEl = el("aside", {
      class: "rtc-rv-notes",
      "aria-label": "Review notes",
      hidden: true,
    }, [
      el("header", { class: "rtc-rv-notes-head" }, [
        el("strong", { text: "Review notes" }),
        notesCountEl,
        el("button", {
          class: "rtc-rv-icon",
          type: "button",
          "aria-label": "Close review notes",
          text: "×",
          onclick: () => toggleNotes(false),
        }),
      ]),
      el("p", {
        class: "rtc-rv-legend",
        text: "Purple marks edits and deletions. Yellow marks notes. Remove an item here to undo it.",
      }),
      notesListEl,
      el("footer", { class: "rtc-rv-notes-foot" }, [
        el("span", {
          class: "rtc-rv-notes-foot-text",
          text: "Saved to this dev build for Carl to apply.",
        }),
        el("button", {
          class: "rtc-rv-btn rtc-rv-btn-quiet",
          type: "button",
          text: "Clear all",
          onclick: clearAllItems,
        }),
      ]),
    ]);

    toastEl = el("div", {
      class: "rtc-rv-toast",
      role: "status",
      "aria-live": "polite",
      hidden: true,
    });

    root.append(fabEl, barEl, popoverEl, selBtnEl, notesEl, toastEl);
    document.body.appendChild(root);
  };

  const updateCounts = () => {
    const total = state.items.length;
    const notes = state.items.filter((item) => item.type === "comment").length;
    const fabCount = fabEl.querySelector(".rtc-rv-fab-count");
    fabCount.hidden = total === 0;
    fabCount.textContent = String(total);
    fabEl.setAttribute(
      "aria-label",
      total
        ? `Open review mode — ${total} pending ${total === 1 ? "item" : "items"}`
        : "Open review mode to suggest edits and comments"
    );
    barCountEl.textContent = total
      ? `${total} ${total === 1 ? "item" : "items"}`
      : "No changes yet";
    notesBadgeEl.textContent = notes ? String(notes) : "";
    notesCountEl.textContent = total ? `${total} pending` : "Nothing pending";
  };

  const updateUI = () => {
    updateCounts();
    if (notesEl && !notesEl.hidden) renderNotesList();
  };

  /* ---------- popover ---------- */

  const closePopover = () => {
    if (!popoverEl) return;
    popoverEl.hidden = true;
    popoverEl.className = "rtc-rv-popover";
    popoverEl.replaceChildren();
    if (state.editing) {
      endEditSession(false);
    }
    state.selected = null;
  };

  const positionPopover = (anchorRect) => {
    if (!popoverEl) return;
    if (window.innerWidth <= 640) {
      popoverEl.classList.add("rtc-rv-sheet");
      popoverEl.style.left = "";
      popoverEl.style.top = "";
      popoverEl.style.visibility = "";
      popoverEl.hidden = false;
      return;
    }
    popoverEl.classList.remove("rtc-rv-sheet");
    popoverEl.style.visibility = "hidden";
    popoverEl.hidden = false;
    const box = popoverEl.getBoundingClientRect();
    const margin = 12;
    let left = anchorRect.left + anchorRect.width / 2 - box.width / 2;
    left = clamp(left, margin, Math.max(margin, window.innerWidth - box.width - margin));
    let top = anchorRect.bottom + 10;
    if (top + box.height > window.innerHeight - margin) {
      top = anchorRect.top - box.height - 10;
    }
    if (top < margin) top = margin;
    popoverEl.style.left = `${Math.round(left)}px`;
    popoverEl.style.top = `${Math.round(top)}px`;
    popoverEl.style.visibility = "";
  };

  const popoverHead = (tagText, snippetText, onClose) =>
    el("div", { class: "rtc-rv-pop-head" }, [
      el("span", { class: "rtc-rv-pop-tag" }, [
        el("code", { text: tagText }),
        snippetText ? el("span", { class: "rtc-rv-pop-snippet", text: snippetText }) : null,
      ]),
      el("button", {
        class: "rtc-rv-icon",
        type: "button",
        "aria-label": "Close",
        text: "×",
        onclick: onClose || closePopover,
      }),
    ]);

  const showActions = (node) => {
    if (!node) return;
    if (state.editing && state.editing.el !== node) endEditSession(false);
    if (state.editing) return;
    state.selected = node;
    const selector = buildSelector(node);
    const existingEdit = findItem("edit", selector);
    const existingElementNote = findItem("comment", selector, "");
    const hasNote = Boolean(existingElementNote);

    popoverEl.className = "rtc-rv-popover";
    popoverEl.replaceChildren(
      popoverHead(labelFor(node), snippet(node.innerText || node.textContent || "")),
      el("div", { class: "rtc-rv-actions" }, [
        el("button", {
          class: "rtc-rv-btn rtc-rv-btn-primary",
          type: "button",
          text: existingEdit ? "Edit again" : "Edit text",
          onclick: () => openEditComposer(node, existingEdit),
        }),
        el("button", {
          class: "rtc-rv-btn rtc-rv-btn-note",
          type: "button",
          text: hasNote ? "Edit note" : "Comment",
          onclick: () => openCommentComposer(node, "", node.getBoundingClientRect(), existingElementNote),
        }),
        el("button", {
          class: "rtc-rv-btn rtc-rv-btn-danger",
          type: "button",
          text: "Delete",
          onclick: () => {
            markDelete(node);
            closePopover();
          },
        }),
        el("button", {
          class: "rtc-rv-btn rtc-rv-btn-icon",
          type: "button",
          title: "Select the parent block",
          "aria-label": "Select the parent block",
          text: "↑",
          onclick: () => {
            const parent = parentTarget(node);
            if (parent) {
              popoverEl.hidden = true;
              showActions(parent);
            }
          },
        }),
      ])
    );
    positionPopover(node.getBoundingClientRect());
  };

  /* ---------- editing ---------- */

  const placeCaretAtEnd = (node) => {
    const range = document.createRange();
    range.selectNodeContents(node);
    range.collapse(false);
    const selection = window.getSelection();
    if (selection) {
      selection.removeAllRanges();
      selection.addRange(range);
    }
  };

  const openEditComposer = (node, existingEdit) => {
    if (state.editing) endEditSession(false);
    const beforeHTML = node.innerHTML;
    const startText = clean(node.innerText || node.textContent || "");
    const originalText = existingEdit ? existingEdit.originalText : startText;
    const originalHTML = existingEdit ? existingEdit.originalHTML : originals.get(node) || beforeHTML;
    const selector = existingEdit ? existingEdit.selector : buildSelector(node);

    state.editing = {
      el: node,
      selector,
      existingEdit,
      beforeHTML,
      originalText,
      originalHTML,
      startText,
    };
    state.selected = node;

    node.setAttribute("contenteditable", "plaintext-only");
    if (node.contentEditable !== "plaintext-only") {
      node.setAttribute("contenteditable", "true");
    }
    node.classList.add("rtc-rv-editing");
    node.addEventListener("paste", onEditPaste);
    node.focus({ preventScroll: true });
    placeCaretAtEnd(node);

    popoverEl.className = "rtc-rv-popover";
    popoverEl.replaceChildren(
      el("div", { class: "rtc-rv-pop-head" }, [
        el("span", { class: "rtc-rv-pop-tag" }, [
          el("span", { class: "rtc-rv-dot-purple", "aria-hidden": "true" }),
          el("span", { text: "Editing text" }),
        ]),
        el("button", {
          class: "rtc-rv-icon",
          type: "button",
          "aria-label": "Cancel editing",
          text: "×",
          onclick: () => cancelEdit(),
        }),
      ]),
      el("p", {
        class: "rtc-rv-pop-hint",
        text: "Change the wording directly on the page, then save the suggestion.",
      }),
      el("div", { class: "rtc-rv-actions" }, [
        el("button", {
          class: "rtc-rv-btn rtc-rv-btn-primary",
          type: "button",
          text: "Save edit",
          onclick: () => saveEdit(),
        }),
        el("button", {
          class: "rtc-rv-btn",
          type: "button",
          text: "Cancel",
          onclick: () => cancelEdit(),
        }),
      ])
    );
    positionPopover(node.getBoundingClientRect());
  };

  const onEditPaste = (event) => {
    event.preventDefault();
    const text = (event.clipboardData || window.clipboardData).getData("text/plain") || "";
    document.execCommand("insertText", false, text);
  };

  const saveEdit = () => {
    const session = state.editing;
    if (!session) return;
    const node = session.el;
    const newText = clean(node.innerText || node.textContent || "");
    if (!newText) {
      showToast("Text can't be empty. Delete the item instead, or cancel.");
      return;
    }

    endEditSession(false);
    const normalizedOriginal = clean(session.originalText);

    if (newText === normalizedOriginal) {
      if (session.existingEdit) {
        removeItem(session.existingEdit.id);
        showToast("Edit reverted to the original text.");
      }
      closePopover();
      return;
    }

    if (session.existingEdit) {
      upsertItem({
        id: session.existingEdit.id,
        text: newText,
      });
    } else {
      upsertItem({
        type: "edit",
        selector: session.selector,
        text: newText,
        originalText: session.originalText,
        originalHTML: session.originalHTML,
      });
    }
    closePopover();
    showToast("Edit saved — highlighted in purple.");
  };

  const cancelEdit = () => {
    const session = state.editing;
    if (!session) return;
    endEditSession(false);
    closePopover();
    renderAll();
  };

  const endEditSession = (keepContent) => {
    const session = state.editing;
    if (!session) return;
    state.editing = null;
    const node = session.el;
    node.removeEventListener("paste", onEditPaste);
    node.removeAttribute("contenteditable");
    node.classList.remove("rtc-rv-editing");
    if (!keepContent) {
      node.innerHTML = session.beforeHTML;
    }
  };

  /* ---------- deleting ---------- */

  const markDelete = (node) => {
    if (state.editing) endEditSession(false);
    const selector = buildSelector(node);
    const existingEdit = findItem("edit", selector);
    const existingDelete = findItem("delete", selector);
    if (existingDelete) {
      showToast("Already marked for deletion. Remove it from Review notes to undo.");
      return;
    }
    upsertItem({
      type: "delete",
      selector,
      originalText: existingEdit ? existingEdit.originalText : clean(node.innerText || node.textContent || ""),
      originalHTML: existingEdit ? existingEdit.originalHTML : originals.get(node) || node.innerHTML,
    });
    renderAll();
    const item = findItem("delete", selector);
    showToast("Marked for deletion.", {
      label: "Undo",
      action: () => {
        if (item) removeItem(item.id);
      },
    });
  };

  /* ---------- comments ---------- */

  const openCommentComposer = (node, quote, anchorRect, existingNote) => {
    if (state.editing) endEditSession(false);
    state.selected = node;
    const selector = buildSelector(node);
    const maxLength = 600;

    const textarea = el("textarea", {
      class: "rtc-rv-note-input",
      rows: "3",
      maxlength: String(maxLength),
      placeholder: "What should change here, or what do you want to note?",
      "aria-label": "Comment",
    });
    textarea.value = existingNote ? existingNote.comment || "" : "";

    popoverEl.className = "rtc-rv-popover";
    popoverEl.replaceChildren(
      el("div", { class: "rtc-rv-pop-head" }, [
        el("span", { class: "rtc-rv-pop-tag" }, [
          el("span", { class: "rtc-rv-dot-yellow", "aria-hidden": "true" }),
          el("span", { text: existingNote ? "Edit note" : "Comment" }),
          el("code", { text: labelFor(node) }),
        ]),
        el("button", {
          class: "rtc-rv-icon",
          type: "button",
          "aria-label": "Close",
          text: "×",
          onclick: closePopover,
        }),
      ]),
      quote ? el("p", { class: "rtc-rv-quote-chip", text: `“${snippet(quote, 90)}”` }) : null,
      textarea,
      el("div", { class: "rtc-rv-actions" }, [
        el("button", {
          class: "rtc-rv-btn rtc-rv-btn-note",
          type: "button",
          text: existingNote ? "Save note" : "Add note",
          onclick: () => {
            const comment = clean(textarea.value);
            if (!comment) {
              showToast("Write a note before saving.");
              textarea.focus();
              return;
            }
            const sameQuoteNote = quote
              ? findItem("comment", selector, quote)
              : existingNote;
            if (sameQuoteNote) {
              upsertItem({ id: sameQuoteNote.id, comment });
            } else if (existingNote) {
              upsertItem({ id: existingNote.id, comment });
            } else {
              upsertItem({
                type: "comment",
                selector,
                quote: quote || "",
                comment,
                originalText: clean(node.innerText || node.textContent || ""),
                originalHTML: originals.get(node) || node.innerHTML,
              });
            }
            closePopover();
            showToast("Note saved — highlighted in yellow.");
          },
        }),
        el("button", {
          class: "rtc-rv-btn",
          type: "button",
          text: "Cancel",
          onclick: closePopover,
        }),
      ])
    );
    positionPopover(anchorRect || node.getBoundingClientRect());
    window.setTimeout(() => textarea.focus({ preventScroll: true }), 0);
  };

  const hideSelButton = () => {
    pendingSelection = null;
    if (selBtnEl) selBtnEl.hidden = true;
  };

  const updateSelectionButton = () => {
    if (!selBtnEl) return;
    if (!state.mode || state.editing) {
      hideSelButton();
      return;
    }
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
      hideSelButton();
      return;
    }
    const quote = clean(selection.toString());
    if (!quote) {
      hideSelButton();
      return;
    }
    const range = selection.getRangeAt(0);
    const common = range.commonAncestorContainer;
    const commonEl = common.nodeType === 1 ? common : common.parentElement;
    if (!commonEl || commonEl.closest(".rtc-rv-ui")) {
      hideSelButton();
      return;
    }
    const target = resolveTarget(commonEl);
    if (!target) {
      hideSelButton();
      return;
    }
    const rect = range.getBoundingClientRect();
    if (!rect.width && !rect.height) {
      hideSelButton();
      return;
    }
    pendingSelection = { target, quote, rect };
    selBtnEl.hidden = false;
    selBtnEl.style.visibility = "hidden";
    const box = selBtnEl.getBoundingClientRect();
    const left = clamp(
      rect.left + rect.width / 2 - box.width / 2,
      12,
      Math.max(12, window.innerWidth - box.width - 12)
    );
    let top = rect.top - box.height - 10;
    if (top < 8) top = rect.bottom + 10;
    selBtnEl.style.left = `${Math.round(left)}px`;
    selBtnEl.style.top = `${Math.round(top)}px`;
    selBtnEl.style.visibility = "";
  };

  /* ---------- notes panel ---------- */

  const toggleNotes = (open) => {
    if (!notesEl) return;
    if (open) renderNotesList();
    notesEl.hidden = !open;
    if (open) closePopover();
  };

  const itemSummary = (item) => {
    if (item.type === "edit") {
      return el("div", { class: "rtc-rv-note-body" }, [
        el("span", { class: "rtc-rv-note-old", text: snippet(item.originalText, 120) }),
        el("span", { class: "rtc-rv-note-arrow", text: "→", "aria-hidden": "true" }),
        el("span", { class: "rtc-rv-note-new", text: snippet(item.text, 140) }),
      ]);
    }
    if (item.type === "delete") {
      return el("div", { class: "rtc-rv-note-body" }, [
        el("span", { class: "rtc-rv-note-old", text: snippet(item.originalText, 140) }),
      ]);
    }
    return el("div", { class: "rtc-rv-note-body" }, [
      item.quote
        ? el("span", { class: "rtc-rv-note-quote", text: `“${snippet(item.quote, 100)}”` })
        : null,
      el("span", { class: "rtc-rv-note-comment", text: item.comment || "" }),
    ]);
  };

  const renderNotesList = () => {
    if (!notesListEl) return;
    notesListEl.replaceChildren();
    if (!state.items.length) {
      notesListEl.append(
        el("li", {
          class: "rtc-rv-notes-empty",
          text: "No edits or notes yet. Close this panel and click something on the page.",
        })
      );
      return;
    }

    let noteNumber = 0;
    for (const item of state.items) {
      const isNote = item.type === "comment";
      if (isNote) noteNumber += 1;
      const typeLabel = isNote
        ? `Note ${noteNumber}`
        : item.type === "edit"
        ? "Edited"
        : "Delete";
      const row = el("li", { class: `rtc-rv-note-item is-${item.type}` }, [
        el("div", { class: "rtc-rv-note-top" }, [
          el("span", { class: `rtc-rv-badge is-${item.type}`, text: typeLabel }),
          el("code", { class: "rtc-rv-note-sel", text: item._missing ? `${item.selector} (not found)` : item.selector }),
          el("button", {
            class: "rtc-rv-note-remove",
            type: "button",
            text: "Remove",
            "aria-label": `Remove ${typeLabel}`,
            onclick: () => {
              removeItem(item.id);
              showToast(`${typeLabel} removed.`);
            },
          }),
        ]),
        itemSummary(item),
      ]);
      notesListEl.append(row);
    }
  };

  const clearAllItems = () => {
    if (!state.items.length) return;
    const stamp = nowIso();
    for (const item of state.items) {
      state.tombstones.push({ id: item.id, removedAt: stamp });
    }
    state.items = [];
    commitDoc();
    showToast("All edits and notes removed from this build.");
  };

  /* ---------- toast ---------- */

  const showToast = (message, undo) => {
    if (!toastEl) return;
    toastEl.replaceChildren(el("span", { class: "rtc-rv-toast-text", text: message }));
    if (undo && undo.action) {
      toastEl.append(
        el("button", {
          class: "rtc-rv-toast-btn",
          type: "button",
          text: undo.label || "Undo",
          onclick: () => {
            undo.action();
            hideToast();
          },
        })
      );
    }
    toastEl.hidden = false;
    requestAnimationFrame(() => toastEl.classList.add("is-visible"));
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(hideToast, undo ? 6000 : 3600);
  };

  const hideToast = () => {
    if (!toastEl) return;
    toastEl.classList.remove("is-visible");
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      toastEl.hidden = true;
    }, 200);
  };

  /* ---------- mode + events ---------- */

  const setMode = (on) => {
    state.mode = on;
    document.documentElement.classList.toggle("rtc-rv-mode", on);
    closePopover();
    hideSelButton();
    if (!on) toggleNotes(false);
    if (on) {
      showToast("Review mode on — click any text to edit, delete, or comment.");
    }
  };

  const onDocumentClick = (event) => {
    if (state.editing && state.editing.el.contains(event.target)) {
      return;
    }
    if (event.target.closest && event.target.closest(".rtc-rv-ui")) {
      return;
    }
    if (!state.mode) return;

    event.preventDefault();
    event.stopPropagation();

    const selection = window.getSelection();
    if (selection && selection.rangeCount > 0 && !selection.isCollapsed && clean(selection.toString())) {
      // A click that collapses an existing selection should not open actions.
      hideSelButton();
      return;
    }

    const target = resolveTarget(event.target);
    if (!target) {
      closePopover();
      return;
    }
    hideSelButton();
    showActions(target);
  };

  const onDocumentSubmit = (event) => {
    if (!state.mode) return;
    event.preventDefault();
    event.stopPropagation();
  };

  const onKeyDown = (event) => {
    if (event.key !== "Escape") return;
    if (state.editing) {
      event.preventDefault();
      cancelEdit();
      return;
    }
    if (popoverEl && !popoverEl.hidden) {
      event.preventDefault();
      closePopover();
      return;
    }
    if (notesEl && !notesEl.hidden) {
      toggleNotes(false);
      return;
    }
    if (state.mode) {
      setMode(false);
    }
  };

  document.addEventListener("click", onDocumentClick, true);
  document.addEventListener("submit", onDocumentSubmit, true);
  document.addEventListener("keydown", onKeyDown);
  document.addEventListener("selectionchange", () => {
    window.clearTimeout(selectionTimer);
    selectionTimer = window.setTimeout(updateSelectionButton, 140);
  });
  window.addEventListener("scroll", () => {
    if (pendingSelection) hideSelButton();
  }, { passive: true });
  window.addEventListener("resize", () => hideSelButton());
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && !state.serverOk) pushDoc();
  });

  const init = async () => {
    buildUI();
    await loadDoc();
    renderAll();
    updateUI();
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
