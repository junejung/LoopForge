#!/usr/bin/env python3
import argparse
import json
import shlex
from pathlib import Path
from typing import List

from agent_registry import ROLES, STAGE_ROLES, role_body
from rule_registry import applicable_rules, stage_rule
from template_registry import ARTIFACTS, required_artifacts
from validate_artifacts import find_section, sections


SKILL_ROOT = Path(__file__).resolve().parent.parent
RULES_PATH = SKILL_ROOT / "rules/core.md"
# Each entry is (English heading alias, Chinese heading alias). The Chinese alias keeps
# reports written by older runs readable.  i18n:zh-compat
HANDOFF_HEADINGS = {
    "DESIGN": {
        "01-requirement/requirement-report.md": [
            ("scope", "范围"), ("out of scope", "排除项"), ("decisions and rationale", "决策与理由"),  # i18n:zh-compat
            ("acceptance criteria", "验收标准"), ("assumptions and evidence", "假设与证据"),  # i18n:zh-compat
            ("open questions", "未决问题"),  # i18n:zh-compat
        ],
    },
    "IMPLEMENT": {
        "02-design/tech-design.md": [
            ("approach", "方案"), ("impact scope", "影响范围"),  # i18n:zh-compat
            ("risks and mitigations", "风险与对策"), ("rollback plan", "回滚方案"),  # i18n:zh-compat
        ],
        "02-design/execution-plan.md": [
            ("goal and definition of done", "目标与完成定义"), ("context and scope", "上下文与范围"),  # i18n:zh-compat
            ("tasks", "执行任务"), ("validation and acceptance", "验证与验收"),  # i18n:zh-compat
            ("risks, recovery, and rollback", "风险、恢复与回滚"),  # i18n:zh-compat
        ],
    },
    "REVIEW": {
        "01-requirement/requirement-report.md": [
            ("scope", "范围"), ("out of scope", "排除项"), ("acceptance criteria", "验收标准"),  # i18n:zh-compat
        ],
        "02-design/execution-plan.md": [
            ("goal and definition of done", "目标与完成定义"), ("tasks", "执行任务"),  # i18n:zh-compat
            ("validation and acceptance", "验证与验收"),  # i18n:zh-compat
        ],
        "03-code/change-report.md": [
            ("change summary", "变更摘要"), ("files changed", "修改文件"),  # i18n:zh-compat
            ("validation results", "验证结果"), ("deviations from plan", "计划偏差"),  # i18n:zh-compat
            ("api documentation", "API 接口文档"), ("remaining risks", "剩余风险"),  # i18n:zh-compat
        ],
    },
    "TEST": {
        "01-requirement/requirement-report.md": [("acceptance criteria", "验收标准")],  # i18n:zh-compat
        "02-design/execution-plan.md": [("validation and acceptance", "验证与验收")],  # i18n:zh-compat
        "03-code/review-report.md": [
            ("verdict", "审查结论"), ("findings", "问题清单"), ("evidence", "证据"),  # i18n:zh-compat
        ],
    },
    "KNOWLEDGE": {
        "02-design/tech-design.md": [("approach", "方案"), ("risks and mitigations", "风险与对策")],  # i18n:zh-compat
        "03-code/review-report.md": [("findings", "问题清单")],  # i18n:zh-compat
        "04-test/test-report.md": [
            ("project test capabilities", "项目测试能力"), ("risk and coverage matrix", "风险与覆盖矩阵"),  # i18n:zh-compat
            ("test results", "测试结果"), ("not run and remaining risks", "未运行项与剩余风险"),  # i18n:zh-compat
        ],
    },
    "SUMMARY": {
        "01-solo/solo-report.md": [("changes", "变更"), ("tests", "测试"), ("remaining risks", "剩余风险")],  # i18n:zh-compat
        "03-code/change-report.md": [
            ("change summary", "变更摘要"), ("files changed", "修改文件"),  # i18n:zh-compat
            ("api documentation", "API 接口文档"), ("remaining risks", "剩余风险"),  # i18n:zh-compat
        ],
        "03-code/review-report.md": [("verdict", "审查结论"), ("findings", "问题清单")],  # i18n:zh-compat
        "04-test/test-report.md": [
            ("risk and coverage matrix", "风险与覆盖矩阵"), ("test results", "测试结果"),  # i18n:zh-compat
            ("not run and remaining risks", "未运行项与剩余风险"),  # i18n:zh-compat
        ],
        "05-knowledge/knowledge-report.md": [("facts", "事实"), ("decisions", "决策")],  # i18n:zh-compat
    },
}


def upstream_artifacts(state: dict, role: dict) -> List[str]:
    requested_artifacts = role.get("input_artifacts")
    if requested_artifacts is not None:
        available = set()
        for stage_state in state.get("stages", {}).values():
            if isinstance(stage_state, dict):
                available.update(stage_state.get("artifacts", []))
        return [relative for relative in requested_artifacts if relative in available]
    requested = role.get("input_stages", [])
    if requested == ["*"]:
        requested = [name for name in state.get("route", []) if name != role.get("stage")]
    result = []
    for stage_name in requested:
        stage = state.get("stages", {}).get(stage_name, {})
        for relative in stage.get("artifacts", []):
            if relative not in result:
                result.append(relative)
    return result


def compact_handoff(stage: str, artifact_root: Path, upstream: List[str]) -> List[str]:
    blocks = []
    selection = HANDOFF_HEADINGS.get(stage, {})
    for relative in upstream:
        path = artifact_root / relative
        headings = selection.get(relative, [])
        if not headings or not path.is_file():
            continue
        items = sections(path.read_text(encoding="utf-8"))
        selected = []
        for heading in headings:
            found = find_section(items, list(heading))
            if found is not None and found[1].strip():
                selected.append(f"### {found[0]}\n\n{found[1].strip()}")
        if selected:
            blocks.append(f"## Source: `{relative}`\n\n" + "\n\n".join(selected))
    return blocks


def build_prompt(
    state: dict,
    stage: str,
    request: str,
    extra_inputs: List[Path],
    explicit_profiles: List[str] = None,
) -> str:
    role_id = STAGE_ROLES.get(stage)
    if role_id is None:
        raise ValueError(f"stage has no registered role: {stage}")
    role = ROLES[role_id]
    stage_state = state.get("stages", {}).get(stage, {})
    if not stage_state.get("prepared_at"):
        raise ValueError(f"run workflow_state.py prepare --stage {stage} first")
    artifact_root = Path(state["artifacts_dir"])
    include_design = bool(state.get("requires_design_artifacts", False))
    outputs = required_artifacts(stage, include_design)
    upstream = upstream_artifacts(state, role)
    upstream_paths = [artifact_root / relative for relative in upstream]
    handoff = compact_handoff(stage, artifact_root, upstream)
    project_root = Path(state["project_root"])
    project_instructions = [
        project_root / name for name in ("AGENTS.md", "CLAUDE.md", ".cursorrules")
        if (project_root / name).is_file()
    ]
    lines = [
        f"# DevFlow stage task: {stage}",
        "",
        f"- Role: `{role_id}`",
        f"- Executor: `{role.get('execution', 'agent')}`",
        f"- Write level: `{role['access']}`",
        f"- Project root: `{state['project_root']}`",
        f"- State file: `{artifact_root / 'workflow-state.json'}`",
        f"- Artifact root: `{artifact_root}`",
    ]
    # Downstream stages use the approved upstream artifacts as their compact handoff.
    # The raw request still participates in profile selection, but repeating it in
    # every prompt wastes context and can conflict with later confirmed decisions.
    if request.strip() and not upstream:
        lines.extend(["", "## User goal", "", request.strip()])
    lines.extend(["", "## Mandatory rules", "", RULES_PATH.read_text(encoding="utf-8").strip()])
    lines.extend(["", "## Current stage rules", "", stage_rule(stage)])
    profile_rules = applicable_rules(
        state, stage, request, upstream_paths, explicit_profiles or []
    )
    if profile_rules:
        lines.extend(["", "## Automatically selected profile rules", ""])
        for profile_id, title, body, reasons in profile_rules:
            lines.extend([
                f"### {title}", "",
                f"- Rule ID: `{profile_id}`",
                f"- Selection basis: {'; '.join(reasons)}", "", body, "",
            ])
    lines.extend(["", "## Role boundaries", "", role_body(role_id)])
    if handoff:
        lines.extend([
            "", "## Compact upstream handoff", "",
            "The script deterministically extracted the content below from the required sections of validated artifacts. Use it as is and do not re-read the full upstream reports; open the source files only when something is missing, contradictory, or a citation needs checking.", "",
            *handoff,
        ])
    lines.extend(["", "## Allowed inputs", ""])
    if upstream:
        lines.extend(
            f"- `{artifact_root / relative}` (read only if the compact handoff is insufficient)"
            for relative in upstream
        )
    lines.extend(f"- `{path}` (project instructions)" for path in project_instructions)
    lines.extend(f"- {item}" for item in role.get("workspace_evidence", []))
    for path in extra_inputs:
        lines.append(f"- `{path}`")
    if not upstream and not role.get("workspace_evidence") and not extra_inputs:
        lines.append("- The user goal, the project rules, and the minimum project evidence needed to answer this stage's questions")
    lines.extend(["", "## Required outputs", ""])
    for relative in outputs:
        spec = ARTIFACTS[relative]
        lines.append(
            f"- `{artifact_root / relative}` (template: `{SKILL_ROOT / 'templates' / spec['template']}`)"
        )
    lines.extend([
        "",
        "## Execution requirements",
        "",
        "1. Start from the compact handoff; research only the points that still lack evidence, then make your judgment or write the artifacts.",
        "2. Fill in the templates that `prepare` already generated, remove every `{{...}}` placeholder, and do not restructure the layout.",
        "3. Keep key evidence, unknowns, and actual validation results in the artifacts; do not modify the workflow state.",
        "4. A `report` role may write only the required outputs above, a `read` role must not write files, and a `write` role may modify in-plan project files; `test-write` may modify only tests, test fixtures, and the test report above, and must not modify production code.",
        "5. Do not replace the Markdown task blocks in the template with YAML, JSON, or any structure of your own.",
        "6. When finished, run the deterministic self-check below first; if it fails, the current executor fixes the artifacts and retries, and does not hand format fixes to the coordinator.",
    ])
    validation_command = [
        "python3",
        str(SKILL_ROOT / "scripts" / "validate_artifacts.py"),
        str(artifact_root),
    ]
    for relative in outputs:
        validation_command.extend(["--path", relative])
    lines.extend([
        "", "## Pre-completion self-check", "", "```bash",
        " ".join(shlex.quote(item) for item in validation_command),
    ])
    if stage == "DESIGN":
        lines.append(
            " ".join(shlex.quote(item) for item in [
                "python3", str(SKILL_ROOT / "scripts" / "validate_plan.py"),
                str(artifact_root / "02-design/execution-plan.md"), "--require-pending",
            ])
        )
        if include_design:
            lines.append(
                " ".join(shlex.quote(item) for item in [
                    "python3", str(SKILL_ROOT / "scripts" / "validate_design_artifacts.py"),
                    str(artifact_root / "02-design/design-context"),
                ])
            )
    lines.extend([
        "```", "", "## Context and tool budget", "",
        "- Combine file discovery, searches, and status checks that serve the same purpose; when the compact handoff already answers a question, do not reopen the full upstream text.",
        "- Keep only the matching files, key results, and failure evidence from tool output; do not echo full logs, full diffs, or the exploration process.",
        "- Stop widening the search once the evidence is enough to fulfill the current responsibility; the independent verification in REVIEW/TEST is exempt from this limit.",
        "", "After the self-check passes, report back to the coordinator in at most 8 points: artifact paths, conclusion, evidence, and blockers.",
    ])
    return "\n".join(lines) + "\n"


def main() -> int:
    parser = argparse.ArgumentParser(description="Build a deterministic DevFlow stage agent prompt")
    parser.add_argument("--state", type=Path, required=True)
    parser.add_argument("--stage", required=True)
    parser.add_argument("--request", default="")
    parser.add_argument("--input", type=Path, action="append", default=[])
    parser.add_argument(
        "--profile", action="append", default=[],
        help="explicitly add a profile rule; repeatable, for example backend or sql",
    )
    args = parser.parse_args()
    state = json.loads(args.state.read_text(encoding="utf-8"))
    if args.stage not in state.get("route", []):
        raise SystemExit("stage is not in the current route")
    print(build_prompt(state, args.stage, args.request, args.input, args.profile), end="")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
