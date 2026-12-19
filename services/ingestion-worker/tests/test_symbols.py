"""defined_names: one case per definition form, plus the look-alikes it must ignore.
The code samples are taken from repos in config/repos.yaml."""
import pytest

from src.symbols import defined_names


@pytest.mark.parametrize(
    "language,content,expected",
    [
        ("py", "class HTTPAdapter(BaseAdapter):\n    def send(self, request):", ["HTTPAdapter", "send"]),
        ("py", "async def aclose(self) -> None:", ["aclose"]),
        ("py", "def merge_contextvars(\n    logger, method_name, event_dict\n):", ["merge_contextvars"]),
        ("go", "func (c *Command) MarkFlagsMutuallyExclusive(flagNames ...string) {", ["MarkFlagsMutuallyExclusive"]),
        ("go", "func New() *Mux {", ["New"]),
        ("go", "func (s *Set[T]) Add(v T) {", ["Add"]),
        ("go", "type ConsoleWriter struct {\n\tOut io.Writer\n}", ["ConsoleWriter"]),
        ("go", "type (\n\tHandle func()\n\tParams []Param\n\tnode struct {\n", ["node"]),
        ("ts", "export function discriminatedUnion<\n  Types extends readonly [", ["discriminatedUnion"]),
        ("ts", "export default abstract class ValidationError {}", ["ValidationError"]),
        ("ts", "export interface ClassTransformOptions {", ["ClassTransformOptions"]),
        ("ts", "export type infer<T> = T['_output'];", ["infer"]),
        ("ts", "export const plainToInstance = (cls, plain) => x;", ["plainToInstance"]),
        ("ts", "  static create(options?: Options): Schema {", ["create"]),
        ("js", "\t\tclearQueue: {\n\t\t\tvalue() {", ["clearQueue", "value"]),
        ("js", "app.listen = function listen() {", ["listen"]),
    ],
)
def test_finds_each_definition_form(language, content, expected):
    assert defined_names(content, language) == expected


@pytest.mark.parametrize(
    "language,content",
    [
        ("py", "result = HTTPAdapter(max_retries=3)\nsession.mount('https://', adapter)"),  # use, not definition
        ("go", "\tif err := run(); err != nil {\n\t\treturn err\n\t}"),
        ("ts", "  if (x === y) {\n  for (const k of keys) {\n  switch (kind) {"),  # keywords, not methods
        ("ts", "if (a == b) {}\nconst ok = a === b;"),  # `const ok =` is a definition, `===` is not
        ("md", "## class HTTPAdapter\n\ndef send(): ..."),  # prose: markdown defines nothing
        ("txt", "class Foo:"),  # unknown language
    ],
)
def test_ignores_uses_keywords_and_prose(language, content):
    names = defined_names(content, language)
    assert "HTTPAdapter" not in names and "if" not in names and "switch" not in names
    if language in ("md", "txt", "py", "go"):
        assert names == []


def test_names_are_distinct_and_in_order_of_appearance():
    src = "def b():\n    pass\nclass A:\n    def b(self):\n        pass"
    assert defined_names(src, "py") == ["b", "A"]
