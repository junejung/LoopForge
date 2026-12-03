# Frontend flow

1. Identify the framework, package manager, design system, and real scripts from the manifests and lockfiles, treating the project's existing conventions as authoritative.
2. Cover loading, empty-data, error, disabled, permission, and async-race states; for interactive components, check keyboard operation, focus, semantics, and necessary accessible names.
3. For responsive changes, state the key breakpoints, overflow, long text, and touch behavior; for design-mockup tasks, also verify the visual evidence per [design-implementation.md](design-implementation.md).
4. Choose tests by the project's existing capabilities and the risk: component/DOM, routing, or data integration; when the project already has E2E and the change affects its key user journeys, add to it as well, and when no E2E is configured do not force it in. Reuse the project's existing type-check, lint, test, and build commands.

The generic flow, batching, Git protection, and reporting rules come from the core and stage rules, and this profile does not inject them again.
