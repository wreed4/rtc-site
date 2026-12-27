/* Dev-only annotator: long-press an element to highlight it and copy a stable
   reference (CSS selector + current text) for pasting into chat. Linked into
   dev-index.html only, never into the production site. */
(() => {
  "use strict";

  if (window.__rtcRefAnnotator) {
    return;
  }
  window.__rtcRefAnnotator = true;

  const HOLD_MS = 450;
  const MOVE_TOLERANCE = 10;
  const MAX_TEXT = 110;
  const UNSTABLE_CLASSES = new Set([
    "reveal",
    "in",
    "is-open",
    "is-success",
    "is-error",
    "reveal-ready",
  ]);

  let press = null;
  let suppressClick = false;
  let suppressTimer = 0;
  let highlighted = null;
  let toastEl = null;
  let toastTimer = 0;

  const cssEscape = (value) => {
    if (window.CSS && typeof window.CSS.escape === "function") {
      return window.CSS.escape(value);
    }
    return value.replace(/[^a-zA-Z0-9_-]/g, (char) => `\\${char}`);
  };

  const matchesExactly = (selector, el) => {
    try {
      const found = document.querySelectorAll(selector);
      return found.length === 1 && found[0] === el;
    } catch (error) {
      return false;
    }
  };

  const segmentFor = (el) => {
    let segment = el.tagName.toLowerCase();
    const classes = Array.from(el.classList).filter(
      (name) => !UNSTABLE_CLASSES.has(name) && !name.startsWith("rtc-ref")
    );
    if (classes.length) {
      segment += `.${classes.map(cssEscape).join(".")}`;
    }
    const parent = el.parentElement;
    if (parent) {
      const sameTag = Array.from(parent.children).filter(
        (child) => child.tagName === el.tagName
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
          segment += `:nth-of-type(${sameTag.indexOf(el) + 1})`;
        }
      }
    }
    return segment;
  };

  const buildSelector = (el) => {
    if (el.id) {
      return `#${cssEscape(el.id)}`;
    }

    const chain = [];
    let node = el;
    while (node && node !== document.body && !node.id) {
      chain.unshift(node);
      node = node.parentElement;
    }

    const anchor = node && node !== document.body ? `#${cssEscape(node.id)}` : "body";
    const segments = chain.map(segmentFor);
    const parts = [anchor, ...segments];

    // Drop intermediate segments when the shorter selector still resolves to
    // the exact element, so references stay readable.
    let index = 1;
    while (index < parts.length - 1) {
      const trial = parts.slice(0, index).concat(parts.slice(index + 1));
      if (matchesExactly(trial.join(" "), el)) {
        parts.splice(index, 1);
      } else {
        index += 1;
      }
    }

    const compact = parts.join(" > ");
    if (matchesExactly(compact, el)) {
      return compact;
    }

    const loose = parts.join(" ");
    if (matchesExactly(loose, el)) {
      return loose;
    }

    return [anchor, ...segments].join(" > ");
  };

  const textFor = (el) => {
    let text = "";
    if (el.matches("input, textarea, select")) {
      const label = el.labels && el.labels[0];
      text = label ? label.textContent || "" : "";
      if (!text.trim()) {
        if (el.matches("select")) {
          const option = el.options[el.selectedIndex];
          text = option ? option.text : "";
        } else {
          text = el.value || el.getAttribute("placeholder") || "";
        }
      }
    } else {
      text = el.innerText || el.textContent || "";
    }
    if (!text.trim()) {
      text =
        el.getAttribute("aria-label") ||
        el.getAttribute("alt") ||
        el.getAttribute("placeholder") ||
        "";
    }
    text = text.replace(/\s+/g, " ").trim();
    if (text.length > MAX_TEXT) {
      text = `${text.slice(0, MAX_TEXT - 1).trimEnd()}…`;
    }
    return text;
  };

  const referenceFor = (el) => {
    const selector = buildSelector(el);
    const text = textFor(el);
    return text ? `[rtc-ref] ${selector} — "${text}"` : `[rtc-ref] ${selector}`;
  };

  const resolveTarget = (start) => {
    if (!(start instanceof Element)) {
      return null;
    }
    if (start.closest(".dev-banner, .rtc-ref-toast")) {
      return null;
    }

    let el = start;
    // Anonymous inline wrappers and icon glyphs are not useful targets; walk
    // up to the meaningful heading, paragraph, link, or block instead.
    while (
      el.parentElement &&
      el.parentElement !== document.body &&
      (el.matches("svg, svg *, br") ||
        (el.tagName === "SPAN" && !el.id && el.classList.length === 0))
    ) {
      el = el.parentElement;
    }
    return el;
  };

  const clearHighlight = () => {
    if (highlighted) {
      highlighted.classList.remove("rtc-ref-target");
    }
    highlighted = null;
  };

  const ensureToast = () => {
    if (toastEl) {
      return toastEl;
    }
    toastEl = document.createElement("div");
    toastEl.className = "rtc-ref-toast rtc-annotator-ui";
    toastEl.setAttribute("role", "status");
    toastEl.setAttribute("aria-live", "polite");

    const label = document.createElement("strong");
    label.className = "rtc-ref-toast-label";
    const text = document.createElement("code");
    text.className = "rtc-ref-toast-text";
    toastEl.append(label, text);
    document.body.appendChild(toastEl);
    return toastEl;
  };

  const showToast = (heading, text, isError) => {
    const toast = ensureToast();
    toast.querySelector(".rtc-ref-toast-label").textContent = heading;
    toast.querySelector(".rtc-ref-toast-text").textContent = text;
    toast.classList.toggle("is-error", Boolean(isError));
    toast.classList.add("is-visible");
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(
      () => toast.classList.remove("is-visible"),
      isError ? 6000 : 3200
    );
  };

  const copyText = async (text) => {
    if (navigator.clipboard && window.isSecureContext) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (error) {
        // Fall through to the legacy copy path.
      }
    }

    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.cssText = "position:fixed;top:0;left:-9999px;opacity:0;";
    document.body.appendChild(area);
    area.select();
    area.setSelectionRange(0, area.value.length);
    let copied = false;
    try {
      copied = document.execCommand("copy");
    } catch (error) {
      copied = false;
    }
    area.remove();
    return copied;
  };

  const annotate = async (target) => {
    clearHighlight();
    target.classList.add("rtc-ref-target");
    highlighted = target;

    const reference = referenceFor(target);
    const copied = await copyText(reference);

    if (copied) {
      showToast("Reference copied — paste it in chat", reference, false);
    } else {
      showToast("Clipboard blocked — select and copy", reference, true);
      window.prompt("Copy this reference:", reference);
    }
  };

  const cancelPress = () => {
    if (!press) {
      return;
    }
    if (press.timer) {
      window.clearTimeout(press.timer);
    }
    document.documentElement.classList.remove("rtc-annotating");
    press = null;
  };

  const onPointerDown = (event) => {
    if (document.documentElement.classList.contains("rtc-rv-mode")) {
      return;
    }
    if (event.pointerType === "mouse" && event.button !== 0) {
      return;
    }
    if (event.isPrimary === false || press) {
      return;
    }
    const target = resolveTarget(event.target);
    if (!target) {
      return;
    }

    const entry = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      target,
      fired: false,
      timer: 0,
    };
    entry.timer = window.setTimeout(() => {
      if (press !== entry) {
        return;
      }
      entry.timer = 0;
      entry.fired = true;
      document.documentElement.classList.add("rtc-annotating");
      suppressClick = true;
      window.clearTimeout(suppressTimer);
      suppressTimer = window.setTimeout(() => {
        suppressClick = false;
      }, 1200);
      annotate(entry.target);
    }, HOLD_MS);
    press = entry;
  };

  const onPointerMove = (event) => {
    if (!press || event.pointerId !== press.pointerId || press.fired) {
      return;
    }
    const dx = event.clientX - press.x;
    const dy = event.clientY - press.y;
    if (Math.hypot(dx, dy) > MOVE_TOLERANCE) {
      cancelPress();
    }
  };

  const onPointerEnd = (event) => {
    if (!press || (event && event.pointerId !== press.pointerId)) {
      return;
    }
    if (press.timer) {
      window.clearTimeout(press.timer);
    }
    document.documentElement.classList.remove("rtc-annotating");
    press = null;
  };

  document.addEventListener("pointerdown", onPointerDown, true);
  document.addEventListener("pointermove", onPointerMove, true);
  document.addEventListener("pointerup", onPointerEnd, true);
  document.addEventListener("pointercancel", onPointerEnd, true);
  window.addEventListener("blur", cancelPress);

  // A long press must not also open links, submit buttons, or select text.
  document.addEventListener(
    "click",
    (event) => {
      if (!suppressClick) {
        return;
      }
      suppressClick = false;
      window.clearTimeout(suppressTimer);
      event.preventDefault();
      event.stopPropagation();
    },
    true
  );

  document.addEventListener("contextmenu", (event) => {
    if (press || suppressClick) {
      event.preventDefault();
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      clearHighlight();
      if (toastEl) {
        toastEl.classList.remove("is-visible");
      }
    }
  });
})();
