# Skew Programming Language

Visit https://evanw.github.io/skew-lang.org/ for more information and a live demo of the compiler.

[Compile-time functions and macros](https://evanw.github.io/skew-lang.org/#macros) let you run Skew or JavaScript
build functions and generate expressions. Projects can supply their own file
loaders through the plugin or JavaScript API.

With `--allow-comptime`, Skew build functions can share a global or namespaced
`@comptime` variable. Each compilation starts with fresh state. For example,
this stylesheet includes registrations from every input file, even when the
compiler encounters `style.gen` first.

```skew
@comptime
var rules StringMap<string> = {}

@comptime
def add(s Style, name string, rule string) Style {
  rules[name] = rule
  var prefix = s as string
  var result = prefix == "" ? name : prefix + " " + name
  return result as Style
}

type Style = string

type Style {
  @comptime
  def grid Style { return add(self, "grid", "display:grid") }

  @comptime
  def gridCols(n int) Style {
    return add(self, "cols-" + n.toString,
      "grid-template-columns:repeat(" + n.toString + ",1fr)")
  }

  @comptime(1)
  def gen string {
    var css = ""
    for key in rules.keys { css += "." + key + "{" + rules[key] + "}" }
    return css
  }
}

const style = "" as Style
const css = style.gen
const classes = style.grid.gridCols(4)
const cls = classes as string  # "grid cols-4"
```

Non-generic types wrapping `string`, `int`, `double`, or `bool` can declare
`@comptime` and `@macro` methods. The receiver and arguments must be compile-time
constants. Skew resolves overloads before expansion and preserves the declared
wrapper type on each result, so getters and methods can be chained. Ordinary
class instances cannot be passed to build functions.

Declare the base once with `type Style = string` or `type Style : string { ... }`.
You can add methods in any number of `type Style { ... }` blocks in the same
namespace, including across files in any input order.

The optional integer in `@comptime(phase)` and `@macro(phase)` sets the earliest
phase for a call in the target program. The default is zero. Lower phases run
first. Calls wait for their arguments, so `minify(style.gen)` needs no extra
annotation on a compile-time `minify` function. Calls inside a Skew build
function run synchronously as part of that function. A macro cannot generate
a call into a completed phase. Declaration guards need their results before
deferred phases run.

[Tagged enums](docs/tagged-enums.md) support generic payloads, `if let` destructuring,
exhaustive `match` statements, and stable exported JavaScript values.

The standard library includes `Option<T>` (`None`, `Some(T)`) and `Result<T, E>`
(`Ok(T)`, `Err(E)`). Both are available without imports:

```skew
var value Option<int> = .Some(42)
var empty = Option<int>.None
var success Result<int, string> = .Ok(42)
var failure Result<int, string> = .Err("failed")
```

Both types provide `unwrap`, `unwrapOr`, `unwrapOrElse`, `map<U>`, and
`andThen<U>`. `Option` also has `isSome`, `isNone`, `filter`, and `orElse`.
`Result` adds `isOk`, `isErr`, `unwrapErr`, `mapErr<F>`, and the `ok`/`err`
getters, which convert either branch to an `Option`.

```skew
var doubled = value.map<int>(x => x * 2).unwrapOr(0)
var length = failure.mapErr<int>(error => error.count).unwrapErr
```

`unwrap` and `unwrapErr` throw with a descriptive message on the wrong variant.
`unwrapOrElse` and `orElse` call their fallback only when needed; the `Result`
fallback receives the error. Mapping and chaining callbacks run only on their
corresponding variant.

The built-in `bytes` type is a fixed-length, mutable sequence of unsigned bytes.
`bytes.new(n)` allocates zero-filled storage. Reads return an `int` from 0 to 255,
and writes keep the low eight bits.

```skew
var data bytes = [1, 2, 3]
data[0] = -1                      # stores 255
var copy = data.slice(0, 2)       # [255, 2]
var buffer = bytes.new(data.count)
for i in 0..data.count { buffer[i] = data[i] }
```

Use `for value in data` to iterate, `data.isEmpty` to check for zero length,
and `data.clone` or `data.slice(start, end)` to copy. The end index is exclusive
and defaults to `data.count`. Convert to and from `List<int>` with `data.toList`
and `bytes.fromList(values)`. An untyped list literal still creates a `List`.

JavaScript and TypeScript use `Uint8Array`, as does the WebAssembly target
through its JavaScript host. C# uses `byte[]` and C++ uses `Skew::Bytes`
backed by `std::vector<unsigned char>`.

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

## WebAssembly output (experimental)

Build the compiler with `python build.py default`, then compile with:

```sh
node out/skewc.js program.sk --target=wasm --output-file=program.wasm.js
```

The `.wasm.js` suffix also selects this target automatically. The JavaScript API
accepts `target: "wasm"`. Output is one JavaScript file containing a base64-encoded
WASM binary and its glue code. Loading it synchronously instantiates the module;
no WASM assembler, separate binary, fetch, or asynchronous initialization is needed.
Function signatures are interned, call and literal relocations use minimal LEB
encodings, and adjacent local declarations are grouped. Only glue entry points
and globals needed by public APIs or GC are exported. See
[WASM optimization measurements](docs/wasm-optimization.md) for profiling and
optional Binaryen post-processing.
Exports appear on `module.exports` in CommonJS and on the enclosing `this` receiver
(or the global object) otherwise. Imported and dynamic names resolve lexical host
bindings, including private bindings in bundler wrappers.

Ordinary Skew classes become structs in WASM linear memory. The ABI uses an
eight-byte header, aligned four-byte integer/reference fields, and eight-byte
double fields. Integers, booleans, heap pointers, and foreign handles use `i32`
parameters, returns, locals, and globals; doubles use `f64`. Integer arithmetic
retains signed 32-bit semantics. Derived structs preserve their base fields, and overridden methods use
WASM indirect calls; methods without overrides call directly. Null checks,
virtual dispatch, and type checks between heap types run inside WASM. Numeric tracing offsets, dispatch slots, and type IDs live
in a WASM data segment. Internal structs have no named JavaScript layout or
prototype. Opaque JS wrappers preserve identity for storage in foreign containers
without exposing struct members. Named accessors are generated for public typed
interfaces, typed host contracts, exceptions, and source-level dynamic views;
compiler-generated boxing does not expose a class. Storage remains in linear memory.
Strings use traced UTF-16 buffers in linear memory, with literals embedded in
the WASM data segment. Concatenation, comparison, indexing, slicing, searching,
splitting, joining, and ASCII case conversion run in WASM. Strings convert at JS
boundaries; Unicode case conversion uses JS as a fallback. JS-backed collections,
imported objects, dynamic values, and erased generic values use JS-table handles.
Dynamic operations and imported calls cross generated WASM imports. Named and
string-keyed property reads share getter imports, and writes share a setter
callback across typed signatures; literal keys are decoded once.
Null, undefined, booleans, and the root object use permanent foreign handles.
Boxing booleans and testing these constant handles stay inside WASM.
Numeric casts and `Math.abs`, `min`, `max`, `floor`, `ceil`, and `sqrt` run inside
WASM. Private obfuscated return tuples use typed structs instead of JS arrays.

The runtime traces struct references from globals and live JS wrappers, reclaims
unreachable structs (including cycles), releases unused foreign handles, and reuses
freed memory. Structs and temporary strings allocate within WASM-managed 4 KiB
chunks; JS is called to refill a chunk instead of for each object. An eight-byte
allocation record precedes each native allocation, outside its object header.
Records are registered with GC before wrapping objects or tracing roots, and
unused chunk tails are reclaimed. Collection runs before outermost calls from JS into WASM, including
argument conversion, and is suppressed during reentrant imports. This avoids
stack scanning, but a long single call can grow the heap until it returns. WASM
memory grows without shrinking. JS wrappers use `WeakRef`, so their reclamation
also depends on JavaScript GC. Cycles that cross through foreign JS objects can
retain wrappers and are not fully collected by this runtime.

This target supports numeric and boolean expressions, variables, calls and
recursion, conditionals, loops, switch statements, object literals, type tests,
ordinary classes, inheritance, exported functions and fields, and dynamic/imported
JS interop. Closures use heap environment structs with shared captured bindings;
JS adapters allow callbacks to cross the boundary in both directions, including
Promise executors and event listeners. Loop captures follow the JavaScript target's
shared-binding behavior; catch bindings get a separate environment per catch.
Generated `exports` and `module.exports` wrapper assignments work without changes.

Subclasses of imported classes use `Reflect.construct` to create the native object
with the Skew subclass prototype. The native object is also the JS wrapper, so
native private state, `instanceof`, inherited methods, and Skew fields remain
available. Native descendants reachable from globals or live wrappers are retained
using explicit roots and ephemeron edges. Overrides of existing native own
properties require those properties to be configurable.

Try/catch/finally uses WASM exception handling with an imported tag. JS imports
wrap exceptions for WASM catches, and public boundaries restore the original thrown
value and identity. Typed catches, rethrows, and finally blocks on returns and loop
exits are supported. Programs using try/catch require `WebAssembly.Tag` and
`WebAssembly.Exception`, in addition to the baseline WebAssembly and `WeakRef`
requirements. This remains an experimental backend: arbitrary foreign objects are
not adapted to Skew interface pointers, and multiple constructors, exported
overloads, source maps, and entry-point arguments are not supported.

`TARGET` remains `JAVASCRIPT` to select the JavaScript host library. The runtime and
generated bridges are written in Skew and compiled through the JavaScript backend:
normal output is formatted,
`--js-minify` removes whitespace, `--js-mangle` shortens internal names, and
`--release` enables both alongside common compiler optimizations.

Run `python build.py test_wasm` for WASM runtime regressions, or `npm test` for
the compiler, native JS classes, and WASM tests together. The WASM tests exercise
CLI and API outputs in debug and release, compare the covered constructs against
the JavaScript target, and check native-object retention with forced JS GC.

For real DOM custom-element tests, build pages with
`node tests/wasm/build-browser.js out/skewc.js` and open
`out/wasm-browser/wasm-debug.html` and `out/wasm-browser/wasm-release.html`.
The corresponding `js-debug.html` and `js-release.html` pages provide the JS
reference behavior. Each page reports success after registration, native
construction, lifecycle callbacks, and inherited DOM access.
