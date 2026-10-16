"""Catch missing imports that break ws-a on container start.

The forecast change dropped ``RunOutputStore`` from ``services.py`` while the
module still constructed ``RunOutputStore()``. That made intelligence-ws-a
unhealthy. These checks use the file AST only, so they do not need joblib.
"""

from __future__ import annotations

import ast
import builtins
from pathlib import Path
import unittest

_APP = Path(__file__).resolve().parents[1] / "app"
_BUILTIN_NAMES = set(dir(builtins)) | {
    "Any",
    "Dict",
    "List",
    "Optional",
    "Tuple",
    "Set",
    "Union",
    "Literal",
    "TypedDict",
    "Protocol",
    "Callable",
    "Iterable",
    "Mapping",
    "Sequence",
    "True",
    "False",
    "None",
}


def _imported_and_defined(tree: ast.AST) -> set[str]:
    names: set[str] = set()
    for node in tree.body:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            names.add(node.name)
            continue
        if isinstance(node, ast.Assign):
            for target in node.targets:
                if isinstance(target, ast.Name):
                    names.add(target.id)
            continue
        if isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name):
            names.add(node.target.id)
            continue
        if isinstance(node, ast.Import):
            for alias in node.names:
                names.add(alias.asname or alias.name.split(".", 1)[0])
            continue
        if isinstance(node, ast.ImportFrom):
            for alias in node.names:
                if alias.name == "*":
                    continue
                names.add(alias.asname or alias.name)
    return names


def _module_level_loads(tree: ast.AST) -> set[str]:
    """Names read while building module globals (not inside functions/classes)."""
    used: set[str] = set()

    def collect(node: ast.AST) -> None:
        for child in ast.iter_child_nodes(node):
            if isinstance(child, ast.Name) and isinstance(child.ctx, ast.Load):
                used.add(child.id)
            elif isinstance(child, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Lambda)):
                continue
            else:
                collect(child)

    for node in tree.body:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Import, ast.ImportFrom)):
            continue
        collect(node)
    return used


def _unresolved_module_names(path: Path) -> set[str]:
    tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
    available = _imported_and_defined(tree) | _BUILTIN_NAMES
    return {name for name in _module_level_loads(tree) if name not in available}


class ModuleLevelImportTests(unittest.TestCase):
    def test_services_imports_names_used_at_module_level(self):
        missing = _unresolved_module_names(_APP / "services.py")
        self.assertFalse(
            missing,
            f"services.py uses names at import time that are not imported: {sorted(missing)}",
        )

    def test_services_still_imports_run_output_store(self):
        source = (_APP / "services.py").read_text(encoding="utf-8")
        tree = ast.parse(source)
        imported = _imported_and_defined(tree)
        self.assertIn("RunOutputStore", imported)
        self.assertIn("trim_phased_forecast_points", imported)
        self.assertIn("RunOutputStore()", source.replace(" ", ""))


if __name__ == "__main__":
    unittest.main()
