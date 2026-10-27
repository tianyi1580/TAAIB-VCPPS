#!/usr/bin/env python3
"""Offline tracked-file credential scan. Never print matched contents."""
from __future__ import annotations

import argparse
from collections import Counter
from dataclasses import asdict, dataclass
import hashlib
import json
from pathlib import Path
import re
import subprocess

ROOT = Path(__file__).resolve().parents[1]
BASELINE = ROOT / "scripts/ci/secret-baseline.json"
PATTERNS = {
    "private-key": re.compile(r"-----BEGIN (?:[A-Z0-9]+ )*(?:PRIVATE KEY|PRIVATE KEY BLOCK)-----"),
    "bearer": re.compile(r"\bBearer\s+([A-Za-z0-9_.+/=-]{20,})"),
    "influx-token": re.compile(r"\bapiv3_[A-Za-z0-9_+/=-]{24,}"),
    "provider-key": re.compile(r"\b(?:AKIA[A-Z0-9]{16}|gh[pousr]_[A-Za-z0-9]{30,}|sk-[A-Za-z0-9_-]{24,})\b"),
    "credential-url": re.compile(r"\b[a-z][a-z0-9+.-]*://[^\s/:@]+:([^\s/@]+)@", re.I),
    "credential-assignment": re.compile(
        r"\b(?:[A-Z0-9_]*(?:PASSWORD|PASSWD|SECRET|API_KEY|ACCESS_TOKEN|API_TOKEN|AUTH_TOKEN|ROOT_PASSWORD))"
        r"\b[\"']?\s*[:=]\s*[\"']?([^\s\"'`,;{}<>]+)", re.I),
    "credential-argument": re.compile(r"--(?:password|token|api-key)\s+[\"']?([^\s\"']+)"),
}
HINTS = {
    "bearer": ("Bearer ",), "influx-token": ("apiv3_",),
    "provider-key": ("AKIA", "ghp_", "gho_", "ghu_", "ghs_", "ghr_", "sk-"),
    "credential-url": ("://",), "credential-argument": ("--password", "--token", "--api-key"),
}


@dataclass(frozen=True)
class Finding:
    path: str
    line: int
    rule: str
    fingerprint: str

    @property
    def key(self):
        return self.path, self.rule, self.fingerprint


def placeholder(value: str) -> bool:
    """Only explicit values; a tests/fixtures directory never exempts contents."""
    return (len(value) < 8 or value.startswith(("$", "-$(", "os.getenv", "process.env", "getenv(", "environ", "<"))
            or value.lower() in {"changeme", "change-me", "change_me", "undefined", "not-set",
                                "synthetic-password", "synthetic-key", "synthetic-token",
                                "fixture-password", "example-password", "test-only-password",
                                "replace_me", "your_api_key", "your_password"})


def scan_file(path: Path, root: Path = ROOT) -> list[Finding]:
    findings = []
    # Scan even binaries and large files: PEM headers/credentials can occur in either.
    # Stream lines to avoid a file-size exclusion or loading a large asset into memory.
    with path.open("rb") as stream:
        key_digest = None
        key_line = None
        for number, raw in enumerate(stream, 1):
            line = raw.decode("utf-8", errors="replace")
            if "PRIVATE KEY" in line and PATTERNS["private-key"].search(line):
                key_digest, key_line = hashlib.sha256(), number
            if key_digest is not None:
                key_digest.update(raw)
                if "-----END " in line:
                    findings.append(Finding(path.relative_to(root).as_posix(), key_line,
                                            "private-key", key_digest.hexdigest()))
                    key_digest = None
            for rule, pattern in PATTERNS.items():
                if rule == "private-key":
                    continue
                if rule in HINTS and not any(hint in line for hint in HINTS[rule]):
                    continue
                if rule == "credential-assignment" and not any(
                    hint in line.lower() for hint in ("password", "passwd", "secret", "api_key", "token")
                ):
                    continue
                for match in pattern.finditer(line):
                    value = match.group(1) if match.lastindex else match.group()
                    if rule != "private-key" and placeholder(value):
                        continue
                    digest = hashlib.sha256(match.group().encode()).hexdigest()
                    findings.append(Finding(path.relative_to(root).as_posix(), number, rule, digest))
        if key_digest is not None:
            findings.append(Finding(path.relative_to(root).as_posix(), key_line,
                                    "private-key", key_digest.hexdigest()))
    return findings


def candidates(root: Path = ROOT) -> list[Path]:
    result = subprocess.run(["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
                            cwd=root, check=True, capture_output=True)
    return sorted({root / name.decode() for name in result.stdout.split(b"\0") if name
                   and (root / name.decode()).is_file() and not (root / name.decode()).is_symlink()})


def check(root: Path, baseline: Path) -> tuple[list[Finding], list[Finding], int]:
    data = json.loads(baseline.read_text()) if baseline.exists() else {"findings": []}
    allowed = Counter((x["path"], x["rule"], x["fingerprint"]) for x in data["findings"])
    paths = candidates(root)
    all_findings = [f for path in paths for f in scan_file(path, root)]
    new, existing = [], []
    for finding in all_findings:
        if allowed[finding.key] > 0:
            allowed[finding.key] -= 1
            existing.append(finding)
        else:
            new.append(finding)
    return new, existing, len(paths)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=ROOT)
    parser.add_argument("--baseline", type=Path, default=BASELINE)
    parser.add_argument("--report", type=Path)
    args = parser.parse_args()
    new, existing, count = check(args.root.resolve(), args.baseline)
    report = {"scanned_files": count, "new": [asdict(f) for f in new],
              "inherited": [asdict(f) for f in existing]}
    if args.report:
        args.report.parent.mkdir(parents=True, exist_ok=True)
        args.report.write_text(json.dumps(report, indent=2) + "\n")
    print(f"Scanned {count} tracked/new files; {len(new)} new findings; "
          f"{len(existing)} baseline matches (including reviewed synthetic markers). "
          "Unverified inherited credentials still require owner review/remediation.")
    for finding in new:
        print(f"{finding.path}:{finding.line}: {finding.rule} [content redacted]")
    return 1 if new else 0


if __name__ == "__main__":
    raise SystemExit(main())
