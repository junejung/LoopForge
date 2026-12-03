#!/usr/bin/env python3
import argparse
from pathlib import Path

from agent_registry import HELPER_ROLES, role_body


SKILL_ROOT = Path(__file__).resolve().parent.parent


def main() -> int:
    parser = argparse.ArgumentParser(description="Build a bounded DevFlow research helper prompt")
    parser.add_argument("--role", choices=tuple(sorted(HELPER_ROLES)), required=True)
    parser.add_argument("--purpose", required=True)
    parser.add_argument("--scope", action="append", default=[])
    args = parser.parse_args()
    scopes = args.scope or ["Only project files or knowledge sources directly relevant to the current question"]
    rules = (SKILL_ROOT / "rules/core.md").read_text(encoding="utf-8").strip()
    print(f"# DevFlow research task\n\n- Role: `{args.role}`\n- Question: {args.purpose}")
    print("- Scope:")
    for scope in scopes:
        print(f"  - {scope}")
    print(f"\n## Mandatory rules\n\n{rules}")
    print(f"\n## Role boundaries\n\n{role_body(args.role)}")
    print(
        "\n## Return format\n\n"
        "Return only the facts directly relevant to the question, source paths, unconfirmed items, and the reason you stopped; "
        "do not modify files, widen the scope, give a review verdict, or continue into implementation."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
