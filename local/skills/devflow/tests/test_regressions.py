import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


SKILL_ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = SKILL_ROOT / "scripts"
sys.path.insert(0, str(SCRIPTS))

from build_stage_prompt import build_prompt  # noqa: E402
from inspect_context import discover  # noqa: E402
from rule_registry import stage_rule  # noqa: E402
from validate_artifacts import sections, validate_file  # noqa: E402
from validate_plan import validate_execution_plan  # noqa: E402
from agent_registry import STAGE_EXECUTION, STAGE_ROLES  # noqa: E402
from template_registry import required_artifacts  # noqa: E402


def run_script(name, *args, check=True):
    environment = dict(os.environ, PYTHONDONTWRITEBYTECODE="1")
    return subprocess.run(
        [sys.executable, str(SCRIPTS / name), *map(str, args)],
        text=True,
        capture_output=True,
        check=check,
        env=environment,
    )


class MarkdownRegressionTests(unittest.TestCase):
    def test_code_comment_is_not_a_heading(self):
        text = """## Validation and acceptance

```bash
# compile
go build ./...
```

## Risks, recovery, and rollback
None
"""
        items = dict(sections(text))
        self.assertIn("go build ./...", items["validation and acceptance"])
        self.assertNotIn("compile", items)

    def test_plan_with_commented_shell_commands_passes(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "execution-plan.md"
            path.write_text(
                """# Execution plan
## Goal and definition of done
Deliver an observable feature.
## Context and scope
Modify `src/app.py`.
## Tasks
### Task T1: Implement the feature
- Status: `pending`
- Target files: `src/app.py`
## Validation and acceptance
```bash
# run the tests
python3 -m unittest
```
## Risks, recovery, and rollback
Can be rolled back.
## Progress
- [ ] T1
## Decision log
- Use the existing interface.
""",
                encoding="utf-8",
            )
            errors, metrics = validate_execution_plan(path, require_pending=True)
            self.assertEqual([], errors)
            self.assertEqual(1, metrics["pending"])

    def test_legacy_chinese_plan_still_validates(self):
        # i18n:zh-fixture - a plan written with the old Chinese template headings must keep passing
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "execution-plan.md"
            path.write_text(
                "# 执行计划\n## 目标与完成定义\n完成可观察功能。\n"  # i18n:zh-fixture
                "## 上下文与范围\n修改 `src/app.py`。\n"  # i18n:zh-fixture
                "## 执行任务\n### 任务 T1：实现功能\n"  # i18n:zh-fixture
                "- 状态：`pending`\n- 目标文件：`src/app.py`\n"  # i18n:zh-fixture
                "## 验证与验收\n```bash\npython3 -m unittest\n```\n"  # i18n:zh-fixture
                "## 风险、恢复与回滚\n可回滚。\n",  # i18n:zh-fixture
                encoding="utf-8",
            )
            errors, metrics = validate_execution_plan(path, require_pending=True)
            self.assertEqual([], errors)
            self.assertEqual(1, metrics["pending"])

    def test_plan_error_names_file_and_section(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "execution-plan.md"
            path.write_text("# Execution plan\n## Validation and acceptance\nNo commands\n", encoding="utf-8")
            errors, _ = validate_execution_plan(path, require_pending=True)
            self.assertTrue(
                any("02-design/execution-plan.md: the validation and acceptance section" in error for error in errors),
                errors,
            )

    def test_required_report_heading_cannot_be_omitted(self):
        with tempfile.TemporaryDirectory() as directory:
            report = Path(directory) / "test-report.md"
            report.write_text(
                "# Test report\n\n## Test scope\nScope is adequate.\n\n"
                "## Test commands\n`python3 -m unittest`\n\n"
                "## Test results\nPassed.\n\n## Not run and remaining risks\nNone.\n",
                encoding="utf-8",
            )
            errors = validate_file(report, "04-test/test-report.md")
            self.assertTrue(
                any("missing required section: risk and coverage matrix" in error for error in errors),
                errors,
            )

    def test_project_without_e2e_can_use_existing_test_layers(self):
        with tempfile.TemporaryDirectory() as directory:
            report = Path(directory) / "test-report.md"
            report.write_text(
                "# Test report\n\n## Test scope\nInterface change.\n\n"
                "## Project test capabilities\nExisting `tests/unit` and `pytest`; no E2E framework.\n\n"
                "## Risk and coverage matrix\nlogic | unit | `pytest` | passed\n\n"
                "## Test commands\n`pytest`\n\n## Test results\nPassed.\n\n"
                "## Not run and remaining risks\nNone.\n",
                encoding="utf-8",
            )
            errors = validate_file(report, "04-test/test-report.md")
            self.assertEqual([], errors)

    def test_legacy_chinese_report_headings_still_validate(self):
        # i18n:zh-fixture - reports written with the old Chinese headings must keep passing
        with tempfile.TemporaryDirectory() as directory:
            report = Path(directory) / "test-report.md"
            report.write_text(
                "# 测试报告\n\n## 测试范围\n接口变更。\n\n"  # i18n:zh-fixture
                "## 项目测试能力\n现有 `tests/unit` 和 `pytest`，没有 E2E 框架。\n\n"  # i18n:zh-fixture
                "## 风险与覆盖矩阵\n逻辑 | unit | `pytest` | 通过\n\n"  # i18n:zh-fixture
                "## 测试命令\n`pytest`\n\n## 测试结果\n通过。\n\n"  # i18n:zh-fixture
                "## 未运行项与剩余风险\n无。\n",  # i18n:zh-fixture
                encoding="utf-8",
            )
            self.assertEqual([], validate_file(report, "04-test/test-report.md"))

    def test_api_change_report_requires_fixed_generated_document(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            report = root / "artifacts/task/03-code/change-report.md"
            report.parent.mkdir(parents=True)
            report.write_text(
                "# Change report\n\n## Change summary\nAdded a batch-create endpoint.\n\n"
                "## Files changed\n`src/api.py`.\n\n## Validation results\nEndpoint tests passed.\n\n"
                "## Deviations from plan\nNone.\n\n## API documentation\nGenerated: `03-code/api-docs.md`\n\n"
                "## Remaining risks\nNone.\n",
                encoding="utf-8",
            )
            errors = validate_file(report, "03-code/change-report.md")
            self.assertTrue(any("API documentation is missing or empty" in error for error in errors), errors)

            document = root / "artifacts/task/03-code/api-docs.md"
            document.write_text(
                "# Batch API\n\n## Change overview\nNew endpoint.\n\n## Common conventions\nJSON.\n\n"
                "## Endpoints\n### POST /batch\nRequest, response, permissions, errors, and compatibility are all documented.\n",
                encoding="utf-8",
            )
            self.assertEqual([], validate_file(report, "03-code/change-report.md"))

    def test_generated_fallback_api_document_must_be_filled(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            report = root / "artifacts/task/03-code/change-report.md"
            document = root / "artifacts/task/03-code/api-docs.md"
            report.parent.mkdir(parents=True)
            report.write_text(
                "# Change report\n\n## Change summary\nAdded an endpoint.\n\n## Files changed\n`api.py`.\n\n"
                "## Validation results\nPassed.\n\n## Deviations from plan\nNone.\n\n"
                "## API documentation\nGenerated: `03-code/api-docs.md`\n\n## Remaining risks\nNone.\n",
                encoding="utf-8",
            )
            shutil.copyfile(SKILL_ROOT / "templates/api-docs.md", document)
            errors = validate_file(report, "03-code/change-report.md")
            self.assertTrue(any("template placeholders" in error for error in errors), errors)
            document.write_text(
                "# API documentation\n\n## Change overview\nNew batch endpoint.\n\n"
                "## Common conventions\nJSON and Bearer authentication.\n\n## Endpoints\n"
                "### POST /batch\nRequest, response, permissions, errors, and compatibility are all documented.\n",
                encoding="utf-8",
            )
            self.assertEqual([], validate_file(report, "03-code/change-report.md"))


class ContextAndPromptTests(unittest.TestCase):
    def test_every_stage_has_nonempty_stage_rules(self):
        for stage in STAGE_ROLES:
            self.assertTrue(stage_rule(stage).strip(), stage)

    def test_context_discovers_project_rules_and_nested_manifests(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "AGENTS.md").write_text("rules", encoding="utf-8")
            (root / "backend").mkdir()
            (root / "backend/go.mod").write_text("module example", encoding="utf-8")
            (root / "node_modules/pkg").mkdir(parents=True)
            (root / "node_modules/pkg/package.json").write_text("{}", encoding="utf-8")
            self.assertEqual(["backend/go.mod"], discover(root, ("go.mod", "package.json")))
            output = json.loads(run_script("inspect_context.py", root).stdout)
            self.assertEqual(["AGENTS.md"], output["instructions"])

    def test_design_prompt_requires_agent_self_validation(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "AGENTS.md").write_text("project rules", encoding="utf-8")
            artifacts = root / "artifacts/task"
            artifacts.mkdir(parents=True)
            state = {
                "project_root": str(root),
                "artifacts_dir": str(artifacts),
                "requires_design_artifacts": False,
                "route": ["REQUIREMENT", "DESIGN"],
                "stages": {
                    "REQUIREMENT": {"artifacts": ["01-requirement/requirement-report.md"]},
                    "DESIGN": {"prepared_at": "now", "artifacts": []},
                },
            }
            prompt = build_prompt(state, "DESIGN", "Design the feature", [])
            self.assertIn("validate_plan.py", prompt)
            self.assertIn("--require-pending", prompt)
            self.assertIn("the current executor fixes the artifacts and retries", prompt)
            self.assertIn("AGENTS.md", prompt)
            self.assertNotIn("## User goal", prompt)
            self.assertNotIn("Design the feature", prompt)

    def test_prompt_embeds_only_selected_upstream_sections(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            artifacts = root / "artifacts/task"
            report = artifacts / "01-requirement/requirement-report.md"
            report.parent.mkdir(parents=True)
            report.write_text(
                "# Requirement report\n\n## Outcome and context\nLong background that must not enter the handoff: TOKEN_NOISE.\n\n"
                "## Scope\nBatch-create endpoint.\n\n## Out of scope\nNone.\n\n"
                "## Decisions and rationale\nKeep it compatible.\n\n## Acceptance criteria\nA failed transaction rolls everything back.\n\n"
                "## Assumptions and evidence\n`api.py`.\n\n## Open questions\nNone.\n",
                encoding="utf-8",
            )
            state = {
                "project_root": str(root),
                "artifacts_dir": str(artifacts),
                "requires_design_artifacts": False,
                "route": ["REQUIREMENT", "DESIGN"],
                "stages": {
                    "REQUIREMENT": {"artifacts": ["01-requirement/requirement-report.md"]},
                    "DESIGN": {"prepared_at": "now", "artifacts": []},
                },
            }
            prompt = build_prompt(state, "DESIGN", "The raw request must not repeat", [])
            self.assertIn("## Compact upstream handoff", prompt)
            self.assertIn("A failed transaction rolls everything back", prompt)
            self.assertNotIn("TOKEN_NOISE", prompt)
            self.assertIn("read only if the compact handoff is insufficient", prompt)

    def test_prompt_injects_stage_and_detected_profile_rules(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "backend").mkdir()
            (root / "backend/go.mod").write_text("module example", encoding="utf-8")
            (root / "backend/handler.go").write_text("package backend", encoding="utf-8")
            (root / "backend/migrations").mkdir()
            (root / "backend/migrations/001.sql").write_text("SELECT 1", encoding="utf-8")
            artifacts = root / "artifacts/task"
            requirement = artifacts / "01-requirement/requirement-report.md"
            requirement.parent.mkdir(parents=True)
            requirement.write_text("Modify the backend database transaction; the entry point is `handler.go`.", encoding="utf-8")
            state = {
                "project_root": str(root),
                "artifacts_dir": str(artifacts),
                "requires_design_artifacts": False,
                "route": ["REQUIREMENT", "DESIGN"],
                "stages": {
                    "REQUIREMENT": {"artifacts": ["01-requirement/requirement-report.md"]},
                    "DESIGN": {"prepared_at": "now", "artifacts": []},
                },
            }
            prompt = build_prompt(state, "DESIGN", "Design the data change", [])
            self.assertIn("## Current stage rules", prompt)
            self.assertIn("Research in this order: requirement report, project rules", prompt)
            self.assertIn("Rule ID: `backend`", prompt)
            self.assertIn("Rule ID: `golang`", prompt)
            self.assertIn("Rule ID: `sql`", prompt)
            self.assertIn("Selection basis:", prompt)
            self.assertIn("03-code/api-docs.md", prompt)

    def test_explicit_profile_handles_ambiguous_project(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            artifacts = root / "artifacts/task"
            artifacts.mkdir(parents=True)
            state = {
                "project_root": str(root),
                "artifacts_dir": str(artifacts),
                "requires_design_artifacts": False,
                "route": ["REQUIREMENT", "DESIGN"],
                "stages": {
                    "REQUIREMENT": {"artifacts": []},
                    "DESIGN": {"prepared_at": "now", "artifacts": []},
                },
            }
            prompt = build_prompt(state, "DESIGN", "", [], ["frontend"])
            self.assertIn("Rule ID: `frontend`", prompt)
            self.assertIn("Selection basis: explicit", prompt)

    def test_review_prompt_contains_severity_gate(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            artifacts = root / "artifacts/task"
            artifacts.mkdir(parents=True)
            state = {
                "project_root": str(root),
                "artifacts_dir": str(artifacts),
                "requires_design_artifacts": False,
                "route": ["DESIGN", "IMPLEMENT", "REVIEW"],
                "stages": {
                    "DESIGN": {"artifacts": ["02-design/execution-plan.md"]},
                    "IMPLEMENT": {"artifacts": ["03-code/change-report.md"]},
                    "REVIEW": {"prepared_at": "now", "artifacts": []},
                },
            }
            prompt = build_prompt(state, "REVIEW", "Review the implementation", [])
            self.assertIn("P0 is a security vulnerability", prompt)
            self.assertIn("Any P0/P1 means the verdict must be Failed", prompt)
            self.assertIn("review only, do not modify code", prompt)

    def test_test_prompt_uses_existing_layers_and_allows_only_test_writes(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            artifacts = root / "artifacts/task"
            artifacts.mkdir(parents=True)
            state = {
                "project_root": str(root),
                "artifacts_dir": str(artifacts),
                "requires_design_artifacts": False,
                "route": ["REQUIREMENT", "DESIGN", "IMPLEMENT", "REVIEW", "TEST"],
                "stages": {
                    "REQUIREMENT": {"artifacts": []},
                    "DESIGN": {"artifacts": []},
                    "IMPLEMENT": {"artifacts": []},
                    "REVIEW": {"artifacts": []},
                    "TEST": {"prepared_at": "now", "artifacts": []},
                },
            }
            prompt = build_prompt(state, "TEST", "Verify the batch endpoint", [])
            self.assertIn("Write level: `test-write`", prompt)
            self.assertIn("must not modify production code", prompt)
            self.assertIn("the repository already has E2E", prompt)
            self.assertIn("if the repository has no E2E, do not force one into existence", prompt)


class LifecycleTests(unittest.TestCase):
    def test_prepare_can_emit_prompt_in_one_cli_call(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            state_path = Path(run_script(
                "workflow_state.py", "init", "--project-root", root,
                "--slug", "one-call", "--size", "small", "--mode", "auto",
                "--execution-mode", "single-context", "--coordinator-id", "main",
            ).stdout.strip())
            result = run_script(
                "workflow_state.py", "prepare", "--state", state_path,
                "--stage", "SOLO", "--emit-prompt", "--request", "Fix the boundary behavior",
            )
            self.assertIn("# DevFlow stage task: SOLO", result.stdout)
            self.assertIn("Fix the boundary behavior", result.stdout)
            state = json.loads(state_path.read_text(encoding="utf-8"))
            self.assertIsNotNone(state["stages"]["SOLO"]["prepared_at"])

    def test_codebuddy_adapter_requires_team_member_dispatch(self):
        manifest = json.loads(
            (SKILL_ROOT / "adapters/codebuddy/manifest.json").read_text(encoding="utf-8")
        )
        adapter = (SKILL_ROOT / "adapters/codebuddy/adapter.md").read_text(encoding="utf-8")
        self.assertEqual("team", manifest["topology"])
        self.assertNotIn("team_registry_dir", manifest)
        self.assertEqual("devflow-stage-team-member", manifest["stage_executor"])
        self.assertIn("team_name=<team_name>", adapter)
        self.assertIn("Never omit `team_name`", adapter)
        self.assertIn("prompt=<full stage prompt>", adapter)
        self.assertIn("on the first run, never dispatch the stage prompt again with `send_message`", adapter)
        self.assertNotIn('prompt="standby', adapter)
        self.assertIn("resume --project-root . --slug <slug> --fresh-team", adapter)
        self.assertIn("team_delete(team_name=<team_name>)", adapter)
        self.assertIn("cleanup_team.py", adapter)
        self.assertIn("Never read the team configuration, members, inbox, or state", adapter)

    def fill_stage_artifacts(self, state_path, stage):
        state = json.loads(state_path.read_text(encoding="utf-8"))
        artifact_root = Path(state["artifacts_dir"])
        for relative in required_artifacts(stage, False):
            path = artifact_root / relative
            text = path.read_text(encoding="utf-8")
            replacements = {
                "{{Describe the current implementation, key modules, repo-relative paths, constraints, and non-goals}}": "The current implementation is in `src/app.py`; change only that file.",
                "{{action-oriented task name}}": "Implement the target behavior",
                "{{none, or task IDs}}": "None",
                "{{repo-relative path}}": "src/app.py",
                "{{working directory}}": ".",
                "{{project-native validation command}}": "python3 -m unittest",
                '{{State clearly "Passed" or "Failed"; write "Passed" only when there are no blocking findings}}': "Passed, no blocking findings.",
                '{{Write "No API changes" if no endpoints changed; if any were added, changed, or removed, generate the documentation and write "Generated: `03-code/api-docs.md`"}}': "No API changes",
                '{{Write "No API changes" if no endpoints changed; if any were added, changed, or removed, generate the documentation and write "Generated: `01-solo/api-docs.md`"}}': "No API changes",
                "{{List the test levels the repository actually has, with evidence paths, configuration, or commands; if E2E exists, state what it covers; if it does not, do not introduce a new framework just for the process}}": "Existing `devflow/tests` and `python3 -m unittest`; no browser E2E framework.",
                '{{Record each row as "acceptance criterion or risk | suitable existing test level | case or command | result"; if the project already has E2E and this behavior falls within its coverage, include the corresponding E2E case}}': "core logic | unit | `python3 -m unittest` | passed",
            }
            for source, target in replacements.items():
                text = text.replace(source, target)
            text = re.sub(r"\{\{[^{}]+\}\}", "Completed and verified against the current evidence.", text)
            path.write_text(text, encoding="utf-8")

    def test_coordinator_stages_and_executor_type_guard(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            state_path = Path(
                run_script(
                    "workflow_state.py", "init", "--project-root", root,
                    "--slug", "guard", "--size", "medium", "--mode", "auto",
                    "--execution-mode", "isolated", "--host-adapter", "codebuddy",
                    "--coordinator-id", "main-1",
                ).stdout.strip()
            )
            state = json.loads(state_path.read_text(encoding="utf-8"))
            self.assertEqual(3, state["execution_policy_version"])
            self.assertEqual("team", state["executor_topology"])
            self.assertRegex(state["run_id"], r"^[0-9a-f]{12}$")
            self.assertEqual(
                f"multi-agents-devflow-guard-{state['run_id']}", state["team_name"]
            )
            for stage_name in ("REQUIREMENT", "SUMMARY"):
                stage = state["stages"][stage_name]
                self.assertEqual("coordinator", stage["executor_type"])
                self.assertEqual("main-1", stage["executor_id"])

            state["stages"]["REQUIREMENT"].update(
                status="completed", artifacts=["01-requirement/requirement-report.md"]
            )
            state.update(current_stage="REQUIREMENT", next_stage="DESIGN")
            state_path.write_text(json.dumps(state), encoding="utf-8")
            run_script("workflow_state.py", "prepare", "--state", state_path, "--stage", "DESIGN")

            rejected = run_script(
                "workflow_state.py", "assign", "--state", state_path, "--stage", "DESIGN",
                "--role", "devflow-architect", "--executor-type", "architect",
                "--executor-id", "agent-1", "--dispatch-tool", "task",
                "--team-name", state["team_name"], check=False,
            )
            self.assertNotEqual(0, rejected.returncode)
            self.assertIn("executor type must be devflow-stage-team-member", rejected.stderr)

            missing_team = run_script(
                "workflow_state.py", "assign", "--state", state_path, "--stage", "DESIGN",
                "--role", "devflow-architect", "--executor-type", "devflow-stage-team-member",
                "--executor-id", "agent-1", "--dispatch-tool", "task", check=False,
            )
            self.assertNotEqual(0, missing_team.returncode)
            self.assertIn("assignments require --team-name", missing_team.stderr)

            run_script(
                "workflow_state.py", "assign", "--state", state_path, "--stage", "DESIGN",
                "--role", "devflow-architect", "--executor-type", "devflow-stage-team-member",
                "--executor-id", "agent-2", "--dispatch-tool", "task",
                "--team-name", state["team_name"],
            )
            resume = json.loads(run_script("workflow_state.py", "resume", "--state", state_path).stdout)
            self.assertEqual("start-assigned", resume["action"])
            self.assertEqual("devflow-stage-team-member", resume["executor_type"])
            self.assertEqual("team", resume["executor_topology"])
            self.assertEqual(state["team_name"], resume["team_name"])

    def test_medium_lifecycle_conditionally_skips_knowledge_without_agent(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            state_path = Path(
                run_script(
                    "workflow_state.py", "init", "--project-root", root,
                    "--slug", "full-run", "--size", "medium", "--mode", "auto",
                    "--execution-mode", "isolated", "--host-adapter", "codebuddy",
                    "--coordinator-id", "main-1",
                ).stdout.strip()
            )
            state = json.loads(state_path.read_text(encoding="utf-8"))
            team_name = state["team_name"]
            for index, stage in enumerate(state["route"]):
                if stage == "KNOWLEDGE":
                    resume = json.loads(run_script(
                        "workflow_state.py", "resume", "--state", state_path
                    ).stdout)
                    self.assertEqual("assess-knowledge", resume["action"])
                    run_script(
                        "workflow_state.py", "decide-knowledge", "--state", state_path,
                        "--decision", "skip", "--reason",
                        "Only routine changes and test results; no new reusable constraints",
                    )
                    continue
                run_script("workflow_state.py", "prepare", "--state", state_path, "--stage", stage)
                if STAGE_EXECUTION[stage] == "agent":
                    run_script(
                        "workflow_state.py", "assign", "--state", state_path, "--stage", stage,
                        "--role", STAGE_ROLES[stage], "--executor-type", "devflow-stage-team-member",
                        "--executor-id", f"agent-{index}", "--dispatch-tool", "task",
                        "--team-name", team_name,
                    )
                run_script("workflow_state.py", "start", "--state", state_path, "--stage", stage)
                self.fill_stage_artifacts(state_path, stage)
                run_script(
                    "workflow_state.py", "finish", "--state", state_path,
                    "--stage", stage, "--result", "completed",
                )
                if stage == "REQUIREMENT":
                    run_script(
                        "workflow_state.py", "approve", "--state", state_path,
                        "--stage", "REQUIREMENT", "--user-confirmed",
                    )
            run_script("workflow_state.py", "validate", "--state", state_path)
            resume = json.loads(run_script("workflow_state.py", "resume", "--state", state_path).stdout)
            self.assertEqual("completed", resume["action"])
            state = json.loads(state_path.read_text(encoding="utf-8"))
            self.assertIn("KNOWLEDGE", state["route"])
            self.assertEqual("skipped", state["stages"]["KNOWLEDGE"]["status"])
            self.assertEqual("skip", state["stages"]["KNOWLEDGE"]["decision"])
            self.assertEqual("main-1", state["stages"]["SUMMARY"]["executor_id"])
            self.assertEqual("coordinator", state["stages"]["SUMMARY"]["executor_type"])

    def test_solo_overflow_leaves_a_resumable_medium_state(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            state_path = Path(run_script(
                "workflow_state.py", "init", "--project-root", root,
                "--slug", "overflow", "--size", "small", "--mode", "auto",
                "--execution-mode", "isolated", "--host-adapter", "claude",
                "--coordinator-id", "main",
            ).stdout.strip())
            run_script("workflow_state.py", "prepare", "--state", state_path, "--stage", "SOLO")
            run_script(
                "workflow_state.py", "assign", "--state", state_path, "--stage", "SOLO",
                "--role", STAGE_ROLES["SOLO"], "--executor-type", "devflow-stage-executor",
                "--executor-id", "solo-1", "--dispatch-tool", "agent",
            )
            run_script("workflow_state.py", "start", "--state", state_path, "--stage", "SOLO")
            run_script(
                "workflow_state.py", "finish", "--state", state_path, "--stage", "SOLO",
                "--result", "overflow",
            )
            run_script("workflow_state.py", "validate", "--state", state_path)
            resume = json.loads(run_script(
                "workflow_state.py", "resume", "--state", state_path
            ).stdout)
            self.assertEqual(("prepare", "REQUIREMENT"), (resume["action"], resume["stage"]))
            state = json.loads(state_path.read_text(encoding="utf-8"))
            self.assertEqual("medium", state["size_class"])
            self.assertEqual("skipped", state["stages"]["SOLO"]["status"])

    def test_large_keeps_knowledge_and_legacy_medium_route_remains_valid(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            large_path = Path(run_script(
                "workflow_state.py", "init", "--project-root", root,
                "--slug", "large-run", "--size", "large", "--mode", "auto",
                "--execution-mode", "isolated", "--host-adapter", "codex",
                "--coordinator-id", "main",
            ).stdout.strip())
            large = json.loads(large_path.read_text(encoding="utf-8"))
            self.assertIn("KNOWLEDGE", large["route"])

            medium_path = Path(run_script(
                "workflow_state.py", "init", "--project-root", root,
                "--slug", "legacy-medium", "--size", "medium", "--mode", "auto",
                "--execution-mode", "isolated", "--host-adapter", "codex",
                "--coordinator-id", "main",
            ).stdout.strip())
            medium = json.loads(medium_path.read_text(encoding="utf-8"))
            medium["route"] = [
                "REQUIREMENT", "DESIGN", "IMPLEMENT", "REVIEW", "TEST", "SUMMARY",
            ]
            medium["stages"]["KNOWLEDGE"]["status"] = "skipped"
            medium_path.write_text(json.dumps(medium), encoding="utf-8")
            run_script("workflow_state.py", "validate", "--state", medium_path)

    def test_valuable_medium_knowledge_candidate_enables_stage(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            state_path = Path(run_script(
                "workflow_state.py", "init", "--project-root", root,
                "--slug", "knowledge-run", "--size", "medium", "--mode", "auto",
                "--execution-mode", "single-context",
                "--fallback-reason", "test fixture has no agent host",
                "--coordinator-id", "main",
            ).stdout.strip())
            state = json.loads(state_path.read_text(encoding="utf-8"))
            for stage in ("REQUIREMENT", "DESIGN", "IMPLEMENT", "REVIEW", "TEST"):
                state["stages"][stage]["status"] = "completed"
            state.update(current_stage="TEST", next_stage="KNOWLEDGE")
            state_path.write_text(json.dumps(state), encoding="utf-8")

            rejected = run_script(
                "workflow_state.py", "prepare", "--state", state_path,
                "--stage", "KNOWLEDGE", check=False,
            )
            self.assertNotEqual(0, rejected.returncode)
            self.assertIn("decide whether to run optional stage", rejected.stderr)
            run_script(
                "workflow_state.py", "decide-knowledge", "--state", state_path,
                "--decision", "run", "--reason",
                "review found a reusable transaction rollback invariant in src/store.py",
            )
            run_script(
                "workflow_state.py", "prepare", "--state", state_path,
                "--stage", "KNOWLEDGE",
            )
            state = json.loads(state_path.read_text(encoding="utf-8"))
            self.assertEqual("run", state["stages"]["KNOWLEDGE"]["decision"])
            self.assertIsNotNone(state["stages"]["KNOWLEDGE"]["prepared_at"])

    def test_new_run_with_same_slug_does_not_reuse_stale_codebuddy_team(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            first_state_path = Path(
                run_script(
                    "workflow_state.py", "init", "--project-root", root,
                    "--slug", "same-task", "--size", "medium", "--mode", "auto",
                    "--execution-mode", "isolated", "--host-adapter", "codebuddy",
                    "--coordinator-id", "main-1",
                ).stdout.strip()
            )
            first = json.loads(first_state_path.read_text(encoding="utf-8"))
            stale_team = root / ".codebuddy/teams" / first["team_name"]
            stale_team.mkdir(parents=True)
            (stale_team / "config.json").write_text(
                json.dumps({"leadAgentId": "old-main"}), encoding="utf-8"
            )
            shutil.rmtree(root / "artifacts/same-task")

            second_state_path = Path(
                run_script(
                    "workflow_state.py", "init", "--project-root", root,
                    "--slug", "same-task", "--size", "medium", "--mode", "auto",
                    "--execution-mode", "isolated", "--host-adapter", "codebuddy",
                    "--coordinator-id", "main-2",
                ).stdout.strip()
            )
            second = json.loads(second_state_path.read_text(encoding="utf-8"))
            self.assertNotEqual(first["run_id"], second["run_id"])
            self.assertNotEqual(first["team_name"], second["team_name"])
            self.assertFalse((root / ".codebuddy/teams" / second["team_name"]).exists())

    def test_fresh_team_resume_abandons_old_in_progress_executor(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            state_path = Path(
                run_script(
                    "workflow_state.py", "init", "--project-root", root,
                    "--slug", "legacy-team", "--size", "medium", "--mode", "auto",
                    "--execution-mode", "isolated", "--host-adapter", "codebuddy",
                    "--coordinator-id", "main-1",
                ).stdout.strip()
            )
            state = json.loads(state_path.read_text(encoding="utf-8"))
            old_team = "multi-agents-devflow-legacy-team"
            state.pop("run_id", None)
            state["team_name"] = old_team
            state_path.write_text(json.dumps(state), encoding="utf-8")

            run_script(
                "workflow_state.py", "prepare", "--state", state_path,
                "--stage", "REQUIREMENT",
            )
            run_script(
                "workflow_state.py", "start", "--state", state_path,
                "--stage", "REQUIREMENT",
            )
            self.fill_stage_artifacts(state_path, "REQUIREMENT")
            run_script(
                "workflow_state.py", "finish", "--state", state_path,
                "--stage", "REQUIREMENT", "--result", "completed",
            )
            run_script(
                "workflow_state.py", "approve", "--state", state_path,
                "--stage", "REQUIREMENT", "--user-confirmed",
            )
            run_script(
                "workflow_state.py", "prepare", "--state", state_path,
                "--stage", "DESIGN",
            )
            run_script(
                "workflow_state.py", "assign", "--state", state_path,
                "--stage", "DESIGN", "--role", "devflow-architect",
                "--executor-type", "devflow-stage-team-member",
                "--executor-id", "old-design-member", "--dispatch-tool", "task",
                "--team-name", old_team,
            )
            run_script(
                "workflow_state.py", "start", "--state", state_path,
                "--stage", "DESIGN",
            )
            resume = json.loads(run_script(
                "workflow_state.py", "resume", "--project-root", root,
                "--slug", "legacy-team", "--fresh-team"
            ).stdout)
            self.assertEqual("rotate-team", resume["action"])
            self.assertEqual(old_team, resume["delete_team_name"])

            rotated = json.loads(run_script(
                "workflow_state.py", "rotate-team", "--state", state_path
            ).stdout)
            self.assertEqual(old_team, rotated["old_team_name"])
            self.assertRegex(
                rotated["team_name"],
                r"^multi-agents-devflow-legacy-team-[0-9a-f]{12}$",
            )
            state = json.loads(state_path.read_text(encoding="utf-8"))
            self.assertEqual("pending", state["stages"]["DESIGN"]["status"])
            self.assertIsNone(state["stages"]["DESIGN"]["executor_id"])
            run_script("workflow_state.py", "validate", "--state", state_path)

    def test_missing_resume_state_returns_one_cleanup_action_without_retry(self):
        with tempfile.TemporaryDirectory() as directory:
            result = json.loads(run_script(
                "workflow_state.py", "resume", "--project-root", directory,
                "--slug", "missing-task", "--fresh-team"
            ).stdout)
            self.assertFalse(result["ok"])
            self.assertEqual("restart-required", result["action"])
            self.assertEqual(
                "multi-agents-devflow-missing-task", result["delete_team_name"]
            )
            self.assertNotIn("command", result)

    def test_codebuddy_cleanup_deletes_only_the_exact_team(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            teams = root / ".codebuddy/teams"
            target = teams / "multi-agents-devflow-target"
            sibling = teams / "multi-agents-devflow-sibling"
            target.mkdir(parents=True)
            sibling.mkdir(parents=True)
            (target / "config.json").write_text("{}", encoding="utf-8")
            run_script(
                "../adapters/codebuddy/cleanup_team.py", "--project-root", root,
                "--team-name", target.name,
            )
            self.assertFalse(target.exists())
            self.assertTrue(sibling.exists())

    def test_requirement_confirmation_is_mandatory_in_auto_mode(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            state_path = Path(
                run_script(
                    "workflow_state.py", "init", "--project-root", root,
                    "--slug", "requirement-gate", "--size", "medium", "--mode", "auto",
                    "--execution-mode", "isolated", "--host-adapter", "codebuddy",
                    "--coordinator-id", "main-1",
                ).stdout.strip()
            )
            run_script(
                "workflow_state.py", "prepare", "--state", state_path,
                "--stage", "REQUIREMENT",
            )
            run_script(
                "workflow_state.py", "start", "--state", state_path,
                "--stage", "REQUIREMENT",
            )
            self.fill_stage_artifacts(state_path, "REQUIREMENT")
            run_script(
                "workflow_state.py", "finish", "--state", state_path,
                "--stage", "REQUIREMENT", "--result", "completed",
            )
            state = json.loads(state_path.read_text(encoding="utf-8"))
            self.assertEqual("awaiting_approval", state["status"])
            self.assertEqual("REQUIREMENT", state["awaiting_approval"])
            self.assertEqual("DESIGN", state["next_stage"])

            premature = run_script(
                "workflow_state.py", "prepare", "--state", state_path,
                "--stage", "DESIGN", check=False,
            )
            self.assertNotEqual(0, premature.returncode)
            self.assertIn("approval required for REQUIREMENT", premature.stderr)
            unconfirmed = run_script(
                "workflow_state.py", "approve", "--state", state_path,
                "--stage", "REQUIREMENT", check=False,
            )
            self.assertNotEqual(0, unconfirmed.returncode)
            self.assertIn("requires explicit user confirmation", unconfirmed.stderr)

            resume = json.loads(run_script("workflow_state.py", "resume", "--state", state_path).stdout)
            self.assertEqual("approve", resume["action"])
            self.assertTrue(resume["requires_user_confirmation"])
            self.assertTrue(resume["artifact"].endswith("01-requirement/requirement-report.md"))
            self.assertIn("--user-confirmed", resume["command"])

            run_script(
                "workflow_state.py", "approve", "--state", state_path,
                "--stage", "REQUIREMENT", "--user-confirmed",
            )
            state = json.loads(state_path.read_text(encoding="utf-8"))
            self.assertEqual("in_progress", state["status"])
            self.assertIsNone(state["awaiting_approval"])

    def test_policy_v2_codebuddy_state_remains_resumable(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            state_path = Path(
                run_script(
                    "workflow_state.py", "init", "--project-root", root,
                    "--slug", "legacy-v2", "--size", "medium", "--mode", "auto",
                    "--execution-mode", "isolated", "--host-adapter", "codebuddy",
                    "--coordinator-id", "main-1",
                ).stdout.strip()
            )
            state = json.loads(state_path.read_text(encoding="utf-8"))
            state["execution_policy_version"] = 2
            state["stages"]["REQUIREMENT"].update(
                status="completed", artifacts=["01-requirement/requirement-report.md"]
            )
            state.update(current_stage="REQUIREMENT", next_stage="DESIGN")
            state_path.write_text(json.dumps(state), encoding="utf-8")
            run_script("workflow_state.py", "prepare", "--state", state_path, "--stage", "DESIGN")
            run_script(
                "workflow_state.py", "assign", "--state", state_path, "--stage", "DESIGN",
                "--role", "devflow-architect", "--executor-type", "devflow-stage-executor",
                "--executor-id", "legacy-agent", "--dispatch-tool", "task",
            )
            resume = json.loads(run_script("workflow_state.py", "resume", "--state", state_path).stdout)
            self.assertEqual("start-assigned", resume["action"])
            self.assertEqual("devflow-stage-executor", resume["executor_type"])

    def test_unassigned_policy_v2_codebuddy_state_can_upgrade_to_team(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            state_path = Path(
                run_script(
                    "workflow_state.py", "init", "--project-root", root,
                    "--slug", "upgrade-v2", "--size", "medium", "--mode", "auto",
                    "--execution-mode", "isolated", "--host-adapter", "codebuddy",
                    "--coordinator-id", "main-1",
                ).stdout.strip()
            )
            state = json.loads(state_path.read_text(encoding="utf-8"))
            state["execution_policy_version"] = 2
            state.pop("executor_topology", None)
            state.pop("team_name", None)
            state.pop("run_id", None)
            state_path.write_text(json.dumps(state), encoding="utf-8")
            resume = json.loads(run_script("workflow_state.py", "resume", "--state", state_path).stdout)
            self.assertEqual("upgrade-team", resume["action"])
            self.assertNotIn("team_name", resume)
            upgraded = json.loads(
                run_script("workflow_state.py", "upgrade-team", "--state", state_path).stdout
            )
            self.assertEqual(3, upgraded["execution_policy_version"])
            self.assertEqual("team", upgraded["executor_topology"])
            state = json.loads(state_path.read_text(encoding="utf-8"))
            self.assertRegex(state["run_id"], r"^[0-9a-f]{12}$")
            self.assertEqual(upgraded["team_name"], state["team_name"])
            self.assertEqual("coordinator", state["stages"]["REQUIREMENT"]["executor_topology"])


if __name__ == "__main__":
    unittest.main()
