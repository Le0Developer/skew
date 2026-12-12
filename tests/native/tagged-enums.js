// Tagged enum runtime, public JS representation, and diagnostic regressions.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const {spawnSync} = require('child_process');
const compiler = path.resolve(process.argv[2] || 'out/skewc.js');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skew-tagged-enums-'));
function compile(source, flags = [], expectedError) {
  const input = path.join(dir, 'input.sk');
  const output = path.join(dir, 'output.js');
  fs.writeFileSync(input, source);
  const result = spawnSync(process.execPath, [compiler, input, '--output-file=' + output, ...flags], {encoding: 'utf8'});
  const log = result.stdout + result.stderr;
  if (expectedError) {
    assert.strictEqual(result.status, 1, log);
    assert(!/Assertion failed|TypeError:/.test(log), log);
    assert(expectedError.test(log), log);
    return;
  }
  assert.strictEqual(result.status, 0, log);
  return fs.readFileSync(output, 'utf8');
}
const option = `enum TestOption<T> {
  None
  Some(T)
}
`;
const source = `@export
${option}
@export
enum Event {
  Quit
  Move(x int, y int)
  Message(text string)
}
@export
enum PublicResult<T, E> {
  Ok(T)
  Err(E)
}
@export
enum Positional {
  Pair(int, string)
  Named(value0 int)
}
@export
def ok PublicResult<int, string> { return .Ok(12) }
@export
def err PublicResult<int, string> { return .Err("bad") }
@export
def pair Positional { return .Pair(3, "four") }
@export
def named Positional { return .Named(5) }
@export
def some TestOption<int> { return .Some(42) }
@export
def none TestOption<int> { return .None }
@export
def move Event { return .Move(10, 20) }
@export
def unwrap(value TestOption<int>) int {
  match value {
    case .None { return -1 }
    case .Some(x) { return x }
  }
}
@export
def conditional(value TestOption<int>) int {
  if let .Some(x) = value { return x }
  else if let .None = value { return -2 }
  else { return -3 }
}
@export
def event(value Event) int {
  match value {
    case .Quit { return 0 }
    case .Move(x, y) { return x + y }
    case .Message(text) { return text.count }
  }
}
@export
def wildcard(value TestOption<int>) int {
  match value {
    case .Some(_) { return 1 }
    case _ { return 2 }
  }
}
var evaluations = 0
def subject TestOption<int> {
  evaluations++
  return .Some(8)
}
@export
def once int {
  evaluations = 0
  var sum = 0
  if let .Some(x) = subject { sum += x }
  match subject {
    case .Some(x) { sum += x }
    default { sum = -1 }
  }
  return evaluations * 100 + sum
}
@export
def nested(value TestOption<TestOption<List<int>>>) int {
  if let .Some(inner) = value {
    if let .Some(items) = inner { return items[0] }
  }
  return 0
}
@export
def qualified int {
  var value = TestOption<int>.Some(7)
  match value {
    case TestOption<int>.None { return 0 }
    case TestOption<int>.Some(x) { return x }
  }
}
`;
const privateSource = `enum TestResult<T, E> {
  Ok(T)
  Err(E)
  Empty
}
@export
def run int {
  var value TestResult<int, string> = .Ok(42)
  var error TestResult<int, string> = .Err("hello")
  match value {
    case .Ok(n) {
      if let .Err(text) = error { return n + text.count }
      return 1
    }
    case .Err(_) { return 2 }
    case .Empty { return 3 }
  }
}
`;
const stdlibSource = fs.readFileSync(path.join(__dirname, 'stdlib-enums.sk'), 'utf8');
const methodsSource = fs.readFileSync(path.join(__dirname, 'stdlib-enum-methods.sk'), 'utf8');
const literalsSource = fs.readFileSync(path.join(__dirname, 'enum-literals.sk'), 'utf8');
function checkMethods(scope) {
  assert.deepStrictEqual(Array.from(scope.optionMethods()), [1, 0, 0, 1, 5, 5, 99, 10, 99, 7, 99, 5, 1, 1, 5, 99, 1]);
  assert.deepStrictEqual(Array.from(scope.resultMethods()), [1, 0, 0, 1, 7, 3, 7, 99, 8, 3, 7, 3, 14, 3, 6, 7, 1, 1, 3]);
  assert.deepStrictEqual(Array.from(scope.lazyMethods()), [5, 99, 7, 3, 2]);
  assert.strictEqual(scope.chain(), 13);
  assert.strictEqual(scope.nullableMethod(), true);
  assert.strictEqual(scope.capturedMethod(), 11);
  assert.strictEqual(scope.counterMethod(), 17);
  assert.throws(() => scope.unwrapNone(), error => String(error).includes('Cannot unwrap Option.None'));
  assert.throws(() => scope.unwrapError(), error => String(error).includes('Cannot unwrap Result.Err'));
  assert.throws(() => scope.unwrapOkError(), error => String(error).includes('Cannot unwrapErr Result.Ok'));
}
try {
  for (const flags of [[], ['--release'], ['--release', '--inline-functions'], ['--release', '--obfuscate']]) {
    const code = compile(source, flags);
    const scope = vm.createContext({});
    vm.runInContext(code, scope);
    const plain = value => JSON.parse(JSON.stringify(value));
    assert.deepStrictEqual(plain(scope.some()), {tag: 'Some', value: 42});
    assert.deepStrictEqual(plain(scope.none()), {tag: 'None'});
    assert.deepStrictEqual(plain(scope.move()), {tag: 'Move', x: 10, y: 20});
    assert.deepStrictEqual(plain(scope.ok()), {tag: 'Ok', value: 12});
    assert.deepStrictEqual(plain(scope.err()), {tag: 'Err', value: 'bad'});
    assert.deepStrictEqual(plain(scope.pair()), {tag: 'Pair', value0: 3, value1: 'four'});
    assert.deepStrictEqual(plain(scope.named()), {tag: 'Named', value0: 5});
    assert.deepStrictEqual(plain(scope.TestOption.Some(11)), {tag: 'Some', value: 11});
    assert.deepStrictEqual(plain(scope.TestOption.None()), {tag: 'None'});
    assert.strictEqual(Object.getPrototypeOf(scope.some()), vm.runInContext('Object.prototype', scope));
    assert.strictEqual(typeof scope.TestOption, 'object');
    assert.strictEqual(scope.unwrap({tag: 'Some', value: 9}), 9);
    assert.strictEqual(scope.unwrap({tag: 'None'}), -1);
    assert.strictEqual(scope.conditional(scope.some()), 42);
    assert.strictEqual(scope.conditional(scope.none()), -2);
    assert.strictEqual(scope.event(scope.move()), 30);
    assert.strictEqual(scope.event({tag: 'Message', text: 'hello'}), 5);
    assert.strictEqual(scope.event({tag: 'Quit'}), 0);
    assert.strictEqual(scope.wildcard(scope.some()), 1);
    assert.strictEqual(scope.wildcard(scope.none()), 2);
    assert.strictEqual(scope.once(), 216);
    assert.strictEqual(scope.nested({tag: 'Some', value: {tag: 'Some', value: [99]}}), 99);
    assert.strictEqual(scope.nested({tag: 'Some', value: {tag: 'None'}}), 0);
    assert.strictEqual(scope.qualified(), 7);
    const stdlib = {};
    vm.runInNewContext(compile(stdlibSource, flags), stdlib);
    assert.strictEqual(stdlib.run(), 55);
    const methods = {};
    vm.runInNewContext(compile(methodsSource, flags), methods);
    checkMethods(methods);
    const literalCode = compile(literalsSource, flags);
    const literals = vm.createContext({});
    vm.runInContext(literalCode, literals);
    assert.deepStrictEqual(plain(literals.literalValue()), {tag: 'Value', value: 42});
    assert.deepStrictEqual(plain(literals.literalEmpty()), {tag: 'Empty'});
    assert.deepStrictEqual(plain(literals.literalOrder()), {tag: 'Pair', left: 1, right: 2});
    assert.strictEqual(literals.literalIdentity(), true);
    assert.strictEqual(literals.literalEncoding(true, 7), 107);
    assert.strictEqual(literals.literalEncoding(false, -3), -3);
    assert.strictEqual(literals.literalEncodedOrder(), 102);
    assert.strictEqual(literals.literalStatement(), 1);
    const payload = {payload: 1};
    const prototype = literals.literalPrototype(payload);
    assert.strictEqual(Object.getPrototypeOf(prototype), vm.runInContext('Object.prototype', literals));
    assert(Object.prototype.hasOwnProperty.call(prototype, '__proto__'));
    assert.strictEqual(prototype.__proto__, payload);
    assert(!literalCode.includes('({})'), literalCode);
    assert(/return\s*\{/.test(literalCode), literalCode);
    const privateCode = compile(privateSource, flags);
    const privateScope = {};
    vm.runInNewContext(privateCode, privateScope);
    assert.strictEqual(privateScope.run(), 47);
    if (flags.includes('--release')) {
      assert(!/enumTag\d+|enumPayload\d+/.test(privateCode), privateCode);
    }
  }
  for (const flags of [[], ['--release']]) {
    const scope = {};
    vm.runInNewContext(compile(privateSource, ['--target=wasm', ...flags]), scope);
    assert.strictEqual(scope.run(), 47);
    const stdlib = {};
    vm.runInNewContext(compile(stdlibSource, ['--target=wasm', ...flags]), stdlib);
    assert.strictEqual(stdlib.run(), 55);
    const methods = {};
    vm.runInNewContext(compile(methodsSource, ['--target=wasm', ...flags]), methods);
    checkMethods(methods);
  }
  const publicMethods = {};
  vm.runInNewContext(compile('@export\nnamespace Option {}\n@export\nnamespace Result {}\n' + methodsSource, ['--release']), publicMethods);
  checkMethods(publicMethods);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(publicMethods.Option.Some(5))), {tag: 'Some', value: 5});
  // Inlining generic helper calls must substitute explicit type arguments,
  // including calls nested inside getters such as isNone and isErr.
  const nativeCode = compile(methodsSource, ['--target=cpp', '--release', '--inline-functions']);
  for (const name of ['optionMethods', 'resultMethods']) {
    const body = nativeCode.match(new RegExp(name + '\\(\\) \\{([\\s\\S]*?)\\n\\}'));
    assert(body, nativeCode);
    assert(!/\b(T|U|E|F)\b/.test(body[1]), body[1]);
  }
  for (const prefix of ['@import\n', 'namespace TestOption {}\n']) {
    const scope = {};
    vm.runInNewContext(compile(prefix + option + '@export\ndef check(value TestOption<int>) int {\nif let .Some(x) = value { return x }\nreturn 0\n}'), scope);
    // Namespace additions keep private enums private; imported enums use the
    // public string tags and names supplied by their JavaScript owner.
    if (prefix.startsWith('@import')) {
      assert.strictEqual(scope.check({tag: 'Some', value: 17}), 17);
      assert.strictEqual(scope.check({tag: 'None'}), 0);
    }
  }
  for (const [body, error] of [
    ['match value { case .Some(x) { return x } }', /Non-exhaustive match; missing: None/],
    ['match value { case .Some { return 0 }\ndefault { return 1 } }', /Expected 1 payload bindings/],
    ['match value { case .Other { return 0 }\ndefault { return 1 } }', /Unknown enum variant/],
    ['match value { case .None { return 0 }\ncase .None { return 1 }\ncase .Some(x) { return x } }', /Duplicate match arm/],
    ['match value { case _ { return 0 }\ncase .Some(x) { return x } }', /Unreachable match arm/],
    ['if let .Some = value { return 0 }\nreturn 1', /Expected 1 payload bindings/],
    ['if let .Other(x) = value { return 0 }\nreturn 1', /Unknown enum variant/],
    ['if let .Some(x) = 42 { return x }\nreturn 1', /Expected a tagged enum value/],
    ['match 42 { default { return 0 } }', /Expected a tagged enum value/],
    ['if let .Some(x) = value { return x }\nreturn x', /"x" is not declared/],
    ['if let .Some(42) = value { return 0 }\nreturn 1', /Expected a binding name/],
    ['var bad TestOption<int> = .Some("wrong")\nreturn 0', /convert/i],
    ['if let .Some(x) = value { return 1 }\nelse { return x }', /"x" is not declared/],
    ['return value is TestOption<int> ? 1 : 0', /Use match or if let/],
  ]) {
    compile(option + '@export\ndef check(value TestOption<int>) int {\n' + body + '\n}', [], error);
  }
  compile('flags Flag { Some(int) }', [], /Flags cannot have payloads/);
  compile('enum Bad<T> { Some(tag T) }', [], /reserved enum payload name/);
  compile('enum Bad<T> { Some(x T, x T) }', [], /Duplicate or reserved enum payload name/);
  compile(option + 'class Child : TestOption<int> {}', [], /Cannot extend|Invalid base|base type|Cannot inherit/i);
  console.log('Tagged enum tests passed');
} finally {
  fs.rmSync(dir, {recursive: true, force: true});
}
