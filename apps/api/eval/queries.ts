/**
 * Labelled queries for measuring ranking quality. Method, rules for adding one,
 * and known weaknesses: docs/ranking-evaluation.md.
 *
 * A target names a place in the SOURCE (repo, path, text it contains), not a
 * chunk id, so labels survive re-ingestion and a changed chunk size. `capture.ts`
 * resolves them and fails loudly if one no longer exists.
 */

/** 2 = answers the query. 1 = related and useful, but not the answer. */
export type Grade = 1 | 2;
/**
 * identifier = an exact name typed in. howto = a task, in words the answer also uses.
 * paraphrase = the behaviour described with few shared words.
 */
export type QueryType = "identifier" | "howto" | "paraphrase";
/** Tune on dev. Look at test once, to confirm the final choice. */
export type Split = "dev" | "test";

export interface Location {
  repo: string;
  path: string;
  /** Any of these marks the place: one doc section can span two chunks. */
  contains: string[];
}
export interface Target {
  grade: Grade;
  at: Location;
}
export interface LabelledQuery {
  query: string;
  type: QueryType;
  split: Split;
  targets: Target[];
}

const on =
  (repo: string) =>
  (grade: Grade, path: string, ...contains: string[]): Target => ({ grade, at: { repo, path, contains } });

const requests = on("psf/requests");
const httpx = on("encode/httpx");
const click = on("pallets/click");
const structlog = on("hynek/structlog");
const records = on("kennethreitz/records");
const express = on("expressjs/express");
const pLimit = on("sindresorhus/p-limit");
const zod = on("colinhacks/zod");
const validator = on("typestack/class-validator");
const transformer = on("typestack/class-transformer");
const cobra = on("spf13/cobra");
const chi = on("go-chi/chi");
const mux = on("gorilla/mux");
const httprouter = on("julienschmidt/httprouter");
const zerolog = on("rs/zerolog");

const q = (split: Split, type: QueryType, query: string, ...targets: Target[]): LabelledQuery => ({
  query,
  type,
  split,
  targets,
});

const COBRA_GUIDE = "site/content/user_guide.md";

export const QUERIES: readonly LabelledQuery[] = [
  // --- identifier -----------------------------------------------------------
  q("dev", "identifier", "HTTPAdapter", requests(2, "src/requests/adapters.py", "class HTTPAdapter")),
  q("dev", "identifier", "DigestAuth",
    httpx(2, "httpx/_auth.py", "class DigestAuth"),
    requests(1, "src/requests/auth.py", "class HTTPDigestAuth")),
  q("dev", "identifier", "WrapResponseWriter",
    chi(2, "middleware/wrap_writer.go", "type WrapResponseWriter interface")),
  q("dev", "identifier", "MarkFlagsMutuallyExclusive",
    cobra(2, "flag_groups.go", ") MarkFlagsMutuallyExclusive("),
    cobra(1, COBRA_GUIDE, "MarkFlagsMutuallyExclusive")),
  q("dev", "identifier", "ConsoleWriter",
    zerolog(2, "console.go", "type ConsoleWriter struct"),
    zerolog(1, "README.md", "### Pretty logging")),
  q("dev", "identifier", "merge_contextvars",
    structlog(2, "src/structlog/contextvars.py", "def merge_contextvars"),
    structlog(1, "docs/contextvars.md", "# Context Variables", "- Use {func}`structlog.configure` with")),
  q("dev", "identifier", "CliRunner",
    click(2, "src/click/testing.py", "class CliRunner"),
    click(1, "docs/testing.md", "## Basic Example")),
  q("dev", "identifier", "discriminatedUnion",
    zod(2, "packages/zod/src/v4/classic/schemas.ts", "export function discriminatedUnion"),
    zod(2, "packages/zod/src/v4/mini/schemas.ts", "export function discriminatedUnion"),
    zod(1, "packages/docs-v3/home.md", "## Discriminated unions")),
  q("dev", "identifier", "plainToInstance",
    transformer(2, "src/index.ts", "export function plainToInstance<T, V>("),
    transformer(1, "README.md", "### plainToInstance")),
  q("dev", "identifier", "clearQueue",
    pLimit(2, "index.js", "clearQueue: {"),
    pLimit(1, "readme.md", "### limit.clearQueue()")),
  q("dev", "identifier", "RedirectTrailingSlash",
    httprouter(2, "router.go", "RedirectTrailingSlash bool")),
  q("dev", "identifier", "JSONRenderer",
    structlog(2, "src/structlog/processors.py", "class JSONRenderer"),
    structlog(2, "src/structlog/twisted.py", "class JSONRenderer")),
  q("test", "identifier", "should_bypass_proxies",
    requests(2, "src/requests/utils.py", "def should_bypass_proxies")),
  q("test", "identifier", "ThrottleBacklog", chi(2, "middleware/throttle.go", "func ThrottleBacklog")),
  q("test", "identifier", "LevelSampler",
    zerolog(2, "sampler.go", "type LevelSampler struct"),
    zerolog(1, "README.md", "### Log Sampling")),
  q("test", "identifier", "ValidateNested",
    validator(2, "src/decorator/common/ValidateNested.ts", "export function ValidateNested"),
    validator(1, "README.md", "## Validating nested objects")),
  q("test", "identifier", "CaseInsensitiveDict",
    requests(2, "src/requests/structures.py", "class CaseInsensitiveDict")),
  q("test", "identifier", "StrictSlash", mux(2, "mux.go", ") StrictSlash(")),
  q("test", "identifier", "bulk_query", records(2, "records.py", "def bulk_query(self, query, *multiparams)")),
  q("test", "identifier", "toJSONSchema",
    zod(2, "packages/zod/src/v4/core/json-schema-processors.ts", "export function toJSONSchema")),

  // --- howto ----------------------------------------------------------------
  q("dev", "howto", "retry failed connections",
    requests(2, "src/requests/adapters.py", ":param max_retries:"),
    httpx(2, "docs/advanced/transports.md", "Connection retries are also available")),
  q("dev", "howto", "stream a large response without loading it into memory",
    httpx(2, "docs/quickstart.md", "## Streaming Responses"),
    requests(2, "src/requests/models.py", "this avoids reading the content at once into memory"),
    httpx(2, "docs/async.md", "### Streaming responses"),
    httpx(2, "httpx/_api.py", "def stream("),
    requests(2, "src/requests/models.py", "def iter_lines(")),
  q("dev", "howto", "prompt for a password without showing it",
    click(2, "docs/option-decorators.md", "## Password Option"),
    click(2, "src/click/decorators.py", "def password_option"),
    click(1, "docs/prompts.md", "## Option Prompts")),
  q("dev", "howto", "show a progress bar",
    click(2, "docs/utils.md", "## Showing Progress Bars"),
    click(2, "src/click/termui.py", "def progressbar(", "creates an iterable context manager")),
  q("dev", "howto", "compress http responses with gzip",
    chi(2, "middleware/compress.go", "func Compress("),
    chi(1, "middleware/compress.go", "func encoderGzip")),
  q("dev", "howto", "serve static files from a directory",
    express(2, "examples/static-files/index.js", "express.static()"),
    mux(2, "README.md", "### Static Files"),
    chi(2, "_examples/fileserver/main.go", "FileServer conveniently sets up"),
    httprouter(2, "router.go", ") ServeFiles("),
    httprouter(2, "README.md", "### Static files")),
  q("dev", "howto", "exclude a property when converting to a plain object",
    transformer(2, "README.md", "## Skipping specific properties"),
    transformer(1, "README.md", "## Skipping all properties of the class"),
    transformer(2, "src/decorators/exclude.decorator.ts", "export function Exclude")),
  q("dev", "howto", "graceful shutdown of an http server",
    chi(2, "_examples/graceful/main.go", "Trigger graceful shutdown"),
    mux(2, "README.md", "### Graceful Shutdown")),
  q("dev", "howto", "basic authentication middleware",
    chi(2, "middleware/basic_auth.go", "func BasicAuth("),
    httprouter(2, "README.md", "### Basic Authentication")),
  q("dev", "howto", "add a timestamp to log entries",
    structlog(2, "src/structlog/processors.py", "class TimeStamper"),
    zerolog(2, "context.go", ") Timestamp() Context"),
    zerolog(2, "event.go", ") Timestamp() *Event")),
  q("dev", "howto", "read an option value from an environment variable",
    click(2, "docs/options.md", "## Values from Environment Variables", "envvar='USERNAME'")),
  q("dev", "howto", "generate markdown documentation for commands",
    cobra(2, "doc/md_docs.go", "func GenMarkdownTree("),
    cobra(2, "site/content/docgen/md.md", "# Generating Markdown Docs For Your Own"),
    cobra(1, COBRA_GUIDE, "## Generating documentation for your command")),
  q("test", "howto", "set a timeout on an http request",
    httpx(2, "docs/advanced/timeouts.md", "## Setting and disabling timeouts"),
    httpx(2, "docs/quickstart.md", "## Timeouts"),
    httpx(2, "httpx/_api.py", "* **timeout** - *(optional)*"),
    requests(2, "src/requests/api.py", ":param timeout: (optional) How many seconds"),
    requests(2, "src/requests/sessions.py", ":param timeout: (optional) How many seconds")),
  q("test", "howto", "upload a file with multipart form data",
    httpx(2, "docs/quickstart.md", "## Sending Multipart File Uploads"),
    httpx(2, "docs/advanced/clients.md", "## Multipart file encoding"),
    requests(2, "src/requests/models.py", "def _encode_files")),
  q("test", "howto", "generate shell completion for my cli",
    click(2, "docs/shell-completion.md", "## Enabling Completion"),
    cobra(2, "site/content/completions/_index.md", "# Generating shell completions"),
    cobra(1, COBRA_GUIDE, "## Generating shell completions")),
  q("test", "howto", "validate an email address",
    validator(2, "src/decorator/string/IsEmail.ts", "export function isEmail"),
    zod(2, "packages/zod/src/v4/classic/schemas.ts", "export function email("),
    zod(1, "packages/zod/src/v4/core/regexes.ts", "export const email: RegExp")),
  q("test", "howto", "write a custom validation decorator",
    validator(2, "README.md", "## Custom validation decorators"),
    validator(1, "src/register-decorator.ts", "export function registerDecorator"),
    validator(2, "sample/sample6-custom-decorator/IsLongerThan.ts", "export function IsLongerThan")),
  q("test", "howto", "export query results to csv",
    records(2, "README.md", "Data Export Functionality"),
    records(2, "records.py", "Export the RecordCollection to a given format"),
    records(2, "records.py", "def cli(", "content = rows.export(format)")),
  q("test", "howto", "use a proxy from environment variables",
    httpx(2, "docs/environment_variables.md", "### `HTTP_PROXY`"),
    requests(2, "src/requests/utils.py", "def get_environ_proxies")),
  q("test", "howto", "group flags that must be used together",
    cobra(2, COBRA_GUIDE, "### Flag Groups"),
    cobra(2, "flag_groups.go", ") MarkFlagsRequiredTogether(")),

  // --- paraphrase -----------------------------------------------------------
  q("dev", "paraphrase", "run at most five async tasks at the same time",
    pLimit(2, "index.js", "export default function pLimit"),
    pLimit(2, "readme.md", "## Usage")),
  q("dev", "paraphrase", "don't block the app when the log output is slow",
    zerolog(2, "diode/diode.go", "func NewWriter"),
    zerolog(2, "README.md", "### Thread-safe, lock-free, non-blocking writer")),
  q("dev", "paraphrase", "suggest the right command after a typo",
    cobra(2, "command.go", ") SuggestionsFor("),
    cobra(2, COBRA_GUIDE, "## Suggestions when"),
    click(2, "src/click/exceptions.py", "class NoSuchCommand", "get_close_matches(command_name, possibilities)")),
  q("dev", "paraphrase", "remove credentials when redirected to another host",
    requests(2, "src/requests/sessions.py", "def should_strip_auth"),
    requests(2, "src/requests/sessions.py", "def rebuild_auth"),
    httpx(2, "httpx/_client.py", "def _redirect_headers", "Strip Authorization headers")),
  q("dev", "paraphrase", "attach the same id to all logs of one request",
    zerolog(2, "hlog/hlog.go", "func RequestIDHandler"),
    zerolog(2, "README.md", "### Integration with `net/http`"),
    structlog(2, "docs/contextvars.md", "# Context Variables", "- Use {func}`structlog.configure` with"),
    structlog(2, "docs/contextvars.md", "## Example: Flask and thread-local data"),
    chi(1, "middleware/request_id.go", "func RequestID(")),
  q("dev", "paraphrase", "tell the browser not to store the response",
    chi(2, "middleware/nocache.go", "func NoCache(")),
  q("dev", "paraphrase", "how are url paths matched quickly with a prefix tree",
    httprouter(2, "README.md", "## How does it work?"),
    httprouter(2, "tree.go", "type node struct"),
    chi(2, "tree.go", "type node struct")),
  q("dev", "paraphrase", "page long output like less",
    click(2, "src/click/termui.py", "def echo_via_pager"),
    click(2, "docs/utils.md", "## Pager Support"),
    click(1, "src/click/_termui_impl.py", "def _pipepager")),
  q("dev", "paraphrase", "show validation errors in a readable format",
    zod(2, "packages/zod/src/v4/core/errors.ts", "export function prettifyError"),
    validator(2, "src/validation/ValidationError.ts", "class ValidationError", "toString("),
    validator(1, "README.md", "## Validation errors")),
  q("dev", "paraphrase", "get the typescript type out of a schema",
    zod(2, "packages/zod/README.md", "### Inferring types"),
    zod(2, "packages/docs-v3/home.md", "### Type inference")),
  q("dev", "paraphrase", "ask the user are you sure before continuing",
    click(2, "docs/prompts.md", "## Confirmation Prompts"),
    click(2, "src/click/termui.py", "def confirm("),
    click(2, "docs/option-decorators.md", "## Confirmation Option"),
    click(2, "src/click/decorators.py", "def confirmation_option")),
  q("dev", "paraphrase", "keep cookies between calls to the same site",
    requests(2, "src/requests/sessions.py", "class Session(SessionRedirectMixin)"),
    httpx(2, "docs/advanced/clients.md", "## Why use a Client?")),
  q("test", "paraphrase", "keep the server alive when a handler panics",
    chi(2, "middleware/recoverer.go", "func Recoverer"),
    httprouter(2, "router.go", "PanicHandler func(")),
  q("test", "paraphrase", "only keep one out of every hundred log lines",
    zerolog(2, "README.md", "### Log Sampling"),
    zerolog(2, "sampler.go", "type BasicSampler struct")),
  q("test", "paraphrase", "reject requests whose body is too big",
    chi(2, "middleware/request_size.go", "func RequestSize")),
  q("test", "paraphrase", "make several routes share one prefix",
    mux(2, "README.md", "Subrouters can be used to create domain or path"),
    mux(2, "route.go", "func (r *Route) Subrouter()"),
    chi(2, "mux.go", ") Route(pattern string"),
    express(2, "examples/multi-router/index.js", "app.use('/api/v1'"),
    express(1, "lib/application.js", "app.use = function use(fn)", "router.use(path, fn);")),
  q("test", "paraphrase", "turn text into a real date when building the object",
    transformer(2, "README.md", "Sometimes you have a Date in your plain javascript object"),
    zod(2, "packages/docs-v3/home.md", "z.coerce.date(); // new Date(input)")),
  q("test", "paraphrase", "fake a server in tests without network access",
    httpx(2, "httpx/_transports/mock.py", "class MockTransport"),
    httpx(2, "docs/advanced/transports.md", "## Mock transport")),
  q("test", "paraphrase", "find out where in the code a log call came from",
    structlog(2, "src/structlog/processors.py", "class CallsiteParameterAdder"),
    zerolog(2, "README.md", "### Add file and line number to log")),
  q("test", "paraphrase", "endpoint a load balancer can poll to see if we are up",
    chi(2, "middleware/heartbeat.go", "func Heartbeat(")),
];

/**
 * Nothing in the corpus answers these. They have no score; they show how far apart
 * the retrievers' best scores are for real and for hopeless queries (is a cut-off possible?).
 */
export const NO_ANSWER_QUERIES: readonly string[] = [
  "zzzznotpresent",
  "asdf qwer zxcv",
  "banana bread recipe",
  "kubernetes pod autoscaling",
  "train a neural network with gradient descent",
  "blockchain wallet transaction signing",
  "render a 3d mesh with shadows",
  "bluetooth device pairing",
];
