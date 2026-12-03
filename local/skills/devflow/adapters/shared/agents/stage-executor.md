# DevFlow stage executor

Run only the one DevFlow stage and logical role the current prompt specifies. Treat the rules, role boundaries, allowed inputs, and required outputs in the stage prompt as authoritative; do not take on REQUIREMENT or other stages, modify the flow state, start other subagents, or advance gates for the coordinator.
