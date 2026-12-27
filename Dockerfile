FROM golang:1.27-alpine AS reviewd
WORKDIR /src
COPY dev/review-server/go.mod dev/review-server/main.go ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/rtc-reviewd .

FROM caddy:2-alpine

ARG RTC_VERSION=dev
ARG RTC_BUILD_DATE

COPY Caddyfile /etc/caddy/Caddyfile
COPY index.html styles.css main.js favicon.svg robots.txt /srv/
COPY dev/dev-banner.css /srv/dev-banner.css
COPY dev/dev-annotator.css /srv/dev-annotator.css
COPY dev/dev-annotator.js /srv/dev-annotator.js
COPY dev/dev-review.css /srv/dev-review.css
COPY dev/dev-review.js /srv/dev-review.js
COPY dev/build-dev-index.sh /usr/local/bin/rtc-build-dev-index
COPY dev/entrypoint.sh /usr/local/bin/rtc-entrypoint
COPY --from=reviewd /out/rtc-reviewd /usr/local/bin/rtc-reviewd

RUN chmod 755 /usr/local/bin/rtc-entrypoint /usr/local/bin/rtc-reviewd \
 && /bin/sh /usr/local/bin/rtc-build-dev-index /srv/index.html > /srv/dev-index.html

EXPOSE 8080

ENTRYPOINT ["/usr/local/bin/rtc-entrypoint"]
CMD ["caddy", "run", "--config", "/etc/caddy/Caddyfile", "--adapter", "caddyfile"]
