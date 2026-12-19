"""Names a chunk of code *defines*, for the `defines` search field.

Keyword search alone ranks a file that calls `discriminatedUnion(` thirty times above the
one place that defines it. Recording the defined names lets the query give a definition
extra credit. Regular expressions, not parsers: a miss only means no boost (the chunk
still matches on its content), and they work on a 60-line slice of a file that a parser
would reject as incomplete.
"""
from __future__ import annotations

import re

_IDENT = r"([A-Za-z_$][\w$]*)"

# Keywords that look like a method name in `if (x) {` or `foo: {`; never a definition.
_NOT_NAMES = frozenset(
    "if for while switch catch return function else do with new typeof await yield "
    "constructor super this import export default case".split()
)

_JS = [
    # function f / class C / interface I / enum E / namespace N (also after export, default, abstract)
    rf"\b(?:function\*?|class|interface|enum|namespace)\s+{_IDENT}",
    # type T = ... / type T<X> = ...
    rf"\btype\s+{_IDENT}\s*(?:<[^=\n]*>)?\s*=",
    # const f = / let f: T = / var f =
    rf"\b(?:const|let|var)\s+{_IDENT}\s*(?::[^=\n]+)?=(?!=)",
    # method shorthand in a class or object: `async get(url) {`, `static from<T>(x): T {`
    rf"^[ \t]*(?:(?:public|private|protected|static|async|readonly|override|abstract|get|set)\s+)*"
    rf"{_IDENT}\s*(?:<[^>\n]*>)?\([^)\n]*\)\s*(?::[^{{\n]+)?\{{",
    # object member holding a value or a function: `clearQueue: {`, `run: async (x) =>`
    rf"^[ \t]*{_IDENT}\s*:\s*(?:\{{|function\b|async\b|\([^)\n]*\)\s*=>)",
]

_PATTERNS: dict[str, list[str]] = {
    "py": [rf"^[ \t]*(?:async[ \t]+)?def[ \t]+{_IDENT}", rf"^[ \t]*class[ \t]+{_IDENT}"],
    "go": [
        # func F( / func (r *T) Method( / func (s *Set[T]) Method(
        rf"^func[ \t]+(?:\([^)\n]*\)[ \t]*)?{_IDENT}",
        # type T struct / type T = U, and specs inside a `type ( ... )` block
        rf"^type[ \t]+{_IDENT}",
        rf"^\t{_IDENT}[ \t]+(?:struct|interface)\b",
    ],
    **{lang: _JS for lang in ("js", "jsx", "mjs", "cjs", "ts", "tsx", "mts", "cts")},
}
_COMPILED = {lang: [re.compile(p, re.MULTILINE) for p in ps] for lang, ps in _PATTERNS.items()}


def defined_names(content: str, language: str) -> list[str]:
    """Distinct names defined in `content`, in order of first appearance.
    Unknown languages (markdown, ...) define nothing."""
    found: dict[str, None] = {}
    matches = []
    for pattern in _COMPILED.get(language, []):
        matches.extend((m.start(1), m.group(1)) for m in pattern.finditer(content))
    for _, name in sorted(matches):
        if name not in _NOT_NAMES:
            found.setdefault(name, None)
    return list(found)
