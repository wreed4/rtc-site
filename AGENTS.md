# Reed Technical Consulting — site

Static marketing site for RTC. Plain HTML/CSS/JS, no build step. Deploys as a
**Railway Website** (static site on Railway's CDN, zero containers); a small
Docker image is maintained for dev/self-hosted use.

## Company context

Read `/opt/data/rtc/CONTEXT.md` first — it's the source of truth for what RTC
does, what Wil will and won't take on, and what can be said publicly. Don't
restate it here; if this file and CONTEXT.md disagree, CONTEXT.md wins.

Rules for the site that follow from it:

- Public copy must match CONTEXT.md — claims, service scope, and anyone who
  can be named. If it isn't there, don't put it on the site.
- The contact form delivers straight to Wil. No other backend, no lead
  magnets, no tracking or outbound tooling.

## Branches

- `devel` — the working branch for all ongoing changes. Commit here by default
  and push `origin devel`. Do not commit directly to `master` unless asked.
- `master` — stable / production branch. Only update it (merge/fast-forward from
  `devel`) when the user asks.

## Layout

- `index.html` — single-page site (all sections + anchors)
- `styles.css` — all styles; design tokens at the top in `:root`
- `main.js` — mobile nav, scroll reveal, contact form handling
- `favicon.svg` — monogram favicon
- `robots.txt`
- `_headers` — edge security headers for Railway Websites
- `Dockerfile` + `Caddyfile` + `.dockerignore` — dev container image (Caddy
  serves the static files on `$PORT`, default 8080)
- `docs/container-image.md` — build/push procedure for the dev image, including
  the no-Docker-daemon (`crane`) path

## Commands

- Local preview: `python3 -m http.server 8080` → http://localhost:8080
- JS syntax check: `node --check main.js`
- Deploy from CLI (Railway static site): `railway up --website`
  - When no Website service is linked, the CLI creates one, builds the
    directory, uploads the release to Railway's CDN, and prints the URL.
  - Add a public domain with `railway domain`.
- Deploy from GitHub: in Railway, **Create → Website** and connect this repo.
  Do not choose a regular service/container — Website is the zero-container
  static product. An existing static service can be converted with the
  "Switch to Website" banner in the Deployments tab.

## Container image (devel workflow)

- Every commit on `devel` is built and pushed to the LAN registry with the next
  continuous server number as its tag: **`registry.lan:80/rtc-site:0.0.N`**.
  Start at `0.0.1` and increment `N` by 1 for each push; never reuse or move an
  existing tag. The registry is plain HTTP and unauthenticated; the image is
  built for `linux/amd64`.
- Normal Docker build (on a host with a daemon):
  `docker build --platform linux/amd64 -t registry.lan:80/rtc-site:0.0.N .`
  then `docker push registry.lan:80/rtc-site:0.0.N`.
- **This proot environment has no Docker daemon.** Use the `crane` procedure in
  [`docs/container-image.md`](docs/container-image.md) to build and push the
  same image without a daemon. Still push the image for every devel commit.
- Check existing tags before choosing `N`:
  `curl -s http://registry.lan:80/v2/rtc-site/tags/list`.

## Placeholders

- **Contact form:** replace `YOUR_FORM_ID` in the form `action` in `index.html`
  with a real Formspree form ID (https://formspree.io → new form → copy the
  endpoint `https://formspree.io/f/xxxxxxxx`). Formspree handles delivery; no
  backend needed. `_subject` and `_gotcha` (honeypot) are already wired.
  Until replaced, `main.js` intercepts submits and shows a setup message; once
  replaced, it submits via `fetch` and shows inline success/error. Plain POST
  still works without JS.
- **Email address:** `hello@reedconsulting.com` in `index.html` (contact
  section) and `main.js` (error messages) is a placeholder — swap in the real
  address when one is chosen.
- **Copy:** lives in `index.html`; keep it consistent with CONTEXT.md.
- **Unset:** OG image and canonical URL (need a domain).

## Conventions

- Keep it static and dependency-free (no framework/build step) until there's a
  reason to add one. Fonts come from Google Fonts (Sora, Inter, JetBrains Mono)
  with system fallbacks.
- Anchors: `#top`, `#services`, `#impact`, `#approach`, `#about`, `#contact`.
- Dark theme with lime accent (`--accent: #c7f464`); change tokens in `:root`.
- Accessibility: semantic landmarks, skip link, keyboard-usable mobile nav,
  labeled form fields, reduced-motion support. Keep it that way.
- Railway Websites serves the repo root directly and does not use the Dockerfile
  or Caddyfile: `index.html` at root is auto-detected by Railpack; no build
  command, start command, or `PORT` needed. Railway handles HTTPS, Brotli/gzip
  compression, immutable asset caching, atomic deploys, instant rollbacks, and
  custom domains. Routing/headers files (`_headers`, `_redirects`, or
  `vercel.json`) live at the root and compile into each release. Unmatched paths
  return `/404.html` if present, otherwise a plain 404.
- Don't commit secrets. A Formspree form ID is public by design.
