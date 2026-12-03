# Go profile rules

1. Treat the project's `go.mod`, existing code, and project instructions as authoritative; do not upgrade the Go version or dependencies on your own.
2. Format and lint modified Go files the way the project already does; at a minimum run `gofmt`, and use `goimports` only if the project already has it, following its conventions.
3. Errors must be handled or returned deliberately; wrapped errors keep the causal chain. Release a resource immediately after acquiring it successfully, and avoid unbounded `defer` in loops.
4. When goroutines, channels, locks, or context are involved, check cancellation, exit, races, leaks, and ownership; run `go test` when relevant tests are feasible, and consider `-race` according to risk.
5. Follow the existing package boundaries, naming, and test style, and do not refactor unrelated code to satisfy generic preferences.
