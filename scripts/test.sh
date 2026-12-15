#!/usr/bin/env bash
# Run everything. The JS tests that play real games need a local Showdown
# server; they're skipped with a note if one isn't up.
set -uo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
fail=0

echo "=== python: set data vs the simulator ==="
./.venv/bin/python -m pytest tests/ -q || fail=1

echo
echo "=== browser data layer vs the same fixture ==="
node tests/js/check_data_layer.mjs || fail=1

echo
echo "=== Choice Scarf detection ==="
node tests/js/check_scarf_detection.mjs || fail=1

echo
echo "=== chat lines for the strip above the bar ==="
node tests/js/check_chat.mjs || fail=1

echo
echo "=== fixes from the red-button notes (revive, items from damage, learned sets) ==="
node tests/js/check_fix_notes.mjs || fail=1

echo
echo "=== state reader against real games ==="
if curl -sS --max-time 4 -o /dev/null "http://localhost:8111/" 2>/dev/null; then
  node tests/js/check_state_reader.mjs "${GAMES:-16}" || fail=1

  echo
  echo "=== the standalone page, in a browser, against a live battle ==="
  node tests/js/check_page_end_to_end.mjs || fail=1

  echo
  echo "=== the panel inside a Showdown page (how it runs on the phone) ==="
  node tests/js/check_panel_in_page.mjs || fail=1

  echo
  echo "=== facts the tracker knows reach the engine ==="
  node tests/js/check_facts_reach_engine.mjs || fail=1

  echo
  echo "=== the engine survives every position real games produce ==="
  node tests/js/check_engine_never_crashes.mjs "${CRASH_GAMES:-10}" || fail=1

  echo
  echo "=== the advice wins games (vs random and vs greedy clickers) ==="
  GAMES="${STRENGTH_GAMES:-4}" BUDGET="${STRENGTH_BUDGET:-quick}" node tests/js/check_advisor_strength.mjs || fail=1
else
  echo "  skipped — no Showdown server on :8111"
  echo "  start one with: scripts/local_server.sh"
fi

echo
[ "$fail" = 0 ] && echo "ALL GREEN" || echo "FAILURES ABOVE"
exit "$fail"
