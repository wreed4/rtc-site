#!/bin/sh
# Generate the container-only development landing page from production HTML.
set -eu

INPUT=${1:-index.html}
VERSION=${RTC_VERSION:-dev}
BUILD_DATE=${RTC_BUILD_DATE:-$(date -u +%F)}

if [ ! -f "$INPUT" ]; then
  printf 'Input HTML not found: %s\n' "$INPUT" >&2
  exit 1
fi

awk -v version="$VERSION" -v build_date="$BUILD_DATE" '
  /<link rel="stylesheet" href="styles.css">/ {
    print
    print "  <link rel=\"stylesheet\" href=\"dev-banner.css\">"
    print "  <link rel=\"stylesheet\" href=\"dev-annotator.css\">"
    print "  <link rel=\"stylesheet\" href=\"dev-review.css\">"
    css_added = 1
    next
  }
  /<body>/ {
    print
    print "    <aside class=\"dev-banner\" aria-label=\"Development build\">"
    print "      <div class=\"dev-banner-inner\">"
    print "        <strong>DEV</strong>"
    print "        <span>Version " version "</span>"
    print "        <span>Built " build_date "</span>"
    print "        <span class=\"dev-banner-note\">Container preview</span>"
    print "      </div>"
    print "    </aside>"
    banner_added = 1
    next
  }
  /<\/body>/ {
    print "  <script src=\"dev-annotator.js\" defer></script>"
    print "  <script src=\"dev-review.js\" data-rtc-build=\"" version "\" defer></script>"
    print
    script_added = 1
    next
  }
  { print }
  END {
    if (!css_added || !banner_added || !script_added) {
      exit 1
    }
  }
' "$INPUT"
