---
name: tech-design
description: General-purpose technical design writing skill. Automatically generates a complete technical design Markdown document from a requirement input (a requirement analysis report or a verbal description). Use when the user says things like "help me write a technical design", "produce a technical design document", "write a design doc", or "come up with a design for this requirement".
---

# Technical Design Writing Skill

## Workflow

### Step 1: Parse the requirement input

Handle the input according to its type:

- **Requirement analysis report**: read the report file and extract the requirement background, features, and constraints
- **Verbal description**: take the user's description as given. If it is not enough to support a design, ask for the following key information:
  - What is the core functionality?
  - Which systems/modules are involved?
  - Are there special performance or security requirements?
  - What is the expected data volume?

### Step 2: Load the design template

Read the general technical design template: [references/general.md](references/general.md)

### Step 3: Write the technical design

Generate the design following the template structure, keeping in mind:

- Draw architecture diagrams, flowcharts, and sequence diagrams in Mermaid syntax
- Delete sections that do not apply (such as rollout strategy or third-party dependencies) instead of filling them in
- If a section lacks enough information, mark it "TBD" and state what information is needed
- Estimates in the design (performance metrics, data volumes, etc.) must cite a source or the assumption behind them

### Step 4: Save the document

Save the generated technical design as a Markdown file:

- If the user specified an output path, save to that path
- If the user did not specify a path, ask where to save it
- Suggested file name: `tech-design-[requirement-name].md`

## Notes

- The design should be specific and actionable; avoid vague descriptions
- For key technical decisions, explain why this option was chosen and why the others were not
- For complex designs, prefer diagrams and use text to support them
