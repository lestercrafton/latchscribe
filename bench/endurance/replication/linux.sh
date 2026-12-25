#!/usr/bin/env bash
# Run only on a disposable x86-64 Linux machine with external downloads approved.
# The script builds the pinned tools locally. It never uploads files or changes a global installation.
set -euo pipefail
test "$(uname -sm)" = "Linux x86_64"
: "${RUNNER_TEMP:?Set RUNNER_TEMP to an empty scratch directory}"
cd "$(dirname "$0")/../../.."
base="$PWD/bench/endurance"
root="$RUNNER_TEMP/latch-local"
export HOME="$root/home" TMPDIR="$root/tmp" GOENV=off GOTOOLCHAIN=local GOWORK=off
export GOCACHE="$root/cache" GOPATH="$root/go" PATH="$root/blood:$PATH"
export BLOOD_TOOLCHAIN_AUTO=0 BLOOD_OFFLINE=1 PIP_DISABLE_PIP_VERSION_CHECK=1
export BLOOD_CC="$(command -v clang)"
export PYTHONDONTWRITEBYTECODE=1
mkdir -p "$root" "$TMPDIR" "$HOME"
# GitHub's image already has multiple Node versions available.
if [[ -n "${RUNNER_TOOL_CACHE:-}" ]]; then
  for ver in 24 22; do
    for nodebin in "$RUNNER_TOOL_CACHE"/node/"$ver".*/x64/bin; do
      if [[ -x "$nodebin/node" ]]; then export PATH="$nodebin:$PATH"; break 2; fi
    done
  done
fi
checkout() {
  git init -q "$root/$1"
  git -C "$root/$1" fetch -q --depth=1 "https://github.com/$2.git" "$3"
  git -C "$root/$1" checkout -q --detach FETCH_HEAD
  test "$(git -C "$root/$1" rev-parse HEAD)" = "$3"
}
case "$1" in
  build)
    mkdir "$root/blood"
    curl -fLsS --retry 2 --max-time 180 https://github.com/anomalyco/blood/releases/download/v0.0.21/blood-0.0.21-linux-x86_64.tar.gz -o "$root/compiler.tgz"
    echo "d04da5052614a835d88a8b8f8e6a49d1a0351bdb8d20b0428f71d397247ab53c  $root/compiler.tgz" | sha256sum -c -
    tar -xzf "$root/compiler.tgz" -C "$root/blood"
    git rev-parse HEAD
    uname -sm
    nproc
    python3 -c 'import platform,sqlite3;print(platform.python_version(),sqlite3.sqlite_version)'
    node --version
    go version
    clang --version | head -1
    blood --version
    make build
    ;;
  tests)
    make test
    python3 -IB "$base/race.py" > "$root/race.csv"
    python3 -IB "$base/restart.py" --reuse-db --shards 4 --each 250 > "$root/restart.csv"
    python3 -IB "$base/replication/check.py" smoke "$root"
    ;;
  load)
    checkout driver JSLEEKR/mcpbench b9da3cea8be7f6d5bf3c2ca4fa0675580d74fb3f
    (cd "$root/driver" && go build -mod=readonly -o "$root/driver-cli" ./cmd/mcpbench)
    python3 -IB "$base/mcp/load.py" --compare-db "$root/driver-cli" > "$root/paired.csv"
    cat "$root/paired.csv"
    python3 -IB "$base/replication/check.py" load "$root"
    ;;
  ordering)
    checkout hcp SymbolicLight-AGI/handle-capability-protocol 01daaa5206a7504f89ca2582c2d1bd01d1d4a6b2
    cd "$base/ordering"
    python3 -IB capture.py > "$root/one.jsonl"
    python3 -IB capture.py --session > "$root/two.jsonl"
    python3 -IB verify.py "$root/hcp" "$root/one.jsonl" "$root/two.jsonl" | tee "$root/ordering.csv"
    ;;
  recovery)
    checkout retry MHKhan50/ambiguous-tool-outcome-recovery bb3e71fe52ae2af619367fd400075f4fe28e1765
    checkout effects eschmidt01/agent-effects-testkit 1dcdc3466455d70dee3d878303385ca2588e4a0a
    cd "$base/recovery"
    python3 -IB agent_retry.py "$root/retry" --policy-session > "$root/agent-retry.csv"
    python3 -IB preauthorized.py "$root/retry" --policy-session > "$root/preauthorized.csv"
    python3 -m venv "$root/venv"
    "$root/venv/bin/python" -m pip install -q --only-binary=:all: -c effects-constraints.txt "$root/effects"
    "$root/venv/bin/python" -IB agent_effects_run.py --policy-session > "$root/agent-effects.csv"
    for table in agent-retry preauthorized agent-effects; do
      cmp "$table.csv" "$root/$table.csv" && echo "Matched $table.csv" || exit 1
    done
    python3 -IB recount.py
    ;;
  mcp)
    mkdir "$root/conformance"
    cp "$base"/replication/package*.json "$root/conformance/"
    npm ci --prefix "$root/conformance" --ignore-scripts --no-audit --no-fund
    status=0
    node "$base/mcp/conformance.cjs" "$root/conformance/node_modules/.bin/conformance" > "$root/checks.csv" || status=$?
    echo "Full suite exit status $status. Checking reproducibility of remaining failures."
    test "$status" = 1
    diff -u "$base/mcp/after.csv" "$root/checks.csv"
    echo "All recorded statuses agree, including failures"
    ;;
  million)
    python3 -IB "$base/million.py" --approvals "$root/approvals.csv" > "$root/million.csv" 2> >(tee "$root/progress.txt" >&2)
    python3 -IB "$base/replication/check.py" million "$root"
    cat "$root/million.csv"
    ;;
  *) exit 2 ;;
esac
