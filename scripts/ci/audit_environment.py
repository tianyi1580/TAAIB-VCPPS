"""Audit the installed model environment, including CPU-index transitive versions."""
from __future__ import annotations

import argparse
from importlib.metadata import distributions
import json
from pathlib import Path
import subprocess
import sys

from packaging.utils import canonicalize_name
from packaging.version import Version


def inventory(packages):
    records = []
    for package in packages:
        # Advisory databases identify the public release, not the wheel's local build tag.
        # Keep the original version alongside that query version for inspection.
        records.append({"name": canonicalize_name(package.metadata["Name"]),
                        "installed_version": package.version,
                        "advisory_version": Version(package.version).public})
    return sorted(records, key=lambda x: x["name"])


def require_complete_report(report):
    if not report.get("dependencies"):
        raise RuntimeError("Installed dependency audit returned no package results")
    if any(item.get("skip_reason") for item in report["dependencies"]):
        raise RuntimeError("Installed dependency audit skipped a package; inspect the retained report")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out-dir", type=Path, required=True)
    args = parser.parse_args()
    args.out_dir.mkdir(parents=True, exist_ok=True)
    packages = inventory(distributions())
    (args.out_dir / "installed-packages.json").write_text(json.dumps(packages, indent=2) + "\n")
    requirements = args.out_dir / "installed-requirements.txt"
    requirements.write_text("".join(f'{item["name"]}=={item["advisory_version"]}\n' for item in packages))
    output = args.out_dir / "vulnerabilities.json"
    result = subprocess.run([sys.executable, "-m", "pip_audit", "--timeout", "60", "--progress-spinner", "off",
                             "--disable-pip", "--no-deps", "--requirement", str(requirements),
                             "--format", "json", "--output", str(output)])
    if result.returncode:
        return result.returncode
    require_complete_report(json.loads(output.read_text()))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
