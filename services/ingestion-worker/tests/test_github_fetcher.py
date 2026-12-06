import base64

import pytest
import responses

from src.config import IngestionConfig, RepoSpec
from src.github_fetcher import (
    GitHubNotFoundError,
    GitHubRateLimitError,
    GitHubRepoFetcher,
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
                {"path": "README.md", "type": "blob", "size": 200},
            ]
        },
        status=200,
    )

    fetcher = GitHubRepoFetcher()
    files = fetcher.list_files(REPO, CONFIG)
    paths = {f.path for f in files}

    assert paths == {"requests/api.py", "README.md"}


@responses.activate
def test_fetch_file_content_decodes_base64():
    original = "print('hello world')"
    encoded = base64.b64encode(original.encode("utf-8")).decode("ascii")
    responses.add(
        responses.GET,
        "https://api.github.com/repos/psf/requests/contents/requests/api.py",
        json={"encoding": "base64", "content": encoded},
        status=200,
    )

    fetcher = GitHubRepoFetcher()
    content = fetcher.fetch_file_content("psf", "requests", "requests/api.py")
    assert content == original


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
