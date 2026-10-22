#!/usr/bin/env python3
"""
security_scan.py - Repository secret and credential scanner for TAAIB platform.

Ensures that source code, configs, and CI files do not expose live credentials,
API keys, database passwords, or private keys. Run in CI and pre-commit checks.
"""

from __future__ import annotations

import os
import re
import sys
from pathlib import Path

# Paths to ignore from scanning
IGNORE_DIRS = {
    ".git",
    "node_modules",
    ".idea",
    "dist",
    ".pytest_cache",
    "__pycache__",
    "coverage",
    "regression-output",
    "tmp",
}

IGNORE_FILES = {
    ".env.example",
    "package-lock.json",
    ".DS_Store",
}

# Subpaths containing synthetic test fixtures where dummy tokens/IDs are expected
FIXTURE_PATH_KEYWORDS = {
    "testdata",
    "fixtures",
    "tests",
    "test_",
}

# Regex patterns for sensitive tokens and exposed credentials
FORBIDDEN_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    (
        "Private Key header",
        re.compile(r"-----BEGIN (RSA|EC|DSA|OPENSSH|PGP) PRIVATE KEY-----"),
    ),
    (
        "Hardcoded bearer token string in code",
        re.compile(r"""(?:["']Bearer\s+[A-Za-z0-9_\-\.]{25,}["'])"""),
    ),
    (
        "Hardcoded LLM API raw token",
        re.compile(r"""(?:LLM_API_TOKEN\s*=\s*["'][A-Za-z0-9_\-]{16,}["'])"""),
    ),
    (
        "Hardcoded live InfluxDB apiv3_ token in source code",
        re.compile(r"""(?:apiv3_[A-Za-z0-9_\-]{40,}={0,2})"""),
    ),
    (
        "Hardcoded plaintext Mongo root password in source",
        re.compile(r"(?:7rKxNv2m" r"PqW9dLbT3z)"),
    ),
]


def is_fixture_path(file_path: Path) -> bool:
    parts = set(file_path.parts)
    for kw in FIXTURE_PATH_KEYWORDS:
        if kw in parts or any(part.startswith("test_") for part in parts):
            return True
    return False


def scan_file(file_path: Path) -> list[str]:
    if file_path.name == "security_scan.py":
        return []
    findings: list[str] = []
    # Skip binary or very large files
    try:
        if file_path.stat().st_size > 2 * 1024 * 1024:
            return []
        content = file_path.read_text(encoding="utf-8", errors="ignore")
    except Exception:
        return []

    is_fixture = is_fixture_path(file_path)

    for line_idx, line in enumerate(content.splitlines(), start=1):
        if is_fixture and "apiv3_" in line:
            continue
        for name, pattern in FORBIDDEN_PATTERNS:
            if is_fixture and name not in {"Private Key header"}:
                continue
            if pattern.search(line):
                findings.append(f"{file_path}:{line_idx}: [{name}] {line.strip()[:100]}")

    return findings


def main() -> int:
    repo_root = Path(__file__).resolve().parent.parent
    targets = [repo_root / p for p in ["backend", "services", "frontend/src", "pipelines", ".gitlab-ci.yml"]]
    if len(sys.argv) > 1:
        targets = [Path(p).resolve() for p in sys.argv[1:]]

    print(f"Scanning target paths for exposed secrets: {[str(t.relative_to(repo_root) if t.is_relative_to(repo_root) else t) for t in targets]} ...")

    all_findings: list[str] = []
    scanned_count = 0

    for target in targets:
        if not target.exists():
            continue
        if target.is_file():
            findings = scan_file(target)
            all_findings.extend(findings)
            scanned_count += 1
            continue

        for root, dirs, files in os.walk(target):
            dirs[:] = [d for d in dirs if d not in IGNORE_DIRS]
            for f in files:
                if f in IGNORE_FILES:
                    continue
                path = Path(root) / f
                if path.suffix in {
                    ".py",
                    ".js",
                    ".ts",
                    ".vue",
                    ".yml",
                    ".yaml",
                    ".json",
                    ".sh",
                    ".conf",
                    ".env",
                    ".md",
                }:
                    findings = scan_file(path)
                    all_findings.extend(findings)
                    scanned_count += 1

    print(f"Scanned {scanned_count} files.")

    if all_findings:
        print("\n[SECURITY SCAN ERROR] Exposed secrets or forbidden patterns detected:")
        for finding in all_findings:
            print(f"  - {finding}")
        print("\nPlease move secrets to environment variables or GitLab CI variables.")
        return 1

    print("\n[SECURITY SCAN SUCCESS] No unmasked secrets or private keys detected in application codebase.")
    return 0


if __name__ == "__main__":
    sys.exit(main())

