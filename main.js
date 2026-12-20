(() => {
  "use strict";

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

  // Enable reveal-on-scroll styles only if JS actually runs.
  document.documentElement.classList.add("reveal-ready");

  // Footer year
  const yearEl = $("#year");
  if (yearEl) {
    yearEl.textContent = String(new Date().getFullYear());
  }

  // Mobile navigation
  const navToggle = $(".nav-toggle");
  const siteNav = $("#site-nav");

  if (navToggle && siteNav) {
    const setNavOpen = (open) => {
      siteNav.classList.toggle("is-open", open);
      navToggle.setAttribute("aria-expanded", String(open));
      navToggle.setAttribute("aria-label", open ? "Close menu" : "Open menu");
    };

    navToggle.addEventListener("click", () => {
      setNavOpen(!siteNav.classList.contains("is-open"));
    });

    $$("a", siteNav).forEach((link) => {
      link.addEventListener("click", () => setNavOpen(false));
    });

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && siteNav.classList.contains("is-open")) {
        setNavOpen(false);
        navToggle.focus();
      }
    });

    document.addEventListener("click", (event) => {
      if (
        siteNav.classList.contains("is-open") &&
        !siteNav.contains(event.target) &&
        !navToggle.contains(event.target)
      ) {
        setNavOpen(false);
      }
    });

    window.addEventListener("resize", () => {
      if (window.innerWidth > 840) {
        setNavOpen(false);
      }
    });
  }

  // Scroll reveal
  const revealEls = $$(".reveal");
  if (revealEls.length) {
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (!("IntersectionObserver" in window) || reducedMotion) {
      revealEls.forEach((el) => el.classList.add("in"));
    } else {
      const observer = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (entry.isIntersecting) {
              entry.target.classList.add("in");
              observer.unobserve(entry.target);
            }
          });
        },
        { threshold: 0.12, rootMargin: "0px 0px -6% 0px" }
      );

      revealEls.forEach((el) => observer.observe(el));
    }
  }

  // Contact form (Formspree, progressive enhancement)
  const form = $("#contact-form");
  const statusEl = $("#form-status");
  const PLACEHOLDER_ID = "YOUR_FORM_ID";
  const FALLBACK_EMAIL = "hello@reedconsulting.com";

  if (form && statusEl) {
    const setStatus = (message, type = "") => {
      statusEl.textContent = message;
      statusEl.classList.remove("is-success", "is-error");
      if (type) {
        statusEl.classList.add(`is-${type}`);
      }
    };

    form.addEventListener("submit", async (event) => {
      event.preventDefault();

      const action = form.getAttribute("action") || "";

      if (action.includes(PLACEHOLDER_ID)) {
        setStatus(
          `This form isn't connected yet. Add a Formspree form ID to index.html, or email ${FALLBACK_EMAIL} directly.`,
          "error"
        );
        return;
      }

      const submitBtn = form.querySelector('button[type="submit"]');
      const labelEl = submitBtn ? submitBtn.querySelector("span") : null;
      const originalLabel = labelEl ? labelEl.textContent : "Send message";

      if (submitBtn) {
        submitBtn.disabled = true;
      }
      if (labelEl) {
        labelEl.textContent = "Sending…";
      }
      setStatus("");

      try {
        const response = await fetch(form.action, {
          method: "POST",
          body: new FormData(form),
          headers: { Accept: "application/json" },
        });

        if (response.ok) {
          form.reset();
          setStatus(
            "Thanks — message received. I'll get back to you within two business days.",
            "success"
          );
        } else {
          const data = await response.json().catch(() => null);
          const detail = Array.isArray(data && data.errors)
            ? data.errors
                .map((error) => error && error.message)
                .filter(Boolean)
                .join(" ")
            : "";
          setStatus(
            detail
              ? `Couldn't send: ${detail}`
              : `Couldn't send the message. Please try again, or email ${FALLBACK_EMAIL}.`,
            "error"
          );
        }
      } catch (error) {
        setStatus(
          `Network error — please try again, or email ${FALLBACK_EMAIL}.`,
          "error"
        );
      } finally {
        if (submitBtn) {
          submitBtn.disabled = false;
        }
        if (labelEl) {
          labelEl.textContent = originalLabel;
        }
      }
    });
  }
})();
