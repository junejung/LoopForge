from __future__ import annotations

import contextlib
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = ROOT / "scripts"
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

import build_dashboard_data as bdd  # type: ignore


class ToolCallFailedTests(unittest.TestCase):
    """The real CodeBuddy CLI transcript never contains an `is_error` key. The
    rawResponse captured in practice looks like {"exitCode": 0, "tool_error_code": "0", ...} (success) or a non-zero
    exitCode (failure). It used to recognize only is_error, so the failure count on this host was always 0."""

    def test_real_success_shape_from_codebuddy_is_not_a_failure(self):
        # Measured data: ls on a nonexistent path, but the command was written as `ls ...; echo "EXIT_CODE=$?"`,
        # so the compound command's overall exitCode was washed out to 0 by the inner echo; the tool call itself did not fail.
        raw_response = {
            "exitCode": 0, "signal": None, "interrupted": False,
            "sandboxDenied": False, "stderrBytesTruncated": 0,
            "stdoutBytesTruncated": 0, "tool_error_code": "0",
        }
        self.assertFalse(bdd.tool_call_failed(raw_response))

    def test_nonzero_exit_code_is_a_failure(self):
        raw_response = {"exitCode": 1, "tool_error_code": "1"}
        self.assertTrue(bdd.tool_call_failed(raw_response))

    def test_nonzero_tool_error_code_without_exit_code_is_a_failure(self):
        raw_response = {"tool_error_code": "127"}
        self.assertTrue(bdd.tool_call_failed(raw_response))

    def test_legacy_is_error_flag_still_recognized(self):
        self.assertTrue(bdd.tool_call_failed({"is_error": True}))

    def test_missing_or_non_dict_raw_response_is_not_a_failure(self):
        self.assertFalse(bdd.tool_call_failed(None))
        self.assertFalse(bdd.tool_call_failed("not a dict"))
        self.assertFalse(bdd.tool_call_failed({}))

    def test_build_failures_and_session_status_use_exit_code(self):
        events = [
            {
                "event": "tool", "sid": "s1", "ts": 1.0, "tool": "Bash",
                "tool_details": {"raw_response": {"exitCode": 1, "tool_error_code": "1"}},
            },
        ]
        failures = bdd.build_failures(events)
        self.assertEqual(len(failures), 1)
        self.assertEqual(failures[0]["tool"], "Bash")
        self.assertEqual(failures[0]["code"], "1")

        _, sessions = bdd.build_daily_and_sessions(events)
        self.assertEqual(sessions[0]["status"], "error")


class ResolveInputPathsTests(unittest.TestCase):
    def setUp(self):
        self.skill_root = Path("/tmp/fake-skill-root")

    def test_defaults_fall_back_to_skill_root_logs(self):
        metrics, state = bdd.resolve_input_paths(self.skill_root)
        self.assertEqual(metrics, self.skill_root / "logs" / "metrics.ndjson")
        self.assertEqual(state, self.skill_root / "logs" / ".state.json")

    def test_none_args_equivalent_to_empty_args(self):
        m1, s1 = bdd.resolve_input_paths(self.skill_root, None, None)
        m2, s2 = bdd.resolve_input_paths(self.skill_root, "", "")
        self.assertEqual((m1, s1), (m2, s2))

    def test_both_args_override(self):
        metrics, state = bdd.resolve_input_paths(
            self.skill_root, "/abs/a/metrics.ndjson", "/abs/b/.state.json"
        )
        self.assertEqual(metrics, Path("/abs/a/metrics.ndjson").absolute())
        self.assertEqual(state, Path("/abs/b/.state.json").absolute())

    def test_metrics_only_override_keeps_default_state(self):
        metrics, state = bdd.resolve_input_paths(
            self.skill_root, "/abs/a/metrics.ndjson", None
        )
        self.assertEqual(metrics, Path("/abs/a/metrics.ndjson").absolute())
        self.assertEqual(state, self.skill_root / "logs" / ".state.json")

    def test_state_only_override_keeps_default_metrics(self):
        metrics, state = bdd.resolve_input_paths(
            self.skill_root, None, "/abs/b/.state.json"
        )
        self.assertEqual(metrics, self.skill_root / "logs" / "metrics.ndjson")
        self.assertEqual(state, Path("/abs/b/.state.json").absolute())

    def test_tilde_expansion(self):
        metrics, state = bdd.resolve_input_paths(
            self.skill_root, "~/x/metrics.ndjson", "~/y/.state.json"
        )
        self.assertEqual(metrics, (Path.home() / "x" / "metrics.ndjson").absolute())
        self.assertEqual(state, (Path.home() / "y" / ".state.json").absolute())


class MainEndToEndTests(unittest.TestCase):
    def _run_main(self, argv: list[str]) -> None:
        old_argv = sys.argv
        sys.argv = ["build_dashboard_data.py"] + argv
        try:
            self.assertEqual(bdd.main(), 0)
        finally:
            sys.argv = old_argv

    def test_default_paths_unchanged_and_reflected_in_source(self):
        with tempfile.TemporaryDirectory() as td:
            out = Path(td) / "dashboard-data.json"
            self._run_main(["--project-root", td, "--out", str(out)])
            self.assertTrue(out.is_file())
            data = json.loads(out.read_text("utf-8"))
            expected_metrics = str(bdd.SCRIPTS_DIR.parent / "logs" / "metrics.ndjson")
            expected_state = str(bdd.SCRIPTS_DIR.parent / "logs" / ".state.json")
            self.assertEqual(data["source"]["metrics_ndjson"], expected_metrics)
            self.assertEqual(data["source"]["state_json"], expected_state)

    def test_overridden_paths_read_and_reflected_in_source(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            metrics_file = root / "metrics.ndjson"
            state_file = root / ".state.json"
            metrics_file.write_text(
                '{"event":"usage","sid":"s1","ts":1,"tokens":{"input":10,"output":20}}\n',
                encoding="utf-8",
            )
            state_file.write_text(json.dumps({"s1": {"skills": {}}}), encoding="utf-8")
            out = root / "dashboard-data.json"

            self._run_main([
                "--project-root", td,
                "--out", str(out),
                "--metrics-path", str(metrics_file),
                "--state-path", str(state_file),
            ])
            self.assertTrue(out.is_file())

            data = json.loads(out.read_text("utf-8"))
            # resolve_input_paths applies .expanduser().absolute() to the override path, so the assertion must match (on macOS .resolve() is avoided to prevent the /tmp -> /private/tmp symlink mismatch).
            self.assertEqual(data["source"]["metrics_ndjson"], str(metrics_file.absolute()))
            self.assertEqual(data["source"]["state_json"], str(state_file.absolute()))
            # The override file was really read: the metrics line was parsed into event_count.
            self.assertEqual(data["source"]["event_count"], 1)


class TopSlowTests(unittest.TestCase):
    """`--top-slow N` is a purely additive capability: off by default, and even when on it only prints to the terminal and never changes the
    structure of dashboard-data.json (the dashboard frontend reads values by field, so one extra or one missing field
    would directly affect rendering). These cases pin down four boundaries: "top N by descending order", "non-tool events excluded", "ms fallback", and "read-only",
    so that nobody later writes the result into the JSON or flips the sort direction in passing."""

    def _events(self):
        return [
            {"event": "user_prompt_submit", "sid": "s1", "ts": 1.0, "turn_id": "t1", "agent": "main"},
            {"event": "tool", "sid": "s1", "ts": 2.0, "tool": "Read", "ms": 300, "agent": "main"},
            {"event": "usage", "sid": "s1", "ts": 3.0, "tokens": {"input": 10, "output": 5}, "agent": "main"},
            {"event": "tool", "sid": "s1", "ts": 4.0, "tool": "Bash", "ms": 900, "agent": "main"},
            {"event": "tool", "sid": "s1", "ts": 5.0, "tool": "Grep", "ms": 120, "agent": "main"},
        ]

    def _write_metrics(self, root: Path) -> Path:
        metrics = root / "metrics.ndjson"
        metrics.write_text(
            "\n".join(json.dumps(e) for e in self._events()) + "\n",
            encoding="utf-8",
        )
        return metrics

    def _run_main(self, argv: list[str]) -> str:
        """Run main() once and return the captured stdout. The top-slow output appears only on the terminal,
        not in the JSON, so the assertions must be made on stdout."""
        old_argv = sys.argv
        sys.argv = ["build_dashboard_data.py"] + argv
        buf = io.StringIO()
        try:
            with contextlib.redirect_stdout(buf):
                rc = bdd.main()
        finally:
            sys.argv = old_argv
        self.assertEqual(rc, 0)
        return buf.getvalue()

    def _printed_tools(self, stdout: str) -> list[str]:
        tools = []
        for line in stdout.splitlines():
            line = line.strip()
            if not line or not line[0].isdigit():
                continue
            tools.append(line.split(". ", 1)[1].split()[0])
        return tools

    def test_returns_n_slowest_tool_events_descending(self):
        rows = bdd.build_top_slow(self._events(), 2)
        self.assertEqual([(r["tool"], r["ms"]) for r in rows], [("Bash", 900), ("Read", 300)])

    def test_limit_greater_than_event_count_returns_all_without_error(self):
        events = [{"event": "tool", "sid": "s1", "ts": 1.0, "tool": "Bash", "ms": 10}]
        rows = bdd.build_top_slow(events, 99)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["tool"], "Bash")

    def test_non_tool_events_are_excluded(self):
        rows = bdd.build_top_slow(self._events(), 10)
        self.assertEqual([r["tool"] for r in rows], ["Bash", "Read", "Grep"])
        # A usage event must not get mixed in even if it carries ms.
        self.assertTrue(all(isinstance(r["ms"], (int, float)) for r in rows))

    def test_missing_or_non_numeric_ms_falls_back_to_zero(self):
        events = [
            {"event": "tool", "sid": "s1", "ts": 1.0, "tool": "Bash"},
            {"event": "tool", "sid": "s1", "ts": 2.0, "tool": "Read", "ms": "120"},
            {"event": "tool", "sid": "s1", "ts": 3.0, "tool": "Grep", "ms": None},
            {"event": "tool", "sid": "s1", "ts": 4.0, "tool": "Edit", "ms": 1},
        ]
        rows = bdd.build_top_slow(events, 4)
        self.assertEqual(len(rows), 4)
        # A non-numeric or missing ms always counts as 0, so the string "120" is not sorted to the front.
        self.assertEqual(sum(r["ms"] for r in rows), 1)

    def test_disabled_by_default_prints_nothing_extra(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            metrics = self._write_metrics(root)
            out = root / "dashboard-data.json"
            stdout = self._run_main([
                "--project-root", td, "--out", str(out),
                "--metrics-path", str(metrics), "--state-path", str(root / ".state.json"),
            ])
            self.assertIn("wrote ", stdout)
            self.assertNotIn("top-slow", stdout)
            self.assertEqual(self._printed_tools(stdout), [])

    def test_enabled_prints_tool_and_ms_descending(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            metrics = self._write_metrics(root)
            out = root / "dashboard-data.json"
            stdout = self._run_main([
                "--project-root", td, "--out", str(out),
                "--metrics-path", str(metrics), "--state-path", str(root / ".state.json"),
                "--top-slow", "2",
            ])
            self.assertIn("wrote ", stdout)
            self.assertIn("top-slow", stdout)
            self.assertEqual(self._printed_tools(stdout), ["Bash", "Read"])
            self.assertIn("900ms", stdout)
            self.assertNotIn("120ms", stdout)  # N=2, so the third-place Grep must not appear

    def test_enabled_does_not_change_dashboard_data_structure(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            metrics = self._write_metrics(root)
            state = root / ".state.json"
            state.write_text(json.dumps({"s1": {"skills": {}}}), encoding="utf-8")
            # Write to two different files before comparing, so that "the second run overwrote the first" does not distort the comparison.
            out_on = root / "on.json"
            out_off = root / "off.json"
            self._run_main([
                "--project-root", td, "--out", str(out_on),
                "--metrics-path", str(metrics), "--state-path", str(state), "--top-slow", "5",
            ])
            self._run_main([
                "--project-root", td, "--out", str(out_off),
                "--metrics-path", str(metrics), "--state-path", str(state),
            ])
            data_on = json.loads(out_on.read_text("utf-8"))
            data_off = json.loads(out_off.read_text("utf-8"))
            data_on.pop("generated_at")
            data_off.pop("generated_at")
            self.assertEqual(data_on, data_off)
            # Fallback assertion: the result did not leak into the JSON in any form (not just "same structure").
            self.assertNotIn("topSlow", json.dumps(data_on))
            self.assertNotIn("top-slow", json.dumps(data_on))


class BuildDailyAndSessionsTurnAttributionTests(unittest.TestCase):
    """Reproduced in a real scenario: the turn_id of tool/usage events themselves is always None, and only user_prompt_submit events carry a real
    turn_id. Before the fix, all events without a turn_id collapsed into the same "?" placeholder bucket, which looked
    like "the whole session has only 1 turn" even though several prompts were actually sent."""

    def _events(self):
        return [
            {"event": "user_prompt_submit", "sid": "s1", "ts": 1.0, "turn_id": "t1", "agent": "main"},
            {"event": "tool", "sid": "s1", "ts": 2.0, "tool": "Bash", "ms": 100, "agent": "main"},
            {"event": "usage", "sid": "s1", "ts": 3.0, "tokens": {"input": 10, "output": 5}, "agent": "main"},
            {"event": "user_prompt_submit", "sid": "s1", "ts": 4.0, "turn_id": "t2", "agent": "main"},
            {"event": "tool", "sid": "s1", "ts": 5.0, "tool": "Read", "ms": 50, "agent": "main"},
            {"event": "tool", "sid": "s1", "ts": 6.0, "tool": "Edit", "ms": 80, "agent": "main"},
        ]

    def test_turns_reflect_prompt_boundaries_not_a_single_bucket(self):
        daily, sessions = bdd.build_daily_and_sessions(self._events())
        self.assertEqual(len(sessions), 1)
        sess = sessions[0]
        self.assertEqual(sess["turns"], 2)
        self.assertEqual(sess["toolCalls"], 3)
        self.assertEqual(len(sess["timeline"]), 2)
        turn1_tools = [e["tool"] for e in sess["timeline"][0]["events"] if e["kind"] == "tool"]
        turn2_tools = [e["tool"] for e in sess["timeline"][1]["events"] if e["kind"] == "tool"]
        self.assertEqual(turn1_tools, ["Bash"])
        self.assertEqual(turn2_tools, ["Read", "Edit"])

    def test_events_before_first_prompt_fall_back_to_unknown_bucket(self):
        events = [
            {"event": "tool", "sid": "s1", "ts": 1.0, "tool": "Bash", "ms": 100, "agent": "main"},
            {"event": "user_prompt_submit", "sid": "s1", "ts": 2.0, "turn_id": "t1", "agent": "main"},
            {"event": "tool", "sid": "s1", "ts": 3.0, "tool": "Read", "ms": 50, "agent": "main"},
        ]
        _, sessions = bdd.build_daily_and_sessions(events)
        sess = sessions[0]
        # Events not attributed to any real turn still form their own bucket and are not wrongly merged into the first real turn.
        self.assertEqual(len(sess["timeline"]), 2)
        self.assertEqual(sess["timeline"][0]["turn"], 1)

    def test_prompt_only_turn_with_no_tool_calls_still_appears_in_timeline(self):
        """Reproduced with real data: a conversation-only turn (the user sent a prompt, but the assistant called no tool
        and produced no usage event) used to get no bucket in the timeline at all. The turns count was right
        (it comes from the turn_id carried by user_prompt_submit), but the number of expanded timeline groups was lower than turns,
        so the two did not match."""
        events = [
            {"event": "user_prompt_submit", "sid": "s1", "ts": 1.0, "turn_id": "t1", "agent": "main"},
            {"event": "tool", "sid": "s1", "ts": 2.0, "tool": "Read", "ms": 100, "agent": "main"},
            {"event": "user_prompt_submit", "sid": "s1", "ts": 3.0, "turn_id": "t2", "agent": "main"},
            {"event": "user_prompt_submit", "sid": "s1", "ts": 4.0, "turn_id": "t3", "agent": "main"},
            {"event": "tool", "sid": "s1", "ts": 5.0, "tool": "Grep", "ms": 50, "agent": "main"},
        ]
        _, sessions = bdd.build_daily_and_sessions(events)
        sess = sessions[0]
        self.assertEqual(sess["turns"], 3)
        self.assertEqual(len(sess["timeline"]), 3)
        self.assertEqual(sess["timeline"][1]["events"], [])

    def test_prompt_only_session_still_counted_in_daily_session_count(self):
        """Reproduced with real data (TC5 had 5 sessions that day, yet the sessions count summarized on the "Overview" page was 4):
        daily["_sids"] (the data source of the "Sessions" card on the overview) used to be added to only in the tool/usage
        branch, so a session that sent only prompts and triggered no tool call and no usage event
        (for example the user sent a message but it was rejected/interrupted and never really ran) was missed completely by that day's
        sessionCount, even though it really was in the sessions list (the "Sessions" tab),
        making the overview's sessions count lower than the number of sessions that could actually be expanded."""
        events = [
            {"event": "user_prompt_submit", "sid": "s1", "ts": 1.0, "turn_id": "t1", "agent": "main"},
            {"event": "tool", "sid": "s1", "ts": 2.0, "tool": "Read", "ms": 50, "agent": "main"},
            {"event": "user_prompt_submit", "sid": "s2", "ts": 3.0, "turn_id": "t1", "agent": "main"},
        ]
        daily, sessions = bdd.build_daily_and_sessions(events)
        self.assertEqual(len(sessions), 2)
        self.assertEqual(len(daily), 1)
        self.assertEqual(daily[0]["sessionCount"], 2)


class BuildDevflowRunsClassicSoloTests(unittest.TestCase):
    """Verified in real runs: a Classic small task goes through PHASE-0 -> SOLO -> TASK-05
    (knowledge is run by solo-developer as part of the same run), not just the two steps PHASE-0/SOLO."""

    def test_solo_run_includes_task05_and_marks_phase0_completed(self):
        with tempfile.TemporaryDirectory() as td:
            project_root = Path(td)
            run_dir = project_root / "artifacts" / "solo-with-knowledge_20260914_0600"
            run_dir.mkdir(parents=True)
            (run_dir / "workflow-state.json").write_text(json.dumps({
                "version": "1.3",
                "task_slug": "solo-with-knowledge_20260914_0600",
                "size_class": "small",
                "current_stage": "SUMMARY",
                "last_event": "workflow_completed",
                # Note: in the real schema stages{} does not contain PHASE-0; Phase 0 completes implicitly.
                "stages": {
                    "SOLO": {"status": "completed", "executor": "solo-developer", "retry_count": 0},
                    "TASK-02": {"status": "skipped", "executor": "architect", "retry_count": 0},
                    "TASK-03": {"status": "skipped", "executor": "developer", "retry_count": 0},
                    "CODE-REVIEW": {"status": "skipped", "executor": "code-reviewer", "retry_count": 0},
                    "TASK-04": {"status": "skipped", "executor": "test-engineer", "retry_count": 0},
                    "TASK-05": {"status": "completed", "executor": "solo-developer", "retry_count": 0},
                },
            }), encoding="utf-8")

            runs = bdd.build_devflow_runs(project_root)
            self.assertEqual(len(runs), 1)
            stage_by_key = {s["key"]: s["status"] for s in runs[0]["stages"]}
            self.assertIn("TASK-05", stage_by_key)
            self.assertEqual(stage_by_key["TASK-05"], "completed")
            self.assertEqual(stage_by_key["PHASE-0"], "completed")
            self.assertNotIn("TASK-01", stage_by_key)  # the SOLO path must not mix in medium/large stages


class BuildDevflowRunsOverallStatusTests(unittest.TestCase):
    """Found in E2E: a run that had just started or was stopped between two stages (no in_progress and no failed)
    used to be shown as "completed"."""

    def _overall(self, stages):
        with tempfile.TemporaryDirectory() as td:
            project_root = Path(td)
            run_dir = project_root / "artifacts" / "between-stages"
            run_dir.mkdir(parents=True)
            (run_dir / "workflow-state.json").write_text(json.dumps({
                "version": "1.3", "task_slug": "between-stages", "size_class": "medium",
                "current_stage": "TASK-02", "stages": stages,
            }), encoding="utf-8")
            return bdd.build_devflow_runs(project_root)[0]["overall"]

    def test_run_waiting_between_stages_is_not_completed(self):
        stages = {
            "TASK-01": {"status": "completed", "executor": "main", "retry_count": 0},
            "TASK-02": {"status": "completed", "executor": "architect", "retry_count": 0},
            "TASK-03": {"status": "pending", "executor": "developer", "retry_count": 0},
        }
        self.assertEqual(self._overall(stages), "running")

    def test_fully_finished_run_is_completed(self):
        names = ("TASK-01", "TASK-02", "TASK-03", "CODE-REVIEW", "TASK-04", "TASK-05")
        stages = {name: {"status": "completed", "executor": "x", "retry_count": 0} for name in names}
        stages["TASK-05"]["status"] = "skipped"
        self.assertEqual(self._overall(stages), "completed")


class BuildDevflowRunsMediumWithLingeringSoloKeyTests(unittest.TestCase):
    """Reproduced from user feedback: the workflow-state.json template always writes a SOLO stage for every run
    (see the SOLO.description note in assets/workflow-state-template.json:
    "enabled only when size_class==small; otherwise stays skipped"), and medium/large tasks never
    actually execute it, leaving the status at "pending" or "skipped". Before the fix, `"SOLO" in stages` only checked whether the
    key existed and ignored the status, so such medium tasks were misjudged as the solo path and the stage view rendered them with
    CLASSIC_SOLO_ORDER, dropping TASK-01/TASK-02/TASK-03/CODE-REVIEW/TASK-04 all
    from the stepper."""

    def _run(self, solo_status: str):
        with tempfile.TemporaryDirectory() as td:
            project_root = Path(td)
            run_dir = project_root / "artifacts" / "medium-with-lingering-solo_20260915_0900"
            run_dir.mkdir(parents=True)
            (run_dir / "workflow-state.json").write_text(json.dumps({
                "version": "1.3",
                "task_slug": "medium-with-lingering-solo_20260915_0900",
                "size_class": "medium",
                "current_stage": "TASK-03",
                "last_event": "TASK-02_completed",
                "stages": {
                    "SOLO": {"status": solo_status, "executor": "solo-developer", "retry_count": 0},
                    "TASK-01": {"status": "completed", "executor": "main", "retry_count": 0},
                    "TASK-02": {"status": "completed", "executor": "architect", "retry_count": 0},
                    "TASK-03": {"status": "in_progress", "executor": "developer", "retry_count": 0},
                    "CODE-REVIEW": {"status": "pending", "executor": "code-reviewer", "retry_count": 0},
                    "TASK-04": {"status": "pending", "executor": "test-engineer", "retry_count": 0},
                    "TASK-05": {"status": "pending", "executor": "knowledge-engineer", "retry_count": 0},
                },
            }), encoding="utf-8")
            return bdd.build_devflow_runs(project_root)

    def test_medium_run_with_skipped_solo_key_uses_full_classic_order(self):
        runs = self._run("skipped")
        self.assertEqual(len(runs), 1)
        stage_by_key = {s["key"]: s["status"] for s in runs[0]["stages"]}
        # Before the fix: this took the CLASSIC_SOLO_ORDER path and TASK-01/02/03/CODE-REVIEW/TASK-04 all disappeared.
        self.assertIn("TASK-01", stage_by_key)
        self.assertIn("TASK-02", stage_by_key)
        self.assertIn("TASK-03", stage_by_key)
        self.assertIn("CODE-REVIEW", stage_by_key)
        self.assertIn("TASK-04", stage_by_key)
        self.assertEqual(stage_by_key["TASK-02"], "completed")
        self.assertEqual(stage_by_key["TASK-03"], "in_progress")

    def test_medium_run_with_pending_solo_key_uses_full_classic_order(self):
        # The template's initial status is "pending" (not every implementation explicitly changes it to "skipped"), and it must not be judged as solo either.
        runs = self._run("pending")
        stage_by_key = {s["key"]: s["status"] for s in runs[0]["stages"]}
        self.assertIn("TASK-01", stage_by_key)
        self.assertIn("CODE-REVIEW", stage_by_key)


class BuildDevflowRunsDurationTests(unittest.TestCase):
    """Reproduced with real data: the started_at of TASK-05 can be earlier than the completed_at of SOLO
    (a sub-step inside one solo-developer execution, not two stages that really happened one after the other).
    total_duration must be computed from the real start-to-end span and not by summing per-stage durations; otherwise the
    overlap is counted twice and the total is inflated above the run time the source data reflects (it was 600s before this fix,
    while the real span was only 540s)."""

    def _write_state(self, project_root: Path, stages: dict) -> None:
        run_dir = project_root / "artifacts" / "overlap-run_20260914_0620"
        run_dir.mkdir(parents=True)
        (run_dir / "workflow-state.json").write_text(json.dumps({
            "version": "1.3",
            "task_slug": "overlap-run_20260914_0620",
            "size_class": "small",
            "current_stage": "SUMMARY",
            "last_event": "workflow_completed",
            "stages": stages,
        }), encoding="utf-8")

    def test_total_duration_uses_true_span_not_sum_of_overlapping_stages(self):
        with tempfile.TemporaryDirectory() as td:
            project_root = Path(td)
            self._write_state(project_root, {
                "SOLO": {
                    "status": "completed", "executor": "solo-developer", "retry_count": 0,
                    "started_at": "2026-09-14T06:20:00Z", "completed_at": "2026-09-14T06:29:00Z",
                },
                "TASK-05": {
                    "status": "completed", "executor": "solo-developer", "retry_count": 0,
                    # Earlier than SOLO's completed_at: the overlap scenario observed in real data.
                    "started_at": "2026-09-14T06:28:00Z", "completed_at": "2026-09-14T06:29:00Z",
                },
            })
            runs = bdd.build_devflow_runs(project_root)
            self.assertEqual(len(runs), 1)
            # The real span is 06:20~06:29 = 540s, not 540+60=600s.
            self.assertEqual(runs[0]["duration"], 540)
            stage_by_key = {s["key"]: s["duration"] for s in runs[0]["stages"]}
            # The duration of each individual stage is unaffected and still reflects its own start-to-end span.
            self.assertEqual(stage_by_key["SOLO"], 540)
            self.assertEqual(stage_by_key["TASK-05"], 60)

    def test_total_duration_is_zero_when_no_stage_has_valid_timestamps(self):
        with tempfile.TemporaryDirectory() as td:
            project_root = Path(td)
            self._write_state(project_root, {
                "SOLO": {"status": "completed", "executor": "solo-developer", "retry_count": 0},
                "TASK-05": {"status": "completed", "executor": "solo-developer", "retry_count": 0},
            })
            runs = bdd.build_devflow_runs(project_root)
            self.assertEqual(runs[0]["duration"], 0)


class BuildDailyAndSessionsPerEventAgentTests(unittest.TestCase):
    """Reproduced with real data (TC5, size_class=small but with real team_create/send_message
    dispatch): under the same sid, the tool/usage events of metrics.ndjson already each carried an accurate
    agent field (66 main and 64 solo-developer in one real session), but each event dict expanded into the
    timeline had only kind/tool/ms/err and never wrote agent back. The timeline
    could not show at all whether a tool call was made by main itself or by solo-developer after a dispatch,
    which needlessly threw away data already collected upstream."""

    def _events(self):
        return [
            {"event": "user_prompt_submit", "sid": "s1", "ts": 1.0, "turn_id": "t1", "agent": "main"},
            {"event": "tool", "sid": "s1", "ts": 2.0, "tool": "Agent", "ms": 50, "agent": "main"},
            {"event": "tool", "sid": "s1", "ts": 3.0, "tool": "Bash", "ms": 100, "agent": "solo-developer"},
            {"event": "usage", "sid": "s1", "ts": 4.0, "tokens": {"input": 10, "output": 5}, "agent": "solo-developer"},
            {"event": "tool", "sid": "s1", "ts": 5.0, "tool": "SendMessage", "ms": 30, "agent": "main"},
        ]

    def test_timeline_events_carry_the_agent_that_actually_ran_them(self):
        _, sessions = bdd.build_daily_and_sessions(self._events())
        sess = sessions[0]
        events = sess["timeline"][0]["events"]
        by_tool = {e.get("tool"): e for e in events if e["kind"] == "tool"}
        self.assertEqual(by_tool["Agent"]["agent"], "main")
        self.assertEqual(by_tool["Bash"]["agent"], "solo-developer")
        self.assertEqual(by_tool["SendMessage"]["agent"], "main")
        usage_events = [e for e in events if e["kind"] == "usage"]
        self.assertEqual(usage_events[0]["agent"], "solo-developer")

    def test_missing_agent_on_raw_event_falls_back_to_main(self):
        events = [
            {"event": "user_prompt_submit", "sid": "s1", "ts": 1.0, "turn_id": "t1"},
            {"event": "tool", "sid": "s1", "ts": 2.0, "tool": "Read", "ms": 10},
        ]
        _, sessions = bdd.build_daily_and_sessions(events)
        sess = sessions[0]
        self.assertEqual(sess["timeline"][0]["events"][0]["agent"], "main")


class BuildDispatchTests(unittest.TestCase):
    """Reproduced with real data (the dashboard-data-top-slow session of TC5, sid 01a09ef5...):
    before the fix, build_dispatch() counted every agent_history entry whose evidence started with "dispatch" or
    "inbox", causing two real problems:
    1) solo-developer was double counted because of report echoes (inbox@report:*): there were only 2 real dispatches,
       yet 5 were shown;
    2) team-lead was shown as a "sub-agent dispatched by main", but team-lead is already grouped with main in
       core/agent_identity.py::normalize_role_name
       (it is the mailbox name of the lead session itself in CodeBuddy's native team infrastructure,
       not a real sub-agent), and the panel title is plainly "Main → sub-agent dispatches",
       so a fake sub-agent that is really equivalent to main itself got mixed in."""

    def _real_tc5_agent_history(self):
        # Taken entry by entry from the .state.json of the real session 01a09ef5-1c6b-7928-870e-a5056ff360e1.
        return [
            {"ts": 1.0, "agent": "solo-developer", "evidence": "dispatch@Agent<-main"},
            {"ts": 2.0, "agent": "team-lead", "evidence": "dispatch@SendMessage<-solo-developer"},
            {"ts": 3.0, "agent": "solo-developer", "evidence": "inbox@report:solo-developer"},
            {"ts": 4.0, "agent": "solo-developer", "evidence": "inbox@dispatch:solo-developer"},
            {"ts": 5.0, "agent": "main", "evidence": "dispatch@SendMessage<-solo-developer"},
            {"ts": 6.0, "agent": "main", "evidence": "inbox@handoff:solo-developer->main"},
            {"ts": 7.0, "agent": "solo-developer", "evidence": "dispatch@SendMessage<-main"},
            {"ts": 8.0, "agent": "solo-developer", "evidence": "inbox@report:solo-developer"},
        ]

    def test_real_tc5_history_excludes_team_lead_and_report_echoes(self):
        state = {"01a09ef5": {"agent_history": self._real_tc5_agent_history()}}
        rows = bdd.build_dispatch(state)
        # team-lead (an alias of main) does not appear at all; solo-developer counts only the 3 pieces of evidence that
        # really represent a new dispatch (2 tool-triggered dispatch@ + 1 dispatch: independently confirmed by the inbox),
        # and the 2 report echoes (inbox@report:*) are not counted.
        self.assertEqual(rows, [{"agent": "solo-developer", "count": 3}])

    def test_inbox_dispatch_evidence_alone_is_still_counted(self):
        """The "who main dispatched to" independently confirmed by the inbox scan (inbox@dispatch:*) is the only kind of dispatch the native team
        infrastructure can sense but that was not intercepted through an Agent/Task tool call
        (for example team-lead delivering a task directly through the mailbox). It must be kept, and filtering out
        report/handoff echoes must not also throw away this kind of real dispatch signal."""
        state = {"s1": {"agent_history": [
            {"ts": 1.0, "agent": "architect", "evidence": "inbox@dispatch:architect"},
        ]}}
        rows = bdd.build_dispatch(state)
        self.assertEqual(rows, [{"agent": "architect", "count": 1}])

    def test_report_and_handoff_evidence_alone_are_not_dispatches(self):
        state = {"s1": {"agent_history": [
            {"ts": 1.0, "agent": "developer", "evidence": "inbox@report:developer"},
            {"ts": 2.0, "agent": "test-engineer", "evidence": "inbox@handoff:developer->test-engineer"},
        ]}}
        rows = bdd.build_dispatch(state)
        self.assertEqual(rows, [])

    def test_team_lead_is_excluded_even_without_report_noise(self):
        state = {"s1": {"agent_history": [
            {"ts": 1.0, "agent": "team-lead", "evidence": "dispatch@SendMessage<-main"},
        ]}}
        rows = bdd.build_dispatch(state)
        self.assertEqual(rows, [])


if __name__ == "__main__":
    unittest.main()
