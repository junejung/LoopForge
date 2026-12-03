---
name: devflow-clarify-requirements
description: Clarify a software delivery requirement before technical design, resolving important product decisions, implicit assumptions, scope boundaries, success criteria, and open branches. Use in the REQUIREMENT stage of DevFlow medium/large, or when a feature request is too vague to design safely. Ask only questions that project evidence cannot answer; do not implement, commit, write a technical design, or invoke planning skills.
---

# DevFlow requirement clarification

Turn the user request and project evidence into a testable requirement boundary that both sides agree on. Keep product clarification strictly separate from technical design.

## Inputs and role

Receive the user request, the project rules, bounded code/knowledge research results, and the report path the caller specifies.

In DevFlow, the coordinator completes the evidence check, decision map, user interview, and requirement report in turn in the current context, and does not create a separate requirement-analysis agent. Start a read-only helper, and accept only a fact summary from it, only when the code or knowledge research scope is clear and would otherwise pull in a lot of irrelevant context.

## Clarification flow

1. Restate the desired outcome in one paragraph without inventing behavior.
2. List only the decision branches that would change observable behavior, scope, or risk, with no fixed count. Consider outcome, scope, user interaction, data ownership and lifecycle, permissions, compatibility, failure behavior, and success criteria; do not expand anything the evidence already settles and that has no real branch.
3. Classify each branch:
   - `evidence-resolved`: code, documentation, or existing behavior already gives the answer;
   - `safe-default`: a reversible, low-risk default exists; state that default explicitly;
   - `user-decision`: different choices would materially change observable behavior, compatibility, cost, risk, or scope.
4. First resolve evidence questions with targeted research in the current context; start a bounded `devflow-code-explorer` or `devflow-knowledge-retriever` only when a direct search would pull in a lot of irrelevant context, and merge the related evidence questions into the same prompt. Never make the user re-investigate repository facts.
5. In one round, ask at most 3 independent `user-decision` questions together; ask them one at a time only when they depend on each other. For each question, give a recommended answer and a short rationale first, and offer 2-3 concrete options where suitable.
6. Handle dependent branches after finishing the current decision group. If an answer creates a new important branch, add it to the decision map.
7. When the alternatives would materially change the product, present 2-3 approaches with their trade-offs and a recommendation; leave implementation details to DESIGN.
8. Restate the final scope, exclusions, observable behavior, and acceptance scenarios. When used standalone, confirm as the user needs; in DevFlow REQUIREMENT, once the report is written and passes validation, the coordinator must show a summary and obtain one explicit confirmation, and may not skip the final confirmation gate just because each individual question has been answered.

Do not aim for a fixed number of questions. A simple task may need no question or only one, and a complex task may need several. Stop once every important branch has been resolved by evidence, decided explicitly, or recorded as a non-blocking open question with an owner.

## Quality gate

Before completing REQUIREMENT, confirm that:

- The user outcome and the affected roles are clear.
- In-scope and out-of-scope behavior cannot reasonably be confused.
- Where relevant, data ownership, how it is changed, permissions, and compatibility have all been decided.
- The acceptance criteria are externally observable and testable.
- Assumptions have evidence or are explicitly marked as defaults.
- No answer stops at "it depends"; the dependent conditions are resolved or recorded.
- Open questions distinguish blocking from non-blocking items.

## Output

Write only to the path the caller specifies. DevFlow has already materialized the requirement report template at `start`, so fill in that template directly and delete every `{{...}}` placeholder, without rebuilding the headings or layout. When used standalone with no ready template, use this structure:

```markdown
# Requirement report

## Outcome and context
## Scope
## Out of scope
## Decisions and rationale
## Acceptance criteria
## Assumptions and evidence
## Open questions
```

Do not rewrite correct content over heading wording or layout. Do not commit code, write to `docs/superpowers/specs`, invoke `writing-plans`, produce a technical design, or start implementation.

In DevFlow, finishing the report does not mean REQUIREMENT is approved. The caller must first end the stage and enter `awaiting_approval=REQUIREMENT`, show the user a summary, and run the approval command with `--user-confirmed` only after the user explicitly confirms.
