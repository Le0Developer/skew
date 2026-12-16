// Inlining must preserve eager argument evaluation and callback behavior.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const {spawnSync} = require('child_process');
const compiler = path.resolve(process.argv[2] || 'out/skewc.js');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skew-inlining-'));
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
try {
  const chain = compile(`
type Test : int {
  def inc Test { return (value + 1) as Test }
  def value int { return self as int }
}
@export
def main dynamic {
  var x = 0 as Test
  return x.inc.inc.inc.inc.inc.inc.inc.inc.inc.inc.value
}
`, ['--release']);
  const chainScope = {};
  vm.runInNewContext(chain, chainScope);
  assert.strictEqual(chainScope.main(), 10);
  assert(/return 10\b/.test(chainScope.main.toString()), chain);

  const source = `
var events = 0
var current = 10
@neverinline
def next(value int) int { events = events * 10 + value
  current += 1
  return value }
def twice(value int) int { return value + value }
def once(value int) int { return value + 5 }
def same(callback fn() int) bool { return callback == callback }
@export
def callbackIdentity bool { return same(() => 3) }
@export
def pure(value int) int { return twice(value) }
@export
def appendSingle(value int) string {
  var builder = StringBuilder.new
  builder.append(next(value).toString)
  return builder.toString
}
@export
def single int { return once(next(3)) }
@export
def mixed int { current = 10
  return reverse(current, next(2)) }
def reverse(first int, second int) int { return second * 10 + first }
def choose(flag bool, value int) int { return flag ? value : 0 }
def ignore(value int) int { return 7 }
def snapshot(value int) int { return next(3) + value + value }
def nested(value int) int { return twice(next(value)) + twice(next(value + 1)) }
@alwaysinline
def setup(value int) int {
  var first = next(value)
  var second = next(value + 1)
  var third = next(value + 2)
  return first + second + third
}
@export
def forced int { events = 0
  var result = setup(1)
  return result * 1000 + events }
@alwaysinline
def forcedOrder(first int, second int) int {
  next(3)
  if second == 2 { first += 1 }
  if first > second { return first }
  return second * 10 + first
}
@export
def forcedArguments int {
  events = 0
  current = 10
  var result = 1 + forcedOrder(current, next(2))
  return result * 100 + events
}
@alwaysinline
def forcedLoop(value int) int {
  var sum = 0
  for i in 0..value {
    if i == 3 { return sum }
    sum += i
  }
  return sum
}
@alwaysinline
def forcedForward(value int) int { return forcedLoop(value) }
@export
def forcedTail(value int) int { return forcedForward(value) }
@alwaysinline
def forcedInitializer(value int) int {
  var sum = 0
  if value < 0 { return 7 }
  for i in 0..value { sum += i }
  return sum
}
@export
def forcedLocal(value int) int {
  var first = forcedInitializer(value)
  var second = forcedInitializer(value + 1)
  return first * 100 + second
}
@alwaysinline
def forcedVoid(value int) {
  next(value)
  if value < 0 { return }
  next(value + 1)
}
@export
def forcedEffects int {
  events = 0
  forcedVoid(next(1))
  return events
}
@export
def objectValue dynamic { return {"answer": twice(next(2))} }
@export
def repeated int { events = 0
  var result = twice(next(2))
  return result * 100 + events }
@export
def ordered int { events = 0
  var result = reverse(next(1), next(2))
  return result * 100 + events }
@export
def conditional int { events = 0
  var result = choose(false, next(4))
  return result * 100 + events }
@export
def unused int { events = 0
  var result = ignore(next(5))
  return result * 100 + events }
@export
def captured int { current = 10
  return snapshot(current) }
@export
def expansions int { events = 0
  var result = nested(1) + nested(3)
  return result * 10000 + events }
@export
def callbackLocals(value Option<int>) Option<int> {
  return value.map<int>(x => {
    var sum = x
    for y in [1, 2] { sum += y }
    if x < 0 {
      try { throw x } catch error dynamic { sum -= error as int }
    }
    var capture = () => sum + x
    return capture()
  })
}
@export
def mapped(value Option<int>) Option<int> { return value.map<int>(x => x + 5) }
@export
def mappedEffect(value Option<int>) Option<int> { return value.map<int>(x => twice(next(x))) }
@export
def some(value int) Option<int> { return .Some(value) }
@export
def none Option<int> { return .None }
@export
def eventLog int { return events }
`;
  for (const flags of [[], ['--inline-functions', '--globalize-functions', '--fold-constants', '--define:RELEASE=true'], ['--release']]) {
    const code = compile(source, flags);
    const scope = {};
    vm.runInNewContext(code, scope);
    assert.strictEqual(scope.callbackIdentity(), true);
    assert.strictEqual(scope.pure(4), 8);
    assert.strictEqual(scope.single(), 8);
    assert.strictEqual(scope.appendSingle(7), "7");
    assert.strictEqual(scope.mixed(), 30);
    assert.strictEqual(scope.forced(), 6123);
    assert.strictEqual(scope.forcedArguments(), 1223);
    assert.strictEqual(scope.forcedTail(2), 1);
    assert.strictEqual(scope.forcedTail(8), 3);
    assert.strictEqual(scope.forcedLocal(4), 610);
    assert.strictEqual(scope.forcedLocal(-2), 707);
    assert.strictEqual(scope.forcedEffects(), 112);
    if (!flags.includes('--release')) {
      for (const [caller, callee] of [
        ['forcedArguments', 'forcedOrder'],
        ['forcedTail', 'forcedLoop'],
        ['forcedTail', 'forcedForward'],
        ['forcedLocal', 'forcedInitializer'],
        ['forcedEffects', 'forcedVoid'],
      ]) {
        assert(!scope[caller].toString().includes(callee), scope[caller].toString());
      }
    }
    assert.strictEqual(scope.objectValue().answer, 4);
    assert.strictEqual(scope.repeated(), 402);
    assert.strictEqual(scope.ordered(), 2112);
    assert.strictEqual(scope.conditional(), 4);
    assert.strictEqual(scope.unused(), 705);
    assert.strictEqual(scope.captured(), 23);
    assert.strictEqual(scope.expansions(), 201234);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(scope.mapped(scope.some(7)))), JSON.parse(JSON.stringify(scope.some(12))));
    assert.deepStrictEqual(JSON.parse(JSON.stringify(scope.mapped(scope.none()))), JSON.parse(JSON.stringify(scope.none())));
    assert.deepStrictEqual(JSON.parse(JSON.stringify(scope.callbackLocals(scope.some(7)))), JSON.parse(JSON.stringify(scope.some(17))));
    assert.deepStrictEqual(JSON.parse(JSON.stringify(scope.callbackLocals(scope.some(-7)))), JSON.parse(JSON.stringify(scope.some(-4))));
    const before = scope.eventLog();
    scope.mappedEffect(scope.none());
    assert.strictEqual(scope.eventLog(), before);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(scope.mappedEffect(scope.some(3)))), JSON.parse(JSON.stringify(scope.some(6))));
    assert.strictEqual(scope.eventLog(), before * 10 + 3);
    if (flags.includes('--inline-functions')) {
      for (const name of ['pure', 'single', 'mixed', 'unused', 'conditional', 'captured']) {
        assert(!/inlineArgument/.test(scope[name].toString()), scope[name].toString());
      }
      assert(/inlineArgument/.test(scope.repeated.toString()), scope.repeated.toString());
      assert(!/StringBuilder\.append|inlineArgument/.test(scope.appendSingle.toString()), scope.appendSingle.toString());
      assert(!/in_Option\.map|function\(x\)/.test(scope.mapped.toString()), code);
      assert(/value\.[\w$]+ \+ 5/.test(code), code);
    }
  }
  console.log('Inlining regressions passed');
} finally {
  fs.rmSync(dir, {recursive: true, force: true});
}
