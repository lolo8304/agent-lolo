---
description: Design precise TypeScript types and module boundaries when changing application models, public APIs or complex state.
triggers: typescript types, type safety, discriminated union, generic types, typed api
---
# Model application contracts in TypeScript

Use the existing TypeScript configuration, runtime module rules and public API conventions. Complement the implementation and testable-design skills; do not rewrite project configuration merely to enforce stylistic preferences.

- Use unknown for untrusted values and narrow them with validation before accessing properties. Avoid any, unchecked casts and non-null assertions that conceal a missing invariant.
- Represent meaningful states with discriminated unions and handle variants exhaustively. Distinguish absent, null and empty values according to the domain rather than using truthiness checks for all three.
- Infer local values when clear; specify useful contracts at module and external boundaries. Prefer small domain types over broad records or deeply nested utility-type expressions.
- Use generics only when they preserve a real relationship between inputs and outputs. Prefer a concrete type over a generic with one actual use and no meaningful constraint.
- Keep serializable transport models separate from runtime objects such as Date, Map and class instances. Validate and convert at the boundary. Do not assume a typed fetch call validates JSON.
- Use readonly collections and properties where consumers should not mutate shared values. Remember that compile-time readonly does not freeze runtime objects.
- Preserve import extensions and type-only imports required by the project's module setup. Avoid adding runtime syntax unsupported by the configured execution mode.
- Reuse a domain contract when its meaning is shared; do not couple unrelated features merely because their shapes currently match. Keep exported APIs narrow and avoid exposing internal implementation types unnecessarily.

Run the existing type checker and affected behavioral tests. A successful cast or a passing type check does not establish runtime correctness; verify invalid external data and important state transitions when they are part of the change.
