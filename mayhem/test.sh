#!/usr/bin/env bash
#
# mayhem/test.sh — RUN this repo's OWN functional test suite (already built by mayhem/build.sh).
# exit 0 = pass. EDIT per repo. PATCH-grade oracle: after an agent patches the source, the grader
# rebuilds (build.sh) then runs this. DELETE this file if the repo has no meaningful tests.
#
# IMPORTANT:
#  * Must assert BEHAVIOR/OUTPUT, not just exit status. The oracle has to check asserted values /
#    golden-output diffs / known-answer results — so a PATCH that "fixes" a bug by making the program
#    exit(0) (or any no-op) FAILS here. Running inputs and checking only "exit 0 / didn't crash" is
#    NOT a functional test (it's trivially reward-hackable) — use the project's real assertion suite.
#  * Do NOT build here — mayhem/build.sh already compiled the test suite (with the project's normal
#    flags). This script only RUNS the pre-built tests and reports counts. If the test runner is
#    missing, that's a build.sh bug — fail loudly rather than silently rebuilding.
#  * REQUIRED OUTPUT — a CTRF (https://ctrf.io) summary so Mayhem/the PATCH grader reads the counts:
#      - writes a CTRF JSON report to ${CTRF_REPORT:-$SRC/ctrf-report.json}, and
#      - prints a one-line `CTRF {...}` marker to stdout (same JSON, compact).
#    Only `results.summary` (with tests/passed/failed/pending/skipped/other) is required.
#    Use the emit_ctrf helper below; it computes tests = passed+failed+skipped and sets the exit
#    code (0 iff failed==0). Map your framework's output to passed/failed/skipped.
set -uo pipefail
[ -n "${SOURCE_DATE_EPOCH:-}" ] || unset SOURCE_DATE_EPOCH
: "${MAYHEM_JOBS:=$(nproc)}"   # build parallelism; env-overridable, falls back to nproc (use -j"$MAYHEM_JOBS")
cd "$SRC"

# emit_ctrf <tool> <passed> <failed> [skipped] [pending] [other]
# Writes a CTRF report (file + stdout `CTRF {...}` marker) and returns non-zero iff failed>0.
emit_ctrf() {
  local tool="$1" passed="$2" failed="$3" skipped="${4:-0}" pending="${5:-0}" other="${6:-0}"
  local tests=$(( passed + failed + skipped + pending + other ))
  cat > "${CTRF_REPORT:-$SRC/ctrf-report.json}" <<JSON
{
  "results": {
    "tool": { "name": "$tool" },
    "summary": {
      "tests": $tests,
      "passed": $passed,
      "failed": $failed,
      "pending": $pending,
      "skipped": $skipped,
      "other": $other
    }
  }
}
JSON
  printf 'CTRF {"results":{"tool":{"name":"%s"},"summary":{"tests":%d,"passed":%d,"failed":%d,"pending":%d,"skipped":%d,"other":%d}}}\n' \
    "$tool" "$tests" "$passed" "$failed" "$pending" "$skipped" "$other"
  [ "$failed" -eq 0 ]
}

# 1) Upstream's own suite: `mocha tests/__run__.js` (package.json "test"), run from the normal-flags tree
#    build.sh left in build/test-root (addon, mocha, compiled GI fixtures). `node` is the copy under
#    build/test-root/bin: __run__.js spawns `node` per test file, so the PATH puts it first.
# Files NOT run, because the image has no Gtk 3 / Gdk 3 / Gst / Soup / Pango typelibs and no display
# (each of these requires one at load time and fails with "Typelib file for namespace ... not found"),
# or needs a newer node than Debian's (esm__gi_import: node:module enableCompileCache, node >= 22.1):
SKIP_FILES="api boxed__initialization boxed__properties callback conversion__array conversion__callback
 conversion__char conversion__g_array conversion__g_hash conversion__g_list conversion__g_s_list
 conversion__gvalue_autobox enum error esm__gi_import flags function_call function_call__caller_allocated
 function_call__inout function_call__invalid_array function_call__invalid_type function_call__out
 function_call__out_complex function_call__throws_missing_args gvalue interface interface__caching loop
 module__system object__closure_refloop_gc object__construct_props object__event_controller_refloop_gc
 object__get_gtype object__initialization object__non-introspected object__property register-class
 register-class__no_global_leak regressions require__failed_version_not_cached require__lazy signal
 signal__error signal__non-introspected signal__once_off signal__with_details struct__constructor
 struct__fields union__constructor union__fields"
T="$SRC/build/test-root"
[ -f "$T/node_modules/mocha/bin/mocha.js" ] && [ -f "$T/tests/gi-fixtures/Regress-1.0.typelib" ] \
  || { echo "mocha or GI fixtures missing: run mayhem/build.sh first" >&2; emit_ctrf node-gtk-oracle 0 1 0; exit 1; }
skip="^($(printf '%s' "$SKIP_FILES" | tr -s ' \n' '||' | sed 's/|$//')).js$"
rep=$(mktemp)
( cd "$T" && PATH="$T/bin:$PATH" NODE_GTK_TEST_SKIP="$skip" "$T/bin/node" node_modules/mocha/bin/mocha.js tests/__run__.js \
    --reporter json --reporter-option output="$rep" ) >/dev/null 2>"$rep.err"
read -r mp mf ms < <("$T/bin/node" -e '
  try { const r = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).stats;
        console.log(r.passes, r.failures, r.pending) } catch (e) { console.log(0, 1, 0) }' "$rep")
echo "mocha tests/__run__.js: passed=$mp failed=$mf pending=$ms"; [ "$mf" -eq 0 ] || tail -20 "$rep.err"
# the suite must really have run: a no-op node cannot produce a pass count in this range
[ "$mp" -ge 30 ] || mf=$((mf + 1))

# 2) Our known-answer probe (Variant, KeyFile, URI, base64, MD5, DBus XML, union field, signals, PNG decode).
[ -f "$T/lib/binding/node-v$(node -p process.versions.modules)-linux-x64/node_gtk.node" ] \
  || { echo "test addon missing: run mayhem/build.sh first" >&2; emit_ctrf node-gtk-oracle 0 1 0; exit 1; }
out=$("$T/bin/node" "$SRC/mayhem/tests/oracle.js" "$T" 2>&1); echo "$out"
passed=$(printf '%s\n' "$out" | sed -n 's/^ORACLE pass=\([0-9]*\) fail=.*/\1/p')
failed=$(printf '%s\n' "$out" | sed -n 's/^ORACLE pass=[0-9]* fail=\([0-9]*\)/\1/p')
if [ -z "$passed" ]; then passed=0; failed=1; fi
emit_ctrf node-gtk-mocha+oracle $((mp + passed)) $((mf + failed)) "$ms"
