#!/usr/bin/env python3
"""Bundles the Net3 repository into chunked markdown snapshots (and optional .zip)
for starting a fresh AI chat with full codebase context and zero truncation.

Usage:
    python3 repo_bundler.py                          # Writes net3_repo_bundle_01.md, _02.md, ...
    python3 repo_bundler.py --max-kb 120             # Custom max chunk size in KB (0 = single file)
    python3 repo_bundler.py --include-data           # Include static/levels/meshes/*.json & *_preview.json
    python3 repo_bundler.py -o handoff.md --zip      # Custom base name + .zip archive
"""

import argparse
from datetime import datetime, timezone
from pathlib import Path
import re
import subprocess
import zipfile

FENCE3 = "`" * 3
FENCE4 = "`" * 4

SKIP_DIRS = {
    ".git",
    ".net3_installed",
    "__pycache__",
    "data",
    "vendor",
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


def is_heavy_data_file(rel: Path) -> bool:
    posix = rel.as_posix()
    if posix.startswith("static/levels/meshes/") and rel.suffix.lower() == ".json":
        return True
    if rel.name.endswith("_preview.json"):
        return True
    return False


def collect_files(root: Path, include_installers: bool, include_data: bool, out_path: Path) -> list[Path]:
    collected: list[Path] = []
    skip_names = set(SKIP_FILES) | {out_path.name, out_path.with_suffix(".zip").name}
    chunk_re = re.compile(rf"^{re.escape(out_path.stem)}_\d+{re.escape(out_path.suffix)}$")

    for path in sorted(root.rglob("*")):
        if not path.is_file():
            continue
        rel = path.relative_to(root)

        if any(part in SKIP_DIRS for part in rel.parts[:-1]):
            continue
        if rel.name in skip_names or chunk_re.match(rel.name) or rel.name.endswith((".pyc", ".pyo", ".zip")):
            continue
        if not include_installers and len(rel.parts) == 1 and rel.name.startswith(INSTALLER_PREFIXES):
            continue
        if not include_data and is_heavy_data_file(rel):
            continue
        if rel.suffix.lower() not in TEXT_EXTENSIONS and rel.name != ".gitignore":
            continue

        collected.append(path)
    return collected


def build_tree(root: Path, files: list[Path]) -> str:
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


def format_file_section(root: Path, path: Path) -> tuple[str, int]:
    rel = path.relative_to(root).as_posix()
    try:
        content = path.read_text(encoding="utf-8")
    except UnicodeDecodeError:
        content = path.read_text(encoding="utf-8", errors="replace")
    raw_bytes = len(content.encode("utf-8"))
    lang = LANG_MAP.get(path.suffix.lower(), "text")
    fence = FENCE4 if FENCE3 in content else FENCE3
    section = f"## FILE: `{rel}`\n\n{fence}{lang}\n{content.rstrip()}\n{fence}\n"
    return section, raw_bytes


def main():
    parser = argparse.ArgumentParser(description="Bundle Net3 repository into chunked files for a new AI chat")
    parser.add_argument("-o", "--output", default="net3_repo_bundle.md", help="Base output markdown path")
    parser.add_argument("--max-kb", type=int, default=150, help="Max KB per output file (0 = single file)")
    parser.add_argument("--zip", action="store_true", help="Also write a .zip archive of the collected files")
    parser.add_argument("--include-data", action="store_true", help="Include mesh JSONs and *_preview.json files")
    parser.add_argument(
        "--include-installers",
        action="store_true",
        help="Include top-level install_*.py / setup_*.py / split_*.py scripts",
    )
    args = parser.parse_args()

    root = Path.cwd()
    out_path = root / args.output
    files = collect_files(
        root,
        include_installers=args.include_installers,
        include_data=args.include_data,
        out_path=out_path,
    )

    git_branch = run_git(root, "rev-parse", "--abbrev-ref", "HEAD") or "unknown"
    git_commit = run_git(root, "rev-parse", "--short", "HEAD") or "unknown"
    git_status = run_git(root, "status", "--short") or "(clean)"
    git_log = run_git(root, "log", "-n", "8", "--oneline") or "(no git history)"
    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    tree_str = build_tree(root, files)

    preamble = "\n".join([
        "# Net3 Repository Context Bundle\n",
        f"- **Generated:** {now_iso}",
        f"- **Git Branch / HEAD:** `{git_branch}` @ `{git_commit}`",
        f"- **Files Bundled:** {len(files)}\n",
        f"## Git Status\n{FENCE3}text",
        git_status,
        f"{FENCE3}\n",
        f"## Recent Commits\n{FENCE3}text",
        git_log,
        f"{FENCE3}\n",
        f"## Repository Tree\n{FENCE3}text",
        tree_str,
        f"{FENCE3}\n",
        "---\n",
    ])

    max_bytes = args.max_kb * 1024 if args.max_kb > 0 else 0
    total_raw_bytes = 0
    sections: list[tuple[str, str]] = []
    for path in files:
        sec, raw_b = format_file_section(root, path)
        total_raw_bytes += raw_b
        sections.append((path.relative_to(root).as_posix(), sec))

    chunks: list[list[tuple[str, str]]] = []
    current_chunk: list[tuple[str, str]] = []
    current_size = len(preamble.encode("utf-8"))

    for rel, sec in sections:
        sec_bytes = len(sec.encode("utf-8"))
        if max_bytes and current_chunk and (current_size + sec_bytes > max_bytes):
            chunks.append(current_chunk)
            current_chunk = [(rel, sec)]
            current_size = sec_bytes
        else:
            current_chunk.append((rel, sec))
            current_size += sec_bytes
    if current_chunk:
        chunks.append(current_chunk)

    for old in root.glob(f"{out_path.stem}_*{out_path.suffix}"):
        if re.match(rf"^{re.escape(out_path.stem)}_\d+{re.escape(out_path.suffix)}$", old.name):
            old.unlink()

    total_parts = len(chunks)
    total_bundle_bytes = 0

    for idx, part_sections in enumerate(chunks, start=1):
        if total_parts == 1:
            part_path = out_path
            header = preamble
        else:
            part_path = out_path.with_name(f"{out_path.stem}_{idx:02d}{out_path.suffix}")
            file_list = ", ".join(f"`{r}`" for r, _ in part_sections)
            if idx == 1:
                header = f"<!-- Part {idx} of {total_parts} -->\n\n" + preamble
            else:
                header = (
                    f"# Net3 Repository Context Bundle — Part {idx} of {total_parts}\n\n"
                    f"- **Git Branch / HEAD:** `{git_branch}` @ `{git_commit}`\n"
                    f"- **Files in this part ({len(part_sections)}):** {file_list}\n\n---\n\n"
                )

        body = header + "\n".join(sec for _, sec in part_sections)
        part_path.write_text(body, encoding="utf-8")
        part_bytes = len(body.encode("utf-8"))
        total_bundle_bytes += part_bytes
        print(f"  wrote {part_path.name} ({part_bytes / 1024:.1f} KB, {len(part_sections)} files)")

    if args.zip:
        zip_path = out_path.with_suffix(".zip")
        with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            for path in files:
                zf.write(path, arcname=path.relative_to(root).as_posix())
        print(f"  wrote {zip_path.name} ({zip_path.stat().st_size / 1024:.1f} KB)")

    approx_tokens = total_bundle_bytes // 4
    print(f"Bundled {len(files)} files across {total_parts} file(s)")
    print(f"  Raw source size: {total_raw_bytes / 1024:.1f} KB")
    print(f"  Total bundle:    {total_bundle_bytes / 1024:.1f} KB (~{approx_tokens:,} tokens)")


if __name__ == "__main__":
    main()

