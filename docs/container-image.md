# Container image (`devel` workflow)

Production is a **Railway Website** (`railway up --website` / GitHub Website) and
does not use Docker. This image is for dev and self-hosted use: Caddy serves the
same static files from `/srv` on `$PORT` (default `8080`).

## Convention

- **Branch:** `devel` (all ongoing work is committed here; `master` stays stable)
- **Image:** `registry.lan:80/rtc-site`
- **Tag:** `0.0.N` — a continuous server number. Start at `0.0.1` and increment
  `N` by 1 on **every** commit pushed to `devel`. Never reuse or move an existing
  tag.
- **Platform:** `linux/amd64` (the home cluster node `sentinel` is x86_64; this
  phone is arm64, so always specify the platform explicitly)
- **Registry:** `http://registry.lan:80` — plain HTTP, unauthenticated
- **Base image:** `caddy:2-alpine`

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
docker build --platform linux/amd64 -t "registry.lan:80/rtc-site:0.0.${N}" .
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
mkdir -p /tmp/rtc-layer/etc/caddy /tmp/rtc-layer/srv
cp Caddyfile /tmp/rtc-layer/etc/caddy/Caddyfile
cp index.html styles.css main.js favicon.svg robots.txt /tmp/rtc-layer/srv/
chmod 755 /tmp/rtc-layer /tmp/rtc-layer/etc /tmp/rtc-layer/etc/caddy /tmp/rtc-layer/srv
chmod 644 /tmp/rtc-layer/etc/caddy/Caddyfile /tmp/rtc-layer/srv/*
tar --numeric-owner --owner=0 --group=0 -cf /tmp/rtc-layer.tar -C /tmp/rtc-layer etc srv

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

# 4. Add EXPOSE 8080 metadata to match the Dockerfile.
"$CRANE" mutate --insecure --platform linux/amd64 --exposed-ports 8080/tcp \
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

# Config: platform amd64, exposed 8080/tcp, base Caddy entrypoint
"$CRANE" config --insecure "registry.lan:80/rtc-site:0.0.${N}" | python3 -m json.tool | head -40

# Filesystem contains the site and Caddyfile
"$CRANE" export --insecure --platform linux/amd64 \
  "registry.lan:80/rtc-site:0.0.${N}" /tmp/rtc-export.tar
tar -tf /tmp/rtc-export.tar | grep -E '^(srv|etc/caddy)'
```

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
