# Design-mockup implementation

1. Collect the accessible design sources, the implementation scope, the target pages, and the acceptance viewports.
2. Analyze the page hierarchy, components, layout, responsive rules, fonts, colors, and assets before coding.
3. Prefer reusing the project's existing design system and components; keep the real copy, counts, and assets rather than substituting placeholder content.
4. Work in batches of "extract, spec, implement, numeric verification, visual verification", with at most 3 independently verifiable sections per batch.
5. After initializing with `--require-design-artifacts`, the DESIGN `prepare` generates `overview.md` and `components.md` from `templates/` automatically. Copy each `sections/*.md` from the `templates/design-context-section.md` blueprint and fill it in; write image/PDF visual evidence to `02-design/design-context/evidence/`. When done, run `scripts/validate_design_artifacts.py`.
6. When design data, assets, or visual tools are unavailable, state what is missing; do not invent hidden structure from screenshots.
