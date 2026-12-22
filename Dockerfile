FROM caddy:2-alpine

ARG RTC_VERSION=dev
ARG RTC_BUILD_DATE

COPY Caddyfile /etc/caddy/Caddyfile
COPY index.html styles.css main.js favicon.svg robots.txt /srv/
COPY dev/dev-banner.css /srv/dev-banner.css
COPY dev/dev-annotator.css /srv/dev-annotator.css
COPY dev/dev-annotator.js /srv/dev-annotator.js
COPY dev/build-dev-index.sh /usr/local/bin/rtc-build-dev-index

RUN /bin/sh /usr/local/bin/rtc-build-dev-index /srv/index.html > /srv/dev-index.html

EXPOSE 8080
