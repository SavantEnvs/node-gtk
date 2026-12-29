#!/usr/bin/env bash
#
# mayhem/build.sh — build this repo's fuzz harness(es). EDIT per repo.
#
# Runs inside the commit image (mayhem/Dockerfile) as `mayhem` in /mayhem. The base image
# (ghcr.io/savantenvs/base) already exports the build contract — use these, don't redefine:
#   CC, CXX             stock clang / clang++
#   LIB_FUZZING_ENGINE  -fsanitize=fuzzer   (link into each harness that has a LLVMFuzzer entry)
#   SANITIZER_FLAGS     -fsanitize=address,undefined -fno-sanitize-recover=all -fno-omit-frame-pointer
#                       (ASan + UBSan, both set to HALT — so Mayhem catches memory AND UB defects)
#   DEBUG_FLAGS         -g -gdwarf-3   (DWARF debug info — always on for fuzz/standalone builds,
#                       independent of the sanitizer off-switch; DWARF version must be < 4)
#   RUST_DEBUG_FLAGS    -C debuginfo=2 -C force-frame-pointers=yes -C llvm-args=-gdwarf-3
#                       (thread through RUSTFLAGS on every cargo-fuzz build)
#   GO_DEBUG_FLAGS      -gcflags=all=-N -l
#                       (thread through go build / go-fuzz-build so the linked ELF keeps symbols)
#   SRC                 /mayhem (the repo source)
#
# Contract: build EVERYTHING here — one runnable binary per fuzz harness, AND the project's test
# suite (so mayhem/test.sh only has to RUN it, never compile). Keep it ADDITIVE (build upstream as
# upstream documents; don't edit upstream files). IMPORTANT: build the PROJECT ITSELF with
# $SANITIZER_FLAGS and $DEBUG_FLAGS (not just the harness) so the fuzzed code is instrumented
# AND carries DWARF < 4 symbols — otherwise ASan/UBSan only see the harness, not the library
# you're trying to find bugs in, and backtraces won't resolve project source lines. Build the TEST
# suite with the project's NORMAL flags (a clean, independent build) so test.sh stays an honest
# functional oracle and won't false-fail on benign UB. Leave the test binary/runner where test.sh
# expects it.
set -euo pipefail

# clang rejects SOURCE_DATE_EPOCH='' (empty) — it must be unset or a valid integer.
[ -n "${SOURCE_DATE_EPOCH:-}" ] || unset SOURCE_DATE_EPOCH

# Build knobs come from the ENVIRONMENT (overridable), with sane defaults — no if-statements,
# just parameter-expansion fallbacks. Default sanitizers are the base's ASan+UBSan (halting); override
# per build via the Dockerfile's `--build-arg SANITIZER_FLAGS="..."`.
# NB: SANITIZER_FLAGS uses `=` (no colon) on purpose — `=` only fills when the var is UNSET, so an
# explicit EMPTY value (`--build-arg SANITIZER_FLAGS=`) is honored and builds with NO sanitizers
# (useful when you want the program's natural crash / full backtrace, not an ASan report). The other
# knobs use `:=` (default on empty too). MAYHEM_JOBS sets build parallelism (falls back to nproc).
: "${SANITIZER_FLAGS=-fsanitize=address,undefined -fno-sanitize-recover=all -fno-omit-frame-pointer}"
# DEBUG_FLAGS carries DWARF debug info INDEPENDENTLY of the sanitizer off-switch (so an empty
# SANITIZER_FLAGS still yields DWARF symbols). DWARF MUST be < 4 (Mayhem triage can't read >=4); clang-19's
# plain `-g` emits DWARF-5, so `-gdwarf-3` is explicit. Apply $DEBUG_FLAGS to the fuzz/harness/standalone
# builds (NOT the test/oracle build). Rust/Go carry the same intent via their language flags below.
: "${DEBUG_FLAGS:=-g -gdwarf-3}"
: "${RUST_DEBUG_FLAGS:=-C debuginfo=2 -C force-frame-pointers=yes -C llvm-args=-gdwarf-3}"
: "${GO_DEBUG_FLAGS:=-gcflags=all=-N -l}"
: "${CC:=clang}" ; : "${CXX:=clang++}" ; : "${LIB_FUZZING_ENGINE:=-fsanitize=fuzzer}"
: "${MAYHEM_JOBS:=$(nproc)}"
# COVERAGE_FLAGS: empty by default → no effect on the normal oracle build. Set it via the Dockerfile's
# `--build-arg COVERAGE_FLAGS="-fprofile-instr-generate -fcoverage-mapping"` to instrument the TEST
# build for source-coverage measurement (how much of the project the test suite actually exercises —
# a quality signal for the oracle; complements the anti-reward-hack sabotage check). APPEND it to the
# test build's compile+link flags in step 3 (NOT the fuzz build); after `test.sh` runs, merge with
# `llvm-profdata` and report with `llvm-cov`. Empty value is honored (`=`, not `:=`).
: "${COVERAGE_FLAGS=}"
export SANITIZER_FLAGS DEBUG_FLAGS RUST_DEBUG_FLAGS GO_DEBUG_FLAGS CC CXX LIB_FUZZING_ENGINE MAYHEM_JOBS COVERAGE_FLAGS

cd "$SRC"


# node-gtk is a Node.js addon. We compile the addon's sources ourselves (same file list as binding.gyp) twice:
#  - build/test-root: NORMAL flags, what mayhem/test.sh runs against (the functional oracle);
#  - build/fuzz-root: $SANITIZER_FLAGS + $DEBUG_FLAGS + SanCov, loaded by the libFuzzer harness, which
#    embeds Node (libnode) and calls the JS functions in mayhem/js/ with the fuzz bytes.
# Everything lives under build/ (gitignored); all dependencies (node, nan, GI libs, lodash.*) are in the image.
NODE_INC=/usr/include/node
NAN_DIR=/opt/toolchains/deps/nan-2.28.0/src
DEPS_NM=/opt/toolchains/deps/node-modules-1/node_modules
PKG_CFLAGS=$(pkg-config --cflags gobject-introspection-1.0 cairo)
PKG_LIBS=$(pkg-config --libs gobject-introspection-1.0 cairo)
ABI=node-v$(node -p process.versions.modules)-linux-x64
mapfile -t SRCS < <(grep -o '"src/[^"]*\.cc"' binding.gyp | tr -d '"')

build_root() { # <root> <compile flags> <link flags>
  local root="$1" cflags="$2" lflags="$3"
  rm -rf "$root"; mkdir -p "$root/obj" "$root/lib" "$root/node_modules"
  cp -r lib/. "$root/lib/"; cp package.json "$root/"
  cp -r "$DEPS_NM/." "$root/node_modules/"
  mkdir -p "$root/lib/binding/$ABI"
  local f pids=() i=0
  for f in "${SRCS[@]}"; do
    $CXX -std=gnu++20 -fPIC -DPLATFORM_LINUX=1 -DBUILDING_NODE_EXTENSION -DNODE_GYP_MODULE_NAME=node_gtk \
       -I"$NODE_INC" -I"$NAN_DIR" $PKG_CFLAGS -Wno-deprecated-declarations $cflags -c "$f" -o "$root/obj/${f//\//_}.o" &
    pids+=($!); i=$((i+1))
    if [ $((i % MAYHEM_JOBS)) -eq 0 ]; then wait "${pids[@]}"; pids=(); fi
  done
  [ ${#pids[@]} -eq 0 ] || wait "${pids[@]}"
  $CXX -shared $lflags "$root"/obj/*.o -Wl,-no-as-needed $PKG_LIBS -o "$root/lib/binding/$ABI/node_gtk.node"
}

# 1) test build, normal flags
build_root "$SRC/build/test-root" "-O1 -g $COVERAGE_FLAGS" "$COVERAGE_FLAGS"

# test runner: a copy of node under build/ (the sabotage check neuters only non-system executables)
mkdir -p "$SRC/build/test-root/bin" && cp "$(command -v node)" "$SRC/build/test-root/bin/node"

# upstream's mocha suite (tests/, run by mayhem/test.sh): mocha+chalk from the image cache, the pinned
# gobject-introspection test sources from the image cache, fixtures compiled here (not in test.sh)
T="$SRC/build/test-root"
GI_REF=5987255086f59ca271a3a0aa53fbbb15b189be65
cp -rn /opt/toolchains/deps/mocha-11.7.0/node_modules/. "$T/node_modules/"
cp -r tests scripts tools bin "$T/"
mkdir -p "$T/tests/gi-fixtures/.src" && cp -r /opt/toolchains/deps/gi-tests-${GI_REF}/src "$T/tests/gi-fixtures/.src/$GI_REF"
(cd "$T" && ./bin/node scripts/build-test-fixtures.js)
rm -rf "$T/tests/gi-fixtures/.src"

# 2) fuzz build: project instrumented with sanitizers + SanCov, DWARF 3
build_root "$SRC/build/fuzz-root" "$SANITIZER_FLAGS -fno-sanitize=vla-bound $DEBUG_FLAGS -O1 -fsanitize=fuzzer-no-link" "$SANITIZER_FLAGS -fsanitize=fuzzer-no-link"

# 3) harnesses: one embedded-Node driver, one JS module per target; libFuzzer + standalone binaries
$CXX $SANITIZER_FLAGS $DEBUG_FLAGS -c mayhem/lsan_off.cc -o build/lsan_off.o
$CC $SANITIZER_FLAGS $DEBUG_FLAGS -c "${STANDALONE_FUZZ_MAIN:-/dev/null}" -o build/standalone_main.o 2>/dev/null || true
for t in marshal boxed gobject parsers pixbuf; do
  common=(-std=gnu++20 -I$NODE_INC $SANITIZER_FLAGS -fno-sanitize=vptr $DEBUG_FLAGS -O1 -DFUZZ_JS="\"/mayhem/mayhem/js/$t.js\"" \
          mayhem/node_fuzz_main.cc build/lsan_off.o -lnode -luv)
  $CXX "${common[@]}" $LIB_FUZZING_ENGINE -o /mayhem/fuzz_$t
  $CXX "${common[@]}" build/standalone_main.o -o /mayhem/fuzz_$t-standalone
done
