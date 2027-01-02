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

Use `--obfuscate` or `obfuscate: true` to enable all applicable passes. You can
also enable individual passes. Options beginning with `--js-` apply only to
JavaScript output.

An explicit `false` overrides the global setting regardless of argument order.
For example, `--obfuscate --js-bind-imports=false` is equivalent to
`{ obfuscate: true, jsBindImports: false }`. Obfuscation uses fresh randomness
and works independently of `--release`.

| CLI option | JavaScript API option | Effect |
| --- | --- | --- |
| `--encode-enum-values` | `encodeEnumValues` | Permutes internal enum values within 0–255 or a larger power-of-two range for more than 256 cases. Adjusts ordinal casts, comparisons, and indexing. Enums exposed through public or dynamic interfaces keep their values. |
| `--shuffle-enum-order` | `shuffleEnumOrder` | Shuffles internal enum declarations while preserving numeric values. Flags and imported or exported enums stay fixed. |
| `--split-objects` | `splitObjects` | Distributes internal fields across two to four eagerly initialized records while preserving object identity and aliases. |
| `--scramble-object-layout` | `scrambleObjectLayout` | Splits internal fields across eagerly initialized objects or arrays with short reused property names and numeric indexes. |
| `--encode-booleans` | `encodeBooleans` | Stores internal booleans as randomized integer pairs and inlines reads and writes. |
| `--encode-integers` | `encodeIntegers` | Encodes internal integer fields with inline operations and 8-bit XOR keys from 1 to 255. |
| `--shuffle-argument-order` | `shuffleArgumentOrder` | Reorders internal function parameters and updates callers. Arrow signatures stay fixed. |
| `--obfuscate-virtual-methods` | `obfuscateVirtualMethods` | Adds dummy arguments and encodes integer returns consistently across related overrides and interface implementations. |
| `--obfuscate-return-values` | `obfuscateReturnValues` | Hides eligible results among decoys drawn from locals, modified integers, and private counters. Updates callers while preserving public signatures and functions used as values. JavaScript and TypeScript allocate a new array per transformed return and can mix decoy types. |
| `--js-obfuscate-expressions` | `jsObfuscateExpressions` | Rewrites up to eight eligible integer operations per function or shared dispatcher as inline mixed Boolean arithmetic. Real mangled local temporaries evaluate operands once; there are no shared MBA wrapper functions. Addition, subtraction, AND, OR, and XOR vary across nine form combinations. Integer multiplication keeps the native 32-bit multiply primitive inside an inline identity. |
| `--js-obfuscate-calls` | `jsObfuscateCalls` | Selects about one quarter of eligible private global functions, with a minimum of two when available, for groups of two to four members. Interleaves their basic blocks in shuffled dispatchers with shared registers and constants. Other functions keep direct calls. Singleton candidates stay ordinary. Selector checks constrain every bit; callbacks retain identity and arity. |
| `--js-obfuscate-strings` | `jsObfuscateStrings` | Stores byte-encoded strings in a compact Base64URL pool using small seeds. UTF-16 code units use variable-length byte packing, preserving Unicode and lone surrogates. Decrypted strings are cached by pool offset across activations. Captures the character constructor at startup and encodes ordinary keys, properties, and imported paths. Plaintext is recoverable and retained in the private cache after first use. |
| `--js-flatten-control-flow` | `jsFlattenControlFlow` | Shuffles states for statements, branches, and nested `for` and `while` loops. Two local state shares change on every transition; edges encode differences from the current state. Preserves native exception handlers, switches, and loops whose jumps depend on those constructs. |
| `--js-bind-imports` | `jsBindImports` | Captures imported functions and known imported object methods with their actual receivers at startup. Distinct imported objects get distinct captures. Real constructors provide prototype methods; imported types need not have runtime constructors. Structural type-only methods resolve on the actual receiver when no capture source exists. Accessors run before arguments and native construction is preserved. |
| `--js-inject-dead-code` | `jsInjectDeadCode` | Samples real expression, declaration, throw and return runs, preferring branch bodies. Places multiple decoys among live statements or in dispatcher cases with guarded incoming edges; multiplexed groups can sample across their members. Guards vary across six relation-check families over paired witnesses from live constant storage. A per-activation mask also encodes live integer literals and seeds dispatcher state. Uses a small synthetic decoy only when no safe real sample exists. |
| `--js-stateful-values` | `jsStatefulValues` | Promotes values in about one quarter of eligible functions, excluding constructors. Each selected reader covers at most four immutable bindings and at least three reads. Calls consume the next runtime value; extra calls shift the sequence. Source arrays and generated tables keep ordinary indexing. Exhaustion or expiry returns null. |
| `--js-integrity-tags` | `jsIntegrityTags` | Selects about one quarter of eligible private types and stable literal bindings for non-enumerable Symbol tags and private WeakMap identity tracking. All instances of a selected type are registered. Generated constant, function, import, string-pool, and cache tables are not tagged wholesale. |

Use `--no-globalize-functions` or `noGlobalizeFunctions: true` to preserve
ordinary instance-method calls even with `--release` or
`globalizeAllFunctions: true`. This optimization veto is opt-in, including
under `--obfuscate`. It also prevents globalization just to satisfy
`@alwaysinline`, which can reduce method inlining. Representation-required
lowering of enum, wrapped, imported-extension and default-interface methods
still runs. Mixins that require globalization produce a compile-time error.
The API also respects an explicit `globalizeAllFunctions: false` in release
mode, matching `--release --globalize-functions=false` on the CLI.

Injected JavaScript bindings use temporary symbols and the compiler's short-name
allocator, including helper parameters and locals. Name assignments vary between
emissions and reserve source locals, imported names, and implicit dynamic host
references. These temporaries remain mangled when `jsMangle: false` preserves
the user's own names; there is no fixed helper prefix or role suffix.
An explicit `jsMangle: false` is also respected when `release: true` supplies
the other optimization defaults.

Multiplexing applies a quarter-function selection budget rather than routing every
private call through a dispatcher. Singleton candidates remain ordinary functions.
Selected groups use their common dispatcher even when standalone control-flow
flattening is disabled. Member activations have independent frames, so shared
registers do not couple recursion or escaping closures across calls. Native
exception regions and jump-sensitive loops remain structured inside cases.
Decoy sampling excludes lambdas, `super`, protected catch bindings and jumps
whose targets would not exist at the insertion site. Witness masks are local
to each activation; recursive calls cannot change a caller's literal decoding.
These are obfuscation relations, not cryptographic integrity checks.
Dead-code insertion also varies live control flow: always-true statement
wrappers, false writes and guarded repairs for mutable local integer literals,
short-circuit condition combinations, and dead conditional edges. Repairs
cache the real literal and predicate before the transient junk write, leaving
no calls between that write and restoration. Conditions with effects execute
once; dead copies place the false predicate first. These rewrites have a
bounded per-activation emission budget and keep braces around modified blocks
to preserve `else` binding in minified output.

Return obfuscation can update private counters using integer locals at a single
site per function. A loop can execute that update more than once.

Integrity selection is bounded to one quarter of eligible private types and literal
bindings, rounded up. This reduces coverage as well as runtime overhead; it does not
weaken identity validation for selected objects. Compiler-generated lookup tables
and the string cache are excluded. Integrity checks require JavaScript `Symbol`
and `WeakMap`. A failed identity
check silently latches a failure state, including when a clone copied the
symbol descriptor. After a randomized number of protected checks, the guard
substitutes corrupted private storage and eventually undefined references.
Normal field, array or method operations then fail downstream; the identity
guard itself emits no integrity exception or diagnostic. Restoring the original
object does not clear the latch. The delay counts protected checks rather than
wall-clock time, so failure appears when poisoned values are consumed.
Null and undefined pass through, including reads before a global initializer
has run. Ordinary field and element updates remain valid before a fault. The check
does not authenticate contents or distinguish two already registered objects.
Foreign inputs and public class instances are excluded. Use
`--obfuscate --js-integrity-tags=false` to opt out.

With import binding enabled, callable imports and known imported object receivers
are captured when the output loads. Namespace and singleton objects such as
`console` are used directly; they do not need a `prototype` property or a global
`Console` constructor. Two imported objects described by the same Skew type keep
separate method captures. Explicit mangled temporaries capture the receiver,
member, and native bound function, which is called directly without a capture
helper or import table. Getters on these known objects run once at startup.
Their captured receivers are fetched once, and later
receiver replacements or method overrides do not change those calls.

For instance parameters, an available JavaScript constructor supplies its
prototype methods. Qualified constructor paths may be absent. An imported class
can also describe a non-constructor host object, which supplies the method
directly. If the imported type is only a structural declaration with no runtime
capture source, or its constructor installs the method on instances instead of
providing a callable prototype member, lookup occurs on the actual receiver at call time. This fallback
preserves per-object methods and getters, but cannot freeze methods before an
instance is available. It therefore honors later changes on that receiver.

Methods with their own `call` or `bind` properties cannot redirect invocation.
Captured instance accessors run once per call, before argument evaluation.
Their returned method runs on the same receiver. If an accessor returns a
non-callable value, arguments still run before JavaScript reports the error.
Bare `eval` is excluded from import binding and function multiplexing to retain
its lexical semantics and support strict script contexts. Dynamic code that
depends on source local names still requires ordinary name mangling to be off.
When direct `eval` is present and source mangling is off, named function
bindings are retained for lexical reflection; ordinary calls still use the
computed shared-body path.

Generated CFF labels use a compact power-of-two domain, starting at 256 and
growing with the number of live and decoy states. Masks and transition increments
use byte-sized values. Multiplex selectors likewise use a domain sized to the
function count; call seeds, reader XOR keys, and opaque-predicate salts use small
integers. These are obfuscation parameters, not cryptographic keys. String encoding
uses 8-bit feedback keys and variable-length bytes for UTF-16 code units, packed
into a Base64URL string rather than a decimal integer array. Each unique value
is decoded once into a private null-prototype cache, including across function
activations. This improves speed at the cost of retaining decoded plaintext.
The decoder captures String.fromCharCode at startup and preserves all UTF-16
code units, including unpaired surrogates.

Stateful value promotion selects one quarter of eligible functions, rounded up,
and promotes at most four bindings in each. Constructors and functions with fewer
than two eligible bindings or three reads are excluded. Literal bindings already
selected for integrity checks remain ordinary tagged bindings. This is a coverage
budget, not a guarantee that every eligible variable is hidden.
Selection also limits the function body to 96 AST nodes and requires the sequence
to finish before a call or loop that could perform unbounded work. A long callee
therefore cannot expire a reader that its caller still needs afterward.
Stateful value promotion targets lexical bindings, not existing arrays. Eligible
local initializers execute once at their original declaration points, registering
their results in private storage instead of retaining the original local binding.
Arguments and immutable upvalues are sampled per function activation. Reads become
zero-argument reader calls in a fixed sequence, which may contain different
objects, scalar values, and repeated references. Each invocation, including an
escaping closure or recursive call, owns an independent reader. An extra call
consumes the next value and shifts subsequent reads; there are no read indexes,
caller tickets, or out-of-order errors.

Reassigned bindings and bindings read in loops, branches, exception handlers,
or conditional expression arms are conservatively excluded from a function's
schedule. Captured locals remain in their defining frame; eligible upvalue reads
can be promoted inside each closure invocation. Direct eval disables promotion
because it can observe lexical bindings without explicit symbol references.
Source arrays and compiler-generated constant, function, and import tables keep
ordinary indexing. Private reader storage and schedules use null-prototype
objects and require ES2015 object literal prototype semantics.

Readers expire one second after creation, including time between calls. The clock
is a captured, receiver-bound `performance.now` when available, falling back to
a captured `Date.now`. Exhaustion, invalid elapsed time, and expiration latch the
reader into returning `null`, even if the clock is restored. Long synchronous
application work can therefore deliberately or accidentally expire a reader.

These transformations target static inspection and increase the work needed to
trace calls and values. They do not make client code or its data secret from
someone who can execute and instrument it. Async Promise wrapping, browser fingerprinting, and BotGuard VM
execution from the [reCAPTCHA analysis](https://github.com/elyelysiox/recaptcha)
are not implemented by these options. Turning synchronous functions into async
functions would change their public contract.
These passes can increase output size, allocations, and execution time.
Source maps remain available when explicitly requested and can expose original
source text and names; do not distribute them as part of protected output.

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
