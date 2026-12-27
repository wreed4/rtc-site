#!/bin/sh
# Dev container entrypoint: start the review store beside Caddy, then run Caddy.
set -eu

RTC_REVIEW_STORE=${RTC_REVIEW_STORE:-/data/review}
mkdir -p "$RTC_REVIEW_STORE"

/usr/local/bin/rtc-reviewd -addr 127.0.0.1:9001 -store "$RTC_REVIEW_STORE" &

exec "$@"
