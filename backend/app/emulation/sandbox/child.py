"""Run one emulation in a fresh, resource-limited interpreter.

Protocol: JSON on stdin ``{"code", "count", "seed", "surface"}``; JSON on stdout
``{"ok": true, "records": [...], "logs": [...]}`` or ``{"ok": false, "error", "kind", "line"}``.
Started as ``python -I child.py`` by the sandbox server (or the local test runner).
"""
import io
import json
import os
import sys
import traceback

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import policy  # noqa: E402
import sdk  # noqa: E402

MAX_OUTPUT_BYTES = 4_000_000
MAX_LOG_LINES = 200

# Import every allowed module before the file-descriptor limit is applied.
_PRELOADED = {}
for _name in policy.ALLOWED_IMPORTS:
    _PRELOADED[_name] = __import__(_name, fromlist=["_"] if "." in _name else [])


def _limit_resources() -> None:
    try:
        import resource
    except ImportError:  # non-POSIX (local development on Windows): rely on the timeout
        return
    limits = (
        (resource.RLIMIT_CPU, (5, 6)),
        (resource.RLIMIT_AS, (768 * 1024 * 1024,) * 2),
        (resource.RLIMIT_FSIZE, (0, 0)),
        (resource.RLIMIT_NOFILE, (16, 16)),
    )
    for which, value in limits:
        try:
            resource.setrlimit(which, value)
        except (ValueError, OSError):
            pass
    if hasattr(resource, "RLIMIT_NPROC"):
        try:
            resource.setrlimit(resource.RLIMIT_NPROC, (0, 0))
        except (ValueError, OSError):
            pass


def _safe_import(name, globals=None, locals=None, fromlist=(), level=0):
    """Only the pre-loaded allow-listed modules can be imported (they are already in memory)."""
    if level or name not in policy.ALLOWED_IMPORTS:
        raise ImportError(f"import of '{name}' is not allowed")
    return __import__(name, globals, locals, fromlist, 0)


SAFE_BUILTIN_NAMES = (
    "abs", "all", "any", "bool", "chr", "dict", "divmod", "enumerate", "filter", "float", "format",
    "frozenset", "hex", "int", "isinstance", "iter", "len", "list", "map", "max", "min", "next", "oct",
    "ord", "pow", "range", "repr", "reversed", "round", "set", "slice", "sorted", "str", "sum", "tuple",
    "zip", "bytes", "callable", "hash", "bin", "ascii",
    "Exception", "ValueError", "KeyError", "IndexError", "TypeError", "StopIteration", "ZeroDivisionError",
    "RuntimeError", "ArithmeticError", "LookupError", "AssertionError", "NotImplementedError",
    "True", "False", "None",
)


def main() -> None:
    raw = sys.stdin.read()
    real_stdout = sys.stdout
    try:
        req = json.loads(raw)
        code = req["code"]
        count = int(req.get("count", 50))
        seed = req.get("seed")
        surface = req.get("surface", "web")
        salt = str(req.get("salt") or "")[:64]
    except Exception as exc:
        real_stdout.write(json.dumps({"ok": False, "error": f"bad request: {exc}", "kind": "BadRequest"}))
        return

    verdict = policy.check(code)
    if not verdict.ok:
        real_stdout.write(json.dumps({"ok": False, "error": verdict.message(), "kind": "PolicyViolation"}))
        return

    import builtins
    logs = []

    def _print(*args, **kwargs):
        if len(logs) < MAX_LOG_LINES:
            logs.append(" ".join(str(a) for a in args)[:500])

    safe = {name: getattr(builtins, name) for name in SAFE_BUILTIN_NAMES if hasattr(builtins, name)}
    safe["print"] = _print
    safe["__import__"] = _safe_import
    namespace = {"__builtins__": safe, "__name__": "emulation"}

    _limit_resources()
    sys.stdout = io.StringIO()  # stray writes cannot corrupt the protocol
    try:
        exec(compile(code, "<emulation>", "exec"), namespace)
        generate = namespace.get("generate")
        if not callable(generate):
            raise RuntimeError("generate(ctx) is not defined")
        ctx = sdk.Context(count=count, seed=seed, surface=surface, salt=salt)
        produced = generate(ctx)
        records = []
        overflow = 0  # records past ctx.count are discarded: report how many, so the author learns why
        if produced is not None:
            for item in produced:
                if len(records) >= ctx.count:
                    overflow += 1
                    if overflow >= 1000:
                        break
                    continue
                if not isinstance(item, dict):
                    raise TypeError(f"generate() yielded {type(item).__name__}, expected a record from ctx.web/ctx.event")
                records.append(item)
        payload = json.dumps({"ok": True, "records": records, "logs": logs, "overflow": overflow}, default=str)
        if len(payload) > MAX_OUTPUT_BYTES:
            raise RuntimeError("output is larger than 4 MB")
    except BaseException as exc:  # includes MemoryError, RecursionError
        line = None
        for frame in traceback.extract_tb(exc.__traceback__):
            if frame.filename == "<emulation>":
                line = frame.lineno
        payload = json.dumps({"ok": False, "error": f"{type(exc).__name__}: {exc}"[:800],
                              "kind": type(exc).__name__, "line": line, "logs": logs})
    real_stdout.write(payload)
    real_stdout.flush()


if __name__ == "__main__":
    main()
