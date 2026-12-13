#!/usr/bin/env bash
set -euo pipefail

python3 scripts/test_entrypoint.py
pnpm test:production
