"""Static policy for AI- or analyst-written emulation code.

Emulation code is a small Python module with ``def generate(ctx)`` that *describes* attack
telemetry through the SDK (``ctx.web(...)`` / ``ctx.event(...)``). It never needs files,
processes, sockets or introspection, so all of that is refused before the code runs.

This check is one layer of several: the code also runs with restricted builtins, resource
limits and inside a network-less, read-only sandbox container.
"""
from __future__ import annotations

import ast
from dataclasses import dataclass, field
from typing import List

MAX_CODE_BYTES = 20_000

ALLOWED_IMPORTS = frozenset({
    "random", "math", "string", "itertools", "datetime", "json", "base64", "urllib.parse",
    "hashlib", "re", "collections", "functools", "statistics", "uuid", "ipaddress",
})

FORBIDDEN_NAMES = frozenset({
    "eval", "exec", "compile", "open", "input", "__import__", "globals", "locals", "vars",
    "getattr", "setattr", "delattr", "hasattr", "breakpoint", "help", "exit", "quit", "memoryview",
    "type", "object", "super", "classmethod", "staticmethod", "property", "dir", "id",
    "__builtins__", "__loader__", "__spec__", "bytearray",
})


@dataclass
class PolicyResult:
    ok: bool
    errors: List[str] = field(default_factory=list)

    def message(self) -> str:
        return "; ".join(self.errors)


def check(code: str) -> PolicyResult:
    errors: List[str] = []
    if not isinstance(code, str) or not code.strip():
        return PolicyResult(False, ["code is empty"])
    if len(code.encode("utf-8")) > MAX_CODE_BYTES:
        return PolicyResult(False, [f"code is larger than {MAX_CODE_BYTES} bytes"])
    try:
        tree = ast.parse(code, mode="exec")
    except SyntaxError as exc:
        return PolicyResult(False, [f"syntax error on line {exc.lineno}: {exc.msg}"])

    has_generate = any(isinstance(n, ast.FunctionDef) and n.name == "generate" and len(n.args.args) == 1
                       for n in tree.body)
    if not has_generate:
        errors.append("define a top-level function generate(ctx)")

    for node in ast.walk(tree):
        line = getattr(node, "lineno", "?")
        if isinstance(node, ast.Import):
            for alias in node.names:
                if alias.name not in ALLOWED_IMPORTS:
                    errors.append(f"line {line}: import of '{alias.name}' is not allowed")
        elif isinstance(node, ast.ImportFrom):
            if node.level or (node.module or "") not in ALLOWED_IMPORTS:
                errors.append(f"line {line}: import from '{node.module}' is not allowed")
        elif isinstance(node, ast.Attribute) and node.attr.startswith("_"):
            errors.append(f"line {line}: access to private attribute '{node.attr}' is not allowed")
        elif isinstance(node, ast.Name) and (node.id in FORBIDDEN_NAMES or node.id.startswith("__")):
            errors.append(f"line {line}: use of '{node.id}' is not allowed")
        elif isinstance(node, (ast.ClassDef, ast.AsyncFunctionDef, ast.Await, ast.Global, ast.Nonlocal)):
            errors.append(f"line {line}: {type(node).__name__} is not allowed in emulation code")
        elif isinstance(node, ast.Constant) and isinstance(node.value, str) and "__" in node.value and \
                any(word in node.value for word in ("__class__", "__subclasses__", "__globals__", "__builtins__")):
            errors.append(f"line {line}: introspection strings are not allowed")
    # Keep the first few: they are shown to analysts and fed back to the agent.
    return PolicyResult(not errors, errors[:12])
