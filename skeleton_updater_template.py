#!/usr/bin/env python3
"""Net3 Session Updater Skeleton (stdlib-only, Python 3.10+).

A reusable, battle-tested template for iterative AI-assisted patch scripts.

Design lessons baked in from real-world sessions:
  1. Never use Path(__file__).parent as the repo root:
     Downloaded scripts often live in ~/Downloads while you run them from
     ~/geoNet. Always default to Path.cwd() (override with --repo).
  2. All-or-nothing (atomic) validation:
     Every patch across every target file is validated in memory BEFORE a
     single file is written to disk. If patch #14 fails on file #2, file #1
     is never left half-mutated.
  3. Ambiguity & idempotency guards:
     - Each Patch carries an `already_marker` so re-running is safe.
     - Each Patch verifies the anchor occurs the exact expected number of
       times (default: 1), preventing silent mis-patching on repeated lines.
  4. Pin the session's starting commit in `BASE_COMMIT`:
     If you commit mid-session and keep iterating on the patcher, `--reset`
     restores ONLY the files in PATCH_PLAN from `BASE_COMMIT` (or any ref
     you pass, e.g. `--reset HEAD`) without touching unrelated files.
  5. Actionable error output:
     When an anchor is missing, the script prints the first lines of the
     expected anchor and the closest lines found in the target file.

Usage:
    python3 skeleton_updater.py --dry-run          # Verify all anchors, write nothing
    python3 skeleton_updater.py --dry-run --diff   # Preview unified diff of all changes
    python3 skeleton_updater.py                    # Apply patches atomically
    python3 skeleton_updater.py --reset            # Reset target files from BASE_COMMIT, then apply
    python3 skeleton_updater.py --reset HEAD       # Reset target files from HEAD, then apply
    python3 skeleton_updater.py --repo ~/geoNet    # Run from any working directory
"""

from __future__ import annotations

import argparse
from dataclasses import dataclass
import difflib
from pathlib import Path
import subprocess
import sys

# =============================================================================
# SESSION CONFIGURATION — Edit these for each new session
# =============================================================================

# Pin the git commit SHA (or branch/tag) that your anchors were written against.
# Updating this at the start of a session lets `--reset` cleanly replay the
# entire cumulative patcher even if you make intermediate commits.
BASE_COMMIT = "HEAD"

# A file that must exist at the repository root (sanity check so the script
# never accidentally patches the wrong directory).
REPO_SENTINEL = "server.py"


@dataclass(frozen=True)
class Patch:
    """Single deterministic substring replacement inside a target file."""

    name: str
    anchor: str
    replacement: str
    already_marker: str = ""
    expected_matches: int = 1


# =============================================================================
# PATCH PLAN — Map relative file paths to ordered lists of Patch objects
# =============================================================================
# Tips for writing rock-solid patches:
#   - Include 2-4 lines of unique surrounding context in `anchor`.
#   - Choose an `already_marker` that ONLY exists after `replacement` is applied
#     (e.g., a newly introduced function name, DOM id, or unique comment).
#   - Keep patches for the same file in top-to-bottom order so they are easy
#     to read and audit.
#
# Example entry:
#   "static/js/example.js": [
#       Patch(
#           name="Add greeting helper",
#           anchor="export function init() {\n",
#           replacement=(
#               "export function greet(name) {\n"
#               "  return `Hello, ${name}`;\n"
#               "}\n\n"
#               "export function init() {\n"
#           ),
#           already_marker="export function greet(",
#       ),
#   ],
PATCH_PLAN: dict[str, list[Patch]] = {
    # Add target files and their Patch lists here.
}


# =============================================================================
# CORE ENGINE — Generally no edits needed below this line
# =============================================================================

@dataclass
class FileResult:
    """Holds in-memory patched content and stats for one file."""

    rel_path: str
    abs_path: Path
    original: str
    updated: str
    applied: int
    skipped: int


def find_closest_lines(text: str, anchor: str, max_hits: int = 3) -> list[str]:
    """Return the closest lines in `text` to the first non-empty line of `anchor`."""
    first_line = next((ln.strip() for ln in anchor.splitlines() if ln.strip()), "")
    if not first_line:
        return []
    candidates = [ln.strip() for ln in text.splitlines() if ln.strip()]
    return difflib.get_close_matches(first_line, candidates, n=max_hits, cutoff=0.45)


def plan_file_patches(repo_root: Path, rel_path: str, patches: list[Patch]) -> FileResult:
    """Apply all patches for `rel_path` in memory and validate every anchor."""
    abs_path = repo_root / rel_path
    if not abs_path.exists():
        sys.exit(f"ERROR: Target file not found: {abs_path}")

    original = abs_path.read_text(encoding="utf-8")
    current = original
    applied = 0
    skipped = 0

    print(f"\nFile: {rel_path}")
    for idx, patch in enumerate(patches, start=1):
        # 1. Idempotency check
        if patch.already_marker and patch.already_marker in current:
            print(f"  [skip] ({idx}/{len(patches)}) {patch.name} (already applied)")
            skipped += 1
            continue

        # 2. Exact match-count verification
        occurrences = current.count(patch.anchor)
        if occurrences == 0:
            preview = "\n    ".join(patch.anchor.splitlines()[:5])
            closest = find_closest_lines(current, patch.anchor)
            hint = ""
            if closest:
                hint = "\n  Closest lines found in file:\n    " + "\n    ".join(closest)
            sys.exit(
                f"\nERROR: Anchor not found in {rel_path} for patch ({idx}/{len(patches)}): {patch.name}\n"
                f"  Expected anchor (first lines):\n    {preview}{hint}\n"
                f"  Tip: If this file was already partially modified, try running with --reset."
            )

        if occurrences != patch.expected_matches:
            sys.exit(
                f"\nERROR: Ambiguous anchor in {rel_path} for patch ({idx}/{len(patches)}): {patch.name}\n"
                f"  Found {occurrences} occurrence(s), expected {patch.expected_matches}. "
                f"Add more surrounding context to the anchor."
            )

        # 3. Apply in memory
        current = current.replace(patch.anchor, patch.replacement, patch.expected_matches)
        print(f"  [ ok ] ({idx}/{len(patches)}) {patch.name}")
        applied += 1

    return FileResult(
        rel_path=rel_path,
        abs_path=abs_path,
        original=original,
        updated=current,
        applied=applied,
        skipped=skipped,
    )


def reset_target_files(repo_root: Path, git_ref: str, target_rel_paths: list[str]) -> None:
    """Restore ONLY the target files in PATCH_PLAN from `git_ref`."""
    if not target_rel_paths:
        print("No target files in PATCH_PLAN to reset.")
        return

    # Verify we are inside a valid git repository before running checkout
    check = subprocess.run(
        ["git", "rev-parse", "--is-inside-work-tree"],
        cwd=str(repo_root),
        capture_output=True,
        text=True,
        check=False,
    )
    if check.returncode != 0:
        sys.exit(
            f"ERROR: {repo_root} is not a git repository. "
            f"Run this script from inside your repo or pass --repo /path/to/repo."
        )

    print(f"Resetting {len(target_rel_paths)} target file(s) from git ref '{git_ref}' in {repo_root}...")
    res = subprocess.run(
        ["git", "checkout", git_ref, "--", *target_rel_paths],
        cwd=str(repo_root),
        capture_output=True,
        text=True,
        check=False,
    )
    if res.returncode != 0:
        sys.exit(f"ERROR: git checkout failed:\n{res.stderr.strip()}")


def print_unified_diff(results: list[FileResult]) -> None:
    """Print a unified diff for every file that has in-memory changes."""
    for res in results:
        if res.original == res.updated:
            continue
        diff_lines = difflib.unified_diff(
            res.original.splitlines(keepends=True),
            res.updated.splitlines(keepends=True),
            fromfile=f"a/{res.rel_path}",
            tofile=f"b/{res.rel_path}",
        )
        sys.stdout.writelines(diff_lines)


def resolve_repo_root(repo_arg: str | None) -> Path:
    """Resolve and validate the repository root directory."""
    root = Path(repo_arg).resolve() if repo_arg else Path.cwd().resolve()
    if REPO_SENTINEL and not (root / REPO_SENTINEL).exists():
        sys.exit(
            f"ERROR: {root} does not contain '{REPO_SENTINEL}'.\n"
            f"  cd into your repository root before running, or pass --repo /path/to/repo."
        )
    return root


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Atomic, idempotent session patcher skeleton (stdlib-only)."
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Validate all anchors in memory without writing any files.",
    )
    parser.add_argument(
        "--diff",
        action="store_true",
        help="Print unified diffs of all pending changes.",
    )
    parser.add_argument(
        "--reset",
        nargs="?",
        const=BASE_COMMIT,
        default=None,
        metavar="REF",
        help=f"Restore target files from git REF (default: {BASE_COMMIT}) before patching.",
    )
    parser.add_argument(
        "--repo",
        default=None,
        help="Path to the repository root (defaults to current working directory).",
    )
    args = parser.parse_args()

    repo_root = resolve_repo_root(args.repo)
    target_paths = list(PATCH_PLAN.keys())

    if not target_paths:
        print(f"Repo root OK: {repo_root}")
        print("PATCH_PLAN is currently empty. Add files and Patch(...) entries to begin.")
        return

    if args.reset is not None:
        if args.dry_run:
            print("NOTE: Skipping --reset because --dry-run is active.")
        else:
            reset_target_files(repo_root, args.reset, target_paths)

    # Phase 1: Validate and apply every patch in memory (atomic check)
    results: list[FileResult] = [
        plan_file_patches(repo_root, rel_path, patches)
        for rel_path, patches in PATCH_PLAN.items()
    ]

    if args.diff:
        print("\n--- Unified Diff ---")
        print_unified_diff(results)

    # Phase 2: Write only after ALL files and patches validated cleanly
    total_applied = sum(r.applied for r in results)
    total_skipped = sum(r.skipped for r in results)

    if args.dry_run:
        print(
            f"\nDry-run passed: {total_applied} patch(es) ready to apply, "
            f"{total_skipped} skipped. No files were written."
        )
        return

    written_files = 0
    for res in results:
        if res.updated != res.original:
            res.abs_path.write_text(res.updated, encoding="utf-8")
            written_files += 1

    print(
        f"\nDone: {total_applied} patch(es) applied, {total_skipped} skipped "
        f"across {written_files} updated file(s)."
    )


if __name__ == "__main__":
    main()