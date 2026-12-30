#!/usr/bin/env python3
"""Bundles the Net3 repository into a single clean text/markdown snapshot
(and optional .zip) for starting a fresh AI chat with full codebase context.

Usage:
    python3 bundle_repo.py                     # Writes net3_repo_bundle.md
    python3 bundle_repo.py -o handoff.md --zip # Also writes handoff.zip
"""

import argparse
from datetime import datetime, timezone
from pathlib import Path
import subprocess
import zipfile

# Directories and patterns to always skip when bundling
SKIP_DIRS = {
    ".git",
    ".net3_installed",
    "__pycache__",
    "data",
    "node_modules",
    ".venv",
    "venv",
}

SKIP_FILES = {
    "net3_repo_bundle.md",
    "net3_repo_bundle.txt",
    "net3_repo_bundle.zip",
    "geodesic_net.zip",
}

# Installer scripts that can be skipped by default unless --include-installers is passed
INSTALLER_PREFIXES = ("install_", "setup_", "split_")

TEXT_EXTENSIONS = {
    ".py", ".js", ".mjs", ".html", ".css", ".json", ".md", ".txt", ".toml", ".yaml", ".yml",
}

LANG_MAP = {
    ".py": "python",
    ".js": "javascript",
    ".mjs": "javascript",
    ".html": "html",
    ".css": "css",
    ".json": "json",
    ".md": "markdown",
    ".toml": "toml",
    ".yaml": "yaml",
    ".yml": "yaml",
}


def run_git(root: Path, *args: str) -> str:
    """Run a read-only git command and return stdout, or empty string on failure."""
    try:
        res = subprocess.run(
            ["git", *args],
            cwd=str(root),
            capture_output=True,
            text=True,
            timeout=5,
            check=False,
        )
        return res.stdout.strip() if res.returncode == 0 else ""
    except Exception:
        return ""


def collect_files(root: Path, include_installers: bool, out_name: str) -> list[Path]:
    """Walk the repo and collect all relevant source/config/data files in sorted order."""
    collected: list[Path] = []
    skip_names = set(SKIP_FILES) | {out_name, Path(out_name).with_suffix(".zip").name}

    for path in sorted(root.rglob("*")):
        if not path.is_file():
            continue
        rel = path.relative_to(root)

        # Skip excluded directories anywhere in the relative path
        if any(part in SKIP_DIRS for part in rel.parts[:-1]):
            continue
        if rel.name in skip_names or rel.name.endswith((".pyc", ".pyo", ".zip")):
            continue
        if not include_installers and len(rel.parts) == 1 and rel.name.startswith(INSTALLER_PREFIXES):
            continue
        if rel.suffix.lower() not in TEXT_EXTENSIONS and rel.name != ".gitignore":
            continue

        collected.append(path)
    return collected


def build_tree(root: Path, files: list[Path]) -> str:
    """Build a compact ASCII directory tree for the collected files."""
    lines = ["."]
    seen_dirs: set[Path] = set()
    for path in files:
        rel = path.relative_to(root)
        for idx in range(len(rel.parts) - 1):
            sub = Path(*rel.parts[: idx + 1])
            if sub not in seen_dirs:
                seen_dirs.add(sub)
                indent = "  " * idx
                lines.append(f"{indent}├── {rel.parts[idx]}/")
        indent = "  " * (len(rel.parts) - 1)
        size_kb = path.stat().st_size / 1024.0
        lines.append(f"{indent}├── {rel.name} ({size_kb:.1f} KB)")
    return "\n".join(lines)


def main():
    parser = argparse.ArgumentParser(description="Bundle Net3 repository for a new AI chat")
    parser.add_argument("-o", "--output", default="net3_repo_bundle.md", help="Output markdown bundle path")
    parser.add_argument("--zip", action="store_true", help="Also write a .zip archive of the same files")
    parser.add_argument(
        "--include-installers",
        action="store_true",
        help="Include top-level install_*.py / setup_*.py / split_*.py scripts",
    )
    args = parser.parse_args()

    root = Path.cwd()
    out_path = root / args.output
    files = collect_files(root, include_installers=args.include_installers, out_name=out_path.name)

    git_branch = run_git(root, "rev-parse", "--abbrev-ref", "HEAD") or "unknown"
    git_commit = run_git(root, "rev-parse", "--short", "HEAD") or "unknown"
    git_status = run_git(root, "status", "--short") or "(clean)"
    git_log = run_git(root, "log", "-n", "8", "--oneline") or "(no git history)"

    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    tree_str = build_tree(root, files)

    chunks: list[str] = [
        "# Net3 Repository Context Bundle\n",
        f"- **Generated:** {now_iso}",
        f"- **Git Branch / HEAD:** `{git_branch}` @ `{git_commit}`",
        f"- **Files Bundled:** {len(files)}\n",
        "## Git Status\n```text",
        git_status,
        "```\n",
        "## Recent Commits\n```text",
        git_log,
        "```\n",
        "## Repository Tree\n```text",
        tree_str,
        "```\n",
        "---\n",
    ]

    total_bytes = 0
    for path in files:
        rel = path.relative_to(root).as_posix()
        try:
            content = path.read_text(encoding="utf-8")
        except UnicodeDecodeError:
            content = path.read_text(encoding="utf-8", errors="replace")
        total_bytes += len(content.encode("utf-8"))
        lang = LANG_MAP.get(path.suffix.lower(), "text")
        # Use a 4-backtick fence if the file itself contains triple backticks
        fence = "````" if "```" in content else "```"
        chunks.append(f"## FILE: `{rel}`\n")
        chunks.append(f"{fence}{lang}")
        chunks.append(content.rstrip("\n"))
        chunks.append(f"{fence}\n")

    bundle_text = "\n".join(chunks)
    out_path.write_text(bundle_text, encoding="utf-8")

    if args.zip:
        zip_path = out_path.with_suffix(".zip")
        with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            for path in files:
                zf.write(path, arcname=path.relative_to(root).as_posix())
        print(f"  wrote {zip_path.name} ({zip_path.stat().st_size / 1024:.1f} KB)")

    approx_tokens = len(bundle_text) // 4
    print(f"Bundled {len(files)} files -> {out_path.name}")
    print(f"  Raw source size: {total_bytes / 1024:.1f} KB")
    print(f"  Bundle size:     {len(bundle_text.encode('utf-8')) / 1024:.1f} KB (~{approx_tokens:,} tokens)")


if __name__ == "__main__":
    main()