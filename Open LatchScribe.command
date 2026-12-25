#!/bin/zsh
emulate -L zsh
set -eu
cd -- "${0:A:h}"

stop_launch() {
    print -ru2 -- "$1"
    if [[ -t 0 ]]; then
        read -r '?Press Return to close.' || true
    fi
    exit 1
}

[[ -f ./desk.py && -f ./latch.py ]] || stop_launch "Keep the launcher in the LatchScribe folder with desk.py and latch.py."
[[ -x ./policy/policy ]] || stop_launch "The local Blood policy needs to be built. See DESK.md in this folder."
for py in /Library/Frameworks/Python.framework/Versions/Current/bin/python3 /opt/homebrew/bin/python3 /usr/local/bin/python3 "${commands[python3]:-}"; do
    [[ -n "$py" && -x "$py" ]] || continue
    if "$py" -I -B -c 'import sqlite3, sys, tkinter; sys.exit(sys.version_info < (3, 10))' </dev/null >/dev/null 2>&1; then
        exec "$py" -I -B ./desk.py "$@"
    fi
done
stop_launch "LatchScribe needs Python 3.10+ with Tk and SQLite. No software was installed."
