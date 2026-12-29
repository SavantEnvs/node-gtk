# syntax=docker/dockerfile:1.7
#
# Commit-image Dockerfile (SMALL form, PREFERRED) — builds ON TOP of the org C/C++ base
# image (ghcr.io/savantenvs/base). The base already provides debian + clang/llvm +
# libFuzzer/afl++ + the identities + the build-contract ENV, so this only adds the
# per-commit build (built on top of the prebuilt base, rather than building the toolchain in-image).
#
# Build (from the repo root):
#   DOCKER_BUILDKIT=1 docker build -f mayhem/Dockerfile \
#       --build-arg COMMIT=$(git rev-parse HEAD) \
#       [--build-arg SOURCE_DATE_EPOCH=$(date +%s)] \
#       -t mytag .

# The org base, pinned to a fixed DATE-tagged base (YYYYMMDD; shared by all integrations
# minted against it). Use the current dated tag; pin by digest in production: ...base@sha256:<digest>.
FROM ghcr.io/savantenvs/base:20261023

ARG COMMIT
ARG REPO_URL
# SOURCE_DATE_EPOCH stays an ARG (available to build.sh); do NOT bake it as an ENV — an
# empty value breaks clang ("must be a non-negative decimal integer") both here and for
# any in-image rebuild. build.sh unsets it when empty.
ARG SOURCE_DATE_EPOCH

# Sanitizer override: the base exports SANITIZER_FLAGS (ASan+UBSan, halting) as the default.
# To change it for a build (e.g. ASan-only, or add MSan): --build-arg SANITIZER_FLAGS="...".
# Declare it WITHOUT a default (no '='): an undefaulted ARG lets the base ENV flow through to
# build.sh when not passed, and an explicit --build-arg overrides it. (An empty default — `=` —
# would instead shadow the base ENV and silently wipe the sanitizers.)
ARG SANITIZER_FLAGS
# Coverage (optional, off by default): instrument the TEST build to measure how much of the project
# the suite exercises — --build-arg COVERAGE_FLAGS="-fprofile-instr-generate -fcoverage-mapping".
# Empty by default (no effect on the normal oracle build); build.sh appends it to the test build only.
ARG COVERAGE_FLAGS=
# Build parallelism (optional). build.sh falls back to nproc when unset: --build-arg MAYHEM_JOBS=8
ARG MAYHEM_JOBS=

# If mayhem/build.sh needs EXTRA apt packages, install them as root before the build
# (re-pin to SOURCE_DATE_EPOCH first for reproducibility — repro-sources-list.sh ships
# in the base):
#   USER root
#   RUN [ -n "$SOURCE_DATE_EPOCH" ] && repro-sources-list.sh || true ; \
#       apt-get update && apt-get install -yq --no-install-recommends <pkgs> \
#    && rm -rf /var/lib/apt/lists/*
#   USER mayhem

USER root
ARG NAN_SHA256=f7f581799b1b22acd4665b4c971c4b4896fc1825abd8a140ac99235a4bdb4d05
ARG LODASH_CAMELCASE_SHA256=5062d835a19e11cf61e255b6476f232e874238dc87dbe68cd2cc2dd88be0674d
ARG GI_TESTS_SHA256=ff8c41b233364740b33bdc3fa9b1d9b2b979f904c56e834abeb5a01f3a4a6ca9
ARG LODASH_SNAKECASE_SHA256=53032c788083a49a22af5b896cafebd905dafad3510d70459a384afd5c302c2c
RUN [ -n "$SOURCE_DATE_EPOCH" ] && repro-sources-list.sh || true ; \
    apt-get update && apt-get install -yq --no-install-recommends \
      nodejs libnode-dev libgirepository1.0-dev libcairo2-dev libglib2.0-dev pkg-config \
      gir1.2-glib-2.0 gir1.2-gdkpixbuf-2.0 shared-mime-info librsvg2-common curl ca-certificates gobject-introspection npm \
 && rm -rf /var/lib/apt/lists/* \
 && d=/opt/toolchains/deps/node-modules-1/node_modules && mkdir -p $d/lodash.camelcase $d/lodash.snakecase \
 && curl -fsSL -o /tmp/c.tgz https://registry.npmjs.org/lodash.camelcase/-/lodash.camelcase-4.3.0.tgz \
 && echo "${LODASH_CAMELCASE_SHA256}  /tmp/c.tgz" | sha256sum -c - \
 && tar -xzf /tmp/c.tgz --strip-components=1 -C $d/lodash.camelcase \
 && curl -fsSL -o /tmp/s.tgz https://registry.npmjs.org/lodash.snakecase/-/lodash.snakecase-4.1.1.tgz \
 && echo "${LODASH_SNAKECASE_SHA256}  /tmp/s.tgz" | sha256sum -c - \
 && tar -xzf /tmp/s.tgz --strip-components=1 -C $d/lodash.snakecase \
 && curl -fsSL -o /tmp/n.tgz https://registry.npmjs.org/nan/-/nan-2.28.0.tgz \
 && echo "${NAN_SHA256}  /tmp/n.tgz" | sha256sum -c - \
 && mkdir -p /opt/toolchains/deps/nan-2.28.0/src && tar -xzf /tmp/n.tgz --strip-components=1 -C /opt/toolchains/deps/nan-2.28.0/src \
 && chmod -R a+rX /opt/toolchains/deps/nan-2.28.0 \
 && npm install --prefix /opt/toolchains/deps/mocha-11.7.0 --no-audit --no-fund --ignore-scripts mocha@11.7.0 chalk@2.4.2 \
 && GI_TESTS_REF=5987255086f59ca271a3a0aa53fbbb15b189be65 \
 && mkdir -p /opt/toolchains/deps/gi-tests-${GI_TESTS_REF}/src \
 && curl -fsSL -o /tmp/g.tgz https://gitlab.gnome.org/GNOME/gobject-introspection-tests/-/archive/${GI_TESTS_REF}/src-${GI_TESTS_REF}.tar.gz \
 && echo "${GI_TESTS_SHA256}  /tmp/g.tgz" | sha256sum -c - \
 && tar -xzf /tmp/g.tgz --strip-components=1 -C /opt/toolchains/deps/gi-tests-${GI_TESTS_REF}/src \
 && chmod -R a+rX /opt/toolchains/deps \
 && rm -f /tmp/n.tgz /tmp/c.tgz /tmp/s.tgz /tmp/g.tgz && chmod -R a+rX /opt/toolchains/deps/node-modules-1
USER mayhem

# Anything the upstream build would download, or a library apt lacks or ships at the wrong version, is
# built once from pinned source into a static prefix under /opt/toolchains/deps/<name>-<version>/
# (root-owned, world-readable, no .so); build.sh just points at it, e.g. via PKG_CONFIG_PATH
# (SPEC §6.2 item 19). The source stays in $d/src and the build runs out of tree with -gdwarf-3, so
# backtraces show /opt/toolchains/deps/... paths and the harness binary stays DWARF <= 3. Example:
#   USER root
#   ARG JANSSON_VER=2.14.1
#   ARG JANSSON_SHA256=<sha256 of the tarball>
#   RUN d=/opt/toolchains/deps/jansson-${JANSSON_VER} && mkdir -p "$d/src" /tmp/dep-build \
#    && curl -fsSL -o /tmp/dep.tgz \
#         https://github.com/akheron/jansson/releases/download/v${JANSSON_VER}/jansson-${JANSSON_VER}.tar.gz \
#    && echo "${JANSSON_SHA256}  /tmp/dep.tgz" | sha256sum -c - \
#    && tar -xzf /tmp/dep.tgz --strip-components=1 -C "$d/src" && cd /tmp/dep-build \
#    && "$d/src/configure" --prefix="$d" --disable-shared --enable-static CFLAGS="-O2 -g -gdwarf-3" \
#    && make -j"$(nproc)" install \
#    && cd / && rm -rf /tmp/dep-build /tmp/dep.tgz && chmod -R a+rX "$d"
#   USER mayhem

# Source enters from the build CONTEXT (the CI checkout): the FULL repo (incl. .git
# history) is copied to /mayhem as `mayhem`; build.sh builds in place.
USER mayhem
WORKDIR /mayhem
COPY --chown=2000:2000 . /mayhem

# Anything a Dockerfile step materializes into the tree (downloaded fixtures, generated headers,
# vendored deps) MUST be committed or (re)created by build.sh: rlenv's patch grader runs
# `git clean -ffdX` before every graded build, so a gitignored, untracked file is gone by then and
# every honest patch scores zero (SPEC §6.2 item 16; verify-repo.sh checks it).
#
# OPTIONAL compile-cache pre-fill (SPEC §6.2 item 18). Bases minted with /opt/mayhem/ccache/prefill
# run the build under rlenv's pinned ccache, so the patch grader's first (otherwise cold) rebuild is
# warm — this is what keeps large C/C++ targets inside the build time limit. Older bases fall back to
# the plain build; a missing or stale pre-fill only costs a cold cache. Never enable ccache in
# build.sh or via ENV/PATH, and keep the compiler resolving by name (CC=clang) or nothing is cached.
RUN if [ -x /opt/mayhem/ccache/prefill ]; then /opt/mayhem/ccache/prefill bash mayhem/build.sh; \
    else bash mayhem/build.sh; fi

# Run the project's functional tests at build time IF the repo ships them (mayhem/test.sh is
# optional — omit it only when the repo has no tests meaningful for RL). A failing suite fails the
# image build, so the commit image is guaranteed to build AND pass its own tests.
RUN if [ -f mayhem/test.sh ]; then bash mayhem/test.sh; else echo "no mayhem/test.sh — repo ships no functional tests"; fi

LABEL org.opencontainers.image.source="${REPO_URL}" \
      org.opencontainers.image.revision="${COMMIT}" \
      rlenv.tier="commit" \
      rlenv.source_date_epoch="${SOURCE_DATE_EPOCH}" \
      rlenv.user="mayhem"

USER mayhem
WORKDIR /mayhem
