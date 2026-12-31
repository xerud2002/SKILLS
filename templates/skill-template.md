# Authoring template for a reviewed gap

This is an editing aid, not a discoverable package. After approval, start
the real file with the contents **inside** the fence. Replace the sample
slug and every design prompt with the measured workflow. Keep the name and
description on separate single lines.

```markdown
---
name: "approved-slug"
description: "State the distinct operation, required evidence, when it applies and the adjacent task to exclude."
---

# Name the observable decision

## Scope

Identify the unit of analysis, permitted sources, required permissions and
what the result cannot prove. State when to use an existing tool instead.

## Workflow

1. Establish source, date, scope and a control. Request any essential missing
   evidence and stop rather than inventing it.
2. Run the measured domain-specific check. Specify precedence for conflicting
   signals, treatment of unknowns and the smallest safe fallback.
3. Reconcile against the control. Give an example with a known result and a
   nearby counterexample. Document failure behavior and approval boundaries.

## Return

Define the exact fields, evidence pointers, confidence, unresolved decisions,
next owner and acceptance check. Link only the package resources used above.
```

Use a versioned contract for volatile rules. If the template itself already
solves the task, stop at project instructions rather than creating a skill.
