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

# Explicit synthetic values may appear in tests; paths are never blanket-exempt.
SYNTHETIC_VALUES = frozenset({
    "synthetic-token",
    "synthetic-not-a-real-token",
    "synthetic-password",
    "dummy-password",
    "test-password",
})
FORBIDDEN_PATTERNS = [
    ("Private Key header", re.compile(r"-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----")),
    ("Hardcoded bearer token", re.compile(r"[\"']Bearer\s+([A-Za-z0-9_.-]{25,})[\"']")),
    ("Hardcoded source token", re.compile(r"(?:apiv3_[A-Za-z0-9_-]{40,}={0,2}|tsk_[A-Za-z0-9_-]{24,})")),
    ("Credential-bearing Mongo URI", re.compile(r"mongodb(?:\+srv)?://[^\s:@]+:[^\s$@]+@")),
    ("Literal credential assignment", re.compile(
        r"(?i)(?:[A-Z0-9_]*(?:PASSWORD|SECRET|API_KEY|API_TOKEN|ACCESS_TOKEN|AUTH_TOKEN))[\"']?\s*[:=]\s*[\"']?([A-Za-z0-9_+/=.-]{12,})(?=[\"\'\s,}]|$)")),
]


def scan_file(file_path: Path) -> list[str]:
    if file_path.name == "security_scan.py":
        return []
    try:
        if file_path.stat().st_size > 2 * 1024 * 1024:
            return []
        content = file_path.read_text(encoding="utf-8", errors="ignore")
    except (OSError, UnicodeError):
        return []
    findings = []
    for line_number, line in enumerate(content.splitlines(), 1):
        for name, pattern in FORBIDDEN_PATTERNS:
            match = pattern.search(line)
            if match:
                value = match.group(1) if match.lastindex else ""
                if name in {"Literal credential assignment", "Hardcoded bearer token"} and value.lower() in SYNTHETIC_VALUES:
                    continue
                # Never echo matched text: diagnostics are safe to retain in CI artifacts.
                findings.append(f"{file_path}:{line_number}: [{name}]")
    return findings


def main() -> int:
    repo_root = Path(__file__).resolve().parent.parent
    args = list(sys.argv[1:])
    include_compose = False
    if "--include-compose" in args:
        include_compose = True
        args = [a for a in args if a != "--include-compose"]
    default_paths = ["backend", "services", "frontend/src", "pipelines", "scripts", "intelligence", ".gitlab-ci.yml"]
    if include_compose:
        default_paths.extend(["overrides", "docker-compose.yml"])
    targets = [repo_root / p for p in default_paths]
    if args:
        targets = [Path(p).resolve() for p in args]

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

