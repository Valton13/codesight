import os
import re
import shutil
import subprocess
import time
from pathlib import Path
from typing import Optional, Tuple

ROOT = Path(__file__).resolve().parent.parent
CACHE_DIR = Path(os.environ.get("CODESIGHT_CACHE_DIR", "/tmp/codesight/clones"))

GITHUB_RE = re.compile(
    r"^(?:https?://)?(?:www\.)?github\.com/"
    r"(?P<owner>[\w.\-]+)/(?P<repo>[\w.\-]+?)(?:\.git)?"
    r"(?:/tree/(?P<branch>[\w.\-/]+))?/?$"
)
SHORT_RE = re.compile(r"^(?P<owner>[\w.\-]+)/(?P<repo>[\w.\-]+)$")


def parse_github_url(url: str) -> Tuple[str, str, Optional[str]]:
    """Return (owner, repo, branch|None) or raise ValueError."""
    url = url.strip()
    m = GITHUB_RE.match(url) or SHORT_RE.match(url)
    if not m:
        raise ValueError(
            "Not a valid GitHub repository. Use https://github.com/owner/repo or owner/repo."
        )
    owner = m.group("owner")
    repo = m.group("repo")
    if repo.endswith(".git"):
        repo = repo[:-4]
    return owner, repo, m.groupdict().get("branch")


def clone_repo(owner: str, repo: str, branch: Optional[str] = None) -> Path:
    """Shallow-clone into the cache, pruning old clones to bound disk usage."""
    CACHE_DIR.mkdir(parents=True, exist_ok=True)

    existing = sorted(
        (p for p in CACHE_DIR.iterdir() if p.is_dir()),
        key=lambda p: p.stat().st_mtime,
        reverse=True,
    )
    for old in existing[2:]:
        shutil.rmtree(old, ignore_errors=True)

    dest = CACHE_DIR / f"{owner}__{repo}__{int(time.time())}"
    cmd = ["git", "clone", "--depth", "1", "--single-branch"]
    if branch:
        cmd += ["--branch", branch]
    cmd += [f"https://github.com/{owner}/{repo}.git", str(dest)]

    env = os.environ.copy()
    env["GIT_TERMINAL_PROMPT"] = "0"  # never block waiting for credentials

    try:
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=120, env=env)
    except subprocess.TimeoutExpired:
        shutil.rmtree(dest, ignore_errors=True)
        raise RuntimeError("git clone timed out after 120s.")

    if proc.returncode != 0:
        shutil.rmtree(dest, ignore_errors=True)
        lines = (proc.stderr or "").strip().splitlines()
        raise RuntimeError(f"git clone failed: {lines[-1] if lines else 'unknown error'}")

    return dest