<!-- devflow-template: execution-plan@1.1 -->
# Execution plan

> Keep the plan compact. Record only the goal, tasks, validation, and risks needed to execute; write actual changes and deviations in the change report instead of maintaining a progress log here.

## Goal and definition of done

{{Describe what capability the user ends up with and how to observe that it works}}

## Context and scope

{{Describe the current implementation, key modules, repo-relative paths, constraints, and non-goals}}

## Tasks

<!-- Use the Markdown task blocks below. Do not convert them to YAML/JSON, parallel_tasks, or free-form tables. -->

### Task T1: {{action-oriented task name}}

- Status: `pending`
- Dependencies: {{none, or task IDs}}
- Target files: `{{repo-relative path}}`
- Actions: {{where to change, the behavior, and any required interfaces}}
- Evidence of completion: {{what can be observed once this task is done}}

<!-- Copy the full task block as needed. Each heading must start with "### Task"; every block must keep "Status" and "Target files". -->

## Validation and acceptance

Existing test capabilities: {{list the test levels, configuration/directories, and commands the repository already has; state explicitly whether integration, contract, or E2E tests already exist}}

Coverage mapping: {{map each acceptance criterion and high-risk behavior to a suitable existing test level; if E2E already exists and this change touches its user journeys, plan to add or update E2E tests}}

Run in `{{working directory}}`:

```bash
{{project-native validation command}}
```

<!-- A bash block may use # comments; it must contain at least one real runnable command. -->

Expected observation: {{specific output, behavior, response, or pass condition}}

## Risks, recovery, and rollback

{{Describe high-risk steps, retryability, failure recovery, and how to roll back}}
