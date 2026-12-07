# Skew Programming Language

Visit https://evanw.github.io/skew-lang.org/ for more information and a live demo of the compiler.

Use `--obfuscate` to enable all obfuscation passes, or select individual passes:

- `--shuffle-argument-order`: shuffle internal function parameters and update callers; arrow signatures stay fixed.
- `--scramble-object-layout`: split internal fields into typed storage objects with short alphabetic property names reused across unrelated classes.
- `--encode-integers`: store internal integer fields in an encoded representation and rewrite reads and writes.
- `--obfuscate-virtual-methods`: add dummy arguments and encode integer returns consistently across internal override/interface families.

An explicit individual `=false` overrides `--obfuscate`, independent of argument order. Imported/exported interfaces remain stable. Obfuscation uses fresh randomness and is independent of `--release`.

The JavaScript API exposes `obfuscate`, `shuffleArgumentOrder`, `scrambleObjectLayout`, `encodeIntegers`, and `obfuscateVirtualMethods` boolean options. Explicit individual `false` values override `obfuscate: true`.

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
