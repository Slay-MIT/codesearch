import io
import tarfile
from http.server import BaseHTTPRequestHandler, HTTPServer
from threading import Thread

import pytest
import requests
import responses

from src.config import IngestionConfig, RepoSpec
from src import github_fetcher
from src.github_fetcher import (
    FetchedFile,
    GitHubArchiveError,
    GitHubNotFoundError,
    GitHubRateLimitError,
    GitHubRepoFetcher,
    RateLimit,
    RepoMetadata,
    is_excluded,
)

REPO = RepoSpec(owner="psf", name="requests", languages=["py"])
CONFIG = IngestionConfig(
    repos=[REPO],
    include_extensions={".py", ".md"},
    exclude_path_fragments=["tests/", "node_modules/"],
    max_file_size_bytes=1000,
)


@responses.activate
def test_list_files_filters_by_extension_path_and_size():
    responses.add(
        responses.GET,
        "https://api.github.com/repos/psf/requests",
        json={"default_branch": "main"},
        status=200,
    )
    responses.add(
        responses.GET,
        "https://api.github.com/repos/psf/requests/git/trees/main",
        json={
            "tree": [
                {"path": "requests/api.py", "type": "blob", "size": 500},
                {"path": "requests/api.rb", "type": "blob", "size": 500},  # wrong ext
                {"path": "tests/test_api.py", "type": "blob", "size": 500},  # excluded path
                {"path": "requests/huge.py", "type": "blob", "size": 5000},  # too big
                {"path": "requests/sub", "type": "tree", "size": 0},  # not a blob
                {"path": "LINK.md", "type": "blob", "mode": "120000", "size": 9},  # symlink
                {"path": "README.md", "type": "blob", "size": 200},
            ]
        },
        status=200,
    )

    fetcher = GitHubRepoFetcher()
    files = fetcher.list_files(REPO, CONFIG)
    paths = {f.path for f in files}

    assert paths == {"requests/api.py", "README.md"}


@pytest.mark.parametrize(
    ("path", "patterns", "excluded"),
    [
        # directory patterns match whole segments, at any depth
        ("test/a.py", ["test/"], True),
        ("pkg/test/a.py", ["test/"], True),
        ("docs/api/test/deep/a.py", ["test/"], True),
        # ...and must not match inside a longer name (the old substring bug)
        ("latest/a.py", ["test/"], False),
        ("src/pytest/a.py", ["test/"], False),
        ("rebuild/a.py", ["build/"], False),
        ("src/contest/a.py", ["tests/", "test/"], False),
        # a file that merely contains the name is not a directory
        ("src/test.py", ["test/"], False),
        # the .github/ vs .git/ case from the zip-exclude incident
        (".github/ISSUE_TEMPLATE.md", [".git/"], False),
        (".github/ISSUE_TEMPLATE.md", [".github/"], True),
        # multi-segment directory pattern
        ("a/b/c.py", ["a/b/"], True),
        ("x/a/b/c.py", ["a/b/"], True),
        ("a/xb/c.py", ["a/b/"], False),
        # patterns without a trailing slash are filename suffixes
        ("pkg/router_test.go", ["_test.go"], True),
        ("pkg/router.go", ["_test.go"], False),
        ("src/a.d.ts", [".d.ts"], True),
        ("src/a.ts", [".d.ts"], False),
        # no patterns, nothing excluded
        ("anything/at/all.py", [], False),
    ],
)
def test_is_excluded(path, patterns, excluded):
    assert is_excluded(path, patterns) is excluded


@responses.activate
def test_list_files_does_not_drop_lookalike_directories():
    """Regression: 'tests/' used to be a substring match, so it also dropped e.g. 'latests/'."""
    responses.add(
        responses.GET,
        "https://api.github.com/repos/psf/requests",
        json={"default_branch": "main"},
        status=200,
    )
    responses.add(
        responses.GET,
        "https://api.github.com/repos/psf/requests/git/trees/main",
        json={
            "tree": [
                {"path": "tests/test_api.py", "type": "blob", "size": 5},
                {"path": "pkg/tests/test_b.py", "type": "blob", "size": 5},
                {"path": "latests/keep.py", "type": "blob", "size": 5},
            ]
        },
        status=200,
    )
    files = GitHubRepoFetcher().list_files(REPO, CONFIG)
    assert [f.path for f in files] == ["latests/keep.py"]


@responses.activate
def test_get_rate_limit_reads_core_quota():
    responses.add(
        responses.GET,
        "https://api.github.com/rate_limit",
        json={"resources": {"core": {"limit": 60, "remaining": 41, "reset": 1_800_000_000}}},
        status=200,
    )
    assert GitHubRepoFetcher().get_rate_limit() == RateLimit(
        limit=60, remaining=41, reset=1_800_000_000
    )


@responses.activate
def test_repo_metadata_and_default_branch_share_one_api_call():
    responses.add(
        responses.GET,
        "https://api.github.com/repos/psf/requests",
        json={"default_branch": "main", "stargazers_count": 52000, "pushed_at": "2026-11-30T10:00:00Z"},
        status=200,
    )
    fetcher = GitHubRepoFetcher()
    meta = fetcher.get_repo_metadata("psf", "requests")
    assert meta == RepoMetadata(stars=52000, pushed_at="2026-11-30T10:00:00Z")
    assert fetcher._get_default_branch("psf", "requests") == "main"
    assert len(responses.calls) == 1  # cached: no second request


@responses.activate
def test_repo_metadata_defaults_when_fields_missing_or_null():
    responses.add(
        responses.GET,
        "https://api.github.com/repos/a/b",
        json={"default_branch": "main", "pushed_at": None},
        status=200,
    )
    assert GitHubRepoFetcher().get_repo_metadata("a", "b") == RepoMetadata(stars=0, pushed_at="")


TARBALL_URL = "https://api.github.com/repos/psf/requests/tarball"
CODELOAD_URL = "https://codeload.github.com/psf/requests/legacy.tar.gz/HEAD"


def make_archive(files: dict[str, bytes], symlinks: dict[str, str] | None = None) -> bytes:
    """A .tar.gz shaped like GitHub's: everything under one `<owner>-<name>-<sha>/` folder."""
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w:gz") as tar:
        root = tarfile.TarInfo("psf-requests-abc123")
        root.type = tarfile.DIRTYPE
        tar.addfile(root)
        for path, data in files.items():
            info = tarfile.TarInfo(f"psf-requests-abc123/{path}")
            info.size = len(data)
            tar.addfile(info, io.BytesIO(data))
        for path, target in (symlinks or {}).items():
            info = tarfile.TarInfo(f"psf-requests-abc123/{path}")
            info.type = tarfile.SYMTYPE
            info.linkname = target
            tar.addfile(info)
    return buf.getvalue()


@pytest.fixture
def no_retry_wait(monkeypatch):
    """Keep tenacity's retries but not its backoff sleeps."""
    monkeypatch.setattr(GitHubRepoFetcher._get.retry, "sleep", lambda s: None)
    monkeypatch.setattr(GitHubRepoFetcher._download_archive.retry, "sleep", lambda s: None)


@responses.activate
def test_iter_files_applies_filters_and_costs_one_request():
    archive = make_archive(
        {
            "README.md": b"# hi",
            "requests/api.py": "x = 'é'".encode(),
            "requests/api.rb": b"wrong extension",
            "requests/huge.py": b"x" * 5000,
            "tests/test_api.py": b"excluded directory",
        },
        symlinks={"link.py": "requests/api.py"},
    )
    responses.add(responses.GET, TARBALL_URL, body=archive, status=200)

    files = list(GitHubRepoFetcher().iter_files(REPO, CONFIG))

    # paths are repo-relative: the archive's top folder must not leak into chunk ids
    assert files == [FetchedFile("README.md", "# hi"), FetchedFile("requests/api.py", "x = 'é'")]
    assert len(responses.calls) == 1


@responses.activate
def test_iter_files_replaces_invalid_utf8_instead_of_failing():
    responses.add(responses.GET, TARBALL_URL, body=make_archive({"a.py": b"ok \xff"}), status=200)
    assert [f.text for f in GitHubRepoFetcher().iter_files(REPO, CONFIG)] == ["ok \ufffd"]


@responses.activate
def test_archive_redirect_is_followed_without_leaking_the_token():
    responses.add(responses.GET, TARBALL_URL, status=302, headers={"Location": CODELOAD_URL})
    responses.add(responses.GET, CODELOAD_URL, body=make_archive({"a.py": b"x"}), status=200)

    files = list(GitHubRepoFetcher(token="fake-token-123").iter_files(REPO, CONFIG))

    assert [f.path for f in files] == ["a.py"]
    api_call, codeload_call = responses.calls
    assert api_call.request.headers["Authorization"] == "Bearer fake-token-123"
    assert "Authorization" not in codeload_call.request.headers


def test_interrupted_archive_download_restarts_from_scratch(no_retry_wait, monkeypatch):
    """Uses a real socket: the first response promises the full archive, then hangs up."""
    archive = make_archive({"a.py": b"x = 1"})
    bodies = [archive[:40], archive]

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            self.send_response(200)
            self.send_header("Content-Length", str(len(archive)))
            self.end_headers()
            self.wfile.write(bodies.pop(0))

        def log_message(self, *args):
            pass

    with HTTPServer(("127.0.0.1", 0), Handler) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        monkeypatch.setattr(
            github_fetcher, "GITHUB_API_BASE", f"http://127.0.0.1:{server.server_port}"
        )
        try:
            files = list(GitHubRepoFetcher().iter_files(REPO, CONFIG))
        finally:
            server.shutdown()

    assert files == [FetchedFile("a.py", "x = 1")]  # no leftover bytes from the first try
    assert bodies == []  # both responses were used

@responses.activate
@pytest.mark.parametrize(
    "body",
    [b"not an archive", make_archive({"a.py": bytes(range(256)) * 3})[:200]],
    ids=["garbage", "truncated"],
)
def test_unreadable_archive_raises_archive_error(body):
    responses.add(responses.GET, TARBALL_URL, body=body, status=200)
    with pytest.raises(GitHubArchiveError, match="psf/requests"):
        list(GitHubRepoFetcher().iter_files(REPO, CONFIG))


@responses.activate
def test_oversized_archive_is_refused(monkeypatch):
    monkeypatch.setattr(github_fetcher, "MAX_ARCHIVE_BYTES", 50)
    responses.add(responses.GET, TARBALL_URL, body=make_archive({"a.py": b"x"}), status=200)
    with pytest.raises(GitHubArchiveError, match="over 50 bytes"):
        list(GitHubRepoFetcher().iter_files(REPO, CONFIG))


@responses.activate
@pytest.mark.parametrize(
    ("status", "error"), [(403, GitHubRateLimitError), (404, GitHubNotFoundError)]
)
def test_archive_errors_use_the_same_exception_types(status, error):
    responses.add(responses.GET, TARBALL_URL, json={"message": "no"}, status=status)
    with pytest.raises(error):
        list(GitHubRepoFetcher().iter_files(REPO, CONFIG))
    assert len(responses.calls) == 1  # not retried


@responses.activate
def test_connection_error_is_retried(no_retry_wait):
    url = "https://api.github.com/repos/psf/requests"
    responses.add(responses.GET, url, body=requests.ConnectionError("reset"))
    responses.add(responses.GET, url, json={"default_branch": "main"}, status=200)
    assert GitHubRepoFetcher()._get_default_branch("psf", "requests") == "main"


@responses.activate
def test_rate_limit_raises_distinct_exception():
    responses.add(
        responses.GET,
        "https://api.github.com/repos/psf/requests",
        json={"message": "API rate limit exceeded"},
        status=403,
    )

    fetcher = GitHubRepoFetcher()
    with pytest.raises(GitHubRateLimitError):
        fetcher._get_default_branch("psf", "requests")


@responses.activate
def test_not_found_raises_distinct_exception():
    responses.add(
        responses.GET,
        "https://api.github.com/repos/psf/does-not-exist",
        json={"message": "Not Found"},
        status=404,
    )

    fetcher = GitHubRepoFetcher()
    with pytest.raises(GitHubNotFoundError):
        fetcher._get_default_branch("psf", "does-not-exist")


@responses.activate
def test_auth_header_sent_when_token_provided():
    responses.add(
        responses.GET,
        "https://api.github.com/repos/psf/requests",
        json={"default_branch": "main"},
        status=200,
    )

    fetcher = GitHubRepoFetcher(token="fake-token-123")
    fetcher._get_default_branch("psf", "requests")

    sent_headers = responses.calls[0].request.headers
    assert sent_headers["Authorization"] == "Bearer fake-token-123"
