"""E2E: workflow-contract guards the fake-Agent suite does not exercise.

``test_e2e_portable_workflow.py`` drives the happy paths and the approval /
rejection flows through ``fake_agent.py``. These cases assert the low-level
contract of the *installed* ``workflow_state.py`` CLI that the Agent relies on:
read-only ``resume``, artifact presence on ``finish``, the isolated executor and
Team-name guards, research-helper registration and recovery after a genuinely
failing project test command.

The project is installed by the real CLI and every state transition goes
through the public ``workflow_state.py`` interface; only the placeholder text of
materialised artifacts is filled in, exactly as a host Agent would.
"""

import json
import re
import subprocess
import sys
import unittest
from pathlib import Path

import harness as h

# Placeholder -> usable evidence, matching what a host Agent writes into the
# real templates. The generic fallback below handles every other slot.
EVIDENCE = {
    "{{Describe the current implementation, key modules, repo-relative paths, constraints, and non-goals}}": "The current implementation is in `app.py`; change only that file.",
    "{{action-oriented task name}}": "Implement the target behavior",
    "{{none, or task IDs}}": "None",
    "{{repo-relative path}}": "app.py",
    "{{working directory}}": ".",
    "{{project-native validation command}}": "python3 -m unittest -v",
    '{{State clearly "Passed" or "Failed"; write "Passed" only when there are no blocking findings}}': "Passed, no blocking findings.",
    '{{Write "No API changes" if no endpoints changed; if any were added, changed, or removed, generate the documentation and write "Generated: `03-code/api-docs.md`"}}': "No API changes",
    '{{Write "No API changes" if no endpoints changed; if any were added, changed, or removed, generate the documentation and write "Generated: `01-solo/api-docs.md`"}}': "No API changes",
    "{{List the test levels the repository actually has, with evidence paths, configuration, or commands; if E2E exists, state what it covers; if it does not, do not introduce a new framework just for the process}}": "Existing `unittest` and `python3 -m unittest`; no browser E2E framework.",
    '{{Record each row as "acceptance criterion or risk | suitable existing test level | case or command | result"; if the project already has E2E and this behavior falls within its coverage, include the corresponding E2E case}}': "core logic | unit | `python3 -m unittest -v` | passed",
}


def load_state(state_file):
    return json.loads(Path(state_file).read_text(encoding="utf-8"))


def init_workflow(project, slug, size, *, mode="auto", execution_mode="single-context",
                  host_adapter=None, fallback_reason=None, coordinator_id="e2e-main"):
    args = [
        "init", "--project-root", project, "--slug", slug, "--size", size,
        "--mode", mode, "--execution-mode", execution_mode,
        "--coordinator-id", coordinator_id,
    ]
    if host_adapter:
        args += ["--host-adapter", host_adapter]
    if fallback_reason:
        args += ["--fallback-reason", fallback_reason]
    return Path(h.run_workflow(project, *args).stdout.strip())


def required_artifacts(project, stage, include_design_context=False):
    skill_root = h.installed_workflow(project).parent.parent
    manifest = json.loads((skill_root / "templates/manifest.json").read_text(encoding="utf-8"))
    paths = []
    for item in manifest["artifacts"]:
        if item["stage"] != stage:
            continue
        if item.get("condition") == "requires_design_artifacts" and not include_design_context:
            continue
        paths.append(item["path"])
    return paths


def fill_stage_artifacts(project, state_file, stage, extra=None):
    """Write every artifact of ``stage`` afresh, like a real executor."""
    state = load_state(state_file)
    skill_root = h.installed_workflow(project).parent.parent
    manifest = json.loads((skill_root / "templates/manifest.json").read_text(encoding="utf-8"))
    templates = {item["path"]: item["template"] for item in manifest["artifacts"]}
    artifact_root = Path(state["artifacts_dir"])
    replacements = dict(EVIDENCE)
    if extra:
        replacements.update(extra)
    for relative in required_artifacts(project, stage, bool(state.get("requires_design_artifacts"))):
        text = (skill_root / "templates" / templates[relative]).read_text(encoding="utf-8")
        for source, target in replacements.items():
            text = text.replace(source, target)
        text = re.sub(r"\{\{[^{}]+\}\}", "Completed and verified against the current evidence.", text)
        path = artifact_root / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")


def complete_stage(project, state_file, stage, extra=None):
    """prepare -> start -> fill artifacts -> finish completed for one stage."""
    h.run_workflow(project, "prepare", "--state", state_file, "--stage", stage)
    h.run_workflow(project, "start", "--state", state_file, "--stage", stage)
    fill_stage_artifacts(project, state_file, stage, extra)
    h.run_workflow(project, "finish", "--state", state_file, "--stage", stage, "--result", "completed")


def reach_review_ready(project, state_file):
    """Drive REQUIREMENT (confirmed), DESIGN and IMPLEMENT so REVIEW is next."""
    complete_stage(project, state_file, "REQUIREMENT")
    approve_requirement(project, state_file)
    complete_stage(project, state_file, "DESIGN")
    complete_stage(project, state_file, "IMPLEMENT")


def approve_requirement(project, state_file):
    h.run_workflow(
        project, "approve", "--state", state_file, "--stage", "REQUIREMENT", "--user-confirmed"
    )


def advance_to_design(project, state_file):
    """Finish REQUIREMENT, confirm the gate and prepare the DESIGN stage."""
    complete_stage(project, state_file, "REQUIREMENT")
    approve_requirement(project, state_file)
    h.run_workflow(project, "prepare", "--state", state_file, "--stage", "DESIGN")


def write_sample_project(root, broken=False):
    (root / "app.py").write_text(
        "def normalize(value):\n    return value\n" if broken
        else "def normalize(value):\n    return value.strip().lower()\n",
        encoding="utf-8",
    )
    (root / "test_app.py").write_text(
        "import unittest\nfrom app import normalize\n\n"
        "class NormalizeTest(unittest.TestCase):\n"
        "    def test_normalize(self):\n"
        "        self.assertEqual('hello', normalize(' Hello '))\n",
        encoding="utf-8",
    )


def run_project_tests(root):
    return subprocess.run(
        [sys.executable, "-m", "unittest", "-v"], cwd=str(root),
        text=True, capture_output=True,
    )


class WorkflowContractE2E(unittest.TestCase):
    def install(self, host, with_sample=False):
        project = h.new_project(self, with_sample=with_sample)
        h.loopforge("skills", "install", host, "--project-root", project)
        return project

    def isolated_medium(self, host, slug):
        project = self.install(host)
        state = init_workflow(
            project, slug, "medium",
            execution_mode="isolated", host_adapter=host,
        )
        return project, state

    def test_resume_is_read_only_and_reports_next_action(self):
        project = self.install("claude")
        state = init_workflow(project, "resume-readonly", "medium",
                              fallback_reason="e2e profile has no host agent")
        before = state.read_bytes()
        resume = json.loads(h.run_workflow(project, "resume", "--state", state).stdout)
        self.assertTrue(resume["ok"])
        self.assertEqual("prepare", resume["action"])
        self.assertEqual("REQUIREMENT", resume["stage"])
        self.assertEqual(before, state.read_bytes(), "resume must not mutate the state file")

    def test_finish_rejects_missing_artifact(self):
        project = self.install("claude")
        state = init_workflow(project, "artifact-gate", "small")
        h.run_workflow(project, "prepare", "--state", state, "--stage", "SOLO")
        h.run_workflow(project, "start", "--state", state, "--stage", "SOLO")
        report = Path(load_state(state)["artifacts_dir"]) / "01-solo/solo-report.md"
        report.unlink()
        missing = h.run_workflow(
            project, "finish", "--state", state, "--stage", "SOLO",
            "--result", "completed", check=False,
        )
        self.assertNotEqual(0, missing.returncode)
        self.assertIn("required artifacts missing", missing.stderr)
        self.assertEqual("in_progress", load_state(state)["stages"]["SOLO"]["status"])

    def test_isolated_start_requires_registered_executor(self):
        project, state = self.isolated_medium("codebuddy", "executor-guard")
        advance_to_design(project, state)
        blocked = h.run_workflow(project, "start", "--state", state, "--stage", "DESIGN", check=False)
        self.assertNotEqual(0, blocked.returncode)
        self.assertIn("configure the required devflow-architect executor", blocked.stderr)

    def test_isolated_assign_rejects_wrong_team(self):
        project, state = self.isolated_medium("codebuddy", "team-guard")
        advance_to_design(project, state)
        wrong = h.run_workflow(
            project, "assign", "--state", state, "--stage", "DESIGN",
            "--role", "devflow-architect",
            "--executor-type", "devflow-stage-team-member",
            "--executor-id", "agent-design",
            "--dispatch-tool", "task",
            "--team-name", "wrong-team",
            check=False,
        )
        self.assertNotEqual(0, wrong.returncode)
        self.assertIn("require --team-name", wrong.stderr)

    def test_helper_registration_records_research_executor(self):
        project, state = self.isolated_medium("codebuddy", "helper-audit")
        advance_to_design(project, state)
        team = load_state(state)["team_name"]
        h.run_workflow(
            project, "helper", "--state", state, "--stage", "DESIGN",
            "--role", "devflow-code-explorer",
            "--executor-type", "devflow-research-team-member",
            "--executor-id", "helper-design",
            "--purpose", "Cross-check the design against the requirement inputs",
            "--dispatch-tool", "task",
            "--team-name", team,
        )
        helper = load_state(state)["stages"]["DESIGN"]["helpers"][0]
        self.assertEqual("devflow-code-explorer", helper["role"])
        self.assertEqual("devflow-research-team-member", helper["executor_type"])
        self.assertEqual("helper-design", helper["executor_id"])
        self.assertEqual("team", helper["executor_topology"])
        self.assertEqual(team, helper["team_name"])
        self.assertEqual("task", helper["dispatch_tool"])

    def test_test_stage_recovers_from_real_failing_command(self):
        project = self.install("claude", with_sample=False)
        write_sample_project(project, broken=True)
        state = init_workflow(project, "real-failure", "medium",
                              fallback_reason="e2e profile has no host agent")
        reach_review_ready(project, state)
        complete_stage(project, state, "REVIEW")

        h.run_workflow(project, "prepare", "--state", state, "--stage", "TEST")
        h.run_workflow(project, "start", "--state", state, "--stage", "TEST")
        self.assertNotEqual(0, run_project_tests(project).returncode, "the broken project must fail")
        h.run_workflow(project, "finish", "--state", state, "--stage", "TEST", "--result", "failed")
        after = load_state(state)
        self.assertEqual("TEST", after["next_stage"])
        self.assertEqual("in_progress", after["status"])

        write_sample_project(project, broken=False)
        self.assertIn("OK", run_project_tests(project).stderr)
        h.run_workflow(project, "prepare", "--state", state, "--stage", "TEST")
        h.run_workflow(project, "start", "--state", state, "--stage", "TEST")
        fill_stage_artifacts(project, state, "TEST", {
            "{{Record the full commands actually run and their working directories}}": "`{} -m unittest -v` (working directory `{}`)".format(
                sys.executable, project
            ),
            "{{Distinguish passed, failed, and blocked results, with key evidence}}": "failed -> passed; passed in a real run after the fix",
        })
        h.run_workflow(project, "finish", "--state", state, "--stage", "TEST", "--result", "completed")
        h.run_workflow(project, "decide-knowledge", "--state", state, "--decision", "skip",
                       "--reason", "Only routine changes and test results")
        complete_stage(project, state, "SUMMARY")
        self.assertIn("OK", h.run_workflow(project, "validate", "--state", state).stdout)
        self.assertEqual("completed", load_state(state)["status"])


if __name__ == "__main__":
    unittest.main()
