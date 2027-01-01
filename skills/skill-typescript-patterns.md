---
description: Design precise TypeScript types and module boundaries when changing application models, public APIs or complex state.
triggers: typescript types, type safety, discriminated union, generic types, typed api
---
# Model application contracts in TypeScript

For a design-only review with no source or framework API to inspect, give concise prose corrections. Avoid illustrative code fragments with undefined types, invented APIs or unverified syntax; provide implementation code when the task supplies enough context to make it valid.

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

## Make examples establish their claims

Do not replace any with an unchecked assertion such as externalValue as DomainType or getStatus() as Status. A cast does not validate data. Accept unknown, reject null/nonobjects before property access, and construct a typed result only from checked fields or a successful existing schema parser. Use the parser's actual API and narrow its success/error union.

A discriminated union models mutually exclusive states; a single if branch does not prove exhaustive handling. When claiming exhaustiveness, show all variants in a switch with a never check in the default branch, or use the project's established exhaustive matcher. For design reviews, state the correction precisely without adding speculative casts or incomplete examples.

Do not generalize one validation library's API to other libraries. Name only the existing parser and its inspected result contract; if the project is unspecified, describe validation and narrowing generically. Mark illustrative types as schematic rather than presenting ellipses as runnable TypeScript.
