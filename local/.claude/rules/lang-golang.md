---
description: "Golang coding standard (language level). Loaded by developer/test-engineer as needed, only when the main language of the repository being changed is Go."
alwaysApply: false
enabled: true
---

# Golang coding standard

> Load only when the main language of the repository being changed is Go (`go.mod` / `.go` files dominate). Where nothing is specified, follow the Google Golang code standard.
> `project_config.coding_standards` takes precedence over this standard.

## Requirement levels
- **Must**: a violation is an error | **Recommended**: exceptions allowed in special cases | **Optional**: decide case by case

## Code style

### [Must] Formatting
Use `gofmt` + `goimports`.

### [Recommended] Line wrapping
Keep lines ≤ 120 columns. Exceptions: long strings/signatures/imports/generated code/struct tags.

### [Recommended] Size limits
Files ≤ 800 lines, functions ≤ 80 lines; test files ≤ 1600 lines, test functions ≤ 160 lines.

### [Must] Imports
Follow the goimports rules, use full paths, three groups (standard library / internal / third-party), sorted alphabetically.

## Error handling

### [Must] Error
- Must be handled or explicitly ignored, and error is the last return value
- Keep the error flow separate, using `errors.New` / `fmt.Errorf("%w")`

### [Must] Panic
- Do not use panic for ordinary error handling; it may be used for invariant assertions
- An exported method that must panic should be named `MustXXX`

### [Must] Recover
- Must be used inside defer; do not abuse it to catch every exception

## Comments

### [Must] General
- Exported names must have doc comments; delete commented-out code before review

### [Must] Package/struct/method/variable/constant/type comments
- Format: `// Name description`

## Naming

### [Recommended] Package names
Short lowercase words, matching the directory, with no underscores or mixed case.

### [Must] File/struct/variable/constant/function naming
- Files: lowercase with underscores | Others: camel case, with the first letter set by export visibility
- Proper nouns: `apiClient` / `APIClient` / `repoID`
- Create a type before enum constants

## Control structures
- [Must] When ranging and only the key is needed, drop the value; when only the value is needed, use `_` for the first item
- [Must] A switch needs a default
- [Recommended] Return early
- [Must] goto is forbidden

## Functions
- [Recommended] ≤ 5 parameters/return values, pass by value where possible
- [Must] Put defer right after acquiring the resource, defer only after the error check, and never defer in a loop
- [Must] Nesting ≤ 4 levels
- [Must] Replace magic numbers with constants

## Unit tests
- File `example_test.go`, functions `TestXxx` / `Test_Foo` / `TestBar_Foo`
- The line limits for test files/functions are 2x the normal ones

## Dependency management
- [Must] Use go modules for Go 1.11+
- [Recommended] `go.sum` must be committed

## Application services
- [Recommended] Have a README.md
- [Must] Have API tests, and unit tests for important exported functions
