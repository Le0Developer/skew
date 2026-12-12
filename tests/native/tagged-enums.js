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
const option = `enum Option<T> {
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
def some Option<int> { return .Some(42) }
@export
def none Option<int> { return .None }
@export
def move Event { return .Move(10, 20) }
@export
def unwrap(value Option<int>) int {
  match value {
    case .None { return -1 }
    case .Some(x) { return x }
  }
}
@export
def conditional(value Option<int>) int {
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
def wildcard(value Option<int>) int {
  match value {
    case .Some(_) { return 1 }
    case _ { return 2 }
  }
}
var evaluations = 0
def subject Option<int> {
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
def nested(value Option<Option<List<int>>>) int {
  if let .Some(inner) = value {
    if let .Some(items) = inner { return items[0] }
  }
  return 0
}
@export
def qualified int {
  var value = Option<int>.Some(7)
  match value {
    case Option<int>.None { return 0 }
    case Option<int>.Some(x) { return x }
  }
}
`;
const privateSource = `enum Result<T, E> {
  Ok(T)
  Err(E)
  Empty
}
@export
def run int {
  var value Result<int, string> = .Ok(42)
  var error Result<int, string> = .Err("hello")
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
    assert.deepStrictEqual(plain(scope.Option.Some(11)), {tag: 'Some', value: 11});
    assert.deepStrictEqual(plain(scope.Option.None()), {tag: 'None'});
    assert.strictEqual(Object.getPrototypeOf(scope.some()), vm.runInContext('Object.prototype', scope));
    assert.strictEqual(typeof scope.Option, 'object');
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
  }
  for (const prefix of ['@import\n', 'namespace Option {}\n']) {
    const scope = {};
    vm.runInNewContext(compile(prefix + option + '@export\ndef check(value Option<int>) int {\nif let .Some(x) = value { return x }\nreturn 0\n}'), scope);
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
    ['var bad Option<int> = .Some("wrong")\nreturn 0', /convert/i],
    ['if let .Some(x) = value { return 1 }\nelse { return x }', /"x" is not declared/],
    ['return value is Option<int> ? 1 : 0', /Use match or if let/],
  ]) {
    compile(option + '@export\ndef check(value Option<int>) int {\n' + body + '\n}', [], error);
  }
  compile('flags Flag { Some(int) }', [], /Flags cannot have payloads/);
  compile('enum Bad<T> { Some(tag T) }', [], /reserved enum payload name/);
  compile('enum Bad<T> { Some(x T, x T) }', [], /Duplicate or reserved enum payload name/);
  compile(option + 'class Child : Option<int> {}', [], /Cannot extend|Invalid base|base type|Cannot inherit/i);
  console.log('Tagged enum tests passed');
} finally {
  fs.rmSync(dir, {recursive: true, force: true});
}
