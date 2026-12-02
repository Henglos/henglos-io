---
"@henglosio/workflow": minor
"@henglosio/workflow-ui": patch
---

An action's values are derived on read — `getActionOutputSchema`: its outputSchema, one per row of its `dynamicOutputSchema` list (HTTP's Pick: a row's name, or one from its path — `sourceName`), and `error` on every action with a Fallback. Binding, the inspector and decoding a response read it.
