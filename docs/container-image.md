# Container image (`devel` workflow)

Production is a **Railway Website** (`railway up --website` / GitHub Website) and
does not use Docker. This image is for dev and self-hosted use: Caddy serves the
repository's static files from `/srv` on `$PORT` (default `8080`), plus a generated
dev-only landing page with a version and UTC build-date banner, a dev-only
long-press reference annotator (`dev/dev-annotator.js` + `.css`), and a dev-only
page review tool (`dev/dev-review.js` + `.css`) for inline edits, deletions, and
comments. Review items are saved per page build by `rtc-reviewd` (built from
`dev/review-server/`) and served at `/api/review/<build>`. The generated page is
not committed; Railway continues to serve the unchanged repository `index.html`.

## Convention

- **Branch:** `devel` (all ongoing work is committed here; `master` stays stable)
- **Image:** `registry.lan:80/rtc-site`
- **Tag:** `0.0.N` — a continuous server number. Start at `0.0.1` and increment
  `N` by 1 on **every** commit pushed to `devel`. Never reuse or move an existing
  tag.
- **Platform:** `linux/amd64` (the home cluster node `sentinel` is x86_64; this
  phone is arm64, so always specify the platform explicitly)
- **Registry:** `http://registry.lan:80` — plain HTTP, unauthenticated
- **Base image:** `caddy:2-alpine` (plus a `golang:1.27-alpine` build stage for
  `rtc-reviewd`)

## Release procedure (every devel commit)

1. Commit the site changes on `devel`.
2. Pick the next tag by checking what already exists:

   ```sh
   curl -s http://registry.lan:80/v2/rtc-site/tags/list
   ```

   If the repo does not exist yet (`NAME_UNKNOWN`), use `0.0.1`. Otherwise take
   the highest `0.0.N` and add 1.
3. Build and push (see below).
4. Verify the tag and image contents.
5. Push the commit: `git push origin devel`.

## Build + push with Docker (when a daemon is available)

```sh
N=2 # next server number, e.g. 0.0.2
docker build --platform linux/amd64 \
  --build-arg RTC_VERSION="0.0.${N}" \
  --build-arg RTC_BUILD_DATE="$(date -u +%F)" \
  -t "registry.lan:80/rtc-site:0.0.${N}" .
docker push "registry.lan:80/rtc-site:0.0.${N}"
```

## Build + push without a Docker daemon (this proot environment)

There is no Docker daemon here — only the CLI. Use [`crane`](https://github.com/google/go-containerregistry)
to build the equivalent image from the `caddy:2-alpine` base and push it over
the registry HTTP API. `crane` is not preinstalled; install it with Go once:

```sh
export CRANE=/tmp/bin/crane
[ -x "$CRANE" ] || GOBIN=/tmp/bin go install github.com/google/go-containerregistry/cmd/crane@latest
```

Then, from the repo root (replace `N` with the next server number):

```sh
N=2

# 1. Stage the single layer that mirrors the Dockerfile COPY instructions.
rm -rf /tmp/rtc-layer /tmp/rtc-layer.tar /tmp/rtc-image.tar
mkdir -p /tmp/rtc-layer/etc/caddy /tmp/rtc-layer/srv /tmp/rtc-layer/usr/local/bin
cp Caddyfile /tmp/rtc-layer/etc/caddy/Caddyfile
cp index.html styles.css main.js favicon.svg robots.txt /tmp/rtc-layer/srv/
cp dev/dev-banner.css /tmp/rtc-layer/srv/dev-banner.css
cp dev/dev-annotator.css /tmp/rtc-layer/srv/dev-annotator.css
cp dev/dev-annotator.js /tmp/rtc-layer/srv/dev-annotator.js
cp dev/dev-review.css /tmp/rtc-layer/srv/dev-review.css
cp dev/dev-review.js /tmp/rtc-layer/srv/dev-review.js
cp dev/build-dev-index.sh /tmp/rtc-layer/usr/local/bin/rtc-build-dev-index
cp dev/entrypoint.sh /tmp/rtc-layer/usr/local/bin/rtc-entrypoint
( cd dev/review-server && CGO_ENABLED=0 GOOS=linux GOARCH=amd64 \
  go build -trimpath -ldflags="-s -w" -o /tmp/rtc-layer/usr/local/bin/rtc-reviewd . )
RTC_VERSION="0.0.${N}" RTC_BUILD_DATE="$(date -u +%F)" \
  sh dev/build-dev-index.sh index.html > /tmp/rtc-layer/srv/dev-index.html
chmod 755 /tmp/rtc-layer /tmp/rtc-layer/etc /tmp/rtc-layer/etc/caddy /tmp/rtc-layer/srv /tmp/rtc-layer/usr /tmp/rtc-layer/usr/local /tmp/rtc-layer/usr/local/bin
chmod 755 /tmp/rtc-layer/usr/local/bin/rtc-entrypoint /tmp/rtc-layer/usr/local/bin/rtc-reviewd
chmod 644 /tmp/rtc-layer/etc/caddy/Caddyfile /tmp/rtc-layer/srv/* /tmp/rtc-layer/usr/local/bin/rtc-build-dev-index
tar --numeric-owner --owner=0 --group=0 -cf /tmp/rtc-layer.tar -C /tmp/rtc-layer etc srv usr

# 2. Append the layer to the caddy:2-alpine base for linux/amd64.
"$CRANE" append \
  -b caddy:2-alpine \
  -f /tmp/rtc-layer.tar \
  -o /tmp/rtc-image.tar \
  -t "registry.lan:80/rtc-site:0.0.${N}" \
  --platform linux/amd64

# 3. Push the image tarball to the plain-HTTP LAN registry.
"$CRANE" push --insecure /tmp/rtc-image.tar "registry.lan:80/rtc-site:0.0.${N}" \
  --platform linux/amd64

# 4. Add EXPOSE 8080 and the entrypoint/cmd metadata to match the Dockerfile.
"$CRANE" mutate --insecure --platform linux/amd64 --exposed-ports 8080/tcp \
  --entrypoint /usr/local/bin/rtc-entrypoint \
  --cmd "caddy,run,--config,/etc/caddy/Caddyfile,--adapter,caddyfile" \
  -t "registry.lan:80/rtc-site:0.0.${N}" "registry.lan:80/rtc-site:0.0.${N}"
```

Notes:

- `--insecure` is required because `registry.lan:80` is plain HTTP.
- `crane mutate` uploads a new manifest for the same tag; that is expected.
- The layer tar is what a `docker build` would produce from `Dockerfile`:
  root-owned files, `/etc/caddy/Caddyfile`, and the static files in `/srv`.

## Verify a pushed image

```sh
# Tag exists
curl -s http://registry.lan:80/v2/rtc-site/tags/list

# Config: platform amd64, exposed 8080/tcp, review entrypoint and Caddy cmd
"$CRANE" config --insecure "registry.lan:80/rtc-site:0.0.${N}" | python3 -m json.tool | head -40

# Filesystem contains production and generated dev HTML, dev styles/scripts,
# review server, entrypoint, and Caddyfile
"$CRANE" export --insecure --platform linux/amd64 \
  "registry.lan:80/rtc-site:0.0.${N}" /tmp/rtc-export.tar
tar -tf /tmp/rtc-export.tar | grep -E '^(srv|etc/caddy|usr/local/bin)'
```

## Page review tool (dev only)

`dev/dev-review.js` adds a **Suggest edits** button to the generated dev page.
In review mode, clicking any text opens edit / comment / delete actions; edits
are highlighted purple, deletions are struck through, and comments are
highlighted yellow (with the quoted text marked). A toolbar and review-notes
drawer list pending items and allow undoing them via **Remove**.

Items are saved per page build to `/data/review/<build>.json` inside the
container (writable `/data`, mount a volume there to survive container
recreation; the browser also keeps a localStorage copy keyed by build):

```sh
# Pending review builds and items
curl -s http://rtc-site.lan/api/review
curl -s http://rtc-site.lan/api/review/0.0.11 | python3 -m json.tool

# Clear a build's saved review after applying it (also optional: new build
# versions ignore older builds automatically)
curl -s -X DELETE http://rtc-site.lan/api/review/0.0.11
```

Each item records `type` (`edit` | `delete` | `comment`), a CSS `selector`,
`originalText` / `originalHTML` for edits and deletions, the new `text`, or
`quote` + `comment` for notes. A new image build has a new version, so older
builds' items are not shown on it.

## Run the image

```sh
docker run --rm -p 8080:8080 registry.lan:80/rtc-site:0.0.1
# or pick another port:
docker run --rm -p 9000:9000 -e PORT=9000 registry.lan:80/rtc-site:0.0.1
```

Open http://localhost:8080.

## Released tags

- `0.0.1` — initial site + dev container image
- `0.0.2` — strategy-led site redesign and fixed-fee assessment content
- `0.0.3` — first-person voice, broader background copy, and consolidated sections
- `0.0.4` — Tim and Linda's review: clearer offers, scoped inputs, and tighter evidence
- `0.0.5` — dev-container-only version and UTC build-date banner
- `0.0.6` — single-offer Kubernetes review with the measurement-led method
- `0.0.7` — offer summary and single-review follow-on copy
- `0.0.8` — outcome-led, plain-language copy pass from Wil and Linda's review
- `0.0.9` — category-led scaling-signal positioning and kernel evidence
- `0.0.10` — dev-only long-press reference annotator
- `0.0.11` — dev-only page review tool (inline edits, deletions, comments) with per-build review store
- `0.0.12` — one flat $7,500 offer, four-week timeline, and $300/hour follow-on line
