# General Technical Design Template

## Design structure

```markdown
## 1. Background and Goals

### 1.1 Background
[Describe the business background, the current problems or pain points, and why this design is needed]

### 1.2 Goals

**Core goals**:
- [Goal 1]
- [Goal 2]

**Non-goals (Out of Scope)**:
- [State explicitly what this design does not address, to prevent scope creep]

### 1.3 Glossary

| Term | Meaning |
|------|------|
| XXX | ... |

---

## 2. Current State Analysis

### 2.1 Existing design/flow
[Describe the current implementation or business flow; a flowchart can help]

\`\`\`mermaid
flowchart LR
    A[Current state] --> B[...]
\`\`\`

### 2.2 Existing problems

| Problem | Impact | Priority |
|------|------|--------|
| Problem 1 | Impact description | High/Medium/Low |

---

## 3. Solution Design

### 3.1 Overview
[Describe the overall approach in 2-3 sentences]

### 3.2 Options comparison (optional)

| Option | Pros | Cons | Decision |
|------|------|------|------|
| Option A (recommended) | ... | ... | ✅ Adopted |
| Option B | ... | ... | ❌ Rejected |

**Why Option A**: [State the basis for the decision]

### 3.3 Detailed design

#### 3.3.1 Overall flow

\`\`\`mermaid
flowchart TD
    A[Start] --> B[Step 1]
    B --> C{Condition}
    C -->|Yes| D[Handle A]
    C -->|No| E[Handle B]
    D --> F[End]
    E --> F
\`\`\`

#### 3.3.2 Core logic
[Describe the key business logic, algorithms, or rules; use pseudocode or examples where helpful]

#### 3.3.3 Data structures/models (if applicable)
[Describe the key data structures or model design]

#### 3.3.4 Key interfaces/protocols (if applicable)
[Describe the key interface definitions or communication protocols]

#### 3.3.5 Third-party dependencies (if applicable)

| Dependency | Purpose | Integration method |
|--------|------|---------|
| System/Service A | Purpose description | API/SDK/message queue |

---

## 4. Impact Analysis

### 4.1 Affected modules/systems

| Module/System | Change type | Description |
|---------|---------|---------|
| Module A | Add/Modify/Delete | Specific change |

### 4.2 Compatibility

| Dimension | Conclusion | Notes |
|---------|------|------|
| Backward compatibility | Compatible/Incompatible | Notes |
| Data compatibility | Compatible/Migration required | Notes |

---

## 5. Risks and Mitigations

| Risk | Likelihood | Impact | Mitigation |
|------|------|------|---------|
| Risk 1 | High/Medium/Low | High/Medium/Low | Specific measures |

---

## 6. Test Plan

| Test type | Scope | Pass criteria |
|---------|---------|---------|
| Functional | Core functionality verification | All cases pass |
| Boundary | Abnormal input/boundary values | No unexpected crashes |
| Performance (if needed) | Load-test scenarios | Meets performance targets |

---

## 7. Rollout Plan

### 7.1 Rollout steps

1. [Step 1]
2. [Step 2]
3. [Step 3: verify]

### 7.2 Rollback plan
[Describe how to roll back quickly if the rollout goes wrong]

### 7.3 Phased rollout strategy (if needed)
[Describe the phased release strategy: by percentage / user group / region, etc.]

---

## 8. Schedule

| Phase | Content | Duration | Owner |
|------|------|------|--------|
| Design review | Confirm the design | X days | TBD |
| Development | Implement features | X days | TBD |
| Testing | Functional/performance testing | X days | TBD |
| Release | Phased/full rollout | X days | TBD |
| **Total** | | **X days** | |

---

## 9. Open Issues

| Issue | Status | Owner | Due date |
|------|------|--------|---------|
| Issue 1 | To discuss/Decided | TBD | - |
```

## Writing tips

- **Conclusion first**: put each section's core conclusion up front and the details after
- **Use diagrams**: prefer Mermaid diagrams for complex flows, with text in support
- **Quantify**: express goals, risks, and impacts in numbers where possible; avoid vague wording
- **Make decisions explicit**: after comparing options, always state why one was chosen and record the basis for the decision
- **Out of Scope**: state clearly what falls outside this design to prevent scope creep
- **Open issues**: record unresolved items explicitly so none are dropped
- **Trim as needed**: delete sections that do not apply (such as third-party dependencies or phased rollout) instead of forcing them in
