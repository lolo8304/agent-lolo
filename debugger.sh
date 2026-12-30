#!/bin/sh
# Resolve alongside this script, independent of the caller's working directory.
set -eu
SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
exec node "$SCRIPT_DIR/scripts/debugger.ts" "$@"
