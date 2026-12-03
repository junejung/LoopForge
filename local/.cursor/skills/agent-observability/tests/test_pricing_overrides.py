"""Custom model pricing overrides + the dashboard hint for unpriced models.

The override file is **hand-written, long-lived config**, and a load failure must degrade silently. Code of this "must never
raise on error" kind is the easiest to break quietly half a year later (for example someone drops the try/except in passing, turns the merge
into a whole-key override, or makes a degradation path start to print). This file pins down, one by one, the field-level merge, the four/five degradation
paths, the cache semantics, the definition of unpriced, the dashboard aggregation, and "never recompute historical costs".

Two isolation traps are easy to hit; this file handles both in setUp/tearDown:
1. `load_prices()` is `lru_cache`d, so without `clear_price_cache()` cases leak into each other;
2. `AOBS_PRICING_OVERRIDES_PATH` is a process-level environment variable, and if it is not restored it pollutes
   other test modules in the same process (especially the hook chain that really reads the default override file).

Reconciliation against real logs (the counts for hy4-preview-ioa / hy3-ioa) is not written into unit tests: logs keep growing,
and hardcoded numbers would become flaky cases. That part is recorded in the TASK-04 report as a manual smoke check.
"""
from __future__ import annotations

import contextlib
import io
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = ROOT / "scripts"
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

import build_dashboard_data as bdd  # type: ignore
from core import emitter  # type: ignore

OVERRIDES_ENV = "AOBS_PRICING_OVERRIDES_PATH"


class _OverridesTestCase(unittest.TestCase):
    """Handle the isolation of environment variables and the `load_prices()` cache in one place."""

    def setUp(self):
        self._env_backup = os.environ.get(OVERRIDES_ENV)
        os.environ.pop(OVERRIDES_ENV, None)
        emitter.clear_price_cache()
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp = Path(self._tmp.name)

    def tearDown(self):
        # Order matters: restore the env first, then clear the cache, and clean up the directory last, so the next case is not left
        # with an environment variable pointing at a deleted directory.
        if self._env_backup is None:
            os.environ.pop(OVERRIDES_ENV, None)
        else:
            os.environ[OVERRIDES_ENV] = self._env_backup
        emitter.clear_price_cache()
        self._tmp.cleanup()

    def use_overrides(self, payload, name: str = "overrides.json") -> Path:
        """Write the payload as the override file and point at it (JSON text is written verbatim, which makes it easy to build invalid input)."""
        path = self.tmp / name
        text = payload if isinstance(payload, str) else json.dumps(payload)
        path.write_text(text, encoding="utf-8")
        os.environ[OVERRIDES_ENV] = str(path)
        emitter.clear_price_cache()
        return path

    def pure_builtin(self) -> dict:
        """The single authoritative source of the "pure built-in table": do not copy the contents of pricing.json into assertions,
        otherwise a built-in table change would turn this red falsely; but the built-in table itself must be non-empty, or the
        "after degradation == pure built-in table" assertions below would degrade into comparing an empty table with an empty table."""
        builtin = emitter._load_builtin_prices()
        self.assertTrue(builtin, "the built-in price table must not be empty, otherwise the degradation assertions lose their meaning")
        self.assertIn("gpt-4o", builtin)
        return builtin


class OverridesPathResolutionTests(_OverridesTestCase):
    """AC4: the path can be overridden. The default location is deliberately **outside** the skills tree:
    `scripts/build-classic-hosts.py` syncs the whole `.codebuddy/skills` tree, so a file inside it would make
    every price change by the user cause a `--check` drift and be copied into the .claude/.cursor host bundles."""

    def test_env_var_wins_over_default(self):
        path = self.use_overrides({"zz-model": {"output": 1.0}})
        self.assertEqual(emitter.resolve_overrides_path(), path)

    def test_tilde_is_expanded(self):
        os.environ[OVERRIDES_ENV] = "~/aobs-overrides-test.json"
        emitter.clear_price_cache()
        self.assertEqual(emitter.resolve_overrides_path(), Path.home() / "aobs-overrides-test.json")

    def test_unset_falls_back_to_default_path(self):
        self.assertEqual(emitter.resolve_overrides_path(), emitter.DEFAULT_OVERRIDES_PATH)

    def test_blank_env_falls_back_to_default(self):
        # An empty string or pure whitespace is equivalent to "not set" and must not become a relative path pointing at the CWD.
        os.environ[OVERRIDES_ENV] = "   "
        emitter.clear_price_cache()
        self.assertEqual(emitter.resolve_overrides_path(), emitter.DEFAULT_OVERRIDES_PATH)

    def test_default_path_is_outside_the_skills_tree(self):
        default = emitter.DEFAULT_OVERRIDES_PATH
        self.assertIsNotNone(default)
        self.assertEqual(
            default,
            ROOT.parents[2] / ".codebuddy" / "agent-observability" / "pricing.overrides.json",
        )
        self.assertNotIn("skills", default.parts[-3:])
        self.assertFalse(str(default).startswith(str(ROOT)))


class MergePricesTests(unittest.TestCase):
    """AC2: field-level merge. A whole-key override was deliberately rejected: a missing field would count as 0,
    silently zeroing out the cost, and the risk outweighs the benefit."""

    def test_explicit_field_overrides_builtin_while_others_are_kept(self):
        merged = emitter.merge_prices(
            {"gpt-4o": {"input": 2.5, "output": 10.0, "cache_read": 1.25}},
            {"gpt-4o": {"output": 99.0}},
        )
        self.assertEqual(merged["gpt-4o"]["output"], 99.0)
        self.assertEqual(merged["gpt-4o"]["input"], 2.5)
        self.assertEqual(merged["gpt-4o"]["cache_read"], 1.25)

    def test_new_model_can_be_added(self):
        merged = emitter.merge_prices({"gpt-4o": {"output": 10.0}}, {"zz-new": {"output": 9.0}})
        self.assertEqual(merged["zz-new"], {"output": 9.0})

    def test_merge_does_not_mutate_its_arguments(self):
        base = {"gpt-4o": {"input": 2.5, "output": 10.0}}
        overrides = {"gpt-4o": {"output": 99.0}}
        merged = emitter.merge_prices(base, overrides)
        merged["gpt-4o"]["input"] = 0.0
        # The built-in table is module-level shared data (besides lru_cache, callers also hold references),
        # so if it were modified in place, one merge would pollute the whole hook chain.
        self.assertEqual(base["gpt-4o"], {"input": 2.5, "output": 10.0})
        self.assertEqual(overrides["gpt-4o"], {"output": 99.0})

    def test_empty_or_none_overrides_return_base_copy(self):
        base = {"gpt-4o": {"output": 10.0}}
        self.assertEqual(emitter.merge_prices(base, None), base)
        self.assertEqual(emitter.merge_prices(base, {}), base)

    def test_none_base_returns_overrides_only(self):
        self.assertEqual(emitter.merge_prices(None, {"zz-new": {"output": 1.0}}), {"zz-new": {"output": 1.0}})

    def test_non_dict_rows_are_ignored(self):
        merged = emitter.merge_prices({"gpt-4o": {"output": 10.0}}, {"zz-bad": 9.0, "zz-ok": {"output": 2.0}})
        self.assertNotIn("zz-bad", merged)
        self.assertEqual(merged["zz-ok"], {"output": 2.0})


class LoadPricesOverrideTests(_OverridesTestCase):
    """AC2 + AC3: loading and degradation."""

    def test_override_applies_field_level_and_adds_model(self):
        self.use_overrides({"zz-custom": {"input": 1.0, "output": 9.0}, "gpt-4o": {"output": 99.0}})
        prices = emitter.load_prices()
        self.assertEqual(prices["zz-custom"], {"input": 1.0, "output": 9.0})
        self.assertEqual(prices["gpt-4o"]["output"], 99.0)
        self.assertEqual(prices["gpt-4o"]["input"], self.pure_builtin()["gpt-4o"]["input"])

    def test_missing_file_degrades_to_builtin(self):
        os.environ[OVERRIDES_ENV] = str(self.tmp / "does-not-exist.json")
        emitter.clear_price_cache()
        self.assertEqual(emitter.load_prices(), self.pure_builtin())

    def test_invalid_json_degrades_to_builtin(self):
        self.use_overrides('{"gpt-4o": {"output": 99.0}')
        self.assertEqual(emitter.load_prices(), self.pure_builtin())

    def test_top_level_non_dict_degrades_to_builtin(self):
        self.use_overrides("[1, 2, 3]")
        self.assertEqual(emitter.load_prices(), self.pure_builtin())

    def test_non_numeric_field_is_skipped_but_siblings_apply(self):
        self.use_overrides({"gpt-4o": {"output": "abc", "input": 3.0}})
        prices = emitter.load_prices()
        # A mistake in one field must not discard the correct overrides of the other fields of the same model or of other models.
        self.assertEqual(prices["gpt-4o"]["input"], 3.0)
        self.assertEqual(prices["gpt-4o"]["output"], self.pure_builtin()["gpt-4o"]["output"])

    def test_model_with_only_bad_fields_is_dropped_and_stays_unpriced(self):
        """Unplanned decision (accepted in code review): a model whose fields are all bad is not stored.
        If it were stored as `{}`, it would neither yield a cost nor count as "unpriced", leaving an unexplainable
        hole on the dashboard; dropping it at least surfaces it in the "Model pricing" hint."""
        self.use_overrides({"zz-all-bad": {"output": "abc"}})
        prices = emitter.load_prices()
        self.assertNotIn("zz-all-bad", prices)
        self.assertTrue(emitter.is_unpriced("zz-all-bad"))

    def test_bool_is_not_treated_as_a_price(self):
        # bool is a subclass of int, and float(True) == 1.0 would silently become a "price of 1 USD".
        self.use_overrides({"gpt-4o": {"output": True}})
        prices = emitter.load_prices()
        self.assertEqual(prices["gpt-4o"]["output"], self.pure_builtin()["gpt-4o"]["output"])

    def test_every_degradation_path_is_silent(self):
        """The silence is deliberate: every hook run is a fresh process, and if a formatting problem made it print/raise,
        the whole hook chain would become unusable."""
        for payload in ('{"broken": ', "[1,2,3]", '{"gpt-4o": {"output": "abc"}}', '{"gpt-4o": 1}'):
            with self.subTest(payload=payload):
                self.use_overrides(payload)
                out, err = io.StringIO(), io.StringIO()
                with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
                    prices = emitter.load_prices()
                self.assertEqual(prices, self.pure_builtin())
                self.assertEqual(out.getvalue(), "")
                self.assertEqual(err.getvalue(), "")

    def test_load_prices_is_cached_until_cleared(self):
        path = self.use_overrides({"zz-cache-model": {"output": 1.0}})
        self.assertEqual(emitter.load_prices()["zz-cache-model"]["output"], 1.0)
        path.write_text(json.dumps({"zz-cache-model": {"output": 2.0}}), encoding="utf-8")
        # Cache not cleared: the old value is still returned within the same process (a hook is a short-lived process, so this behavior is acceptable).
        self.assertEqual(emitter.load_prices()["zz-cache-model"]["output"], 1.0)
        emitter.clear_price_cache()
        self.assertEqual(emitter.load_prices()["zz-cache-model"]["output"], 2.0)

    def test_clear_price_cache_picks_up_env_change(self):
        self.assertTrue(hasattr(emitter.load_prices, "cache_clear"))
        self.use_overrides({"zz-a": {"output": 1.0}})
        self.assertIn("zz-a", emitter.load_prices())
        self.use_overrides({"zz-b": {"output": 2.0}}, name="second.json")
        emitter.clear_price_cache()
        prices = emitter.load_prices()
        self.assertIn("zz-b", prices)
        self.assertNotIn("zz-a", prices)


class IsUnpricedTests(_OverridesTestCase):
    """D4: the only definition of unpriced is `lookup_price(...) is None`.
    `lookup_price` falls back to "longest substring" fuzzy matching, so `gpt-4o-2024-11-20` can be costed
    and must not appear in the "add a price" hint; if the definition drifts, users would add prices for models that already match."""

    def test_unknown_model_is_unpriced(self):
        self.assertTrue(emitter.is_unpriced("zz-totally-unknown"))

    def test_fuzzy_substring_match_is_not_unpriced(self):
        self.assertFalse(emitter.is_unpriced("gpt-4o-2024-11-20"))

    def test_missing_or_blank_model_is_unpriced(self):
        for model in (None, "", "   "):
            with self.subTest(model=model):
                self.assertTrue(emitter.is_unpriced(model))

    def test_override_makes_a_model_priced(self):
        self.assertTrue(emitter.is_unpriced("zz-then-priced"))
        self.use_overrides({"zz-then-priced": {"output": 9.0}})
        self.assertFalse(emitter.is_unpriced("zz-then-priced"))


class BuildUnpricedModelsTests(_OverridesTestCase):
    """AC5: the dashboard only **counts** and never goes back to recompute cost_usd (D3: overrides apply only to new events)."""

    def _usage(self, model, ts=1.0):
        return {"event": "usage", "sid": "s1", "ts": ts, "model": model, "tokens": {"input": 1, "output": 1}}

    def test_counts_only_unpriced_usage_events(self):
        events = [
            self._usage("zz-unpriced-a", 1.0),
            self._usage("zz-unpriced-a", 2.0),
            self._usage("zz-unpriced-b", 3.0),
            self._usage("gpt-4o-2024-11-20", 4.0),   # fuzzy match, not counted as unpriced
            {"event": "usage", "sid": "s1", "ts": 5.0, "tokens": {"input": 1}},  # model missing
            self._usage("   ", 6.0),                  # model blank
            {"event": "tool", "sid": "s1", "ts": 7.0, "tool": "Bash", "ms": 1},  # not a usage event
        ]
        rows = bdd.build_unpriced_models(events)
        self.assertEqual(rows, [
            {"name": "zz-unpriced-a", "usageEvents": 2},
            {"name": "zz-unpriced-b", "usageEvents": 1},
        ])

    def test_empty_input_returns_empty_list(self):
        self.assertEqual(bdd.build_unpriced_models([]), [])

    def test_sorted_by_event_count_desc_then_name(self):
        events = (
            [self._usage("zz-b", float(i)) for i in range(2)]
            + [self._usage("zz-a", 9.0)]
            + [self._usage("zz-c", float(i)) for i in range(2)]
        )
        rows = bdd.build_unpriced_models(events)
        # zz-b / zz-c with the same count must be ordered by name, otherwise two generated snapshots cannot be compared byte for byte.
        self.assertEqual([(r["name"], r["usageEvents"]) for r in rows],
                         [("zz-b", 2), ("zz-c", 2), ("zz-a", 1)])

    def test_pricing_a_model_removes_it_from_the_list(self):
        events = [self._usage("zz-unpriced-a", 1.0), self._usage("zz-unpriced-b", 2.0)]
        self.assertEqual(len(bdd.build_unpriced_models(events)), 2)
        self.use_overrides({"zz-unpriced-a": {"output": 9.0}})
        rows = bdd.build_unpriced_models(events)
        self.assertEqual(rows, [{"name": "zz-unpriced-b", "usageEvents": 1}])

    def test_emitter_import_failure_degrades_to_empty_list(self):
        """The target machine may lack an indirect dependency of emitter; only the "unpriced" item should degrade then,
        and the dashboard must still be generated."""
        with mock.patch.object(bdd, "em", None):
            self.assertEqual(bdd.build_unpriced_models([self._usage("zz-unpriced-a")]), [])


class MainSnapshotTests(_OverridesTestCase):
    """main() level: key names, empty list, no cost recomputation, and unchanged output when there is no override (AC1)."""

    def _events(self):
        return [
            {"event": "user_prompt_submit", "sid": "s1", "ts": 1.0, "turn_id": "t1", "agent": "main"},
            {"event": "usage", "sid": "s1", "ts": 2.0, "model": "gpt-4o-2024-11-20",
             "tokens": {"input": 100, "output": 10}, "cost_usd": 0.0035, "agent": "main"},
            {"event": "usage", "sid": "s1", "ts": 3.0, "model": "zz-unpriced-a",
             "tokens": {"input": 100, "output": 10}, "agent": "main"},
            {"event": "usage", "sid": "s1", "ts": 4.0, "model": "zz-unpriced-a",
             "tokens": {"input": 100, "output": 10}, "agent": "main"},
        ]

    def _run_main(self, root: Path, out_name: str) -> tuple[dict, str]:
        metrics = root / "metrics.ndjson"
        metrics.write_text("\n".join(json.dumps(e) for e in self._events()) + "\n", encoding="utf-8")
        state = root / ".state.json"
        state.write_text("{}", encoding="utf-8")
        out = root / out_name
        old_argv = sys.argv
        sys.argv = ["build_dashboard_data.py", "--project-root", str(root),
                    "--out", str(out), "--metrics-path", str(metrics), "--state-path", str(state)]
        buf = io.StringIO()
        try:
            with contextlib.redirect_stdout(buf):
                rc = bdd.main()
        finally:
            sys.argv = old_argv
        self.assertEqual(rc, 0)
        self.assertIn("wrote ", buf.getvalue())
        return json.loads(out.read_text("utf-8")), buf.getvalue()

    def test_snapshot_exposes_unpriced_models_right_after_model_costs(self):
        with tempfile.TemporaryDirectory() as td:
            data, _ = self._run_main(Path(td), "out.json")
            keys = list(data.keys())
            self.assertEqual(keys[keys.index("modelCosts") + 1], "unpricedModels")
            self.assertEqual(data["unpricedModels"], [{"name": "zz-unpriced-a", "usageEvents": 2}])
            self.assertEqual([m["name"] for m in data["modelCosts"]], ["gpt-4o-2024-11-20"])

    def test_no_unpriced_models_yields_empty_list_not_null(self):
        with tempfile.TemporaryDirectory() as td:
            self.use_overrides({"zz-unpriced-a": {"output": 9.0}})
            data, _ = self._run_main(Path(td), "out.json")
            self.assertEqual(data["unpricedModels"], [])

    def test_override_never_recomputes_already_written_costs(self):
        """Regression guard for D3: after adding a price for an unpriced model, only unpricedModels may change,
        and modelCosts / daily / sessions must stay byte-for-byte identical (historical costs are not retroactive)."""
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            before, _ = self._run_main(root, "before.json")
            self.use_overrides({"zz-unpriced-a": {"output": 9.0}})
            after, _ = self._run_main(root, "after.json")
            before.pop("generated_at")
            after.pop("generated_at")
            self.assertEqual(before["unpricedModels"], [{"name": "zz-unpriced-a", "usageEvents": 2}])
            self.assertEqual(after["unpricedModels"], [])
            before.pop("unpricedModels")
            after.pop("unpricedModels")
            self.assertEqual(before, after)

    def test_broken_override_file_keeps_cli_at_exit_zero_and_silent(self):
        """CLI-level guard for AC3: when the override file is broken the dashboard data is still generated (exit 0, empty stderr),
        instead of breaking the whole build chain."""
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            self.use_overrides('{"gpt-4o": {"output": 99.0}')  # deliberately truncated invalid JSON
            err = io.StringIO()
            with contextlib.redirect_stderr(err):
                data, _ = self._run_main(root, "out.json")
            self.assertEqual(err.getvalue(), "")
            self.assertEqual(data["unpricedModels"], [{"name": "zz-unpriced-a", "usageEvents": 2}])

    def test_no_override_file_matches_nonexistent_override_path(self):
        """Core regression for AC1: without an override file the price table is the pure built-in table,
        and the output is identical to "pointing at a nonexistent path" (generated_at ignored)."""
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            unset, _ = self._run_main(root, "unset.json")
            os.environ[OVERRIDES_ENV] = str(root / "nope.json")
            emitter.clear_price_cache()
            missing, _ = self._run_main(root, "missing.json")
            unset.pop("generated_at")
            missing.pop("generated_at")
            self.assertEqual(unset, missing)
            self.assertEqual(unset["unpricedModels"], [{"name": "zz-unpriced-a", "usageEvents": 2}])


if __name__ == "__main__":
    unittest.main()
