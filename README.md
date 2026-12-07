# Skew Programming Language

Visit https://evanw.github.io/skew-lang.org/ for more information and a live demo of the compiler.

Use `--obfuscate` to enable all obfuscation passes, or select individual passes:

- `--shuffle-argument-order`: shuffle internal function parameters and update callers; arrow signatures stay fixed.
- `--scramble-object-layout`: split internal fields into typed storage objects with short alphabetic property names reused across unrelated classes.
- `--encode-integers`: store internal integer fields in an encoded representation and rewrite reads and writes.
- `--obfuscate-virtual-methods`: add dummy arguments and encode integer returns consistently across internal override/interface families.

An explicit individual `=false` overrides `--obfuscate`, independent of argument order. Imported/exported interfaces remain stable. Obfuscation uses fresh randomness and is independent of `--release`.

The JavaScript API exposes `obfuscate`, `shuffleArgumentOrder`, `scrambleObjectLayout`, `encodeIntegers`, and `obfuscateVirtualMethods` boolean options. Explicit individual `false` values override `obfuscate: true`.
