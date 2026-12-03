---
name: knowledge-distillation
description: General-purpose knowledge distillation. Provides a standard methodology for extracting reusable experience, lessons, and patterns from project delivery, covering information gathering, concise distillation, and structured output. Not tied to any specific workflow or storage. Use when the user says things like "help me distill knowledge", "summarize the lessons from this requirement", "record the pitfalls", "capture this round's technical decisions", or "do a retrospective".
---

# General Knowledge Distillation

A standard methodology for systematically extracting reusable experience, lessons, and patterns from project or requirement delivery. This skill is about **the distillation method itself**; it is not tied to any specific storage location, project management tool, or workflow.

---

## When to use

- After a requirement or project is delivered, to extract reusable knowledge
- After a technical spike, to record key decisions and pitfalls
- After a code refactor, to capture reusable refactoring patterns
- During periodic reviews, to organize the team's knowledge assets

---

## Core flow

### Step 1: Gather information

Review the artifacts and records from each stage of delivery and pull out what is worth keeping:

| Source | What to look for |
|---------|---------|
| Requirement analysis artifacts | Key decisions in understanding the requirement, ambiguities that were clarified, boundary conditions identified |
| Technical design artifacts | Rationale for architecture decisions, why options were traded off, technology selection considerations |
| Code implementation artifacts | Pitfalls hit during implementation, key refactoring patterns, clever solutions |
| Test artifacts | Defect patterns found, error-prone scenarios, how effective the test methods were |
| Review records | Reasons for rejections, the revisions made, key questions raised in review |
| Communication records | Key context supplied by users or stakeholders |

### Step 2: Filter and distill

Filter and refine the raw material. Every knowledge item must meet these criteria:

| Criterion | Requirement | Counter-example |
|------|------|------|
| **Reusable** | Useful as a reference for similar future scenarios | "This requirement's deadline is X" |
| **Specific** | Includes concrete context such as module names, function names, and technical terms | "There is a pitfall in some module" |
| **Conclusion-oriented** | States the conclusion and the practice directly, not the discussion that led to it | "After 3 rounds of discussion we finally decided..." |
| **Concise** | 1-3 sentences each, straight to the point | Large copy-pasted chunks of the original artifacts |

### Step 3: Categorize

Organize the distilled items by category:

| Category | Scope | Example |
|------|---------|------|
| **Business knowledge** | Business rules, module responsibilities, data flow | "Column Y of table X is written by an external program and is outside this system's control" |
| **Technical decisions** | Architecture choices, trade-offs, and their rationale | "Chose the sequence-table approach over Redis because an atomic operation inside a transaction is required" |
| **Refactoring patterns** | Reusable code refactoring idioms | "Generic function design: accept table_name/id_column parameters to support multiple business types" |
| **Pitfalls** | Error-prone spots, traps, caveats | "Do not use UTF-8 special characters in GBK-encoded files, or compilation fails" |
| **Process improvements** | Suggestions for improving the workflow | "The review criteria should add an X check; its absence caused rework this time" |

### Step 4: Structured output

Write the distilled result in the template below to the file path the user specifies. If the user did not specify a path, ask where to save it.

---

## Knowledge distillation output template

```markdown
## {requirement/project ID} - {title} ({date})

### Business knowledge
- {business rules, module responsibilities, data flow, etc. distilled from requirement analysis}

### Technical decisions
- {architecture choice rationale, trade-offs, why A over B}

### Refactoring patterns
- {reusable patterns/idioms summarized from code refactoring}

### Pitfalls
- {pitfalls, error-prone spots, and caveats found during implementation/testing}

### Process improvements
- {improvement points found while running this process}
```

> Omit any category that has nothing worth recording.
> If the delivery as a whole produced no new knowledge (e.g. a simple configuration change), write a brief note saying so.

---

## Write rules

1. **Append, never overwrite**: each distillation appends a new section; never modify or delete existing entries
2. **Idempotent and safe**: when distilling the same requirement/project more than once, check whether a matching section already exists to avoid duplicates
3. **Versioned**: keep the distilled output under version control so it stays traceable

---

## Knowledge quality self-check

After distilling, check the following:

- [ ] Does every item meet the four criteria: reusable, specific, conclusion-oriented, concise?
- [ ] Were any important decision rationales or pitfalls missed?
- [ ] Are the items categorized correctly?
- [ ] Is there enough context for someone unfamiliar with this requirement to understand each item?
- [ ] Is any item a large copy-paste of the original artifacts? (It should be distilled into a concise conclusion.)

---

## Key principles

1. **Quality over quantity**: record only knowledge with real reuse value; never pad
2. **Be specific**: include concrete technical terms, module names, and function names so the knowledge is actionable
3. **Conclusion first**: give the conclusion and best practice directly, not a lengthy discussion
4. **Accumulate continuously**: append after every delivery to build up the team's knowledge assets gradually
5. **Searchable**: use clear headings and categories to make later search and citation easy
