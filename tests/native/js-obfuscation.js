const assert = require('assert');
const path = require('path');
const vm = require('vm');
const {identifier, decoderName, readerName, flowNames, closureParameters, escapeRegExp} = require('./js-obfuscation-inspect');
const api = require(path.resolve(process.argv[2] || 'out/skew-api.js')).create();

const source = `
  @import
  def offset(n int) int
  @export
  def shifted(n int) int { return offset(n) }
  @export
  def snapshot(a int, b int) int { return a + b + a }
  const step = (n int) => n + 1
  @neverinline
  def previous(n int) int { return n - 1 }
  @export
  def back(n int) int { return previous(n) }
  var label = "snow 🐾 雪"
  @export
  def run(n int) string {
    var total = 0
    while n > 0 {
      n--
      if n == 2 { continue }
      total += step(n)
    }
    if total > 0 { total += 12345 }
    return label + total.toString + "snow 🐾 雪"
  }
  @export
  def wrap(n int) int { return step(n) }
  @export
  def callback fn(int) int { return step }
`;
function emit(source, options) {
  const result = api.compile({inputs: [{name: 'input.sk', contents: source}], target: 'js', ...options});
  assert.strictEqual(result.log.text, '');
  return result.outputs[0].contents;
}
function compile(options) {
  const code = emit(source, options);
  const context = {offset: n => n + 4};
  vm.runInNewContext(code, context, {timeout: 2000});
  assert.strictEqual(context.shifted(3), 7);
  assert.strictEqual(context.run(4), 'snow 🐾 雪12352snow 🐾 雪');
  assert.strictEqual(context.run(0), 'snow 🐾 雪0snow 🐾 雪');
  assert.strictEqual(context.wrap(2147483647), -2147483648);
  assert.strictEqual(context.back(-2147483648), 2147483647);
  assert.strictEqual(context.callback()(3), 4);
  assert.strictEqual(context.callback().length, 1);
  return code;
}

const patterns = {
  jsIntegrityTags: /Symbol\(\),[A-Za-z_$][\w$]*=new WeakMap\(\)/,
  jsObfuscateStrings: /String\.fromCharCode/,
  jsObfuscateExpressions: /\+2\*\(/,
  jsObfuscateCalls: /;return ([\w$]+)\?([\w$]+)\(\1,([\w$]+)\):[\w$]+\(\2,void 0,\3\)/,
  jsFlattenControlFlow: /switch\(/,
  jsBindImports: /Function\.prototype\.bind/,
  jsInjectDeadCode: /[\w$]+=\([\w$]+=\([\w$]+\+\d+\)\|0\),/,
  jsStatefulValues: /\.length,[\w$]+=\{__proto__:null\}/,
};
for (const name of Object.keys(patterns)) {
  const code = compile({[name]: true});
  for (const [option, pattern] of Object.entries(patterns)) {
    assert.strictEqual(pattern.test(code), name === option || name === 'jsObfuscateCalls' && option === 'jsFlattenControlFlow', code);
  }
  if (name === 'jsObfuscateCalls') assert.match(code, /&&\(\([\w$]+\^\d+\)\|\d+\)==/);
  if (name === 'jsObfuscateStrings') assert(!code.includes('snow'), code);
  if (name === 'jsObfuscateExpressions') assert(code.includes("!='number'"), code);
  // Multiplexed groups retain their common dispatcher when standalone CFF is off.
  if (name !== 'jsFlattenControlFlow') assert(!patterns[name].test(compile({obfuscate: true, [name]: false})));
}
for (const release of [false, true]) {
  const code = compile({release, obfuscate: true});
  for (const pattern of Object.values(patterns)) assert(pattern.test(code), code);
  assert(!code.includes('snow'), code);
  assert.doesNotMatch(code, /\b(step|previous|total)\b/);
}
assert.match(compile({obfuscate: true, jsMangle: false}), /function step\(/);

const math = `
  @export
  def plus(x int, y int) int { return x + y }
  @export
  def minus(x int, y int) int { return x - y }
  @export
  def product(x int, y int) int { return x * y }
  @export
  def bits(x int, y int) int { return (x & y) ^ (x | y) }
  @import
  def mark(x int) int
  @export
  def order int { return mark(7) - mark(9) * mark(5) }
  @export
  def mixed(x int) string { return "mixed" + (x + 13).toString + "mixed" }
`;
for (const release of [false, true]) {
  const code = emit(math, {release, jsObfuscateExpressions: true});
  const events = [];
  const ctx = {mark(x) { events.push(x); return x; }};
  vm.runInNewContext(code, ctx);
  assert.match(code, /[\w$]+\^1/);
  assert.match(code, /[\w$]+=\[[^\]]*mixed[^\]]*\d/);
  assert.strictEqual((code.match(/mixed["']/g) || []).length, 1);
  assert.strictEqual(ctx.mixed(3), 'mixed16mixed');
  assert.strictEqual(ctx.order(), -38);
  assert.deepStrictEqual(events, [7, 9, 5]);
  const values = [-2147483648, -2147483647, -65535, -1, 0, 1, 123456789, 2147483647];
  for (const x of values) for (const y of values) {
    assert.strictEqual(ctx.plus(x, y), (x + y) | 0);
    assert.strictEqual(ctx.minus(x, y), (x - y) | 0);
    assert.strictEqual(ctx.product(x, y), Math.imul(x, y));
    assert.strictEqual(ctx.bits(x, y), (x & y) ^ (x | y));
  }
}

const imports = `
  @import
  namespace host { def read(n int) int }
  @import
  class Item { def get(n int) int }
  @export
  def read(item Item, n int) int { return host.read(n) + item.get(n) }
`;
for (const release of [false, true]) {
  class Item { get(n) { return this.value * n; } }
  const ctx = {Item, host: {base: 10, read(n) { return this.base + n; }}};
  vm.runInNewContext(emit(imports, {release, jsBindImports: true}), ctx);
  ctx.host.read = Item.prototype.get = () => -1;
  assert.strictEqual(ctx.read(Object.assign(new Item(), {value: 4}), 3), 25);
}

const flow = `
  @neverinline
  def recurse(depth int, sum int) int {
    if depth <= 0 { return sum }
    return recurse(depth - 1, sum + depth)
  }
  @neverinline
  def loop(limit int) int {
    var sum = 0
    for i in 0..limit {
      if i == 2 { continue }
      var j = 0
      while j < i {
        j++
        if j == 4 { break }
        sum += j
      }
    }
    return sum
  }
  @neverinline
  def initial(a int, b int) int { return a + b + a }
  @export
  def total(n int) int { return recurse(n, initial(3, 1)) + loop(n) }
`;
for (const release of [false, true]) {
  let now = 0;
  const ctx = {Date: {now() { return now += 1; }}};
  const code = emit(flow, {release, jsObfuscateCalls: true, jsFlattenControlFlow: true,
    jsStatefulValues: true, jsInjectDeadCode: true});
  assert.strictEqual((code.match(/&&\(\([\w$]+\^\d+\)\|\d+\)==\d/g) || []).length, 2);
  assert(!code.includes('continue'), code);
  assert(readerName(code));
  vm.runInNewContext(code + ';answer=total(6)', ctx, {timeout: 2000});
  assert.strictEqual(ctx.answer, 47);
  assert.strictEqual(ctx.total(0), 7);
  assert(now > 0);
}

const guarded = `
  class PrivateCell { var value int }
  var cell = PrivateCell.new(7)
  var items = [3, 5]
  @export
  def advance int {
    cell.value++
    items[0] = cell.value
    return items[0] + items[1]
  }
  @export
  def foreign(xs List<int>) int { return xs[0] }
`;
for (const options of [{}, {release: true}, {jsArrayRecords: true}, {obfuscate: true}]) {
  const code = emit(guarded, {...options, jsIntegrityTags: true});
  const ctx = {};
  vm.runInNewContext(code, ctx);
  assert.strictEqual(ctx.advance(), 13);
  assert.strictEqual(ctx.advance(), 14);
  const external = Object.freeze([11]);
  assert.strictEqual(ctx.foreign(external), 11);
  assert.deepStrictEqual(Object.getOwnPropertySymbols(external), []);
}

// Access the private slots only in the test fixture, without exporting them
// in Skew (which would change the compiler's boundary analysis).
{
  const code = emit(guarded, {jsIntegrityTags: true});
  const instrumented = code.replace('})(this,', `
    exports.inspect = () => [cell, items];
    exports.replace = (a, b) => { cell = a; items = b; };
  })(this,`);
  const replacements = [
    (cell, items) => [{...cell}, items],
    (cell, items) => [Object.create(Object.getPrototypeOf(cell), Object.getOwnPropertyDescriptors(cell)), items],
    (cell, items) => [cell, [...items]],
  ];
  for (const replace of replacements) {
    const ctx = {};
    vm.runInNewContext(instrumented, ctx);
    const [cell, items] = ctx.inspect();
    const [key] = Object.getOwnPropertySymbols(cell);
    assert.strictEqual(typeof key, 'symbol');
    assert.strictEqual(typeof cell[key], 'number');
    assert.strictEqual(typeof items[key], 'number');
    assert.notStrictEqual(cell[key], items[key]);
    const tag = Object.getOwnPropertyDescriptor(cell, key);
    assert(!tag.enumerable && !tag.writable && !tag.configurable);
    assert.strictEqual(JSON.stringify(cell), '{"value":7}');
    assert.strictEqual(JSON.stringify(items), '[3,5]');
    ctx.replace(...replace(cell, items));
    assert.doesNotThrow(() => ctx.advance());
    let failed = false;
    for (let i = 0; i < 128; i++) {
      try { ctx.advance(); } catch (e) {
        assert(!e.message.includes('Invalid internal object'));
        failed = true;
        break;
      }
    }
    assert(failed, 'integrity poisoning never reached a live consumer');
    ctx.replace(cell, items);
    for (let i = 0; i < 128; i++) { try { ctx.advance(); } catch (_) {} }
    assert.throws(() => ctx.advance());
  }
}

// Inherited descriptor fields must not change tag attributes or turn a data
// descriptor into an accessor descriptor after the program has loaded.
{
  const code = emit(guarded, {jsIntegrityTags: true});
  const guard = closureParameters(code)[1];
  const instrumented = code.replace('})(this,', `
    exports.tag = value => ${guard}(value, 1);
  })(this,`);
  for (const hook of [
    'Object.prototype.get=function(){throw Error("descriptor hook")}',
    'Object.prototype.set=function(){throw Error("descriptor hook")}',
    'Object.prototype.enumerable=Object.prototype.writable=Object.prototype.configurable=true',
  ]) {
    const ctx = vm.createContext({});
    vm.runInContext(instrumented, ctx);
    vm.runInContext(hook, ctx);
    const value = {};
    assert.strictEqual(ctx.tag(value), value);
    const keys = Object.getOwnPropertySymbols(value);
    assert.strictEqual(keys.length, 1);
    const tag = Object.getOwnPropertyDescriptor(value, keys[0]);
    assert(!tag.enumerable && !tag.writable && !tag.configurable);
    assert.strictEqual(ctx.advance(), 13);
  }
}

// Both arms have observable effects. One is copied, but only the selected
// live arm may run, including when the dispatcher cases are shuffled.
const branches = `
  @import
  def leftEvent(n int)
  @import
  def rightEvent(n int)
  @export
  def choose(flag bool, n int) int {
    if flag {
      leftEvent(n)
      return n + 4
    } else {
      rightEvent(n)
      return n - 3
    }
  }
`;
for (const jsFlattenControlFlow of [false, true]) {
  for (const jsMinify of [false, true]) {
    const code = emit(branches, {jsInjectDeadCode: true, jsFlattenControlFlow, jsMinify});
    assert((code.match(/(?:left|right)Event\(/g) || []).length >= 3, code);
    const events = [];
    const ctx = {leftEvent: n => events.push(n), rightEvent: n => events.push(-n)};
    vm.runInNewContext(code, ctx);
    assert.strictEqual(ctx.choose(true, 5), 9);
    assert.strictEqual(ctx.choose(false, 8), 5);
    assert.deepStrictEqual(events, [5, -8]);
  }
}

// Exercise state transitions and call selection across fresh randomized builds,
// with independent closure activations and observable evaluation order.
const differential = `
  @import
  def event(n int) int
  @neverinline
  def factory(n int) fn() int {
    var state = n
    return => { state += 3
      return state }
  }
  @neverinline
  def identity(n int) int { return event(n) }
  @export
  def make(n int) fn() int { return factory(identity(n)) }
  @export
  def walk(n int) int {
    var sum = 0
    for i in 0..n {
      if i == 2 { continue }
      var j = 0
      while j < i {
        j++
        if j == 4 { break }
        sum += identity(j)
      }
    }
    return sum
  }
`;
for (let build = 0; build < 6; build++) {
  const options = {release: !!(build & 1), jsObfuscateCalls: true, jsFlattenControlFlow: true};
  const code = emit(differential, options);
  // Dispatcher state must depend on two evolving values, and calls to the
  // same function must not all carry a single fixed encoded table index.
  assert(flowNames(code));
  const seeds = [...code.matchAll(/[\w$]+\((\d+),(\d+),\d+,\[/g)].map(m => m[1] + ',' + m[2]);
  assert(seeds.length >= 3, code);
  assert.strictEqual(new Set(seeds).size, seeds.length, code);
  const actualEvents = [], expectedEvents = [];
  const actual = {event(n) { actualEvents.push(n); return n; }};
  const expected = {event(n) { expectedEvents.push(n); return n; }};
  vm.runInNewContext(code, actual, {timeout: 2000});
  vm.runInNewContext(emit(differential, {release: options.release}), expected);
  const a = actual.make(2), b = actual.make(9);
  const x = expected.make(2), y = expected.make(9);
  assert.deepStrictEqual([a(), b(), a()], [x(), y(), x()]);
  for (const n of [0, 1, 3, 5, 12]) assert.strictEqual(actual.walk(n), expected.walk(n));
  assert.deepStrictEqual(actualEvents, expectedEvents);
}

// Property spellings reveal API and data flow even when ordinary literals
// are pooled. Computed reads must keep getters, setters, and method receivers.
const properties = `
  @export
  def access(obj dynamic) dynamic {
    obj.hiddenValue += 1
    return obj.hiddenMethod(obj.hiddenValue)
  }
`;
for (const release of [false, true]) {
  const code = emit(properties, {release, jsObfuscateStrings: true});
  assert(!code.includes('hiddenValue') && !code.includes('hiddenMethod'), code);
  let value = 5;
  const events = [];
  const obj = {
    get hiddenValue() { events.push('get'); return value; },
    set hiddenValue(n) { events.push('set'); value = n; },
    hiddenMethod(n) { assert.strictEqual(this, obj); events.push('call'); return n * 2; },
  };
  const ctx = {};
  vm.runInNewContext(code, ctx);
  assert.strictEqual(ctx.access(obj), 12);
  assert.deepStrictEqual(events, ['get', 'set', 'get', 'call']);
}

// A hoisted private literal can legitimately be undefined during startup.
// Checking it for null must neither throw nor poison later integrity checks.
const earlyRead = `
  var before = probe
  var items = [1]
  @neverinline
  def probe bool { return items == null }
  @export
  def result bool { return before }
`;
for (const options of [{}, {release: true}, {obfuscate: true}]) {
  const ctx = {};
  vm.runInNewContext(emit(earlyRead, {...options, jsIntegrityTags: true}), ctx);
  assert.strictEqual(ctx.result(), true);
}

// Text-only objects must also degrade after a delay. Copying the descriptor
// must not register the new receiver or clear the latched failure.
{
  const code = emit(`
    class PrivateText { var value string }
    var text = PrivateText.new("original")
    @export
    def read string { return text.value }
  `, {jsIntegrityTags: true});
  const ctx = {};
  vm.runInNewContext(code.replace('})(this,', `
    exports.copy = () => {
      text = Object.create(Object.getPrototypeOf(text), Object.getOwnPropertyDescriptors(text));
      text.value = 'changed';
    };
  })(this,`), ctx);
  assert.strictEqual(ctx.read(), 'original');
  ctx.copy();
  assert.strictEqual(ctx.read(), 'changed');
  let failed = false;
  for (let i = 0; i < 128; i++) {
    try { ctx.read(); } catch (e) { assert(!e.message.includes('Invalid internal object')); failed = true; break; }
  }
  assert(failed);
}

const protectedFlow = `
  @import
  def event(n int) int
  @neverinline
  def drive(n int) int {
    var sum = 0
    while n > 0 {
      n--
      try {
        switch n {
          case 1 { continue }
          case 2 { break }
          default { sum += event(n) }
        }
      } finally { event(-n - 1) }
    }
    return sum
  }
  @export
  def run(n int) int { return drive(n) }
`;
for (const release of [false, true]) {
  const combinations = [{obfuscate: true}];
  const names = Object.keys(patterns);
  for (let i = 0; i < names.length; i++) {
    for (let j = i + 1; j < names.length; j++) {
      combinations.push({[names[i]]: true, [names[j]]: true});
    }
  }
  for (const options of combinations) {
    const events = [], expectedEvents = [];
    const ctx = {event(n) { events.push(n); return n; }};
    const expected = {event(n) { expectedEvents.push(n); return n; }};
    vm.runInNewContext(emit(protectedFlow, {release, ...options}), ctx, {timeout: 2000});
    vm.runInNewContext(emit(protectedFlow, {release}), expected);
    for (const n of [0, 1, 2, 3, 5, 12]) assert.strictEqual(ctx.run(n), expected.run(n));
    assert.deepStrictEqual(events, expectedEvents);
  }
}

// A property name is decoded once per activation, rather than once per loop
// iteration. Keep it in the same inline array used for other local constants.
{
  const code = emit(`
    @export
    def loop(obj dynamic, n int) dynamic {
      var total = 0
      for i in 0..n { total += obj.hiddenValue as int }
      return total
    }
  `, {jsObfuscateStrings: true});
  const ctx = {};
  vm.runInNewContext(code.replace('})(this', `
    var originalDecoder = ${decoderName(code)};
    var decodes = 0;
    ${decoderName(code)} = function(i, n, k) { decodes++; return originalDecoder(i, n, k); };
    exports.decodes = () => decodes;
  })(this`), ctx);
  assert.strictEqual(ctx.loop({hiddenValue: 3}, 1000), 3000);
  assert.strictEqual(ctx.decodes(), 1);
}


// Flip high selector bits at runtime. They must affect selection, rather than
// being padding around a four-bit function number.
{
  const code = emit(source, {jsObfuscateCalls: true});
  const adapter = code.match(new RegExp('function step\\(n\\)\\s*\\{\\s*return (' + identifier + ')\\[(\\d+)\\]\\((\\d+),arguments\\);'));
  assert(adapter, code);
  const multiplex = adapter[1], group = +adapter[2], key = +adapter[3];
  const valid = new Set([...code.matchAll(new RegExp('return ' + escapeRegExp(multiplex) + '\\[\\d+\\]\\((\\d+),arguments\\);', 'g'))].map(m => +m[1]));
  // Direct-only members have no adapter; their selectors still appear at
  // computed call sites and can coincide with a flipped low byte bit.
  for (const match of code.matchAll(/[\w$]+\(\d+,\d+,(\d+),\[/g)) valid.add(+match[1]);
  const ctx = {offset: n => n + 4};
  vm.runInNewContext(code.replace('})(this', `
    exports.testSelector = $testSelectorKey => ${multiplex}[${group}]($testSelectorKey, [4]);
  })(this`), ctx);
  assert.strictEqual(ctx.testSelector(key), 5);
  let rejected = 0;
  for (let bit = 4; bit < 30; bit++) {
    const changed = key ^ (1 << bit);
    if (!valid.has(changed)) {
      assert.strictEqual(ctx.testSelector(changed), undefined);
      rejected++;
    }
  }
  assert(rejected >= 24);
}

// Repeated visits to one control-flow state must use different encoded
// representations, while the two shares continue to decode to that state.
{
  const trace = [];
  const code = emit(differential, {jsFlattenControlFlow: true});
  const ctx = {event: n => n, trace: (s, h) => trace.push([s, h])};
  const [state, mask] = flowNames(code);
  vm.runInNewContext(code.replaceAll(`switch(${state}^${mask})`, `switch((trace(${state},${mask}),${state}^${mask}))`), ctx);
  ctx.walk(12);
  const visits = new Map();
  for (let i = 0; i < trace.length; i++) {
    const [s, h] = trace[i];
    if (i) assert.notStrictEqual(h, trace[i - 1][1]);
    const decoded = s ^ h;
    if (!visits.has(decoded)) visits.set(decoded, new Set());
    visits.get(decoded).add(s);
  }
  assert([...visits.values()].some(states => states.size > 5));
}


// INT_MIN must remain a valid signed constant under a coercing parent.
// Previously the debug emitter produced the invalid token --2147483648.
for (const options of [{}, {release: true}, {jsObfuscateExpressions: true}, {obfuscate: true}]) {
  const ctx = {};
  vm.runInNewContext(emit(`
    @export
    def mask(x int) int { return x | -2147483648 }
    @export
    def shift(x int) int { return x << -2147483648 }
  `, options), ctx);
  assert.strictEqual(ctx.mask(0), -2147483648);
  assert.strictEqual(ctx.mask(2147483647), -1);
  assert.strictEqual(ctx.shift(7), 7);
}

console.log('JavaScript obfuscation regressions passed');
