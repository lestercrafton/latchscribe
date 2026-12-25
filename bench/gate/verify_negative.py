"""Verify expected Blood compiler errors against copies of the real booking gate."""

import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

HERE = Path(__file__).resolve().parent
CASES = {
    "missing_service.txt": "service_wiring",
    "unused_permit.txt": "linear_not_consumed",
}


def check(path):
    result = subprocess.run(
        ["blood", "--json", "check"],
        cwd=path,
        env=dict(os.environ, BLOOD_TOOLCHAIN_AUTO="0", BLOOD_OFFLINE="1"),
        capture_output=True,
        text=True,
        timeout=60,
    )
    if result.returncode not in (0, 1):
        raise RuntimeError(result.stderr or result.stdout)
    return result.returncode, json.loads(result.stdout)


def verify():
    with tempfile.TemporaryDirectory(dir=HERE, prefix=".negative-") as root:
        target = Path(root)
        for source in ("package.blood", "main.blood"):
            shutil.copyfile(HERE / source, target / source)
        status, report = check(target)
        if status or not report["ok"]:
            raise SystemExit(f"Unexpected baseline failure: {report['diagnostics']}")
        for filename, code in CASES.items():
            shutil.copyfile(HERE / "negative" / filename, target / "negative.blood")
            status, report = check(target)
            if status != 1 or report["ok"] or not any(
                f"rejected {code}:" in message and "negative.blood:" in message
                for message in report["diagnostics"]
            ):
                raise SystemExit(f"{filename} expected {code}, got {report['diagnostics']}")
            print(f"PASS {filename} rejected with {code}")


if __name__ == "__main__":
    verify()
