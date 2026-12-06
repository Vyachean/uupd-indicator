#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
# npm is bundled by the pinned official Node distribution. Fail rather than
# silently changing the toolchain if the bundled version differs.
node -e 'const p = require("./package.json"); const n = require("node:fs").readFileSync(".nvmrc", "utf8").trim(); if (process.versions.node !== p.engines.node || n !== p.engines.node) { console.error("Unexpected Node.js version:", process.versions.node, "expected", p.engines.node); process.exit(1); }'
expected=$(node -p 'require("./package.json").engines.npm')
actual=$(npm --version)
printf 'Node.js %s; npm %s (expected %s)\n' "$(node --version)" "$actual" "$expected"
[[ "$actual" == "$expected" ]]
