const assert = require('assert');
const path = require('path');
const vm = require('vm');
const api = require(path.resolve(process.argv[2] || 'out/skew-api.js')).create();

const source = `
  @import
  def offset(n int) int
  @export
  def shifted(n int) int { return offset(n) }
  @neverinline
  def step(n int) int { return n + 1 }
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
  return code;
}

const patterns = {
  jsIntegrityTags: /Symbol\(\),m=new WeakMap\(\)/,
  jsObfuscateStrings: /fromCharCode\.bind/,
  jsObfuscateExpressions: /\+2\*\(/,
  jsObfuscateCalls: /\.apply\(void 0,/,
  jsFlattenControlFlow: /switch\(/,
  jsBindImports: /offset\.bind\(void 0\)/,
  jsInjectDeadCode: /\*\(\$z\+1\)\)&1/,
  jsStatefulValues: /a\[i\+\+\]:null/,
};
for (const name of Object.keys(patterns)) {
  const code = compile({[name]: true});
  for (const [option, pattern] of Object.entries(patterns)) {
    assert.strictEqual(pattern.test(code), name === option, code);
  }
  if (name === 'jsObfuscateCalls') assert(code.includes('&15)=='), code);
  if (name === 'jsObfuscateStrings') assert(!code.includes('snow'), code);
  if (name === 'jsObfuscateExpressions') assert(code.includes('&&'), code);
  assert(!patterns[name].test(compile({obfuscate: true, [name]: false})));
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
  assert.match(code, /x\^y/);
  assert.match(code, /~x&y/);
  assert.match(code, /y\^1/);
  assert.match(code, /\$c=\[[^\]]*mixed[^\]]*\d/);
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
  def initial int { return 7 }
  @export
  def total(n int) int { return recurse(n, initial) + loop(n) }
`;
for (const release of [false, true]) {
  let now = 0;
  const ctx = {Date: {now() { return now += 2000; }}};
  const code = emit(flow, {release, jsObfuscateCalls: true, jsFlattenControlFlow: true,
    jsStatefulValues: true, jsInjectDeadCode: true});
  assert.strictEqual((code.match(/&15\)==/g) || []).length, 3);
  assert(!code.includes('continue'), code);
  assert.match(code, /\$j\(\)/);
  vm.runInNewContext(code + ';answer=total(6)', ctx, {timeout: 2000});
  assert.strictEqual(ctx.answer, 47);
  assert.strictEqual(ctx.total(0), 7);
  assert(now > 2000);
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
  const ctx = {};
  vm.runInNewContext(code.replace('})(this,', `
    exports.inspect = () => [cell, items];
    exports.replace = (a, b) => { cell = a; items = b; };
  })(this,`), ctx);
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
  ctx.replace({...cell}, items);
  assert.notStrictEqual(ctx.advance(), 13);
  const copy = Object.create(Object.getPrototypeOf(cell), Object.getOwnPropertyDescriptors(cell));
  ctx.replace(copy, items);
  assert.notStrictEqual(ctx.advance(), 13);
  ctx.replace(cell, [...items]);
  assert.notStrictEqual(ctx.advance(), 13);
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
    assert.strictEqual((code.match(/(?:left|right)Event\(/g) || []).length, 3, code);
    const events = [];
    const ctx = {leftEvent: n => events.push(n), rightEvent: n => events.push(-n)};
    vm.runInNewContext(code, ctx);
    assert.strictEqual(ctx.choose(true, 5), 9);
    assert.strictEqual(ctx.choose(false, 8), 5);
    assert.deepStrictEqual(events, [5, -8]);
  }
}
