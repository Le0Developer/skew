# Skew Programming Language

Visit https://evanw.github.io/skew-lang.org/ for more information and a live demo of the compiler.

Use `--obfuscate` to enable all obfuscation passes, or select individual passes:

- `--encode-enum-values`: permute internal enum values within 0–255 (a larger power-of-two range for enums with more than 256 cases), translating ordinal casts, comparisons, and indexing; enums exposed through public or dynamic boundaries retain their values.
- `--split-objects`: distribute internal fields among two to four eager storage records, preserving object identity and aliases.
- `--encode-booleans`: store internal booleans as randomized integer pairs, with inline reads and writes.
- `--obfuscate-return-values`: return eligible internal results among distinct decoys drawn from local values, modified integers, and private counters, and rewrite callers; JavaScript/TypeScript decoy slots may mix types; occasionally update counters using available integer locals, with at most one update site per function; escaped functions and public signatures retain their conventions. This adds an array allocation per transformed return.
- `--shuffle-enum-order`: shuffle internal enum declarations while preserving numeric values; flags and imported/exported enums stay fixed.
- `--shuffle-argument-order`: shuffle internal function parameters and update callers; arrow signatures stay fixed.
- `--scramble-object-layout`: split internal fields into eagerly initialized objects or arrays, with short reused properties and numeric indexes.
- `--encode-integers`: encode internal integer fields using inline operations and 8-bit XOR keys (1–255).
- `--obfuscate-virtual-methods`: add dummy arguments and inline integer-return encoding consistently across internal override/interface families.

An explicit individual `=false` overrides `--obfuscate`, independent of argument order. Imported/exported interfaces remain stable. Obfuscation uses fresh randomness and is independent of `--release`.

The JavaScript API exposes `obfuscate`, `shuffleEnumOrder`, `shuffleArgumentOrder`, `scrambleObjectLayout`, `encodeIntegers`, `obfuscateVirtualMethods`, `encodeEnumValues`, `splitObjects`, `encodeBooleans`, and `obfuscateReturnValues` boolean options. Explicit individual `false` values override `obfuscate: true`.

Imported JavaScript classes whose constructors require native construction can use
`@jsclass`:

```skew
@import
@jsclass
class HTMLElement {
  def new
}

@export
class Widget : HTMLElement {
  def new { super }
  def connectedCallback { dynamic.console.log("connected") }
}
```

The JavaScript backend emits native `class extends` constructors and `super(...)`
for all descendants of a `@jsclass` class, including indirect descendants. These
programs require ES2015 class support. Ordinary classes keep their ES5 output;
`@import` alone does not enable native construction. `@jsclass` is valid only on
imported classes and can use the existing conditional annotation syntax. Mark
browser lifecycle methods with `@export` (or export the class) to preserve their
external names; internal members retain normal release-mode optimizations and
mangling. Register the exported constructor with `customElements.define` from
JavaScript as usual. The annotation controls JavaScript emission only.

Run `npm test` for compiler and native `EventTarget` runtime regressions. Build
real-browser custom-element tests with `node tests/native/build-browser.js`
and open `out/native/debug.html` and `out/native/release.html` in a browser.
Both pages report success after registering, connecting, and disconnecting an
`HTMLElement` subclass.
