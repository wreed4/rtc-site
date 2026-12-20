# Reed Technical Consulting — site

Static marketing site for Reed's AI + Kubernetes consulting business. Plain
HTML/CSS/JS, no build step, deployed as a **Railway Website** (static site on
Railway's CDN, zero containers).

## Layout

- `index.html` — single-page site (all sections + anchors)
- `styles.css` — all styles; design tokens at the top in `:root`
- `main.js` — mobile nav, scroll reveal, contact form handling
- `favicon.svg` — monogram favicon
- `robots.txt`
- `_headers` — edge security headers for Railway Websites

## Commands

- Local preview: `python3 -m http.server 8080` → http://localhost:8080
- JS syntax check: `node --check main.js`
- Deploy from CLI: `railway up --website`
  - When no Website service is linked, the CLI creates one, builds the
    directory, uploads the release to Railway's CDN, and prints the URL.
  - Add a public domain with `railway domain`.
- Deploy from GitHub: in Railway, **Create → Website** and connect this repo.
  Do not choose a regular service/container — Website is the zero-container
  static product. An existing static service can be converted with the
  "Switch to Website" banner in the Deployments tab.

## Before going live (placeholders)

- **Contact form:** replace `YOUR_FORM_ID` in the form `action` in `index.html`
  with a real Formspree form ID (https://formspree.io → new form → copy the
  endpoint `https://formspree.io/f/xxxxxxxx`). Formspree handles delivery; no
  backend needed. `_subject` and `_gotcha` (honeypot) are already wired.
  Until replaced, `main.js` intercepts submits and shows a setup message; once
  replaced, it submits via `fetch` and shows inline success/error. Plain POST
  still works without JS.
- **Email address:** replace `hello@reedconsulting.com` in `index.html`
  (contact section) and `main.js` (error messages) with the real address.
- **Content:** copy and claims live in `index.html`; keep them grounded in real
  experience (millions of pods/day, thousands of nodes, company-wide SDLC
  rearchitecture, agentic pipeline automation at scale).
- **Optional later:** OG image and canonical URL once the domain is known.

## Conventions

- Keep it static and dependency-free (no framework/build step) until there's a
  reason to add one. Fonts come from Google Fonts (Sora, Inter, JetBrains Mono)
  with system fallbacks.
- Anchors: `#top`, `#services`, `#impact`, `#approach`, `#about`, `#contact`.
- Dark theme with lime accent (`--accent: #c7f464`); change tokens in `:root`.
- Accessibility: semantic landmarks, skip link, keyboard-usable mobile nav,
  labeled form fields, reduced-motion support. Keep it that way.
- Railway Websites serves the repo root directly: `index.html` at root is
  auto-detected by Railpack; no build command, start command, `PORT`, or
  Dockerfile. Railway handles HTTPS, Brotli/gzip compression, immutable asset
  caching, atomic deploys, instant rollbacks, and custom domains.
  Routing/headers files (`_headers`, `_redirects`, or `vercel.json`) live at the
  root and compile into each release. Unmatched paths return `/404.html` if
  present, otherwise a plain 404.
- Don't commit secrets. A Formspree form ID is public by design.
