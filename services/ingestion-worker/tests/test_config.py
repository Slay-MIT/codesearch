import pytest

from src.config import load_ingestion_config


def test_loads_valid_config(tmp_path):
    config_file = tmp_path / "repos.yaml"
    config_file.write_text(
        """
repos:
  - owner: psf
    name: requests
    languages: [py]
include_extensions:
  - .py
  - .md
exclude_path_fragments:
  - node_modules/
max_file_size_bytes: 100000
"""
    )
    config = load_ingestion_config(config_file)
    assert len(config.repos) == 1
    assert config.repos[0].full_name == "psf/requests"
    assert ".py" in config.include_extensions
    assert config.max_file_size_bytes == 100000


def test_committed_repos_yaml_is_valid_and_varied():
    """A YAML typo here would break every ingestion run, so the real file is loaded."""
    from src.cli import DEFAULT_CONFIG

    config = load_ingestion_config(DEFAULT_CONFIG)
    names = [r.full_name for r in config.repos]
    assert len(names) == len(set(names)), "duplicate repo in repos.yaml"
    languages = {lang for r in config.repos for lang in r.languages}
    assert {"py", "js", "ts", "go"} <= languages
    assert 10 <= len(names) <= 20


def test_missing_file_raises(tmp_path):
    with pytest.raises(FileNotFoundError):
        load_ingestion_config(tmp_path / "does_not_exist.yaml")


def test_missing_repos_key_raises(tmp_path):
    config_file = tmp_path / "bad.yaml"
    config_file.write_text("include_extensions: [.py]\n")
    with pytest.raises(ValueError, match="repos"):
        load_ingestion_config(config_file)


def test_repo_entry_missing_name_raises(tmp_path):
    config_file = tmp_path / "bad.yaml"
    config_file.write_text(
        """
repos:
  - owner: psf
include_extensions: [.py]
"""
    )
    with pytest.raises(ValueError, match="owner/name"):
        load_ingestion_config(config_file)


def test_missing_include_extensions_raises(tmp_path):
    config_file = tmp_path / "bad.yaml"
    config_file.write_text(
        """
repos:
  - owner: psf
    name: requests
"""
    )
    with pytest.raises(ValueError, match="include_extensions"):
        load_ingestion_config(config_file)
